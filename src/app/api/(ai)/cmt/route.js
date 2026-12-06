import { GoogleGenerativeAI } from '@google/generative-ai'
import authenticate from '@/utils/authenticate';
import jsonRes from '@/utils/response';
import student from '@/models/student';
import { senMesByPhone } from '@/function/drive/appscript';

async function generateSummaryComment(comments) {
    if (!comments || comments.length === 0) {
        return "Học sinh đã hoàn thành khóa học. Cần theo dõi thêm để có nhận xét chi tiết.";
    }
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
        console.warn("GEMINI_API_KEY chưa được cấu hình. Sử dụng nhận xét mặc định.");
        return "Học sinh đã hoàn thành khóa học đầy đủ các buổi.";
    }

    try {
        const genAI = new GoogleGenerativeAI(apiKey);
        const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });

        const prompt = `
            Với vai trò là giáo viên nhận xét học sinh. Dựa trên danh sách các nhận xét rời rạc sau đây về một học sinh trong suốt khóa học, hãy viết một đoạn văn tổng kết dài (khoảng 70 chữ) về thái độ và kết quả học tập của học sinh này. Chỉ trả về đoạn văn, không thêm bất kỳ lời dẫn nào.
            DỮ LIỆU NHẬN XÉT:
            - ${comments.join('\n- ')}
        `;

        const result = await model.generateContent(prompt);
        return result.response.text().trim();
    } catch (error) {
        console.log(error);

        console.error("Lỗi khi gọi Gemini AI:", error);
        return "Học sinh đã hoàn thành các buổi học với sự tham gia tích cực.";
    }
}

export async function POST(request) {
    try {
        const { body } = await authenticate(request);
        const summary = await generateSummaryComment(body?.comments);
        return jsonRes(200, { status: true, data: summary });
    } catch (error) {
        return jsonRes(401, { status: false, mes: error.message || 'Unauthorized', message: error.message || 'Unauthorized' });
    }
}

export async function PATCH(request) {
    try {
        const { body } = await authenticate(request);
        const { _id, cmt } = body || {};
        if (!_id || !cmt) {
            return jsonRes(400, { status: false, mes: "Thiếu thông tin cần thiết", message: "Thiếu thông tin cần thiết" });
        }
        const studentone = await student.findOne({ _id });
        if (!studentone) {
            return jsonRes(404, { status: false, mes: "Không tìm thấy học sinh", message: "Không tìm thấy học sinh" });
        }
        if (studentone.Uid) {
            await senMesByPhone({ message: cmt, uid: studentone.Uid });
        } else {
            if (!studentone.Phone) {
                return jsonRes(404, { status: false, mes: "Học sinh không có số điện thoại", message: "Học sinh không có số điện thoại" });
            }
            const sen = await senMesByPhone({ message: cmt, phone: studentone.Phone });
            if (sen?.data) {
                await student.findByIdAndUpdate(_id, { $set: { Uid: sen.data } });
            }
        }
        return jsonRes(200, { status: true, mes: "Cập nhật thành công", message: "Cập nhật thành công" });
    } catch (error) {
        return jsonRes(401, { status: false, mes: error.message || 'Unauthorized', message: error.message || 'Unauthorized' });
    }
}