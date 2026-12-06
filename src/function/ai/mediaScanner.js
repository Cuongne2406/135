import path from 'path';
import fs from 'fs';
import connectDB from '@/config/connectDB';
import PostCourse from '@/models/course';
import PostStudent from '@/models/student';
import { scanMediaBiometricsInWorker } from '@/function/ai/faceBiometrics';
import { clearCacheByTag } from '@/lib/cache';

/**
 * Nhận diện sinh trắc học khuôn mặt học sinh trong 1 File (Ảnh hoặc Video)
 * Chạy 100% bằng mô hình sinh trắc học ResNet-34 Face-API & MobileNet SSD
 * Chi phí = 0đ, không phụ thuộc vào Gemini Vision API, không lo cạn quota hay lỗi 429
 */
export async function scanSingleMedia({ courseId, lessonId, fileItem, students, rawBuffer = null }) {
    const fileId = fileItem.id || fileItem.driveFileId;
    const fileName = fileItem.name || '';
    const isVideo = fileItem.type === 'video' || fileItem.itemType === 'video';

    // BƯỚC 1: QUY TẮC ĐỊNH DANH THEO TÊN TỆP (NẾU GIÁO VIÊN ĐÃ ĐẶT TÊN CÓ MÃ BÉ)
    const taggedStudentIds = new Set();
    for (const stu of students) {
        if (fileName.includes(stu.ID)) {
            taggedStudentIds.add(stu.ID);
        }
    }

    // BƯỚC 2: CỔNG KIỂM SOÁT KÉP (Quality Gate & Identity Gate) - chạy trên Worker Thread riêng
    try {
        const bioResult = await scanMediaBiometricsInWorker({
            fileId,
            rawBuffer,
            fileName,
            enrolledStudents: students,
            threshold: 0.40
        });

        if (Array.isArray(bioResult.taggedStudentIds)) {
            bioResult.taggedStudentIds.forEach(id => taggedStudentIds.add(id));
        }

        const finalTagged = Array.from(taggedStudentIds);
        const isRejected = bioResult.isRejected === true && finalTagged.length === 0;

        return {
            taggedStudentIds: finalTagged,
            isGeneral: false, // Ảnh lớp học không tự ý gán là chung nếu không rõ ràng
            isRejected,
            confidence: bioResult.confidence || 0.95,
            aiScanned: true,
            reason: bioResult.reason || ''
        };
    } catch (err) {
        console.warn(`[MediaScanner] Lỗi quét sinh trắc học cho ${fileName}:`, err.message);
        return {
            taggedStudentIds: Array.from(taggedStudentIds),
            isGeneral: false,
            isRejected: taggedStudentIds.size === 0,
            confidence: 0.5,
            aiScanned: true,
            reason: err.message
        };
    }
}

/**
 * Xử lý hàng đợi điều tiết ngầm (Controlled Background Queue)
 * Tự động quét các ảnh/video chưa từng được quét (aiScanned !== true)
 */
export async function processMediaQueue({ courseId, lessonId, force = false, retryRejected = false }) {
    const activeScans = (globalThis.__sysAirActiveMediaScans = globalThis.__sysAirActiveMediaScans || new Set());
    const lockKey = `${courseId}:${lessonId}`;
    if (activeScans.has(lockKey)) {
        return { success: true, alreadyScanning: true, scannedCount: 0, mes: 'Buổi học đang được AI quét trong nền' };
    }

    activeScans.add(lockKey);
    try {
        await connectDB();
        const course = await PostCourse.findById(courseId).lean();
        if (!course) return { success: false, mes: 'Không tìm thấy khóa học' };

        const lesson = (course.Detail || []).find(d => String(d._id) === String(lessonId));
        if (!lesson) return { success: false, mes: 'Không tìm thấy buổi học' };

        // Lấy thông tin học sinh kèm vector đặc trưng 128 chiều
        const studentIds = (course.Student || []).map(s => s.ID);
        const students = await PostStudent.find({ ID: { $in: studentIds } }).select('ID Name Avt faceDescriptor').lean();

        // Lọc các item cần quét (DetailImage và Videos) và khử trùng lặp theo fileId
        const needsScan = (item) => {
            if (force) return true;
            if (!item.aiScanned) return true;
            if (retryRejected && item.isRejected && (!item.taggedStudentIds || item.taggedStudentIds.length === 0)) {
                return true;
            }
            return false;
        };

        const imagesToScan = (lesson.DetailImage || []).filter(needsScan);
        const videosToScan = (lesson.Videos || []).filter(needsScan);

        const uniqueItemsMap = new Map();
        for (const v of videosToScan) {
            const fileId = v.driveFileId || v.id;
            if (fileId && !uniqueItemsMap.has(fileId)) {
                uniqueItemsMap.set(fileId, { ...v, itemType: 'video' });
            }
        }
        for (const img of imagesToScan) {
            const fileId = img.id;
            if (fileId && !uniqueItemsMap.has(fileId)) {
                uniqueItemsMap.set(fileId, { ...img, itemType: img.type === 'video' ? 'video' : 'image' });
            }
        }

        const allItemsToScan = Array.from(uniqueItemsMap.values());

        if (allItemsToScan.length === 0) {
            return { success: true, scannedCount: 0, mes: 'Tất cả file đều đã được quét trước đó' };
        }

        console.log(`[MediaQueue] Bắt đầu quét sinh trắc học (Worker Thread) ${allItemsToScan.length} file cho buổi ${lessonId}...`);

        let scannedCount = 0;

        for (const item of allItemsToScan) {
            const scanResult = await scanSingleMedia({
                courseId,
                lessonId,
                fileItem: item,
                students
            });

            const itemFileId = item.driveFileId || item.id;

            // Cập nhật nguyên tử từng file vào MongoDB (không bao giờ ghi đè điểm danh/nhận xét giáo viên đang sửa!)
            await PostCourse.updateOne(
                { _id: course._id },
                {
                    $set: {
                        'Detail.$[les].DetailImage.$[img].taggedStudentIds': scanResult.taggedStudentIds,
                        'Detail.$[les].DetailImage.$[img].isGeneral': scanResult.isGeneral,
                        'Detail.$[les].DetailImage.$[img].isRejected': scanResult.isRejected,
                        'Detail.$[les].DetailImage.$[img].confidence': scanResult.confidence,
                        'Detail.$[les].DetailImage.$[img].aiScanned': true,
                    }
                },
                {
                    arrayFilters: [
                        { 'les._id': lesson._id },
                        { 'img.id': itemFileId }
                    ]
                }
            );

            if (item.itemType === 'video') {
                await PostCourse.updateOne(
                    { _id: course._id },
                    {
                        $set: {
                            'Detail.$[les].Videos.$[vid].taggedStudentIds': scanResult.taggedStudentIds,
                            'Detail.$[les].Videos.$[vid].isGeneral': scanResult.isGeneral,
                            'Detail.$[les].Videos.$[vid].isRejected': scanResult.isRejected,
                            'Detail.$[les].Videos.$[vid].confidence': scanResult.confidence,
                            'Detail.$[les].Videos.$[vid].aiScanned': true,
                            'Detail.$[les].Videos.$[vid].scannedAt': new Date(),
                        }
                    },
                    {
                        arrayFilters: [
                            { 'les._id': lesson._id },
                            { $or: [{ 'vid.driveFileId': itemFileId }, { 'vid.id': itemFileId }] }
                        ]
                    }
                );
            }

            scannedCount++;
        }

        console.log(`[MediaQueue] Hoàn thành quét sinh trắc học ${scannedCount} file cho buổi ${lessonId}!`);
        try {
            clearCacheByTag(`course:${course._id}`);
            clearCacheByTag('courses');
        } catch {}
        return { success: true, scannedCount };
    } finally {
        activeScans.delete(lockKey);
    }
}
