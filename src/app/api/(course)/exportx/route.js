import { formatDate } from '@/function';
import ExcelJS from 'exceljs';
import authenticate from '@/utils/authenticate';

export const runtime = 'nodejs';

/* -------- helpers -------- */
function toAscii(str = '') {
    return str
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9_.-]+/g, '_');
}

function sanitizeCell(val) {
    if (val === null || val === undefined) return '';
    if (typeof val === 'string' && /^[=+\-@]/.test(val)) {
        return `'${val}`;
    }
    return val;
}

function sanitizeRow(row) {
    return row.map(sanitizeCell);
}

function jsonRes(obj, status = 200) {
    return new Response(JSON.stringify(obj), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
}

/* -------- POST /api/export-excel -------- */
export async function POST(request) {
    try {
        try {
            await authenticate(request);
        } catch (authErr) {
            return jsonRes({ status: 0, mes: authErr.message || 'Unauthorized' }, 401);
        }
        const body = await request.json();
        const { lessons = [], teacherHR, course = {}, student = {}, summaryStats = {}, date = [] } = body;

        if (!lessons.length)
            return jsonRes({ status: 0, mes: 'Thiếu lessons' }, 400);

        const wb = new ExcelJS.Workbook();
        const ws = wb.addWorksheet('Report');
        const studentName = student?.Name || '';
        const courseCode = course?.ID || '';
        let title = `Báo cáo học tập - ${studentName} - ${courseCode}`;
        ws.addRow(sanitizeRow(['Mã khóa học:', courseCode, 'Mã học sinh:', student?.ID || '', "", 'Lịch học', '', 'Lịch học bù', '', 'Trạng thái học bù']));
        ws.addRow(sanitizeRow(['Tên chương trình:', course?.Book?.Name || '', 'Tên học sinh:', studentName, '', 'Tổng buổi:', summaryStats?.official?.total ?? 0, 'Số chủ đề bù:', summaryStats?.makeupNeeded?.count ?? 0, 'Số buổi bù:', summaryStats?.makeupTaken?.total ?? 0]));
        ws.addRow(sanitizeRow(['Thời gian học', `${date?.[0] || ''} - ${date?.[1] || ''}`, 'Phụ huynh:', student?.ParentName || '', '', 'Đã học:', summaryStats?.official?.attended ?? 0, '', '', 'Đã học bù:', summaryStats?.makeupTaken?.attended ?? 0]));
        ws.addRow(sanitizeRow(['Giáo viên chủ nhiệm:', course?.TeacherHR?.name || teacherHR?.name || '', 'Liên Hệ', student?.Phone || '', '', 'Vắng có phép:', summaryStats?.official?.excused ?? 0, '', '', 'Vắng học bù:', summaryStats?.makeupTaken?.missed ?? 0]));
        ws.addRow(sanitizeRow(['Số điện thoại giáo viên chủ nhiệm', course?.TeacherHR?.phone || teacherHR?.phone || '', '', '', '', 'Vắng không phép:', summaryStats?.official?.unexcused ?? 0]));
        ws.addRow(['']);

        const header = [
            'Buổi học',
            'Tên bài học',
            'Tên giáo viên dạy',
            'Trạng thái lớp học',
            'Ngày học',
            'Giờ học',
            'Trạng thái điểm danh',
            'Nhận xét của giáo viên',
        ];
        ws.addRow(header);

        lessons.forEach((l, idx) => {
            ws.addRow(sanitizeRow([
                l?.Index ?? idx + 1,
                l?.Topic?.Name || '',
                l?.Teacher?.name || '',
                l?.Status || l?.Room?.name || '',
                l?.Day ? formatDate(new Date(l.Day)) : '',
                l?.Time || '',
                l?.Attendance || '',
                l?.Comments ?? '',
            ]));
        });

        /* 4. Auto-width đơn giản */
        ws.columns.forEach(col => {
            let max = 12;
            col.eachCell(c => { max = Math.max(max, String(c.value).length); });
            col.width = max + 2;
        });

        /* 5. Xuất buffer Excel */
        const uint8 = await wb.xlsx.writeBuffer();
        const buf = Buffer.from(uint8);

        const asciiName = `${toAscii(title)}.xlsx`;
        const utfName = encodeURIComponent(`${title}.xlsx`);

        return new Response(buf, {
            status: 200,
            headers: {
                'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                'Content-Disposition': `attachment; filename="${asciiName}"; filename*=UTF-8''${utfName}`,
            },
        });
    } catch (err) {
        console.error(err);
        return jsonRes({ status: 0, mes: `Lỗi: ${err.message}` }, 500);
    }
}
export async function PUT(request) {
    try {
        const body = await request.json();
        const { students, courseId, courseName } = body;

        if (!students || !students.length) {
            return jsonRes({ status: 0, mes: 'Thiếu danh sách học sinh (students)' }, 400);
        }

        const wb = new ExcelJS.Workbook();
        const ws = wb.addWorksheet('Danh sach hoc sinh');

        // Tạo tiêu đề cho file
        const title = `Danh_sach_hoc_sinh_khoa_${courseId}`;

        // Định nghĩa các cột
        ws.columns = [
            { header: 'STT', key: 'stt', width: 5 },
            { header: 'ID', key: 'id', width: 15 },
            { header: 'Name', key: 'name', width: 30 },
            { header: 'Mã khóa học', key: 'courseId', width: 20 },
            { header: 'Tên khóa học', key: 'courseName', width: 40 },
            { header: 'Trạng thái học phí', key: 'feeStatus', width: 25 },
        ];

        // Thêm dữ liệu học sinh
        students.forEach(student => {
            const safeStudent = {};
            for (const [k, v] of Object.entries(student || {})) {
                safeStudent[k] = sanitizeCell(v);
            }
            ws.addRow(safeStudent);
        });


        // Xuất buffer Excel
        const uint8 = await wb.xlsx.writeBuffer();
        const buf = Buffer.from(uint8);

        const asciiName = `${toAscii(title)}.xlsx`;
        const utfName = encodeURIComponent(`${title}.xlsx`);

        return new Response(buf, {
            status: 200,
            headers: {
                'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                'Content-Disposition': `attachment; filename="${asciiName}"; filename*=UTF-8''${utfName}`,
            },
        });
    } catch (err) {
        console.error(err);
        return jsonRes({ status: 0, mes: `Lỗi: ${err.message}` }, 500);
    }
}