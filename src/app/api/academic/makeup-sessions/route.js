import { NextResponse } from 'next/server'
import connectDB from '@/config/connectDB'
import MakeupSession from '@/models/makeupSession'
import PostCourse from '@/models/course'
import PostStudent from '@/models/student'
import authenticate from '@/utils/authenticate'
import { checkScheduleConflict } from '@/utils/scheduleConflict'
import { isValidInitialStatus } from '@/lib/makeupFsm'
import mongoose from 'mongoose'

/**
 * Tự động chuyển các yêu cầu học bù quá 30 ngày kể từ ngày vắng gốc sang MAKEUP_EXPIRED
 * Trạng thái nguồn theo Bảng 2: MAKEUP_REQUIRED, MAKEUP_PENDING, MAKEUP_SCHEDULED, MAKEUP_ABSENT
 */
export async function expireOverdueMakeupSessions() {
    await connectDB()
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
    const eligibleStatuses = ['MAKEUP_REQUIRED', 'MAKEUP_PENDING', 'MAKEUP_SCHEDULED', 'MAKEUP_ABSENT']

    const overdueSessions = await MakeupSession.find({
        makeupStatus: { $in: eligibleStatuses },
        originalDate: { $lt: thirtyDaysAgo }
    }).lean()

    if (!overdueSessions || overdueSessions.length === 0) return 0

    const overdueIds = overdueSessions.map(s => s._id)
    const expiryNote = 'Tự động chuyển quá hạn sau 30 ngày từ ngày vắng gốc'

    await MakeupSession.updateMany(
        {
            _id: { $in: overdueIds },
            makeupStatus: { $in: eligibleStatuses }
        },
        [
            {
                $set: {
                    makeupStatus: 'MAKEUP_EXPIRED',
                    note: {
                        $cond: [
                            {
                                $gt: [
                                    { $strLenCP: { $trim: { input: { $ifNull: ['$note', ''] } } } },
                                    0
                                ]
                            },
                            { $concat: ['$note', ' | ', expiryNote] },
                            expiryNote
                        ]
                    }
                }
            }
        ]
    )

    for (const session of overdueSessions) {
        if (session.course && session.lesson && session.studentId) {
            await PostCourse.updateOne(
                {
                    _id: session.course,
                    'Student.ID': session.studentId,
                    'Student.Learn.Lesson': session.lesson
                },
                {
                    $set: {
                        'Student.$[stu].Learn.$[les].makeupStatus': 'MAKEUP_EXPIRED'
                    }
                },
                {
                    arrayFilters: [
                        { 'stu.ID': session.studentId },
                        { 'les.Lesson': session.lesson }
                    ]
                }
            )
        }
    }

    return overdueSessions.length
}

const ALLOWED_MAKEUP_ROLES = ['admin', 'academic', 'hocvu', 'teacher']

async function authorizeMakeupRequest(req) {
    let auth
    try {
        auth = await authenticate(req)
    } catch {
        return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
    }
    const roles = (Array.isArray(auth?.user?.role) ? auth.user.role : [auth?.user?.role])
        .map(r => String(r || '').toLowerCase().trim())
    if (!roles.some(r => ALLOWED_MAKEUP_ROLES.includes(r))) {
        return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
    }
    return { auth }
}

export async function GET(req) {
    try {
        const { error } = await authorizeMakeupRequest(req)
        if (error) return error

        const { searchParams } = new URL(req.url)
        const status = searchParams.get('status')
        const courseId = searchParams.get('courseId')
        const studentId = searchParams.get('studentId')

        await connectDB()

        // Tự động chuyển quá hạn các yêu cầu học bù quá 30 ngày
        await expireOverdueMakeupSessions()

        const filter = {}
        if (status) filter.makeupStatus = status
        if (courseId) filter.course = new mongoose.Types.ObjectId(courseId)
        if (studentId) filter.studentId = studentId

        const sessions = await MakeupSession.find(filter)
            .populate('course', 'ID Name')
            .populate('makeupTeacher', 'name')
            .populate('createdBy', 'name')
            .populate('updatedBy', 'name')
            .sort({ createdAt: -1 })
            .lean()

        const studentIds = [...new Set(sessions.map(s => s.studentId))]
        const students = studentIds.length > 0
            ? await PostStudent.find({ ID: { $in: studentIds } }, 'ID Name _id').lean()
            : []
        const studentMap = new Map(students.map(s => [s.ID, s]))

        const items = sessions.map(s => ({
            ...s,
            studentName: studentMap.get(s.studentId)?.Name || 'N/A',
        }))

        return NextResponse.json({ items })
    } catch (err) {
        console.error('Makeup sessions list error:', err)
        return NextResponse.json({ error: err.message }, { status: 500 })
    }
}

export async function POST(req) {
    try {
        const { auth, error } = await authorizeMakeupRequest(req)
        if (error) return error

        const body = await req.json()
        const { courseId, lessonId, studentId, ...rest } = body

        if (!courseId || !lessonId || !studentId) {
            return NextResponse.json({ error: 'Thiếu courseId, lessonId hoặc studentId' }, { status: 400 })
        }

        const targetStatus = rest.makeupStatus || 'MAKEUP_PENDING'
        if (!isValidInitialStatus(targetStatus)) {
            return NextResponse.json({
                error: `Trạng thái khởi tạo không hợp lệ: ${targetStatus}. Chỉ cho phép MAKEUP_REQUIRED hoặc MAKEUP_PENDING.`
            }, { status: 400 })
        }

        await connectDB()

        // Default originalDate from lesson.Day (fallback new Date()) so 30-day auto-expiry works
        let resolvedOriginalDate = rest.originalDate
        if (!resolvedOriginalDate) {
            const courseDoc = await PostCourse.findById(courseId).select('Detail._id Detail.Day').lean()
            const lessonDoc = (courseDoc?.Detail || []).find(d => String(d._id) === String(lessonId))
            resolvedOriginalDate = lessonDoc?.Day || new Date()
        }

        // Check conflict if scheduling room/teacher/date/time
        if (rest.makeupDate && rest.makeupTime && (rest.makeupRoom || rest.makeupTeacher)) {
            const conflict = await checkScheduleConflict({
                date: rest.makeupDate,
                timeStr: rest.makeupTime,
                roomId: rest.makeupRoom,
                teacherId: rest.makeupTeacher,
                excludeCourseId: courseId,
                excludeLessonId: lessonId
            })
            if (conflict.hasConflict) {
                return NextResponse.json({ error: conflict.message }, { status: 409 })
            }
        }

        const session = await MakeupSession.create({
            course: new mongoose.Types.ObjectId(courseId),
            lesson: new mongoose.Types.ObjectId(lessonId),
            studentId,
            makeupLesson: rest.makeupLesson,
            makeupTeacher: rest.makeupTeacher,
            makeupRoom: rest.makeupRoom,
            roomAlert: rest.roomAlert || false,
            originalDate: resolvedOriginalDate,
            absenceReason: rest.absenceReason || '',
            makeupDate: rest.makeupDate,
            makeupTime: rest.makeupTime,
            contentToMakeup: rest.contentToMakeup || '',
            note: rest.note || '',
            createdBy: auth.user._id,
            makeupStatus: targetStatus
        })

        await PostCourse.updateOne(
            { _id: new mongoose.Types.ObjectId(courseId), 'Student.ID': studentId, 'Student.Learn.Lesson': new mongoose.Types.ObjectId(lessonId) },
            { $set: { 'Student.$[stu].Learn.$[les].makeupStatus': session.makeupStatus } },
            { arrayFilters: [{ 'stu.ID': studentId }, { 'les.Lesson': new mongoose.Types.ObjectId(lessonId) }] }
        )

        return NextResponse.json({ session }, { status: 201 })
    } catch (err) {
        console.error('Create makeup session error:', err)
        return NextResponse.json({ error: err.message }, { status: 500 })
    }
}
