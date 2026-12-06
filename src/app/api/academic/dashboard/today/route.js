import { NextResponse } from 'next/server'
import connectDB from '@/config/connectDB'
import PostCourse from '@/models/course'
import TrialCourse from '@/models/coursetry'
import NotificationSetting from '@/models/notificationSetting'
import authenticate from '@/utils/authenticate'
import { getLessonEndTime } from '@/function/notificationEngine'

function getTodayRange() {
    const now = new Date()
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    return { start, end, now }
}

export async function GET(req) {
    try {
        let user
        try {
            ;({ user } = await authenticate(req))
        } catch {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        }

        const roles = (Array.isArray(user?.role) ? user.role : [user?.role])
            .map(r => String(r || '').toLowerCase().trim())
        const allowedRoles = ['admin', 'academic', 'hocvu', 'teacher']
        if (!roles.some(r => allowedRoles.includes(r))) {
            return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
        }

        await connectDB()
        const { start, end, now } = getTodayRange()

        const settingDocs = await NotificationSetting.find({
            key: { $in: ['sla_reminder_minutes', 'sla_incident_minutes'] }
        }).lean()
        const settingMap = {}
        settingDocs.forEach(s => { settingMap[s.key] = Number(s.value) })
        const reminderMinutes = Number.isFinite(settingMap.sla_reminder_minutes) ? settingMap.sla_reminder_minutes : 30
        const incidentMinutes = Number.isFinite(settingMap.sla_incident_minutes) ? settingMap.sla_incident_minutes : 120

        const agg = PostCourse.aggregate([
            { $match: { 'Detail.Day': { $gte: start, $lt: end } } },
            { $unwind: '$Detail' },
            { $match: { 'Detail.Day': { $gte: start, $lt: end } } },
            {
                $lookup: {
                    from: 'users',
                    localField: 'Detail.Teacher',
                    foreignField: '_id',
                    as: 'teacher'
                }
            },
            { $set: { teacher: { $arrayElemAt: ['$teacher', 0] } } },
            {
                $addFields: {
                    lessonStart: '$Detail.Day',
                    lessonEnd: {
                        $dateAdd: {
                            startDate: '$Detail.Day',
                            unit: 'minute',
                            amount: 90
                        }
                    },
                    studentCount: { $size: { $ifNull: ['$Student', []] } },
                    checkedStudents: {
                        $size: {
                            $filter: {
                                input: { $ifNull: ['$Student', []] },
                                as: 'st',
                                cond: {
                                    $gt: [
                                        {
                                            $size: {
                                                $filter: {
                                                    input: { $ifNull: ['$$st.Learn', []] },
                                                    as: 'lr',
                                                    cond: {
                                                        $and: [
                                                            { $eq: ['$$lr.Lesson', '$Detail._id'] },
                                                            { $ne: [{ $ifNull: ['$$lr.Checkin', 0] }, 0] }
                                                        ]
                                                    }
                                                }
                                            }
                                        },
                                        0
                                    ]
                                }
                            }
                        }
                    },
                    hasResource: {
                        $or: [
                            { $gt: [{ $size: { $ifNull: ['$Detail.DetailImage', []] } }, 0] },
                            { $gt: [{ $size: { $ifNull: ['$Detail.Videos', []] } }, 0] }
                        ]
                    }
                }
            },
            {
                $project: {
                    _id: 1,
                    ID: 1,
                    Name: 1,
                    lessonId: '$Detail._id',
                    lessonDay: '$Detail.Day',
                    lessonTime: '$Detail.Time',
                    lessonType: '$Detail.Type',
                    lessonNote: '$Detail.Note',
                    teacherName: '$teacher.name',
                    teacherId: '$Detail.Teacher',
                    totalStudents: '$studentCount',
                    checkedStudents: 1,
                    hasResource: 1,
                    isTrial: { $literal: false }
                }
            }
        ])

        const trialAgg = TrialCourse.aggregate([
            { $unwind: '$sessions' },
            { $match: { 'sessions.day': { $gte: start, $lt: end } } },
            {
                $lookup: {
                    from: 'users',
                    localField: 'sessions.teacher',
                    foreignField: '_id',
                    as: 'teacher'
                }
            },
            { $set: { teacher: { $arrayElemAt: ['$teacher', 0] } } },
            {
                $project: {
                    _id: 1,
                    ID: '$name',
                    Name: '$name',
                    lessonId: '$sessions._id',
                    lessonDay: '$sessions.day',
                    lessonTime: '$sessions.time',
                    lessonType: { $literal: null },
                    lessonNote: { $literal: null },
                    teacherName: '$teacher.name',
                    teacherId: '$sessions.teacher',
                    totalStudents: { $size: { $ifNull: ['$sessions.students', []] } },
                    checkedStudents: {
                        $size: {
                            $filter: {
                                input: { $ifNull: ['$sessions.students', []] },
                                as: 'st',
                                cond: { $eq: ['$$st.checkin', true] }
                            }
                        }
                    },
                    hasResource: { $literal: true },
                    isTrial: { $literal: true }
                }
            }
        ])

        const [official, trial] = await Promise.all([agg, trialAgg])
        const sessions = [...official, ...trial]

        let total = sessions.length
        let scheduled = 0, inProgress = 0, ended = 0
        let waitingReport = 0, completed = 0
        let slaWarning = 0, slaViolation = 0

        for (const s of sessions) {
            const endTime = getLessonEndTime(s.lessonDay, s.lessonTime)
                || new Date(new Date(s.lessonDay).getTime() + 90 * 60 * 1000)
            const startTime = new Date(endTime.getTime() - 90 * 60 * 1000)

            if (now < startTime) scheduled++
            else if (now >= startTime && now <= endTime) inProgress++
            else {
                ended++
                const hasCheckin = s.checkedStudents > 0
                if (s.isTrial) {
                    if (hasCheckin) completed++
                    else waitingReport++
                } else {
                    const hasJournal = Boolean(s.lessonNote && String(s.lessonNote).trim())
                    const hasResource = Boolean(s.hasResource)
                    const isComplete = hasCheckin && hasJournal && hasResource
                    if (isComplete) {
                        completed++
                    } else {
                        waitingReport++
                        const lateMinutes = Math.round((now - endTime) / 60000)
                        if (lateMinutes >= incidentMinutes) slaViolation++
                        else if (lateMinutes >= reminderMinutes) slaWarning++
                    }
                }
            }
        }

        return NextResponse.json({
            date: start.toISOString().split('T')[0],
            total_sessions: total,
            scheduled_sessions: scheduled,
            in_progress_sessions: inProgress,
            ended_sessions: ended,
            waiting_report_sessions: waitingReport,
            completed_sessions: completed,
            sla_warning_sessions: slaWarning,
            sla_violation_sessions: slaViolation,
            open_incidents: 0,
            sessions
        })
    } catch (err) {
        console.error('Academic dashboard today error:', err)
        return NextResponse.json({ error: err.message }, { status: 500 })
    }
}
