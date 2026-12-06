import connectDB from '@/config/connectDB';
import PostCourse from '@/models/course';
import Area from '@/models/area'; // Import model Area để tra cứu
import { NextResponse } from 'next/server';
import { Types, isValidObjectId } from 'mongoose';
import { reloadCourse } from '@/data/actions/reload';
import { checkScheduleConflict } from '@/utils/scheduleConflict';
import authenticate from '@/utils/authenticate';
import { getDriveClient } from '@/function/drive/index';

const APPSCRIPT = process.env.GOOGLE_APPSCRIPT_CALENDAR_URL || process.env.GOOGLE_APPSCRIPT_URL || '';
const CREATE_LESSON_REQUIRED = ['Day', 'Topic', 'Room', 'Time', 'Teacher'];

// Helper: Tìm _id của phòng từ tên phòng
async function findRoomIdByName(roomName) {
    if (!roomName || typeof roomName !== 'string') return null;
    const areaDoc = await Area.findOne({ 'rooms.name': roomName }, { 'rooms.$': 1 });
    return areaDoc?.rooms?.[0]?._id || null;
}

const formatDay = d => {
    if (/^\d{4}-\d{2}-\d{2}T/.test(d)) {
        const date = new Date(d);
        const day = String(date.getUTCDate()).padStart(2, '0');
        const month = String(date.getUTCMonth() + 1).padStart(2, '0');
        const year = date.getUTCFullYear();
        return `${day}/${month}/${year}`;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
        const [year, month, day] = d.split('-');
        return `${day}/${month}/${year}`;
    }
    return d;
};

export async function POST(request) {
    try {
        const { user } = await authenticate(request);
        if (!user) {
            return NextResponse.json({ status: 1, mes: 'Chưa đăng nhập.' }, { status: 401 });
        }
        const isAdminOrAcademic = user.role.includes('Admin') || user.role.includes('Academic');
        if (!isAdminOrAcademic && !user.role.includes('Teacher')) {
            return NextResponse.json({ status: 1, mes: 'Bạn không có quyền chỉnh sửa lịch khóa học.' }, { status: 403 });
        }

        const { courseId, detailId, data, student = [], type } = await request.json();
        
        if (!courseId || !data || typeof data !== 'object') {
            return NextResponse.json({ status: 1, mes: 'Thiếu courseId hoặc data' }, { status: 400 });
        }

        await connectDB();

        if (!isAdminOrAcademic) {
            const courseDoc = await PostCourse.findById(courseId).select('TeacherHR Detail').lean();
            const isAuthorizedTeacher = String(courseDoc?.TeacherHR) === String(user._id) ||
                courseDoc?.Detail?.some(d => String(d._id) === String(detailId) && (String(d.Teacher) === String(user._id) || String(d.TeachingAs) === String(user._id)));
            if (!isAuthorizedTeacher) {
                return NextResponse.json({ status: 1, mes: 'Bạn không có quyền chỉnh sửa lịch của lớp học này.' }, { status: 403 });
            }
        }
        if (type === 'Học bù') {
            const missing = CREATE_LESSON_REQUIRED.filter(k => !(k in data));
            if (missing.length) {
                return NextResponse.json({ status: 1, mes: `Thiếu trường khi tạo buổi học: ${missing.join(', ')}` }, { status: 400 });
            }
            const roomId = await findRoomIdByName(data.Room);
            if (!roomId) {
                return NextResponse.json({ status: 1, mes: `Phòng học '${data.Room}' không tồn tại` }, { status: 404 });
            }

            if (!isValidObjectId(data.Topic)) return NextResponse.json({ status: 1, mes: 'Topic ID không hợp lệ' }, { status: 400 });
            if (!isValidObjectId(data.Teacher)) return NextResponse.json({ status: 1, mes: 'Teacher ID không hợp lệ' }, { status: 400 });
            if (data.TeachingAs && !isValidObjectId(data.TeachingAs)) return NextResponse.json({ status: 1, mes: 'TeachingAs ID không hợp lệ' }, { status: 400 });

            const lessonDay = new Date(data.Day);
            if (isNaN(lessonDay.getTime())) return NextResponse.json({ status: 1, mes: 'Định dạng ngày (Day) không hợp lệ.' }, { status: 400 });

            let imageURL = '';
            if (APPSCRIPT) {
                try {
                    const formattedDayForAppscript = formatDay(data.Day);
                    const scriptRes = await fetch(`${APPSCRIPT}?ID=${encodeURIComponent(courseId)}&Topic=${encodeURIComponent(formattedDayForAppscript)}`, { cache: 'no-store' });
                    if (scriptRes.ok) {
                        const c = await scriptRes.json();
                        if (c?.urls) imageURL = c.urls;
                    }
                } catch (err) {
                    console.error('[udetail] APPSCRIPT_ERROR:', err);
                }
            }
            if (!imageURL) {
                try {
                    const drive = await getDriveClient();
                    const folderRes = await drive.files.create({
                        requestBody: {
                            name: `${courseId} - Học bù ${formatDay(data.Day)}`,
                            mimeType: 'application/vnd.google-apps.folder'
                        },
                        fields: 'id',
                        supportsAllDrives: true
                    });
                    if (folderRes.data.id) {
                        await drive.permissions.create({
                            fileId: folderRes.data.id,
                            requestBody: { role: 'writer', type: 'anyone' },
                            supportsAllDrives: true
                        });
                        imageURL = folderRes.data.id;
                    }
                } catch (driveErr) {
                    console.error('[udetail] DRIVE_FOLDER_ERROR:', driveErr.message);
                }
            }

            // Kiểm tra xung đột lịch phòng học và giáo viên
            const conflictCheck = await checkScheduleConflict({
                date: lessonDay,
                timeStr: data.Time,
                roomId: roomId,
                teacherId: data.Teacher,
                excludeCourseId: courseId
            });
            if (conflictCheck.hasConflict) {
                return NextResponse.json({ status: 1, mes: conflictCheck.message }, { status: 409 });
            }

            const newLessonObjectId = new Types.ObjectId();

            const newDetailEntry = {
                _id: newLessonObjectId,
                Topic: new Types.ObjectId(data.Topic),
                Day: lessonDay,
                Room: roomId, // Sử dụng ObjectId của phòng đã tìm được
                Time: data.Time,
                Teacher: new Types.ObjectId(data.Teacher),
                TeachingAs: data.TeachingAs ? new Types.ObjectId(data.TeachingAs) : null,
                Image: imageURL,
                DetailImage: [],
                Type: type,
                Note: data.Note || ''
            };

            const updatedCourse = await PostCourse.findByIdAndUpdate(
                courseId,
                { $push: { Detail: newDetailEntry } },
                { new: true, projection: { Detail: 1, ID: 1, Student: 1 } }
            );

            if (!updatedCourse) return NextResponse.json({ status: 1, mes: 'Không tìm thấy khóa học để thêm buổi học' }, { status: 404 });

            if (student.length > 0) {
                await PostCourse.updateOne(
                    { _id: courseId },
                    { $push: { "Student.$[studentElem].Learn": { Lesson: newLessonObjectId } } },
                    { arrayFilters: [{ "studentElem.ID": { $in: student } }] }
                );
            }

            return NextResponse.json({ status: 2, mes: `Đã thêm buổi ${type} thành công`, data: updatedCourse }, { status: 200 });
        }

        // --- Handle 'Báo nghỉ' ---
        if (type === 'Báo nghỉ') {
            if (!detailId || !isValidObjectId(detailId)) return NextResponse.json({ status: 1, mes: 'Thiếu hoặc sai định dạng detailId để báo nghỉ' }, { status: 400 });
            
            const updated = await PostCourse.findOneAndUpdate(
                { _id: courseId, 'Detail._id': detailId },
                { $set: { 'Detail.$.Type': type, 'Detail.$.Note': data.Note || '' } },
                { new: true, projection: { Detail: 1, ID: 1 } }
            );

            if (!updated) return NextResponse.json({ status: 1, mes: 'Không tìm thấy khóa học hoặc buổi học để báo nghỉ' }, { status: 404 });
            return NextResponse.json({ status: 2, mes: 'Báo nghỉ buổi học thành công', data: updated }, { status: 200 });
        }

        // --- Handle Cập nhật thông thường ---
        if (!detailId || !isValidObjectId(detailId)) return NextResponse.json({ status: 1, mes: 'Thiếu hoặc sai định dạng detailId để cập nhật' }, { status: 400 });

        const setObj = {};
        const { Room, Teacher, TeachingAs = null, Students: updatedStudentIds = null } = data;

        if (Room !== undefined) {
            const roomId = await findRoomIdByName(Room);
            if (!roomId) return NextResponse.json({ status: 1, mes: `Phòng học '${Room}' không tồn tại.` }, { status: 404 });
            setObj['Detail.$.Room'] = roomId;
        }
        if (Teacher) {
            if (!isValidObjectId(Teacher)) return NextResponse.json({ status: 1, mes: 'ID giáo viên (Teacher) không hợp lệ' }, { status: 400 });
            setObj['Detail.$.Teacher'] = new Types.ObjectId(Teacher);
        }
        if (TeachingAs !== undefined) {
            if (TeachingAs === null) {
                setObj['Detail.$.TeachingAs'] = null;
            } else if (isValidObjectId(TeachingAs)) {
                setObj['Detail.$.TeachingAs'] = new Types.ObjectId(TeachingAs);
            } else {
                return NextResponse.json({ status: 1, mes: 'ID trợ giảng (TeachingAs) không hợp lệ' }, { status: 400 });
            }
        }

        // Kiểm tra xung đột nếu cập nhật phòng hoặc giáo viên
        const existingCourse = await PostCourse.findOne({ _id: courseId, 'Detail._id': detailId }, { Detail: 1 }).lean();
        const existingDetail = existingCourse?.Detail?.find(d => String(d._id) === String(detailId));
        const checkDate = data.Day ? new Date(data.Day) : existingDetail?.Day;
        const checkTime = data.Time || existingDetail?.Time;
        const checkRoom = setObj['Detail.$.Room'] !== undefined ? setObj['Detail.$.Room'] : existingDetail?.Room;
        const checkTeacher = setObj['Detail.$.Teacher'] !== undefined ? setObj['Detail.$.Teacher'] : existingDetail?.Teacher;

        if (checkDate && checkTime && (checkRoom || checkTeacher)) {
            const conflictCheck = await checkScheduleConflict({
                date: checkDate,
                timeStr: checkTime,
                roomId: checkRoom,
                teacherId: checkTeacher,
                excludeCourseId: courseId,
                excludeLessonId: detailId
            });
            if (conflictCheck.hasConflict) {
                return NextResponse.json({ status: 1, mes: conflictCheck.message }, { status: 409 });
            }
        }

        let courseAfterUpdate;
        if (Object.keys(setObj).length > 0) {
            courseAfterUpdate = await PostCourse.findOneAndUpdate(
                { _id: courseId, 'Detail._id': detailId },
                { $set: setObj },
                { new: true, projection: { Detail: 1, ID: 1, Student: 1 } }
            );
            if (!courseAfterUpdate) return NextResponse.json({ status: 1, mes: 'Không tìm thấy khóa học hoặc buổi học để cập nhật' }, { status: 404 });
        } else {
            courseAfterUpdate = await PostCourse.findById(courseId, { Detail: 1, ID: 1, Student: 1 });
            if (!courseAfterUpdate) return NextResponse.json({ status: 1, mes: 'Không tìm thấy khóa học' }, { status: 404 });
        }

        if (updatedStudentIds !== null) {
            const lessonObjectId = new Types.ObjectId(detailId);
            const currentLessonStudents = new Set();
            courseAfterUpdate.Student.forEach(s => {
                if (s.Learn.some(learnItem => learnItem.Lesson.equals(lessonObjectId))) {
                    currentLessonStudents.add(s.ID);
                }
            });

            const newStudentIdsSet = new Set(updatedStudentIds);
            const studentsToRemoveLearn = [...currentLessonStudents].filter(sId => !newStudentIdsSet.has(sId));
            const studentsToAddLearn = [...newStudentIdsSet].filter(sId => !currentLessonStudents.has(sId));

            if (studentsToRemoveLearn.length > 0) {
                await PostCourse.updateOne(
                    { _id: courseId },
                    { $pull: { "Student.$[studentElem].Learn": { Lesson: lessonObjectId } } },
                    { arrayFilters: [{ "studentElem.ID": { $in: studentsToRemoveLearn } }] }
                );
            }

            if (studentsToAddLearn.length > 0) {
                await PostCourse.updateOne(
                    { _id: courseId },
                    { $push: { "Student.$[studentElem].Learn": { Lesson: lessonObjectId } } },
                    { arrayFilters: [{ "studentElem.ID": { $in: studentsToAddLearn } }] }
                );
            }
        }
        reloadCourse(courseId);
        return NextResponse.json({ status: 2, mes: 'Cập nhật buổi học thành công', data: courseAfterUpdate }, { status: 200 });

    } catch (err) {
        console.error('[udetail] top-level error:', err);
        return NextResponse.json({ status: 1, mes: err.message || 'Server Error' }, { status: 500 });
    }
}