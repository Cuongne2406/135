import { NextResponse } from 'next/server';
import connectDB from '@/config/connectDB';
import PostCourse from '@/models/course';
import PostStudent from '@/models/student';
import '@/models/book';
import '@/models/users';
import '@/models/area';
import mongoose from 'mongoose';
import authenticate from '@/utils/authenticate';

function extractDriveFileId(raw) {
    const str = String(raw || '').trim();
    if (!str) return '';
    if (str.includes('drive.google.com')) {
        const match = str.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) || str.match(/[?&]id=([a-zA-Z0-9_-]+)/);
        if (match) return match[1];
    }
    return str;
}

export async function GET(req) {
    try {
        await connectDB();
        const { searchParams } = new URL(req.url);
        const courseId = searchParams.get('courseId');
        const studentId = searchParams.get('studentId');
        const preview = searchParams.get('preview') === 'true';

        if (!courseId || !studentId) {
            return NextResponse.json({ status: 1, mes: 'Thiếu thông tin khóa học hoặc học sinh.' }, { status: 400 });
        }

        // Tìm khóa học theo _id hoặc mã ID (VD: 24AIROBOT01)
        const isObjectId = mongoose.Types.ObjectId.isValid(courseId);
        const query = isObjectId ? { $or: [{ _id: courseId }, { ID: courseId }] } : { ID: courseId };
        const course = await PostCourse.findOne(query)
            .select('_id ID Type Book TeacherHR Area isPublished publishedAt aiPortfolioDraft Student Detail')
            .populate('Book', 'Name Describe Topics')
            .populate('TeacherHR', 'name')
            .populate('Area', 'name')
            .populate('Detail.Teacher', 'name')
            .lean();

        if (!course) {
            return NextResponse.json({ status: 1, mes: 'Không tìm thấy khóa học.' }, { status: 404 });
        }

        // Chỉ cho phép preview nếu là nhân sự đã xác thực (admin/academic/hocvu/teacher)
        let allowPreview = false;
        if (preview) {
            try {
                const { user } = await authenticate(req);
                const roles = (Array.isArray(user?.role) ? user.role : [user?.role])
                    .map(r => String(r || '').toLowerCase().trim());
                if (roles.some(r => ['admin', 'academic', 'hocvu', 'teacher'].includes(r))) {
                    allowPreview = true;
                }
            } catch {
                allowPreview = false;
            }
        }

        // Kiểm tra trạng thái xuất bản
        if (!course.isPublished && !allowPreview) {
            return NextResponse.json({
                status: 1,
                isPublished: false,
                mes: 'Hồ sơ ePortfolio của bé đang được thầy cô hoàn thiện. Vui lòng quay lại sau.'
            });
        }

        // Tìm thông tin học sinh trong bản nháp aiPortfolioDraft
        const drafts = Array.isArray(course.aiPortfolioDraft) ? course.aiPortfolioDraft : [];
        let stuDraft = drafts.find(d => d.ID === studentId || d.studentId === studentId);

        // Tìm thông tin hồ sơ học sinh từ bảng students (không select Scores)
        const stuQuery = mongoose.Types.ObjectId.isValid(studentId)
            ? { $or: [{ _id: studentId }, { ID: studentId }] }
            : { ID: studentId };
        const stuDoc = await PostStudent.findOne(stuQuery).select('_id ID Name Avt avatar School Profile').lean();

        if (!stuDraft && stuDoc?.ID) {
            stuDraft = drafts.find(d => d.ID === stuDoc.ID || d.studentId === stuDoc.ID);
        }

        // Xác minh học sinh thực sự thuộc khóa học hoặc có trong aiPortfolioDraft
        const enrolledIds = new Set((course.Student || []).map(s => String(s.ID)));
        const isEnrolled = enrolledIds.has(String(studentId)) || (stuDoc?.ID && enrolledIds.has(String(stuDoc.ID)));

        if (!stuDraft && !isEnrolled) {
            return NextResponse.json({ status: 1, mes: 'Không tìm thấy thông tin học sinh trong khóa học này.' }, { status: 404 });
        }

        if (!stuDraft && !stuDoc) {
            return NextResponse.json({ status: 1, mes: 'Không tìm thấy thông tin học sinh trong khóa học này.' }, { status: 404 });
        }

        // Nếu chưa có draft được lưu, fallback lấy dữ liệu cơ bản
        if (!stuDraft) {
            stuDraft = {
                ID: stuDoc?.ID || studentId,
                name: stuDoc?.Name || 'Học sinh',
                avatar: stuDoc?.Avt || stuDoc?.avatar || '',
                coverImg: stuDoc?.Avt || stuDoc?.avatar || '',
                projectImg1: '',
                projectImg2: '',
                comment: `Em ${stuDoc?.Name || 'học sinh'} đã hoàn thành đầy đủ các nội dung của chương trình học, nắm vững kiến thức cơ bản và hoàn thiện các sản phẩm thực hành.`,
                skills: {
                    'Tư duy Thuật toán & Logic': '95 %',
                    'Kỹ năng Thao tác & Lắp ráp': '92 %',
                    'Thuyết trình & Báo cáo': '90 %',
                    'Tinh thần Đồng đội': '94 %',
                    'Sáng tạo & Cải tiến': '96 %'
                }
            };
        }

        const resolvedStudentId = String(stuDraft.ID || stuDoc?.ID || studentId);

        // Sắp xếp danh sách buổi học theo ngày tăng dần
        const sortedDetails = [...(Array.isArray(course.Detail) ? course.Detail : [])].sort((a, b) => {
            const da = a?.Day ? new Date(a.Day).getTime() : 0;
            const db = b?.Day ? new Date(b.Day).getTime() : 0;
            return da - db;
        });

        const validDates = sortedDetails
            .map(d => (d?.Day ? new Date(d.Day) : null))
            .filter(d => d && !Number.isNaN(d.getTime()));
        const startDate = validDates.length > 0 ? validDates[0].toISOString() : null;
        const endDate = validDates.length > 0 ? validDates[validDates.length - 1].toISOString() : null;

        // Xác định giáo viên phụ trách (ưu tiên TeacherHR, fallback giáo viên xuất hiện nhiều nhất trong Detail)
        let teacherName = course.TeacherHR?.name?.trim() || '';
        if (!teacherName) {
            const teacherCounts = new Map();
            for (const d of sortedDetails) {
                const name = d?.Teacher?.name?.trim();
                if (name) {
                    teacherCounts.set(name, (teacherCounts.get(name) || 0) + 1);
                }
            }
            let maxCount = 0;
            for (const [name, count] of teacherCounts.entries()) {
                if (count > maxCount) {
                    maxCount = count;
                    teacherName = name;
                }
            }
        }

        // Lấy dữ liệu điểm danh thực tế của học sinh trong khóa học
        const studentEnrollment = (course.Student || []).find(
            s => String(s.ID) === resolvedStudentId || String(s.ID) === String(studentId)
        );
        const learnEntries = Array.isArray(studentEnrollment?.Learn) ? studentEnrollment.Learn : [];
        const attendedLessonIds = new Set(
            learnEntries
                .filter(l => l && l.Checkin === 1 && l.Lesson)
                .map(l => String(l.Lesson))
        );

        const hasLessons = sortedDetails.length > 0;
        const totalAttended = hasLessons
            ? learnEntries.filter(l => l && l.Checkin === 1).length
            : (stuDraft.totalAttended ?? 3);
        const totalLessons = hasLessons
            ? sortedDetails.length
            : (stuDraft.totalLessons ?? 3);

        // Ánh xạ chủ đề bài học từ Book.Topics
        const bookTopics = Array.isArray(course.Book?.Topics) ? course.Book.Topics : [];
        const topicNameMap = new Map(
            bookTopics
                .filter(t => t && t._id)
                .map(t => [String(t._id), String(t.Name || '').trim()])
        );

        const topics = sortedDetails.map((d, i) => {
            const rawTopicName = d?.Topic ? topicNameMap.get(String(d.Topic)) : '';
            const topicName = rawTopicName || `Buổi ${i + 1}`;
            const attended = d?._id ? attendedLessonIds.has(String(d._id)) : false;
            return {
                index: i + 1,
                name: topicName,
                attended
            };
        });

        // Thu thập video của riêng học sinh (từ Detail.Videos và video trong Detail.DetailImage)
        const rejectedVideoIds = new Set();
        for (const d of sortedDetails) {
            for (const v of (Array.isArray(d?.Videos) ? d.Videos : [])) {
                if (v?.isRejected) {
                    const fid = extractDriveFileId(v.driveFileId || v.id);
                    if (fid) rejectedVideoIds.add(fid);
                }
            }
            for (const img of (Array.isArray(d?.DetailImage) ? d.DetailImage : [])) {
                if (img?.isRejected) {
                    const fid = extractDriveFileId(img.driveFileId || img.id);
                    if (fid) rejectedVideoIds.add(fid);
                }
            }
        }

        const seenVideoIds = new Set();
        const videos = [];

        const pushStudentVideo = (item, topicName, lessonIndex) => {
            if (!item || item.isRejected) return;
            if (!Array.isArray(item.taggedStudentIds) || !item.taggedStudentIds.some(id => String(id) === resolvedStudentId)) {
                return;
            }
            const fileId = extractDriveFileId(item.driveFileId || item.id);
            if (!fileId || rejectedVideoIds.has(fileId) || seenVideoIds.has(fileId)) return;
            seenVideoIds.add(fileId);

            const isExternalUrl = /^https?:\/\//i.test(fileId);
            const embedUrl = isExternalUrl
                ? (item.embedUrl || fileId)
                : `https://drive.google.com/file/d/${fileId}/preview`;
            const thumbnailUrl = isExternalUrl
                ? (item.thumbnailUrl || '')
                : `https://drive.google.com/thumbnail?id=${fileId}&sz=w640`;

            videos.push({
                id: fileId,
                driveFileId: fileId,
                name: item.name || `Video ${topicName}`,
                embedUrl,
                thumbnailUrl,
                topicName,
                lessonIndex
            });
        };

        sortedDetails.forEach((d, i) => {
            const lessonIndex = i + 1;
            const topicName = topics[i]?.name || `Buổi ${lessonIndex}`;

            if (Array.isArray(d?.Videos)) {
                for (const v of d.Videos) {
                    pushStudentVideo(v, topicName, lessonIndex);
                }
            }

            if (Array.isArray(d?.DetailImage)) {
                for (const item of d.DetailImage) {
                    const isVideoItem = item && (
                        item.type === 'video' ||
                        String(item.type || '').toLowerCase().startsWith('video/') ||
                        /\.(mp4|mov|avi|wmv|mkv|webm)$/i.test(String(item.name || '')) ||
                        /\.(mp4|mov|avi|wmv|mkv|webm)$/i.test(String(item.id || ''))
                    );
                    if (isVideoItem) {
                        pushStudentVideo(item, topicName, lessonIndex);
                    }
                }
            }

            // Video do giảng viên gắn thủ công cho riêng học viên (Human-in-the-Loop, luôn ưu tiên hiển thị)
            const lr = learnEntries.find(l => l && String(l.Lesson) === String(d._id));
            if (Array.isArray(lr?.Image)) {
                for (const mItem of lr.Image) {
                    const isManualVid = mItem && (
                        mItem.type === 'video' ||
                        String(mItem.type || '').toLowerCase().startsWith('video/') ||
                        /\.(mp4|mov|avi|wmv|mkv|webm)$/i.test(String(mItem.id || ''))
                    );
                    if (!isManualVid) continue;
                    const fileId = extractDriveFileId(mItem.id);
                    if (!fileId || seenVideoIds.has(fileId)) continue;
                    seenVideoIds.add(fileId);
                    const isExternalUrl = /^https?:\/\//i.test(fileId);
                    videos.push({
                        id: fileId,
                        driveFileId: fileId,
                        name: `Video ${topicName}`,
                        embedUrl: isExternalUrl ? fileId : `https://drive.google.com/file/d/${fileId}/preview`,
                        thumbnailUrl: isExternalUrl ? '' : `https://drive.google.com/thumbnail?id=${fileId}&sz=w640`,
                        topicName,
                        lessonIndex
                    });
                }
            }
        });

        return NextResponse.json({
            status: 2,
            isPublished: !!course.isPublished,
            publishedAt: course.publishedAt || null,
            course: {
                id: course._id.toString(),
                code: course.ID,
                type: course.Type || 'STEM Innovation',
                bookName: course.Book?.Name || course.Type || 'STEM Innovation',
                startDate,
                endDate,
                teacherName,
                areaName: course.Area?.name || '',
                topics
            },
            student: {
                ID: resolvedStudentId,
                name: stuDraft.name || stuDoc?.Name || 'Học sinh',
                avatar: stuDraft.avatar || stuDoc?.Avt || stuDoc?.avatar || '',
                coverImg: stuDraft.coverImg || stuDoc?.Avt || '',
                projectImg1: stuDraft.projectImg1 || '',
                projectImg2: stuDraft.projectImg2 || '',
                comment: stuDraft.comment || '',
                skills: stuDraft.skills || {},
                totalAttended,
                totalLessons,
                school: stuDoc?.School || '',
                videos
            }
        });

    } catch (error) {
        console.error('[SHARE_PORTFOLIO_API_ERROR]', error);
        return NextResponse.json({ status: 1, mes: error.message }, { status: 500 });
    }
}
