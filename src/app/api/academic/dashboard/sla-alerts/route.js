import { NextResponse } from 'next/server'
import connectDB from '@/config/connectDB'
import PostCourse from '@/models/course'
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
            { $unwind: { path: '$Detail', includeArrayIndex: 'detailIndex' } },
            { $match: { 'Detail.Day': { $gte: start, $lt: end } } },
            {
                $lookup: {
                    from: 'books',
                    localField: 'Book',
                    foreignField: '_id',
                    as: 'bk'
                }
            },
            { $set: { bk: { $arrayElemAt: ['$bk', 0] } } },
            {
                $set: {
                    topic: {
                        $arrayElemAt: [
                            {
                                $filter: {
                                    input: '$bk.Topics',
                                    as: 'tp',
                                    cond: { $eq: ['$$tp._id', '$Detail.Topic'] }
                                }
                            },
                            0
                        ]
                    }
                }
            },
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
                $lookup: {
                    from: 'areas',
                    localField: 'Area',
                    foreignField: '_id',
                    as: 'ar'
                }
            },
            { $set: { ar: { $arrayElemAt: ['$ar', 0] } } },
            {
                $addFields: {
                    hasCheckin: {
                        $gt: [
                            {
                                $size: {
                                    $filter: {
                                        input: '$Student',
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
                            0
                        ]
                    },
                    hasJournal: {
                        $ne: [
                            { $trim: { input: { $ifNull: ['$Detail.Note', ''] } } },
                            ''
                        ]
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
                    courseId: '$ID',
                    courseName: '$Name',
                    lessonId: '$Detail._id',
                    lessonNumber: { $add: ['$detailIndex', 1] },
                    lessonDay: '$Detail.Day',
                    lessonTime: '$Detail.Time',
                    topicName: '$topic.Name',
                    teacherName: '$teacher.name',
                    hasCheckin: 1,
                    hasJournal: 1,
                    hasResource: 1,
                    lessonType: '$Detail.Type'
                }
            }
        ])

        const results = await agg
        const items = results
            .map(r => {
                const endedAt = getLessonEndTime(r.lessonDay, r.lessonTime)
                if (!endedAt || endedAt >= now) return null

                const missing = []
                if (!r.hasCheckin) missing.push('attendance')
                if (!r.hasJournal) missing.push('journal')
                if (!r.hasResource) missing.push('resource')

                const lateMs = now - endedAt
                const lateMinutes = Math.round(lateMs / 60000)
                const level = lateMinutes >= incidentMinutes ? 'VIOLATION' : 'WARNING'

                return {
                    class_name: r.courseName || r.courseId,
                    lesson_number: r.lessonNumber,
                    topic_name: r.topicName,
                    teacher_name: r.teacherName || 'N/A',
                    ended_at: endedAt.toISOString(),
                    missing_items: missing,
                    late_minutes: lateMinutes,
                    level
                }
            })
            .filter(item => item && item.missing_items.length > 0 && item.late_minutes >= reminderMinutes)
            .sort((a, b) => b.late_minutes - a.late_minutes)

        return NextResponse.json({ items })
    } catch (err) {
        console.error('SLA alerts error:', err)
        return NextResponse.json({ error: err.message }, { status: 500 })
    }
}
