import { NextResponse } from 'next/server';
import { sendSmartScheduleReminders } from '@/services/zaloAutomation.service';
import authenticate from '@/utils/authenticate';

const ALLOWED_ROLES = ['admin', 'academic', 'hocvu'];

async function authorizeCronReminder(req) {
    const cronSecret = process.env.CRON_SECRET;
    if (cronSecret) {
        const authHeader = req.headers.get('authorization') || '';
        const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
        const { searchParams } = new URL(req.url);
        const querySecret = searchParams.get('secret') || '';

        if (bearerToken === cronSecret || querySecret === cronSecret) {
            return { authorized: true };
        }
    }

    let user;
    try {
        ({ user } = await authenticate(req));
    } catch {
        return {
            error: NextResponse.json({
                success: false,
                message: 'Unauthorized'
            }, { status: 401 })
        };
    }

    if (!user) {
        return {
            error: NextResponse.json({
                success: false,
                message: 'Unauthorized'
            }, { status: 401 })
        };
    }

    const roles = (Array.isArray(user.role) ? user.role : [user.role])
        .map(r => String(r || '').toLowerCase().trim());
    if (!roles.some(r => ALLOWED_ROLES.includes(r))) {
        return {
            error: NextResponse.json({
                success: false,
                message: 'Forbidden'
            }, { status: 403 })
        };
    }

    return { authorized: true };
}

/**
 * API Quét và gửi Nhắc lịch học thông minh (Smart Schedule Reminder)
 * - Tự động quét các buổi học diễn ra vào ngày mai
 * - Bỏ qua học sinh đã có phép (Checkin === 3)
 * - Bỏ qua nếu hôm nay đã gửi nhắc lịch buổi đó rồi
 * - Gửi tin nhắn Zalo kèm link xem chi tiết & báo nghỉ
 */
export async function GET(req) {
    try {
        const { error } = await authorizeCronReminder(req);
        if (error) return error;

        const { searchParams } = new URL(req.url);
        const targetDate = searchParams.get('date') || null;

        const result = await sendSmartScheduleReminders(targetDate);
        return NextResponse.json(result);
    } catch (error) {
        console.error('[CRON_REMINDER_GET_ERROR]', error);
        return NextResponse.json({
            success: false,
            message: error.message || 'Lỗi khi quét lịch nhắc học tự động'
        }, { status: 500 });
    }
}

export async function POST(req) {
    try {
        const { error } = await authorizeCronReminder(req);
        if (error) return error;

        const body = await req.json().catch(() => ({}));
        const targetDate = body.targetDate || null;

        const result = await sendSmartScheduleReminders(targetDate);
        return NextResponse.json(result);
    } catch (error) {
        console.error('[CRON_REMINDER_POST_ERROR]', error);
        return NextResponse.json({
            success: false,
            message: error.message || 'Lỗi khi quét lịch nhắc học tự động'
        }, { status: 500 });
    }
}
