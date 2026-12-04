# Deploy backend + frontend

## 1. Backend (Apps Script) — bắt buộc làm trước

1. Mở Google Sheet của gia đình → **Extensions → Apps Script**.
2. Mở file `Code.gs` trong project, xoá hết và dán nội dung `apps-script/Code.gs`.
3. Bấm **Save**, chọn hàm `setupSchema` và bấm **Run** một lần (cấp quyền nếu Google hỏi).
   - Hàm này chỉ thêm tab/cột còn thiếu, không xoá dữ liệu cũ hoặc tạo tài khoản mặc định.
   - Kiểm tra tab `members`: thêm/giữ tài khoản thật với `id`, `login`, `name`, `role`; để trống `password` cho tài khoản cần đặt lại. Người dùng dùng **Quên mật khẩu** để tạo mật khẩu riêng.
   - Các mật khẩu mặc định từng được công khai đã bị chặn. Mọi tài khoản còn dùng mật khẩu đó phải đặt lại qua email sau khi cập nhật backend.
4. **Deploy → Manage deployments → chọn bản đang dùng → biểu tượng bút → Version: New version → Deploy**.
   - Bản đang dùng có ID `AKfycbw97FA0jfkM_v-vCNth7IbU09H7mp6opPyfIkIibLnAd5h5pB0zh1C4FXXWNRcCw7F0ig` (URL trong `assets/api.js`).
   - Nếu tạo URL mới, phải cập nhật `API_URL` trong `assets/api.js` rồi build lại.
5. Kiểm tra nhanh sau khi deploy: đăng nhập app, mở tab **Tài sản** và **Con**.

Các tab mới sẽ được tạo tự động: `assets`, `assetTrades`, `children`, `allowances`, `childRequests`, `contributions`, `appState`.
Các cột mới trong `incomes`/`expenses`: `assetId`, `childId`, `childRequestId`.

## 2. Frontend (GitHub Pages)

Sau khi backend đã deploy và chạy được:

```powershell
git checkout main
git merge feat/assets-children-market
git push origin main
```

GitHub Pages sẽ tự build lại. Service worker và asset versions được quản lý trong `sw.js`, `index.html` và `reset-password.html` để lần mở sau lấy bản mới.

## 3. Kiểm thử

Ghi chú: bộ test backend chạy trên Node với Google Apps Script giả lập được mô tả trong lịch sử dự án (58 kiểm tra), nhưng bộ test không có trong checkout hiện tại. Trước khi phát hành, cần chạy `node --check` trên JavaScript build và rà soát cú pháp Apps Script.

Các kiểm tra từng được mô tả:
- đăng nhập bố mẹ/con, chặn con xem dữ liệu gia đình;
- mua tài sản ngoài sổ / từ quỹ, duyệt 2 người, gấp chờ xác nhận, hoàn tác, chặn xoá;
- hạn mức FEFO, vượt hạn mức, mua trừ hạn mức, hoàn tiền trả đúng bucket;
- đóng góp, duyệt gấp, khoá/mở tài khoản con, đổi mật khẩu con;
- market/watchlist.

## 4. Giới hạn đã biết

- `market` hiện là dữ liệu tham khảo lưu trong `appState`, cập nhật thủ công bằng nút Làm mới; chưa nối nguồn vàng/lãi suất thật.
- Google Sheets giới hạn 10 triệu ô/file. Toàn bộ danh sách hiện đọc theo bảng; với dữ liệu rất lớn cần chuyển sang BigQuery/Postgres và phân trang theo tháng.
- Apps Script không tự deploy được nếu máy chưa đăng nhập Google; vì vậy bước 1 phải làm trong trình duyệt đã đăng nhập.
