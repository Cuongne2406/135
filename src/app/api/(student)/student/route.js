import connectDB from '@/config/connectDB'
import PostStudent from '@/models/student'
import '@/models/area'
import '@/models/course'
import '@/models/book'
import jsonRes from '@/utils/response'
import mongoose from 'mongoose';
import { Re_coursetry } from '@/data/course'
import { ProfileDefault, statusStudent } from '@/data/default'
import { uploadImageToDrive } from '@/function/drive/image'
import { reloadStudent } from '@/data/actions/reload'
import authenticate from '@/utils/authenticate'
import { getZaloUid } from '@/function/drive/appscript'
import { getNextStudentId } from '@/utils/studentIdGenerator'
import { extractFaceDescriptorFromBuffer } from '@/function/ai/faceBiometrics'

// Tạo học sinh mới
export async function POST(request) {
    await connectDB();
    try {
        let user;
        try {
            ({ user } = await authenticate(request));
        } catch (authErr) {
            return jsonRes(401, { status: false, mes: authErr.message || 'Unauthorized' });
        }
        if (!user.role.includes('Admin') && !user.role.includes('Academic')) {
            return jsonRes(403, { status: false, mes: 'Bạn không có quyền truy cập chức năng này.' });
        }
        const formData = await request.formData();

        const phone = formData.get('Phone')?.trim();
        if (phone) {
            const existingStudent = await PostStudent.findOne({ Phone: phone }).select('ID Name').lean();
            if (existingStudent) {
                return jsonRes(400, { status: false, mes: `Số điện thoại ${phone} đã thuộc về học sinh ${existingStudent.Name} (Mã: ${existingStudent.ID}).` });
            }
        }

        const avtFolderId = process.env.GOOGLE_DRIVE_STUDENT_AVT_FOLDER_ID || '';
        const avtFile = formData.get('Avt') || formData.get('avt');
        let avt = '';
        let faceDescriptor = [];
        if (avtFile && typeof avtFile !== 'string' && avtFile.size > 0) {
            avt = await uploadImageToDrive(avtFile, avtFolderId);
            try {
                const avtBuffer = Buffer.from(await avtFile.arrayBuffer());
                faceDescriptor = await extractFaceDescriptorFromBuffer(avtBuffer);
            } catch (bioErr) {
                console.warn('[POST /api/student] Trích xuất faceDescriptor thất bại:', bioErr.message);
            }
        }

        const studentId = await getNextStudentId();
        const newStudent = new PostStudent({
            ID: studentId,
            Avt: avt,
            faceDescriptor,
            Name: formData.get('Name'),
            BD: formData.get('BD'),
            School: formData.get('School'),
            ParentName: formData.get('ParentName'),
            Phone: formData.get('Phone'),
            Email: formData.get('Email'),
            Address: formData.get('Address'),
            Area: formData.get('Area'),
            Profile: ProfileDefault(formData.get('Name')),
            Status: [statusStudent({})],
        });
        const savedStudent = await newStudent.save();
        let finalMessage = 'Tạo học sinh mới thành công!';
        if (phone) {
            const zaloResult = await getZaloUid(phone);
            if (zaloResult.uid) {
                await PostStudent.findByIdAndUpdate(savedStudent._id, { $set: { Uid: zaloResult.uid } });
            } else {
                finalMessage = `Tạo học sinh mới thành công. Quá trình lấy uid thất bại: ${zaloResult.message}, kiểm tra lại số điện thoại liên hệ`;
            }
        }
        reloadStudent();
        return jsonRes(201, { status: true, mes: finalMessage, data: null });
    } catch (error) {
        console.error('Lỗi API [POST /api/students]:', error);
        return jsonRes(500, { status: false, mes: error.message, data: null });
    }
}

export async function PUT(request) {
    try {
        let user;
        try {
            ({ user } = await authenticate(request));
        } catch {
            return jsonRes(401, { success: false, message: 'Unauthorized' });
        }
        const roles = (Array.isArray(user?.role) ? user.role : [user?.role]).map(r => String(r || '').toLowerCase().trim());
        if (!roles.some(r => ['admin', 'academic', 'hocvu', 'sales', 'teacher'].includes(r))) {
            return jsonRes(403, { success: false, message: 'Bạn không có quyền truy cập chức năng này.' });
        }

        await connectDB();

        const { studentId, topicId, status, note } = await request.json();

        if (!studentId || !topicId) {
            return jsonRes(400, { success: false, message: "Thiếu ID của học sinh hoặc ID của buổi học thử." });
        }

        if (!mongoose.isValidObjectId(studentId) || !mongoose.isValidObjectId(topicId)) {
            return jsonRes(400, { success: false, message: "ID của học sinh hoặc buổi học thử không hợp lệ." });
        }

        if (status === undefined && note === undefined) {
            return jsonRes(400, { success: false, message: "Không có dữ liệu 'status' hoặc 'note' để cập nhật." });
        }

        const updateFields = {};

        if (status !== undefined) {
            if (![0, 1, 2].includes(status)) {
                return jsonRes(400, { success: false, message: "Giá trị 'status' không hợp lệ. Chỉ chấp nhận 0, 1, hoặc 2." });
            }
            updateFields["Trial.$[elem].status"] = status;
        }

        if (note !== undefined) {
            updateFields["Trial.$[elem].note"] = String(note);
        }

        const result = await PostStudent.updateOne(
            {
                _id: new mongoose.Types.ObjectId(studentId),
                "Trial.topic": new mongoose.Types.ObjectId(topicId)
            },
            { $set: updateFields },
            {
                arrayFilters: [{ "elem.topic": new mongoose.Types.ObjectId(topicId) }]
            }
        );

        if (result.matchedCount === 0) {
            return jsonRes(404, { success: false, message: "Không tìm thấy học sinh với buổi học thử tương ứng." });
        }

        if (result.modifiedCount === 0) {
            return jsonRes(200, { success: true, message: "Dữ liệu không có thay đổi." });
        }
        Re_coursetry()
        return jsonRes(200, { success: true, message: "Cập nhật thông tin chăm sóc thành công." });

    } catch (error) {
        console.error('API Error [PUT /api/student/care]:', error);
        return jsonRes(500, { success: false, message: 'Lỗi máy chủ.', error: error.message });
    }
}