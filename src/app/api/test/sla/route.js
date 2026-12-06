import { NextResponse } from 'next/server'
import connectDB from '@/config/connectDB'
import PostCourse from '@/models/course'
import PostBook from '@/models/book'
import PostArea from '@/models/area'
import PostUser from '@/models/users'
import mongoose from 'mongoose'
import authenticate from '@/utils/authenticate'

function formatHHMM(date) {
    const h = String(date.getHours()).padStart(2, '0')
    const m = String(date.getMinutes()).padStart(2, '0')
    return `${h}:${m}`
}

function relativeLessonSlot(minutesAgoEnded) {
    const now = new Date()
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0)
    const endDate = new Date(Math.max(todayStart.getTime() + 60 * 1000, now.getTime() - minutesAgoEnded * 60 * 1000))
    const startDate = new Date(Math.max(todayStart.getTime(), endDate.getTime() - 90 * 60 * 1000))
    return {
        day: startDate,
        time: `${formatHHMM(startDate)} - ${formatHHMM(endDate)}`
    }
}

async function authorizeAdmin(request) {
    let user
    try {
        ;({ user } = await authenticate(request))
    } catch {
        return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
    }
    const roles = (Array.isArray(user?.role) ? user.role : [user?.role])
        .map(r => String(r || '').toLowerCase().trim())
    if (!user || !roles.includes('admin')) {
        return { error: NextResponse.json({ error: 'Chỉ Admin mới có quyền thực thi Test SLA.' }, { status: 403 }) }
    }
    return { user }
}

export async function GET(request) {
    if (process.env.NODE_ENV === 'production') {
        return NextResponse.json({ error: 'Chức năng Test SLA bị vô hiệu hóa trên môi trường Production' }, { status: 403 });
    }
    try {
        const { error } = await authorizeAdmin(request)
        if (error) return error
        await connectDB()

        await PostCourse.deleteMany({ ID: /^SLA-TEST-/ })
        await PostBook.deleteMany({ ID: 'SLA-TEST-BOOK' })
        await PostArea.deleteMany({ name: 'SLA-TEST-AREA' })
        await PostUser.deleteMany({ email: /^sla-test-/ })

        const bookId = new mongoose.Types.ObjectId()
        const topicId1 = new mongoose.Types.ObjectId()
        const topicId2 = new mongoose.Types.ObjectId()
        const topicId3 = new mongoose.Types.ObjectId()

        await PostBook.create({
            _id: bookId,
            ID: 'SLA-TEST-BOOK',
            Name: 'SLA Test Book',
            Type: 'SLA Test',
            Price: 0,
            Image: '',
            Topics: [
                { _id: topicId1, Name: 'SLA Topic 1', Period: 2, Slide: '' },
                { _id: topicId2, Name: 'SLA Topic 2', Period: 2, Slide: '' },
                { _id: topicId3, Name: 'SLA Topic 3', Period: 2, Slide: '' },
            ]
        })

        const areaId = new mongoose.Types.ObjectId()
        const roomId = new mongoose.Types.ObjectId()

        await PostArea.create({
            _id: areaId,
            name: 'SLA-TEST-AREA',
            rooms: [{ _id: roomId, name: 'SLA Room' }],
            color: '#ff0000',
        })

        const teacherId = new mongoose.Types.ObjectId()
        await PostUser.create({
            _id: teacherId,
            name: 'SLA Test Teacher',
            email: 'sla-test-teacher@test.com',
            uid: '$2a$10$dummy',
            role: ['Teacher'],
            status: true,
        })

        const courseIds = []
        const detailIds = []

        // Lesson 1: Warning — missing attendance only, ended ~45 min ago
        const slot1 = relativeLessonSlot(45)
        const d1Id = new mongoose.Types.ObjectId()
        detailIds.push(d1Id)
        await PostCourse.create({
            ID: 'SLA-TEST-001',
            Name: 'SLA Test Course 1 — Warning',
            Book: bookId,
            Area: areaId,
            Type: 'SLA Test',
            Detail: [{
                _id: d1Id,
                Topic: topicId1,
                Day: slot1.day,
                Room: roomId,
                Time: slot1.time,
                Teacher: teacherId,
                Note: 'Có nhật ký',
                DetailImage: [{ id: 'sla-img-1', type: 'image', create: new Date() }],
                Type: 'SLA Test',
            }],
            Student: [],   // No students → no checkin → missing attendance
            TeacherHR: teacherId,
        })
        courseIds.push('SLA-TEST-001')

        // Lesson 2: Violation — missing journal + resource, ended ~150 min ago
        const slot2 = relativeLessonSlot(150)
        const d2Id = new mongoose.Types.ObjectId()
        detailIds.push(d2Id)
        await PostCourse.create({
            ID: 'SLA-TEST-002',
            Name: 'SLA Test Course 2 — Violation (no journal, no resource)',
            Book: bookId,
            Area: areaId,
            Type: 'SLA Test',
            Detail: [{
                _id: d2Id,
                Topic: topicId2,
                Day: slot2.day,
                Room: roomId,
                Time: slot2.time,
                Teacher: teacherId,
                Note: '',    // empty → no journal
                // no DetailImage → no resource
                Type: 'SLA Test',
            }],
            Student: [
                { ID: 'SLA-STU-001', Learn: [{ Checkin: 1, Cmt: ['ok'], Lesson: d2Id }] },
                { ID: 'SLA-STU-002', Learn: [{ Checkin: 1, Cmt: ['ok'], Lesson: d2Id }] },
            ],
            TeacherHR: teacherId,
        })
        courseIds.push('SLA-TEST-002')

        // Lesson 3: Violation — missing all three, ended ~180 min ago
        const slot3 = relativeLessonSlot(180)
        const d3Id = new mongoose.Types.ObjectId()
        detailIds.push(d3Id)
        await PostCourse.create({
            ID: 'SLA-TEST-003',
            Name: 'SLA Test Course 3 — Violation (all missing)',
            Book: bookId,
            Area: areaId,
            Type: 'SLA Test',
            Detail: [{
                _id: d3Id,
                Topic: topicId3,
                Day: slot3.day,
                Room: roomId,
                Time: slot3.time,
                Teacher: teacherId,
                // no Note → no journal
                // no DetailImage → no resource
                Type: 'SLA Test',
            }],
            Student: [],   // No students → no checkin
            TeacherHR: teacherId,
        })
        courseIds.push('SLA-TEST-003')

        return NextResponse.json({
            success: true,
            message: `Created ${courseIds.length} SLA test courses`,
            courses: courseIds,
            book: 'SLA-TEST-BOOK',
            area: 'SLA-TEST-AREA',
            teacher: 'sla-test-teacher@test.com',
        })
    } catch (err) {
        console.error('SLA test seed error:', err)
        return NextResponse.json({ error: err.message }, { status: 500 })
    }
}

export async function DELETE(request) {
    if (process.env.NODE_ENV === 'production') {
        return NextResponse.json({ error: 'Endpoint test SLA bị vô hiệu hóa trên môi trường Production' }, { status: 403 });
    }
    try {
        const { error } = await authorizeAdmin(request)
        if (error) return error
        await connectDB()
        const r1 = await PostCourse.deleteMany({ ID: /^SLA-TEST-/ })
        const r2 = await PostBook.deleteMany({ ID: 'SLA-TEST-BOOK' })
        const r3 = await PostArea.deleteMany({ name: 'SLA-TEST-AREA' })
        const r4 = await PostUser.deleteMany({ email: /^sla-test-/ })
        return NextResponse.json({
            success: true,
            message: `Cleaned up: ${r1.deletedCount} courses, ${r2.deletedCount} books, ${r3.deletedCount} areas, ${r4.deletedCount} users`,
        })
    } catch (err) {
        console.error('SLA test cleanup error:', err)
        return NextResponse.json({ error: err.message }, { status: 500 })
    }
}
