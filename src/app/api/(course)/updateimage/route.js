import { NextResponse } from 'next/server';
import { Readable } from 'stream';
import connectDB from '@/config/connectDB';
import PostCourse from '@/models/course';
import PostStudent from '@/models/student';
import TrialCourse from '@/models/coursetry';
import { handleApiError } from '@/utils/apiError';
import { getDriveClient } from '@/function/drive/index';
import { scanSingleMedia } from '@/function/ai/mediaScanner';
import { clearCacheByTag } from '@/lib/cache';
import authenticate from '@/utils/authenticate';

export async function POST(request) {
    await connectDB();
    try {
        try {
            await authenticate(request);
        } catch {
            return NextResponse.json({ status: 1, mes: 'Unauthorized' }, { status: 401 });
        }
        const drive = await getDriveClient();
        const formData = await request.formData();
        const folderId = formData.get('folderId');
        const file = formData.get('images');
        const fileType = formData.get('fileType');

        if (!folderId || !file || !fileType) {
            return NextResponse.json(
                { status: 1, mes: 'Thiếu tham số bắt buộc (folderId, images, fileType).' },
                { status: 400 }
            );
        }

        // --- 1. Tải file lên Google Drive ---
        const fileBuffer = Buffer.from(await file.arrayBuffer());
        const readableStream = new Readable();
        readableStream.push(fileBuffer);
        readableStream.push(null);

        const fileMetadata = { name: file.name, parents: [folderId] };
        const media = { mimeType: file.type, body: readableStream };

        const response = await drive.files.create({
            requestBody: fileMetadata,
            media: media,
            fields: 'id',
            supportsAllDrives: true
        });

        const uploadedId = response.data.id;
        
        if (!uploadedId) {
            throw new Error("Không thể lấy ID file từ Google Drive sau khi tải lên.");
        }

        // --- 1b. Best-effort mở quyền đọc công khai để phụ huynh/AI đọc được ảnh ---
        try {
            await drive.permissions.create({
                fileId: uploadedId,
                requestBody: { role: 'reader', type: 'anyone' },
                supportsAllDrives: true
            });
        } catch (permErr) {
            console.warn(`[DRIVE_UPLOAD] Không thể đặt quyền public cho ${uploadedId}:`, permErr.message);
        }

        // --- 2. Tạo đối tượng để lưu vào MongoDB ---
        const newMediaObject = {
            id: uploadedId,
            type: fileType,
            name: file.name,
            taggedStudentIds: [],
            isGeneral: false,
            isRejected: false,
            aiScanned: false,
            create: new Date()
        };

        // --- 3. Cập nhật vào MongoDB ---
        const targetCourse = await PostCourse.findOne({ 'Detail.Image': folderId })
            .select('_id Student Detail._id Detail.Image')
            .lean();

        if (targetCourse) {
            const targetLesson = (targetCourse.Detail || []).find(d => d.Image === folderId);
            if (fileType === 'image') {
                try {
                    const studentIds = (targetCourse.Student || []).map(s => s.ID);
                    const enrolledStudents = await PostStudent.find({ ID: { $in: studentIds } })
                        .select('ID Name Avt faceDescriptor')
                        .lean();
                    const scanResult = await scanSingleMedia({
                        courseId: targetCourse._id.toString(),
                        lessonId: targetLesson?._id?.toString(),
                        fileItem: { id: uploadedId, name: file.name, type: fileType },
                        students: enrolledStudents,
                        rawBuffer: fileBuffer
                    });
                    newMediaObject.taggedStudentIds = scanResult.taggedStudentIds || [];
                    newMediaObject.isGeneral = false;
                    newMediaObject.isRejected = Boolean(scanResult.isRejected);
                    newMediaObject.confidence = scanResult.confidence;
                    newMediaObject.aiScanned = true;
                } catch (scanErr) {
                    console.warn(`[DRIVE_UPLOAD] Quét AI trực tiếp thất bại cho ${file.name}:`, scanErr.message);
                }
            }

            await PostCourse.updateOne(
                { 'Detail.Image': folderId },
                { $push: { 'Detail.$.DetailImage': newMediaObject } }
            );
            clearCacheByTag(`course:${targetCourse._id}`);
            clearCacheByTag('courses');
        } else {
            const updateResult = await TrialCourse.updateOne(
                { 'sessions.folderId': folderId },
                { $push: { 'sessions.$.images': newMediaObject } }
            );

            if (updateResult.matchedCount === 0) {
                await drive.files.delete({ fileId: uploadedId, supportsAllDrives: true });
                throw new Error(`Không tìm thấy buổi học nào có Image ID (folderId) là '${folderId}'.`);
            }
        }

        // --- 4. Trả về thành công ---
        return NextResponse.json(
            {
                status: 2,
                mes: `Đã tải lên và cập nhật thành công tệp ${file.name}.`,
                data: [newMediaObject], // Giữ cấu trúc data là một mảng như client mong đợi
            },
            { status: 201 }
        );

    } catch (error) {
        return handleApiError('DRIVE_UPLOAD', error, 'Lỗi tải lên và cập nhật hình ảnh Google Drive.');
    }
}



/**
 * @method PUT
 * @description Thay thế một file ảnh đã tồn tại bằng một file ảnh mới.
 * @body {FormData} - id (ID ảnh cũ cần thay thế), newImage (file ảnh mới)
 */
export async function PUT(request) {
    try {
        try {
            await authenticate(request);
        } catch {
            return NextResponse.json({ status: 1, mes: 'Unauthorized' }, { status: 401 });
        }
        await connectDB();
        const drive = await getDriveClient();
        const formData = await request.formData();

        const oldImageId = formData.get('id');
        const newImageFile = formData.get('newImage');

        if (!oldImageId || !newImageFile) {
            return NextResponse.json(
                { status: 1, mes: 'Thiếu tham số bắt buộc: id (ảnh cũ) và newImage (file ảnh mới).' },
                { status: 400 }
            );
        }

        // --- 1. Tìm khóa học và buổi học chứa ảnh cũ ---
        let course = await PostCourse.findOne({ 'Detail.DetailImage.id': oldImageId });
        let isTrial = false;

        if (!course) {
            course = await TrialCourse.findOne({ 'sessions.images.id': oldImageId });
            if (!course) {
                return NextResponse.json(
                    { status: 1, mes: `Không tìm thấy buổi học nào chứa ảnh với ID: ${oldImageId}` },
                    { status: 404 }
                );
            }
            isTrial = true;
        }

        let folderId;
        if (!isTrial) {
            const lessonDetail = course.Detail.find(detail =>
                detail.DetailImage.some(img => img.id === oldImageId)
            );
            folderId = lessonDetail.Image;
        } else {
            const ses = course.sessions.find(s =>
                s.images?.some(img => img.id === oldImageId)
            );
            folderId = ses?.folderId;
        }

        if (!folderId) {
            return NextResponse.json(
                { status: 1, mes: 'Buổi học không có ID thư mục (folderId) được liên kết.' },
                { status: 500 }
            );
        }

        // --- 2. Tải file mới lên Google Drive ---
        const fileBuffer = Buffer.from(await newImageFile.arrayBuffer());
        const readableStream = new Readable();
        readableStream.push(fileBuffer);
        readableStream.push(null);

        const fileMetadata = { name: newImageFile.name, parents: [folderId] };
        const media = { mimeType: newImageFile.type, body: readableStream };

        const uploadResponse = await drive.files.create({
            requestBody: fileMetadata,
            media: media,
            fields: 'id',
            supportsAllDrives: true
        });

        const newImageId = uploadResponse.data.id;
        if (!newImageId) {
            throw new Error("Tải lên Google Drive thất bại, không nhận được ID file mới.");
        }

        try {
            await drive.permissions.create({
                fileId: newImageId,
                requestBody: { role: 'reader', type: 'anyone' },
                supportsAllDrives: true
            });
        } catch (permErr) {
            console.warn(`[DRIVE_REPLACE] Không thể đặt quyền public cho ${newImageId}:`, permErr.message);
        }

        // --- 3. Cập nhật ID mới vào MongoDB ---
        let updateResult;
        if (!isTrial) {
            const isImageFile = Boolean(newImageFile.type?.startsWith('image/'));
            const setFields = {
                'Detail.$.DetailImage.$[elem].id': newImageId,
                'Detail.$.DetailImage.$[elem].name': newImageFile.name,
                'Detail.$.DetailImage.$[elem].taggedStudentIds': [],
                'Detail.$.DetailImage.$[elem].isGeneral': false,
                'Detail.$.DetailImage.$[elem].isRejected': false,
                'Detail.$.DetailImage.$[elem].aiScanned': false
            };
            if (isImageFile) {
                try {
                    const lessonDetail = course.Detail.find(detail =>
                        detail.DetailImage.some(img => img.id === oldImageId)
                    );
                    const studentIds = (course.Student || []).map(s => s.ID);
                    const enrolledStudents = await PostStudent.find({ ID: { $in: studentIds } })
                        .select('ID Name Avt faceDescriptor')
                        .lean();
                    const scanResult = await scanSingleMedia({
                        courseId: course._id.toString(),
                        lessonId: lessonDetail?._id?.toString(),
                        fileItem: { id: newImageId, name: newImageFile.name, type: 'image' },
                        students: enrolledStudents,
                        rawBuffer: fileBuffer
                    });
                    setFields['Detail.$.DetailImage.$[elem].taggedStudentIds'] = scanResult.taggedStudentIds || [];
                    setFields['Detail.$.DetailImage.$[elem].isGeneral'] = false;
                    setFields['Detail.$.DetailImage.$[elem].isRejected'] = Boolean(scanResult.isRejected);
                    setFields['Detail.$.DetailImage.$[elem].confidence'] = scanResult.confidence;
                    setFields['Detail.$.DetailImage.$[elem].aiScanned'] = true;
                } catch (scanErr) {
                    console.warn(`[DRIVE_REPLACE] Quét AI trực tiếp thất bại cho ${newImageFile.name}:`, scanErr.message);
                }
            }

            updateResult = await PostCourse.updateOne(
                { 'Detail.DetailImage.id': oldImageId },
                { $set: setFields },
                { arrayFilters: [{ 'elem.id': oldImageId }] }
            );
        } else {
            updateResult = await TrialCourse.updateOne(
                { 'sessions.images.id': oldImageId },
                { $set: { 'sessions.$[ses].images.$[img].id': newImageId, 'sessions.$[ses].images.$[img].name': newImageFile.name } },
                { arrayFilters: [{ 'ses.images.id': oldImageId }, { 'img.id': oldImageId }] }
            );
        }

        if (updateResult.modifiedCount === 0) {
            await drive.files.delete({ fileId: newImageId, supportsAllDrives: true });
            throw new Error("Không thể cập nhật ID ảnh mới vào cơ sở dữ liệu.");
        }

        // --- 4. Xóa file cũ khỏi Google Drive ---
        try {
            await drive.files.delete({ fileId: oldImageId, supportsAllDrives: true });
        } catch (deleteError) {
            console.warn(`Không thể xóa file cũ ${oldImageId} khỏi Drive:`, deleteError.message);
        }

        // --- 5. Trả về thành công ---
        return NextResponse.json(
            { status: 2, mes: 'Thành công', data: newImageId },
            { status: 200 }
        );

    } catch (error) {
        console.error('Lỗi API [PUT]:', error);
        return NextResponse.json(
            { status: 1, mes: error.message || 'Lỗi server không xác định.' },
            { status: 500 }
        );
    }
}

export async function DELETE(request) {
    await connectDB();
    try {
        try {
            await authenticate(request);
        } catch {
            return NextResponse.json({ status: 1, mes: 'Unauthorized' }, { status: 401 });
        }
        const drive = await getDriveClient();
        const { searchParams } = new URL(request.url);
        const id = searchParams.get('id');

        if (!id) {
            return NextResponse.json({ status: 1, mes: 'Thiếu ID của file cần xóa.' }, { status: 400 });
        }

        let updateResult = await PostCourse.updateOne(
            { $or: [{ 'Detail.DetailImage.id': id }, { 'Detail.Videos.id': id }, { 'Detail.Videos.driveFileId': id }] },
            {
                $pull: {
                    'Detail.$.DetailImage': { id: id },
                    'Detail.$.Videos': { $or: [{ id: id }, { driveFileId: id }] }
                }
            }
        );

        if (updateResult.matchedCount === 0) {
            updateResult = await TrialCourse.updateOne(
                { 'sessions.images.id': id },
                { $pull: { 'sessions.$[].images': { id: id } } }
            );
            if (updateResult.matchedCount === 0) {
                return NextResponse.json({ status: 1, mes: 'Không tìm thấy file để xóa trong cơ sở dữ liệu.' }, { status: 404 });
            }
        }

        try {
            await drive.files.delete({ fileId: id, supportsAllDrives: true });
        } catch (driveError) {
            console.warn(`Đã xóa file ${id} khỏi DB, nhưng không thể xóa khỏi Drive:`, driveError.message);
        }

        return NextResponse.json({ status: 2, mes: 'Xóa file thành công.' }, { status: 200 });
    } catch (error) {
        console.error('Lỗi API [DELETE]:', error);
        return NextResponse.json({ status: 1, mes: error.message || 'Lỗi server.' }, { status: 500 });
    }
}

