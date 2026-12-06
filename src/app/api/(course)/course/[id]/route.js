import connectDB from '@/config/connectDB';
import PostCourse from '@/models/course';
import PostBook from '@/models/book';
import PostArea from '@/models/area';
import Postuser from '@/models/users';
import User from '@/models/users';
import PostStudent from '@/models/student';
import { NextResponse } from 'next/server';
import authenticate from '@/utils/authenticate';
import { reloadCourse, reloadStudent } from '@/data/actions/reload';
import { course_data } from '@/data/actions/get';

async function generateSummaryComment(comments) {
    if (!comments || comments.length === 0) {
        return "Học sinh đã hoàn thành khóa học. Cần theo dõi thêm để có nhận xét chi tiết.";
    }
    return comments.join(' ');
}

// Xác nhận hoàn thành khóa học
export async function PATCH(request, { params }) {
    const { id } = await params;
    if (!id) return NextResponse.json({ status: 1, mes: 'Thiếu ID của khóa học.' }, { status: 400 });

    try {
        let user, body;
        try {
            ({ user, body } = await authenticate(request));
        } catch (authErr) {
            return NextResponse.json({ status: 1, mes: authErr.message || 'Unauthorized' }, { status: 401 });
        }
        if (!body || Object.keys(body).length === 0) return NextResponse.json({ status: 1, mes: 'Không có dữ liệu để cập nhật.' }, { status: 400 });

        await connectDB();
        const course = await course_data(id);
        if (!course) return NextResponse.json({ status: 1, mes: 'Không tìm thấy khóa học.' }, { status: 404 });

        const isTeacherHR = String(course?.TeacherHR?._id || course?.TeacherHR) === String(user._id);
        const isAdmin = user.role?.includes('Admin');
        if (!isAdmin && !isTeacherHR) return NextResponse.json({ status: 1, mes: 'Bạn không có quyền thực hiện hành động này.' }, { status: 403 });

        const ALLOWED_UPDATE_FIELDS = ['Status', 'Type', 'Area', 'TeacherHR', 'Book', 'template', 'Version', 'isPublished', 'publishedAt', 'aiPortfolioDraft'];
        const safeUpdate = {};
        for (const field of ALLOWED_UPDATE_FIELDS) {
            if (body[field] !== undefined) {
                safeUpdate[field] = body[field];
            }
        }
        if (Object.keys(safeUpdate).length === 0) {
            return NextResponse.json({ status: 1, mes: 'Không có trường hợp lệ để cập nhật.' }, { status: 400 });
        }

        const updatedCourse = await PostCourse.findOneAndUpdate({ _id: id }, { $set: safeUpdate }, { new: true }).populate('Book', 'ID Name').lean();
        if (!updatedCourse) return NextResponse.json({ status: 1, mes: 'Cập nhật khóa học thất bại.' }, { status: 404 });

        if (body.Status === true) {
            const studentIDsInCourse = updatedCourse.Student.map(s => s.ID);
            const portfolioMap = new Map();
            if (Array.isArray(body.portfolioReviews)) {
                body.portfolioReviews.forEach(r => {
                    if (r.studentId) portfolioMap.set(String(r.studentId), r);
                    if (r.ID) portfolioMap.set(String(r.ID), r);
                });
            }

            if (studentIDsInCourse.length > 0) {
                const students = await PostStudent.find({ ID: { $in: studentIDsInCourse } }).select('_id ID Course Profile');
                const bulkOperations = [];

                for (const student of students) {
                    const plainProfile = student.Profile?.toObject ? student.Profile.toObject() : (student.Profile && typeof student.Profile === 'object' ? { ...student.Profile } : {});

                    const reviewData = portfolioMap.get(String(student._id)) || portfolioMap.get(String(student.ID));

                    let finalComment = reviewData?.comment;
                    if (!finalComment) {
                        const studentInCourseData = updatedCourse.Student.find(s => s.ID === student.ID);
                        const allComments = studentInCourseData?.Learn.flatMap(l => l.Cmt || []).filter(cmt => cmt && cmt.trim() !== '');
                        finalComment = await generateSummaryComment(allComments);
                    }

                    const coverImg = reviewData?.coverImg || '';
                    const projectImgs = [reviewData?.projectImg1, reviewData?.projectImg2].filter(Boolean);

                    const newPresentation = {
                        course: updatedCourse._id,
                        bookId: updatedCourse.Book?.ID || updatedCourse.Book?._id?.toString() || 'DEFAULT_BOOK',
                        bookName: updatedCourse.Book?.Name || 'Khóa học',
                        Comment: finalComment,
                        Video: reviewData?.video || '',
                        Img: coverImg
                    };

                    const currentPresentations = Array.isArray(plainProfile.Present) ? plainProfile.Present : [];
                    const otherPresentations = currentPresentations.filter(p => p.bookId !== (updatedCourse.Book?.ID || updatedCourse.Book?._id?.toString()));
                    const newPresentArray = [...otherPresentations, newPresentation];

                    // Tích hợp danh sách ảnh dự án vào ImgPJ của học sinh
                    const currentImgPJ = Array.isArray(plainProfile.ImgPJ) ? plainProfile.ImgPJ : [];
                    const allNewImgs = [coverImg, ...projectImgs].filter(Boolean);
                    const mergedImgPJ = Array.from(new Set([...currentImgPJ, ...allNewImgs]));

                    // Cập nhật điểm Radar kỹ năng (chỉ giữ 5 key chuẩn)
                    const STANDARD_SKILL_KEYS = [
                        "Tư duy Thuật toán & Logic",
                        "Kỹ năng Thao tác & Lắp ráp",
                        "Thuyết trình & Báo cáo",
                        "Tinh thần Đồng đội",
                        "Sáng tạo & Cải tiến",
                    ];
                    let existingSkills = {};
                    if (plainProfile.Skill) {
                        existingSkills = plainProfile.Skill instanceof Map
                            ? Object.fromEntries(plainProfile.Skill)
                            : (typeof plainProfile.Skill === 'object' ? { ...plainProfile.Skill } : {});
                    }
                    const incomingSkills = (reviewData?.skills && typeof reviewData.skills === 'object') ? reviewData.skills : {};
                    const mergedSkills = {};
                    for (const key of STANDARD_SKILL_KEYS) {
                        if (incomingSkills[key] !== undefined && incomingSkills[key] !== null && incomingSkills[key] !== '') {
                            mergedSkills[key] = incomingSkills[key];
                        } else if (existingSkills[key] !== undefined && existingSkills[key] !== null && existingSkills[key] !== '') {
                            mergedSkills[key] = existingSkills[key];
                        }
                    }

                    const newProfileObject = {
                        ...plainProfile,
                        Present: newPresentArray,
                        ImgPJ: mergedImgPJ,
                        Skill: mergedSkills
                    };
                    if (coverImg && (!plainProfile.ImgSkill || plainProfile.ImgSkill === '')) {
                        newProfileObject.ImgSkill = coverImg;
                    }

                    const hasOtherActiveCourses = student.Course.some(c => c.course.toString() !== updatedCourse._id.toString() && c.status === 0);
                    const newStatusForStudent = {
                        status: hasOtherActiveCourses ? 2 : 1, act: hasOtherActiveCourses ? 'học' : 'chờ',
                        date: new Date(), note: `Hoàn thành khóa học ${updatedCourse.ID}`
                    };

                    bulkOperations.push({
                        updateOne: {
                            filter: { _id: student._id },
                            update: {
                                $set: {
                                    'Course.$[c].status': 2,
                                    'Profile': newProfileObject
                                },
                                $push: { Status: newStatusForStudent }
                            },
                            arrayFilters: [{ 'c.course': updatedCourse._id }]
                        }
                    });
                }

                if (bulkOperations.length > 0) {
                    await PostStudent.bulkWrite(bulkOperations);
                    for (const student of students) {
                        await reloadStudent(student._id);
                    }
                }
            }
        }

        await reloadCourse(id);

        return NextResponse.json({ status: 2, mes: 'Cập nhật thành công.' }, { status: 200 });
    } catch (error) {
        console.error('[COURSE_UPDATE_ERROR]', error);
        return NextResponse.json({ status: 1, mes: error.message }, { status: 500 });
    }
}