# Cẩm Nang Demo Localhost Hoàn Chỉnh (A–Z) — Sys-Air

Tài liệu hướng dẫn trình diễn trọn vẹn 3 luồng nghiệp vụ trọng tâm của hệ thống **Sys-Air** trên môi trường `http://localhost:3000`:
1. **Luồng 1:** Khóa học mới → Học viên & Trích xuất Sinh trắc học 128D → AI Tự động gắn nhãn ảnh → Phân tách Trang Phụ huynh (Parent Isolation) → Xuất **e-Portfolio Pro**.
2. **Luồng 2:** Động cơ Giám sát **SLA** & Cảnh báo tự động đóng (`WARNING` / `VIOLATION` → `RESOLVED`).
3. **Luồng 3:** Kiến trúc **Học bù 2 lớp** (Dual-Layer Architecture — Lớp 1 Chuyên cần gốc bất biến + Lớp 2 Tiến trình học bù FSM).

---

## Phần 0 — Checklist Chuẩn Bị Trước Giờ Demo (5 Phút)

Thực hiện nhanh 5 kiểm tra sau trước khi bắt đầu trình diễn:

1. **Cơ sở dữ liệu MongoDB Local:**
   - Đảm bảo dịch vụ MongoDB đang chạy (`25 collections` khả dụng; cơ sở dữ liệu hiện đã có sẵn 8 học viên và 8/8 học viên đều có vector `faceDescriptor` 128 chiều).
2. **Biến môi trường (`.env`):**
   - Đã kiểm chứng đủ **8/8 khóa bắt buộc** và **31 PASS / 0 FAIL** qua script kiểm toán [audit_3_flows.mjs](file:///c:/Users/Cuong/Desktop/Project_code/135/sys-air_v1/.agents/skills/sysair-deep-flow-audit/scripts/audit_3_flows.mjs):
     - `MONGODB_URI`, `JWT_SECRET`, `GEMINI_API_KEY`, `GOOGLE_PROJECT_ID`, `GOOGLE_CLIENT_EMAIL`, `GOOGLE_PRIVATE_KEY`, `GOOGLE_DRIVE_STUDENT_AVT_FOLDER_ID`, `ZALO_BOT_TOKEN`.
   - Bộ 6 file trọng số AI nhận diện khuôn mặt nằm đầy đủ tại `public/models/face-recognition/` (`ssdMobilenetv1`, `faceLandmark68Net`, `faceRecognitionNet`).
3. **Khởi chạy máy chủ phát triển:**
   ```bash
   npm run dev
   ```
   Mở trình duyệt tại `http://localhost:3000`.
4. **Tài khoản mẫu:**
   - **Admin / Học vụ:** `admin@test.com` / mật khẩu `123456` (nếu dùng dữ liệu seed, hoặc đăng nhập bằng tài khoản Admin sẵn có).
   - **Giáo viên:** `gvtest@test.com` / mật khẩu `123456` (hoặc tài khoản GV sẵn có — quyền GVCN `TeacherHR` đã được vá chuẩn để thêm học viên & kết thúc khóa).
5. **Bộ ảnh thử nghiệm chuẩn (RẤT QUAN TRỌNG):**
   Chuẩn bị sẵn một thư mục gồm **6 ảnh định dạng `.jpg` hoặc `.png`**:
   - `avt-be-A.jpg`: Ảnh chân dung rõ mặt, nhìn thẳng của **Bé A**.
   - `avt-be-B.jpg`: Ảnh chân dung rõ mặt, nhìn thẳng của **Bé B**.
   - `buoi-hoc-1-be-A.jpg`: Ảnh trong lớp chỉ có **Bé A**.
   - `buoi-hoc-2-be-B.jpg`: Ảnh trong lớp chỉ có **Bé B**.
   - `buoi-hoc-3-chung-AB.jpg`: Ảnh chụp chung có cả **Bé A và Bé B**.
   - `buoi-hoc-4-nhieu.jpg`: Ảnh nhiễu (chụp mô hình robot, bàn học, hoặc học sinh quay lưng không thấy mặt).

> **CẢNH BÁO QUAN TRỌNG VỀ ĐỊNH DẠNG ẢNH:**
> **TUYỆT ĐỐI KHÔNG dùng ảnh `.webp` (đặc biệt file `< 400KB`) hoặc `.heic`!**
> Hàm giải mã `bufferToTensor()` trong [faceBiometrics.js](file:///c:/Users/Cuong/Desktop/Project_code/135/sys-air_v1/src/function/ai/faceBiometrics.js) chỉ hỗ trợ giải mã **JPEG** (`jpeg-js`) và **PNG** (`0x89504E47`), trong khi bộ nén client ([imageCompressor.js](file:///c:/Users/Cuong/Desktop/Project_code/135/sys-air_v1/src/utils/imageCompressor.js)) bỏ qua nén với file `<= 400KB`. Nếu tải lên ảnh `.webp` `< 400KB`, học viên sẽ lưu `faceDescriptor: []` (không nhận diện được) và ảnh buổi học sẽ bị đánh dấu `isRejected: true`.

---

## Phần 1 — Demo Trọn Vẹn 1 Khóa Học Mới, AI Biometric Tagging, Trang Phụ Huynh & e-Portfolio Pro

### Bước 1.1: Tạo khóa học mới (`/course`)
1. Đăng nhập tài khoản **Admin**, truy cập `http://localhost:3000/course`.
2. Bấm **Tạo khóa học mới**, điền đầy đủ thông tin:
   - **Giáo trình (Program/Topic)**, **Cơ sở (Area)**, **Giáo viên chủ nhiệm (GVCN)**, **Lịch học** (ngày bắt đầu, ca học có giờ kết thúc rõ ràng như `18:00 - 19:30` hoặc `18h00 - 19h30`).
3. Bấm **Lưu**.
   - *Điểm nhấn kỹ thuật:* Ngay khi tạo khóa học, backend ([course/route.js](file:///c:/Users/Cuong/Desktop/Project_code/135/sys-air_v1/src/app/api/(course)/course/route.js)) tự động khởi tạo cây thư mục trên **Google Drive** tương ứng cho khóa học và từng buổi học (`Detail[i].Image`).

### Bước 1.2: Thêm 2 học viên mới & Tự động trích xuất `faceDescriptor` 128D (`/student/list`)
1. Truy cập `http://localhost:3000/student/list`, bấm **Thêm học viên**.
2. Tạo **Bé A**:
   - Tải ảnh chân dung `avt-be-A.jpg` (**JPEG/PNG rõ mặt**).
   - Nhập **SĐT Phụ huynh A** (ví dụ: `0901111111`) — dùng để đăng nhập trang Phụ huynh ở Bước 1.4.
   - Bấm **Lưu**.
3. Lặp lại để tạo **Bé B**:
   - Tải ảnh chân dung `avt-be-B.jpg` (**JPEG/PNG rõ mặt**).
   - Nhập **SĐT Phụ huynh B** khác hoàn toàn (ví dụ: `0902222222`).
   - Bấm **Lưu**.
   - *Điểm nhấn kỹ thuật:* Ngay khi lưu học viên qua `POST /api/student` ([student/route.js](file:///c:/Users/Cuong/Desktop/Project_code/135/sys-air_v1/src/app/api/(student)/student/route.js)), hệ thống kiểm tra trùng SĐT trước khi tải ảnh lên Drive, sau đó chạy `extractFaceDescriptorFromBuffer()` trực tiếp trên buffer ảnh để trích xuất vector khuôn mặt **128 chiều** và lưu vào `PostStudent.faceDescriptor` (không cần chạy batch thủ công).
4. Mở chi tiết khóa học vừa tạo ở Bước 1.1 → **Ghi danh cả Bé A và Bé B** vào lớp.

### Bước 1.3: Demo AI Tự Động Gắn Nhãn Ảnh (Dual-Gate Biometric Tagging)
1. Từ chi tiết khóa học (hoặc lịch dạy), mở chi tiết **Buổi 1** tại đường dẫn `/calendar/[id]`.
2. Mở mục **Thư viện ảnh buổi học** → bấm **"+ Thêm file"**.
3. Tải lên lần lượt (hoặc cùng lúc) **4 ảnh chuẩn JPEG/PNG**:
   - `buoi-hoc-1-be-A.jpg` (chỉ có Bé A)
   - `buoi-hoc-2-be-B.jpg` (chỉ có Bé B)
   - `buoi-hoc-3-chung-AB.jpg` (chụp chung Bé A + Bé B)
   - `buoi-hoc-4-nhieu.jpg` (ảnh robot / quay lưng không thấy mặt)
4. *Giải thích trực tiếp cho người xem cơ chế **Cổng kiểm soát kép (Dual Gate)** chạy ngay trên RAM (`rawBuffer`) trong [updateimage/route.js](file:///c:/Users/Cuong/Desktop/Project_code/135/sys-air_v1/src/app/api/(course)/updateimage/route.js) → [mediaScanner.js](file:///c:/Users/Cuong/Desktop/Project_code/135/sys-air_v1/src/function/ai/mediaScanner.js) → [faceBiometrics.js](file:///c:/Users/Cuong/Desktop/Project_code/135/sys-air_v1/src/function/ai/faceBiometrics.js):*
   - **Cổng 1 — Quality Gate (Kiểm soát chất lượng):** Quét khuôn mặt bằng `ssdMobilenetv1`. Ảnh không có khuôn mặt hoặc quay lưng (`buoi-hoc-4-nhieu.jpg`) bị đánh dấu `isRejected: true`, loại bỏ khỏi dòng thời gian phụ huynh.
   - **Cổng 2 — Identity Gate (Kiểm soát danh tính, ngưỡng khoảng cách Euclidean `d <= 0.40`):** So khớp vector 128D của từng khuôn mặt trong ảnh với `faceDescriptor` của các học viên trong lớp → tự động điền `taggedStudentIds`, gán `isGeneral: false`, `aiScanned: true`.

### Bước 1.4: Demo Phân Phối Đúng Trang Phụ Huynh (Parent Isolation)
1. Mở **2 cửa sổ trình duyệt ẩn danh** (Incognito / Private) đặt cạnh nhau (split-screen) để trình diễn trực quan:
   - **Cửa sổ 1 (Phụ huynh A):** Truy cập `http://localhost:3000/parent/login` → đăng nhập bằng SĐT Phụ huynh A (`0901111111`).
   - **Cửa sổ 2 (Phụ huynh B):** Truy cập `http://localhost:3000/parent/login` → đăng nhập bằng SĐT Phụ huynh B (`0902222222`).
2. Hệ thống tự động ưu tiên hiển thị khóa học đang học (`Status === false`). Mở chi tiết **Buổi 1** ở cả 2 cửa sổ.
3. **Kết quả kiểm chứng Parent Isolation** (được bảo vệ đồng bộ tại [parent/session/[id]/route.js](file:///c:/Users/Cuong/Desktop/Project_code/135/sys-air_v1/src/app/api/parent/session/[id]/route.js), [parent/overview/route.js](file:///c:/Users/Cuong/Desktop/Project_code/135/sys-air_v1/src/app/api/parent/overview/route.js) và [parent/timeline/route.js](file:///c:/Users/Cuong/Desktop/Project_code/135/sys-air_v1/src/app/api/parent/timeline/route.js)):
   - **Trang Phụ huynh A:** Chỉ hiển thị `buoi-hoc-1-be-A.jpg` + `buoi-hoc-3-chung-AB.jpg`. **Không** thấy ảnh riêng của Bé B.
   - **Trang Phụ huynh B:** Chỉ hiển thị `buoi-hoc-2-be-B.jpg` + `buoi-hoc-3-chung-AB.jpg`. **Không** thấy ảnh riêng của Bé A.
   - **Ảnh nhiễu (`buoi-hoc-4-nhieu.jpg`):** Bị ẩn hoàn toàn ở cả 2 trang.
   - *(Tùy chọn demo bảo mật):* Copy URL buổi học của khóa khác dán vào trình duyệt Phụ huynh A → API trả về `403 Forbidden` (chặn truy cập chéo khóa học).

### Bước 1.5: Demo Xuất e-Portfolio Pro (Smart Co-pilot & In PDF)
1. Quay lại trang **Chi tiết khóa học** (tài khoản Admin/GV), nhập nhận xét buổi học cho Bé A và Bé B (nếu chưa có).
2. Mở **Bảng Duyệt Nhanh Portfolio Lớp Học (`ReviewSheetModal` — Smart Co-pilot)** ([reviewSheet/index.js](file:///c:/Users/Cuong/Desktop/Project_code/135/sys-air_v1/src/app/course/[...id]/ui/reviewSheet/index.js)):
   - Hệ thống gọi `/api/curate-portfolio` (đã ưu tiên ảnh `taggedStudentIds`, gắn `fileId` chuẩn cho Gemini AI, lọc bỏ video và ảnh `isRejected`) để tổng hợp nhận xét AI, điểm đánh giá theo **biểu đồ Radar 5 trục** (`skills`) và đề xuất bộ ảnh nổi bật riêng cho từng bé.
   - Có thể chỉnh sửa nhanh lời nhận xét hoặc chọn lại ảnh nổi bật trực tiếp trên bảng duyệt.
3. Bấm **Xác nhận & Xuất bản** / **Xuất bản & Hiện mã QR**.
4. Kiểm chứng 2 đầu ra chia sẻ & lưu trữ:
   - **Trang chia sẻ công khai (QR Code / Link):** Mở `/share/portfolio/[courseId]/[studentId]` để xem e-Portfolio tương tác với biểu đồ Radar 5 trục và bộ ảnh của riêng bé.
   - **Trang in ấn / Xuất PDF:** Mở `/e-portfolio/[studentId]` → bấm nút **In / Lưu PDF** (`PrintButton`) để xuất file PDF hoàn chỉnh.

---

## Phần 2 — Demo Động Cơ SLA & Học Bù 2 Lớp

### Bước 2.1: Demo Động Cơ SLA Nhanh (Chạy Chuẩn Mọi Khung Giờ Trong Ngày)
1. **Tạo dữ liệu buổi học quá hạn SLA (hoạt động chuẩn cả sáng, chiều lẫn tối):**
   - Mở tab mới (đang đăng nhập **Admin**) truy cập:
     `http://localhost:3000/api/test/sla`
   - Endpoint [test/sla/route.js](file:///c:/Users/Cuong/Desktop/Project_code/135/sys-air_v1/src/app/api/test/sla/route.js) tự động tính giờ kết thúc buổi học **tương đối theo `Date.now()`**:
     - **Buổi 1:** Kết thúc cách hiện tại **~45 phút** → hiển thị đúng cấp vàng **`WARNING`**.
     - **Buổi 2:** Kết thúc cách hiện tại **~150 phút** → hiển thị cấp đỏ **`VIOLATION`**.
     - **Buổi 3:** Kết thúc cách hiện tại **~180 phút** → hiển thị cấp đỏ **`VIOLATION`**.
2. **Kích hoạt động cơ kiểm tra SLA:**
   - Mở DevTools Console (F12) trên trang đang đăng nhập Admin và chạy:
     ```js
     fetch('/api/notifications/check-engine', { method: 'POST' }).then(r => r.json()).then(console.log);
     ```
   - Động cơ [notificationEngine.js](file:///c:/Users/Cuong/Desktop/Project_code/135/sys-air_v1/src/function/notificationEngine.js) quét thực tế `Checkin !== 0` (điểm danh), `Journal` (nhật ký) và `DetailImage`/`Videos` (tư liệu) so với mốc `T0 = getLessonEndTime(Day, Time)`.
3. **Xem bảng điều khiển cảnh báo SLA:**
   - Truy cập `http://localhost:3000/academic/sla`.
   - Trình diễn danh sách cảnh báo phân cấp **`WARNING`** (màu vàng) và **`VIOLATION`** (màu đỏ — đồng bộ theo `item.level === 'VIOLATION'`) kèm số buổi chính xác (1-based `lesson_number`).
4. **Cấu hình ngưỡng SLA động (có hiệu lực ngay lập tức):**
   - Truy cập `http://localhost:3000/setting` → chuyển sang tab **SLA**.
   - Thay đổi thử ngưỡng nhắc nhở (ví dụ 30 → 20 phút) hoặc ngưỡng vi phạm (120 → 90 phút) → bấm **Lưu**. Cache cấu hình SLA trong `notificationEngine.js` được tự động làm mới ngay khi lưu (`invalidateNotificationSettingsCache()`), sau đó tải lại `/academic/sla` để chứng minh hệ thống đổi màu & phân cấp theo ngưỡng mới ngay lập tức.
5. **Chứng minh tự động đóng cảnh báo (`RESOLVED`):**
   - Dùng tài khoản Giáo viên (hoặc Admin) vào buổi học đang bị cảnh báo → hoàn tất đủ 3 hạng mục: **Điểm danh học viên** + **Viết nhật ký buổi học** + **Tải ít nhất 1 ảnh JPEG/PNG**.
   - Chạy lại `POST /api/notifications/check-engine` và tải lại `/academic/sla` → buổi học biến mất khỏi danh sách vi phạm, cảnh báo tự động chuyển trạng thái **`RESOLVED`**.
6. **Dọn dữ liệu test sau khi demo:**
   ```js
   fetch('/api/test/sla', { method: 'DELETE' }).then(r => r.json()).then(console.log);
   ```

### Bước 2.2: Demo Học Bù 2 Lớp (Dual-Layer Architecture & FSM Đầy Đủ)

Trang quản lý học bù [academic/makeup/page.js](file:///c:/Users/Cuong/Desktop/Project_code/135/sys-air_v1/src/app/academic/makeup/page.js) đã được tích hợp đầy đủ luật máy trạng thái từ `@/lib/makeupFsm`:
- **Cả 2 luồng điểm danh vắng đều hoạt động đầy đủ trên UI:**
  - **Vắng không phép (`Checkin = 2`)** → tự sinh bản ghi **`MAKEUP_REQUIRED`** (có đầy đủ bộ lọc & nút **"Xếp lịch"**, **"Hủy"**).
  - **Vắng có phép (`Checkin = 3`)** hoặc **Phụ huynh gửi đơn xin nghỉ trên `/parent`** → tự sinh bản ghi **`MAKEUP_PENDING`** (có đầy đủ nút **"Xếp lịch"**, **"Hủy"**).

1. **Kích hoạt vắng mặt (Lớp 1) & Tự sinh bản ghi học bù (Lớp 2):**
   - Điểm danh **Bé A** là **Vắng không phép (`Checkin = 2`)** hoặc **Vắng có phép (`Checkin = 3`)** ở Buổi 1 (hoặc để Phụ huynh A bấm gửi đơn xin nghỉ phép trên `/parent`).
   - Kiểm chứng **Lớp 1 (Chuyên cần gốc):** Trong bảng điểm danh buổi gốc, Bé A mang giá trị `Checkin = 2` hoặc `3`.
   - Mở `http://localhost:3000/academic/makeup` → kiểm chứng **Lớp 2 (Tiến trình học bù):** Hệ thống tự động sinh bản ghi ở trạng thái **`MAKEUP_REQUIRED`** (nếu `Checkin = 2`) hoặc **`MAKEUP_PENDING`** (nếu `Checkin = 3`).
2. **Vận hành Máy trạng thái (FSM) trên Lớp 2:**
   - Tại dòng bản ghi của Bé A trên `/academic/makeup`, bấm nút **"Xếp lịch"** → trạng thái chuyển sang **`MAKEUP_SCHEDULED`**.
   - Lúc này giao diện hiển thị đầy đủ 2 nhánh kết quả: **"Xác nhận học"** (`MAKEUP_COMPLETED`) và **"Vắng buổi bù"** (`MAKEUP_ABSENT`):
     - *(Tùy chọn demo xếp lại lịch):* Thử bấm **"Vắng buổi bù"** → chuyển sang `MAKEUP_ABSENT`, nút **"Xếp lịch"** tự động hiện lại để xếp lịch bù lần mới!
     - Bấm **"Xác nhận học"** → chuyển sang trạng thái kết thúc **`MAKEUP_COMPLETED`** (nút **Xóa** tự động ẩn vì đã vào trạng thái kết thúc `isTerminalStatus`).
3. **Chứng minh Lớp 1 Bất Biến (Layer 1 Immutability):**
   - Quay lại màn hình điểm danh **Buổi 1 gốc** và báo cáo chuyên cần:
     - **Lớp 1** vẫn giữ nguyên sự thật lịch sử là **Vắng buổi chính (`Checkin = 2` hoặc `3`)**.
     - **Lớp 2** ghi nhận đã hoàn thành bù kiến thức (`MAKEUP_COMPLETED`).
   - **Thử nghiệm khóa bảo vệ Backend:** Thử bấm chấm lại Bé A ở Buổi 1 sang **Có mặt (`Checkin = 1`)** và bấm lưu → backend tại [checkin/route.js](file:///c:/Users/Cuong/Desktop/Project_code/135/sys-air_v1/src/app/api/(course)/checkin/route.js) sẽ chặn ghi đè `Checkin` gốc vì buổi học bù đã vào trạng thái khóa (`MAKEUP_SCHEDULED` / `MAKEUP_COMPLETED`), bảo toàn 100% tính bất biến của dữ liệu chuyên cần!

---

## Phần 3 — Lưu Ý Tránh Sự Cố Lúc Demo (Troubleshooting Cheat Sheet)

| # | Tình huống dễ gặp lúc Demo | Nguyên nhân kỹ thuật | Cách xử lý / Né tránh an toàn |
|---|---|---|---|
| 1 | Tải ảnh chân dung hoặc ảnh lớp lên nhưng AI không nhận diện / bị ẩn hoàn toàn | Ảnh có định dạng **`.webp`** (`< 400KB`) hoặc `.heic`; `bufferToTensor` chỉ giải mã JPEG/PNG. | Luôn chuyển đổi toàn bộ ảnh demo sang **`.jpg` hoặc `.png`** trước giờ trình diễn. |
| 2 | Tải lên Video mới nhưng video chưa hiện ngay bên trang Phụ huynh | Video mới upload giữ `aiScanned: false` để chờ Google Drive xử lý xong thumbnail trước khi webhook/scanner quét, tránh bị loại oan ở 0ms. | Tập trung demo AI Biometrics tức thời bằng **4 ảnh tĩnh JPEG/PNG**; video nên upload trước hoặc kích hoạt quét sau khi Drive tạo xong thumbnail. |
| 3 | Kiểm tra `/academic/sla` nhưng chưa thấy bản ghi mới sau khi tạo `/api/test/sla` | Động cơ SLA chỉ ghi nhận thông báo khi chạy `check-engine` hoặc tải trực tiếp `sla-alerts`. | Chạy `fetch('/api/notifications/check-engine', { method: 'POST' })` trong Console rồi tải lại `/academic/sla`. |
| 4 | Muốn demo Phụ huynh gửi lại đơn xin nghỉ sau khi Học vụ đã hủy lịch bù | Hệ thống đã hỗ trợ tạo bản ghi `MAKEUP_PENDING` mới khi bản ghi cũ là `MAKEUP_CANCELLED` (giữ bản ghi hủy làm audit trail). | Đảm bảo bản ghi học bù cũ đã chuyển sang `MAKEUP_CANCELLED` trước khi Phụ huynh bấm gửi lại đơn trên `/parent`. |
