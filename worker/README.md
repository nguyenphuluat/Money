# Sổ Chi Tiêu — Cloudflare Worker + Durable Object

Backend mới thay Google Apps Script. `src/backend.js` là bản sao logic nghiệp vụ
từ `apps-script/Code.gs` v18 (bản đang chạy thật), chỉ thay tầng lưu trữ và tầng HTTP.
Từ đây file này là nguồn duy nhất — bản Apps Script cũ giữ nguyên để dự phòng.

- **Dữ liệu**: 1 Durable Object tên `family`, SQLite bên trong Cloudflare. Không cần Firebase, không cần thẻ.
- **Realtime**: WebSocket `/ws`; ai ghi dữ liệu thì mọi máy đang mở nhận thông báo ngay.
- **Giới hạn miễn phí** (mỗi ngày): 100.000 request, 5 triệu dòng đọc, 100.000 dòng ghi, 5 GB.
  Vượt hạn mức thì Cloudflare báo lỗi, **không phát sinh hoá đơn**.
- **Sao lưu**: `node tools/backup.mjs <url> <setup-key>` tải toàn bộ dữ liệu ra JSON.

## Chạy thử ở máy

```bash
npm install
npx wrangler dev
```

Mở http://127.0.0.1:8787/ để kiểm tra, hoặc chạy bộ test:

```bash
node test/e2e.mjs
```

## Deploy

```bash
npx wrangler login      # mở trình duyệt, bấm Allow 1 lần
npx wrangler deploy
```

Sau khi deploy, đặt secret (không nằm trong code):

```bash
npx wrangler secret put SETUP_KEY       # khoá dùng cho import/backup
npx wrangler secret put TOKEN_SECRET    # lấy từ Apps Script → Project Settings → Script Properties
```

- `TOKEN_SECRET` phải trùng với bản Apps Script cũ thì mật khẩu hiện có mới đăng nhập được.
- Quên `TOKEN_SECRET`: bỏ qua, nhưng mọi người phải dùng “Quên mật khẩu” để đặt lại.

### Gửi email đặt lại mật khẩu

Không bắt buộc. Thêm 1 trong 2 (tuỳ chọn):

```bash
npx wrangler secret put RESEND_API_KEY   # + biến MAIL_FROM
npx wrangler secret put BREVO_API_KEY    # + biến MAIL_FROM
```

`MAIL_FROM` dạng `Sổ Chi Tiêu <email-da-xac-minh>`. Không cấu hình thì nút
“Quên mật khẩu” vẫn trả lời bình thường nhưng không gửi thư.

## Nạp dữ liệu từ Google Sheet

1. Google Sheet → **File → Download → Microsoft Excel (.xlsx)**.
2. Chạy:

```bash
node tools/import-xlsx.mjs duong-dan.xlsx https://<worker>.workers.dev <setup-key>
```

Lệnh này **thay toàn bộ** dữ liệu trên Worker bằng nội dung file. Sheet cũ không bị đụng tới.

## Cấu trúc

| File | Việc |
| --- | --- |
| `src/backend.js` | Logic nghiệp vụ (nguồn chính) |
| `src/family.js` | Durable Object: SQLite, tài khoản, cache, mail, WebSocket |
| `src/index.js` | Worker entry, CORS, định tuyến |
| `src/crypto.js` | SHA-256/HMAC/base64url đồng bộ |
| `tools/` | Import Excel, sao lưu JSON |
| `test/e2e.mjs` | 31 kiểm tra end-to-end trên wrangler dev |

## Hiệu năng & hạn mức (đo ở máy, dữ liệu giả lập gấp ~20 lần thật)

Cấu trúc lưu trữ và đồng bộ được thiết kế để tốn ít hạn mức nhất có thể:

- **Mỗi tab = 1 dòng JSON trong SQLite.** Ghi 1 khoản = ghi 1 dòng, không nhân bản.
  Trường rỗng bị loại bỏ ngay khi lưu (`cleanRow`) nên dữ liệu lưu cũng gọn.
- **Đồng bộ delta theo tab:** client nhớ "rev" của từng tab (mảng số ngắn). Tab nào
  không đổi, server không gửi lại; không có gì đổi thì trả đúng 1 dòng
  `notModified` (~94 byte). Client giữ nguyên dữ liệu cũ cho các khoá vắng mặt.
- **Trường rỗng không gửi qua mạng:** payload `list` được cắt mọi trường `''/null`
  (giảm ~36% dung lượng JSON, ~7% dung lượng gzip). `false` và `0` giữ nguyên.
- **Nén gzip tự động** bởi Cloudflare/workerd theo `accept-encoding` — không nén tay
  (nén tay sẽ bị nén 2 lần khi qua Worker + Durable Object).
- **Bảo trì định kỳ tối đa 1 lần/5 phút** mỗi lần DO thức dậy (hạn mức định kỳ chỉ
  đổi theo ngày). Lỗi trong 1 câu lệnh thì bỏ toàn bộ thay đổi trong RAM, đọc lại từ SQLite.
- **Realtime là chính, không poll thường trực:** khi WebSocket đang kết nối,
  client không gửi request `version` nào (timer 60 giây chỉ so khớp trong máy).
  Poll chỉ chạy khi WebSocket rớt; khi nối lại, server báo `ready` kèm version
  mới nhất và client tự tải delta bù phần bị lỡ.

Số liệu đo trên `wrangler dev` với 800 chi tiêu / 60 tài sản / 400 giao dịch:

| Thao tác | Thời gian (p50) | Byte logic | Byte thật trên dây (gzip) |
| --- | --- | --- | --- |
| `list` lần đầu (toàn bộ) | ~41 ms | ~700 KB | ~52 KB |
| `list` không có gì đổi | ~15 ms | 94 B | ~97 B |
| `list` sau 1 khoản thu mới | ~26 ms | ~37 KB (chỉ `incomes`) | ~3,2 KB |
| `version` (poll) | ~9-15 ms | 21 B | ~41 B |
| Cold-start: DO thức dậy + `list` full | ~70-110 ms | — | 18 lượt đọc dòng |

Dữ liệu thật (~34 chi tiêu, 45 tài sản) nhỏ hơn khoảng 8-10 lần nên các con số
thực tế thấp hơn nữa. Ước tính hạn mức/ngày khi dùng bình thường: vài chục
request, xa giới hạn miễn phí 100.000 request/ngày.

Đo lại bất cứ lúc nào:

```bash
node test/gen-data.mjs 800 data/big.json 60 400   # sinh dữ liệu lớn
node test/measure.mjs data/big.json               # p50/p95 + số byte
node test/wire.mjs                                # byte thật trên dây (gzip)
node test/cold.mjs                                # cold-start + thống kê DO (/__stats)
```

## Quy mô lớn & cache từng phần payload

Để server không dựng lại toàn bộ payload mỗi lần đồng bộ, backend cache từng
phần (members, incomes, expenses, loans, ...) kèm "chữ ký" rev của tab nguồn.
Tab nào không đổi thì dùng lại phần đã dựng; tab nào đổi mới dựng lại đúng phần
đó. Trường rỗng được cắt ngay lúc dựng phần nên các lần dùng lại không phải
quét lại. Tầng Worker cũng cắt (slice delta) trước khi quét cắt trường rỗng,
nên chỉ quét đúng phần gửi đi.

Đo với dữ liệu giả lập lớn (10.000 chi tiêu, 2.500 thu nhập, 450 tài sản,
4.000 giao dịch tài sản, 2.000 yêu cầu của con; payload list ~7,5 MB):

| Thao tác | Trước cache | Sau cache | Ghi chú |
| --- | --- | --- | --- |
| list FULL | ~322 ms | ~226 ms | byte giống hệt (7.512.312 B) |
| delta sau 1 chi tiêu mới | ~224 ms | ~94 ms | chỉ gửi `expenses` (3,58 MB) |
| delta sau 1 thu nhập mới | ~131 ms | ~25 ms | chỉ gửi `incomes` (461 KB) |
| list không đổi | ~12 ms | ~15 ms | 105 B, không dựng payload |

Lần dựng đầu tiên sau khi một tab thay đổi vẫn tốn như cũ (phải dựng phần đó)
— cache giúp các lần đồng bộ lặp lại và các máy khác. Ở quy mô này, CPU/request
sẽ là giới hạn thật trên gói miễn phí nếu dữ liệu thật tăng tới mức này; dữ liệu
hiện tại nhỏ hơn khoảng 300 lần.

Đo lại:

```bash
node test/gen-data.mjs 10000 data/huge.json 450 4000 10
node test/bigmeasure.mjs data/huge.json
```

## Đợt audit & tối ưu triệt để (2026-12-08)

- **Bỏ tab Thị trường hoàn toàn**: giao diện, điều hướng, API client, backend
  (dữ liệu thị trường, watchlist, làm mới) và CSS. Vào thẳng `#market` sẽ rơi về
  Tổng quan. Tab `appState` giữ trong schema cho tương thích dữ liệu cũ (không
  còn ai đọc) — chi phí vận hành bằng 0.
- **Lưu trữ từng dòng**: mỗi bản ghi là 1 dòng SQLite `rows(tab, seq, json)`.
  Ghi 1 khoản = ghi 1 dòng nhỏ trong 1 transaction (trước đây chép lại toàn bộ
  tab). Đổi lại, DO thức dậy đọc mỗi tab một lần theo số dòng — vẫn thừa xa
  hạn mức đọc 5 triệu dòng/ngày ở quy mô thật.
- **Hạn mức định kỳ bằng Durable Object alarm** (00:05 giờ Việt Nam hằng ngày),
  kiểm tra khi đọc vẫn là lưới dự phòng (cổng 5 phút).
- **WebSocket**: token đi qua subprotocol (không còn trên URL/log), heartbeat
  ping/pong 30 giây với `setWebSocketAutoResponse` khi DO hibernation, tự nối
  lại và tải delta bù khi phát hiện kết nối chết ngầm.
- **Nhiều tab**: chỉ một tab giữ WebSocket (leader), tab khác nhận thông báo
  qua BroadcastChannel; leader chết thì tab khác lên thay trong ~12 giây.
- **Mở lại app không tải toàn bộ**: snapshot dữ liệu lưu ở IndexedDB theo từng
  tài khoản + syncInfo bền ở localStorage; server đối chiếu rev và chỉ gửi
  phần đổi (đo thực tế: 90 byte cho lần mở lại không có gì đổi).
- **Bảo mật/phụ trợ**: CORS theo allowlist (GitHub Pages + localhost, ghi đè
  bằng biến `ALLOWED_ORIGINS` nếu cần), `/__stats` bắt buộc setup key,
  observability đặt `head_sampling_rate: 0.25` + `redact_query_string: true`,
  lỗi ghi dữ liệu trả JSON thay vì trang lỗi 500 của nền tảng.
- **Build**: `build.ps1` tự sinh version và ghi đồng bộ vào `index.html` +
  `sw.js` — không còn sửa tay chuỗi version.
- **Thứ tự deploy quan trọng**: đặt `TOKEN_SECRET` (và `SETUP_KEY`) bằng
  `wrangler secret put` **trước** lần đăng nhập đầu tiên trên Worker mới.
  Nếu để code tự sinh secret, mật khẩu tạo bằng secret khác sẽ không đăng
  nhập được (code có log cảnh báo khi tự sinh).

## Đợt sửa lỗi & tối ưu thứ 3 (2026-12-08)

### Lỗi đã sửa (có kiểm thử tái hiện)

- **Delta không bao giờ làm mới khi revs server thấp hơn client** (dựng lại DB,
  khôi phục backup): đổi so sánh `>` thành `!==` và dọn revs rác.
  Kiểm thử: `worker/test/audit2.mjs` (gửi revs cao hơn server vẫn nhận đủ dữ liệu).
- **Import Excel làm hạn mức bị coi là hết hạn**: cột ngày được chuẩn hoá về
  `yyyy-MM-dd` (giờ Bangkok) ngay trong `tools/import-xlsx.mjs`; backend cũng
  đọc ngày qua `dayValue()` nên miễn nhiễm mọi định dạng.
  Kiểm thử: `worker/test/allow-matrix.mjs`, `worker/test/date-check.mjs`.
- **Trang đặt lại mật khẩu trỏ backend cũ**: `build.ps1` giờ tự lấy `API_URL`
  từ `assets/api.js` ghi vào `reset-password.html` và bump version cho cả trang này.
- **Hai tab cùng thành leader WebSocket**: thêm tie-break theo id; follower
  không mở kết nối, tab thua tự đóng socket và nhường.
- **Alarm dùng cache cũ / bỏ sót dọn dẹp**: alarm reset cache, xoá token hết hạn,
  thử lại email (tối đa 20 lần) rồi dọn.
- **Import nhận tên tab rác** (`constructor`, …): chỉ nhận tab có thật trong schema.
- **So sánh chữ ký token** dùng so sánh hằng thời gian.
- **Cache bộ nhớ dùng lại sau khi rollback**: rollback giờ xoá cả cache từng phần
  và chỉ mục id.

### Tối ưu thêm

- **Chỉ mục `id → dòng`** dùng chung qua các request, cập nhật tại chỗ khi
  thêm/sửa/xoá — tìm theo id là O(1), không quét bảng.
- **Không copy dòng hai lần** khi dựng `nfAll` (dùng mảng thô nội bộ rồi mới tạo object).
- **Cache chuỗi JSON list đầy đủ** theo (người dùng, version, revs) cho payload
  ≤ 2 MB — nhiều máy mở cùng lúc không phải stringify lại.
- **Client**: ghi IndexedDB gộp 1,2 giây (không giật khi dữ liệu lớn), flush khi
  ẩn trang/đóng tab.
- **Hạ tầng**: CORS chỉ đúng domain GitHub Pages (mở rộng bằng `ALLOWED_ORIGINS`),
  giữ `Vary: accept-encoding, origin`, thêm CSP cho `index.html`, chuyển `xlsx`
  sang devDependencies.

### Ngưỡng hiệu năng cần biết

Gói Workers miễn phí giới hạn **10 ms CPU/request**. Đo JSON thuần:

| Dữ liệu | Dung lượng | stringify | parse |
| --- | --- | --- | --- |
| Thật (~34 chi tiêu, 45 tài sản) | ~100 KB | 0,33 ms | 0,45 ms |
| 10.000 khoản (stress) | ~7 MB | 23,6 ms | 24,7 ms |

Vì vậy kiến trúc hiện tại an toàn tới khoảng **~2.000 khoản**. Vượt ngưỡng đó
cần phân trang/stream payload — không phải tối ưu vặt. Dữ liệu thật hiện nhỏ hơn
ngưỡng ~60 lần.

### Bộ kiểm thử

```bash
node test/e2e.mjs            # 34 kiểm tra HTTP + WebSocket
node test/audit2.mjs         # 23 kiểm tra bảo mật/CORS/đồng thời/delta
node test/allow-matrix.mjs   # hạn mức với ngày chuẩn & ISO
node test/date-check.mjs     # import Excel có ô ngày thật
node test/crypto-vectors.mjs # SHA/HMAC/base64url so với Node
node test/bigmeasure.mjs data/huge.json   # hiệu năng 10.000 khoản
```

## Phân trang dữ liệu (ổn định ở mọi quy mô)

Mọi tab có thể lớn đều được trả theo trang, để mỗi request có chi phí CPU và
dung lượng bị chặn trần — không phụ thuộc tổng số khoản:

- **`PAGE_SIZE = 250`** dòng/tab/request. Các tab phân trang: `expenses`,
  `incomes`, `assetTrades`, `childRequests`, `contributions`, `loanPayments`,
  `assets`, `allowances`. Tab nhỏ (thành viên, con, ngân sách, thẻ, vay) trả đủ.
- `list` trả **trang đầu** của mỗi tab + `pages: {tab: tổng số dòng}` +
  `pageSize`. Client gọi `pageList` (`{tab, offset}`) để lấy tiếp cho tới đủ.
- **Client chỉ áp dụng khi đã tải đủ** (`api.fetchAllPages`), rồi mới render và
  ghi IndexedDB. Nhờ vậy mọi phép tính tiền (số dư, báo cáo, ngân sách, hạn mức)
  vẫn chạy trên đúng toàn bộ dữ liệu như trước — phân trang không đổi ngữ nghĩa.
- Delta vẫn theo tab: tab đổi thì response kèm trang đầu + `pages`; client tải nốt
  phần còn lại. Nếu dữ liệu đổi giữa chừng (`v` lệch) client tải lại từ đầu
  (tối đa 3 lần) để không bao giờ hiển thị số liệu dở dang.
- Snapshot IndexedDB **chỉ lưu khi đã tải đủ** (`state.syncing`), tránh lưu bản dở.
- `pageList` chỉ dành cho bố mẹ; tài khoản con bị chặn như mọi quyền khác.

Đo ở 10.000 chi tiêu / 450 tài sản / 4.000 giao dịch (server local):

| | Kích thước mỗi request | Ghi chú |
| --- | --- | --- |
| `list` trang đầu | ~953 KB | trước phân trang: ~7,2 MB |
| Mỗi trang tiếp | ~90–350 KB | 250 dòng/tab |
| Delta sau 1 chi tiêu (trang đầu) | ~87 KB | trước: 3,5 MB |
| Toàn bộ dữ liệu client ghép | 7,17 MB / 79 request | 2,1 s local ở mốc 10.000 |

Dữ liệu thật (~34 chi tiêu, 45 tài sản) nằm gọn trong 1 trang: 1 request, không
phát sinh request phụ; mở lại app vẫn chỉ ~90–107 byte.

Bộ kiểm thử phân trang: `node test/pagination.mjs` (11 kiểm tra) và
`node test/paging-perf.mjs data/huge.json` (đo quy mô lớn).

## Lưu trữ chuẩn SQL trên Durable Object SQLite

Trước đây SQLite chỉ được dùng như kho JSON (mỗi tab một dòng JSON, rồi mỗi
bản ghi một dòng JSON) và toàn bộ lọc/tính đều chạy trong JavaScript trên
RAM. Nay dữ liệu nằm trong bảng riêng cho từng tab với cột có kiểu:

- Mỗi tab là một bảng SQL: seq INTEGER PRIMARY KEY (thứ tự chèn), các cột
  theo schema của backend (REAL cho số, INTEGER cho boolean, TEXT cho còn
  lại, JSON lưu dạng TEXT), id/category có UNIQUE.
- Index phụ cho các cột hay lọc: chi tiêu (status, created, requester), thu
  nhập (date, member), giao dịch tài sản (assetId, status), yêu cầu con
  (childId, status), hạn mức (childId, expiresAt), trả nợ (loanId), tài sản
  (type, status).
- Đọc: tìm theo khóa chính WHERE id = ?, phân trang bằng ORDER BY seq
  LIMIT/OFFSET + COUNT(*) — server không bao giờ kéo cả bảng về RAM để cắt
  trang (đã có hồi quy kiểu đó khi chỉ cắt trong JS).
- Ghi: thêm/sửa/xoá đúng một dòng bằng SQL, không chép lại cả tab.
- Một transaction cho toàn bộ request (transactionSync): thành công thì
  commit dữ liệu + revs + version cùng nhau; lỗi thì SQLite tự rollback.
  Tác dụng phụ phải bền (đếm lần đăng nhập sai, token đặt lại mật khẩu, hàng
  đợi email) được phát lại sau rollback để không mất hiệu lực bảo mật.
- Alarm hằng ngày: sinh hạn mức định kỳ, dọn cache hết hạn + outbox quá số
  lần thử, và sao lưu ra R2 nếu có binding BACKUP_BUCKET (tuỳ chọn:
  wrangler r2 bucket create sochitieu-backups rồi thêm binding vào
  wrangler.jsonc; không có binding thì bỏ qua).

Các tính năng Cloudflare đang dùng: Durable Object (SQLite) làm nguồn sự thật
tuần tự + alarm + WebSocket hibernation kèm auto-response ping/pong,
observability (lấy mẫu + ẩn query string). Cân nhắc nhưng không dùng:
D1 (mất tính tuần tự tại chỗ của DO), KV (nhất quán cuối cùng, không hợp dữ
liệu tiền), Cache API ở edge (API là POST + dữ liệu riêng tư), Queues
(outbox trong cùng SQLite đã đủ và nguyên tử với dữ liệu).

Kiểm chứng: node test/sql-paths.mjs (19 mục: tài sản/vay/thẻ/JSON/bool),
round-trip export->Excel->import->export giống hệt, dữ liệu còn nguyên sau
restart wrangler dev.

## Đợt 6: bỏ hẳn cấu trúc JSON, toàn bộ là bảng SQL (2026-12-08)

Các cột JSON cũ đã được tách thành bảng con quan hệ — không còn trường JSON
nào trong bảng chính:

- asset_price_history (asset_id, seq, date, price): lịch sử giá theo tài sản.
- approvals (owner_type, owner_id, kind, member_id, state): chữ ký duyệt
  của giao dịch tài sản, yêu cầu con (kể cả duyệt hoàn tiền), đóng góp.
- child_request_allocations / child_request_deductions (request_id, seq,
  allowanceId, amount): phân bổ và khấu trừ hạn mức FEFO.

Truy vấn bằng SQL thay vì lọc trong JS ở các đường nóng:

- findById: WHERE id = ? trên khóa chính (O(1)).
- Dữ liệu của con: WHERE childId = ? (có index).
- Tổng phân bổ theo hạn mức: SUM(amount) GROUP BY allowanceId trong SQL.
- Giao dịch theo tài sản: WHERE assetId = ? (có index).
- Phân trang: ORDER BY seq LIMIT/OFFSET + COUNT(*) trong SQL.

Lưu ý thực tế: SQLite của DO giới hạn số biến liên kết cho mỗi câu lệnh,
nên attachChildren chia IN(...) thành khối 50 id — đã đo với 10.000 khoản.

Đo sau chuyển đổi (10.000 chi tiêu, 450 tài sản, 4.000 giao dịch):

| Thao tác | Kết quả |
| --- | --- |
| list trang đầu | ~965 KB / ~81-124 ms |
| delta sau 1 chi tiêu (trang đầu) | ~87 KB |
| thêm/duyệt chi tiêu ở 10k | ~14-16 ms (gồm overhead workerd local) |
| ghép toàn bộ dữ liệu (client) | đủ 10.001 dòng, tổng tiền khớp DB |

Kiểm thử: test/sql-paths.mjs (tài sản/vay/thẻ/JSON/bool, 19 mục),
test/pagination.mjs (11), e2e 34, audit2 23, allow-matrix OK.
Round-trip export -> Excel -> import -> export giống hệt; dữ liệu còn
nguyên sau restart wrangler dev.

Cloudflare đã dùng: Durable Object SQLite (nguồn sự thật) + transactionSync
bao toàn bộ request, alarm (hạn mức định kỳ + dọn rác + backup R2 tuỳ chọn
theo binding BACKUP_BUCKET), WebSocket hibernation + auto-response,
observability kèm redact_query_string. Không dùng D1/KV/Cache API/Queues
vì: mất tính tuần tự tại chỗ của DO / nhất quán cuối cùng / dữ liệu riêng tư
qua POST / outbox nguyên tử trong cùng SQLite đã đủ.
### Keyset cursor thay OFFSET (2026-12-08)

Phân trang dùng SQL ngay từ đầu (LIMIT/OFFSET), nhưng OFFSET càng sâu càng
phải quét bỏ qua nhiều dòng và lệch trang khi có chèn/xoá giữa lúc tải.
Đo trên bảng 100.000 dòng (trang 250):

| | OFFSET | Keyset cursor (WHERE seq > ?) |
| --- | --- | --- |
| Trang đầu | 0,21 ms | 0,21 ms |
| Giữa bảng (50.000) | 0,68 ms | 0,14 ms |
| Trang cuối (99.750) | 1,14 ms | 0,14 ms |

Giao thức hiện tại:

- list (client mới gửi cursors) trả trang đầu + pages (tổng dòng) + cursors
  (seq cuối của mỗi tab). pageList nhận {tab, after} và trả nextCursor.
- Cursor đi kèm kiểm tra version: dữ liệu đổi giữa chừng thì client tải lại
  từ đầu (tối đa 3 lần) — không bao giờ hiển thị số liệu dở dang.
- Client cũ không gửi cursors vẫn nhận toàn bộ dữ liệu như trước (an toàn
  trong lúc Service Worker chưa kịp cập nhật bản giao diện mới).
- Snapshot IndexedDB chỉ ghi khi đã ghép đủ các trang.

Kiểm thử: test/pagination.mjs (13 mục, gồm cả đường tương thích ngược),
test/paging-perf.mjs bằng cursor, trình duyệt với 2.500 và 10.000 khoản.
### Tổng hợp số liệu bằng SQL (summary) + các mục đã đánh giá (2026-12-08)

Mọi phép tính trước đây phải tải toàn bộ dữ liệu về client rồi tự cộng nay
đều tính ở server bằng SQL và chỉ trả con số. Action `summary {month}`:

- Số dư: tổng thu, chi đã trừ (loại chi thẻ chưa trả sao kê), số dư tới
  hôm nay, chờ duyệt/đã duyệt, thu/chi tháng hiện tại, nợ thẻ chưa trả,
  chi gấp cần xác nhận/tranh cãi.
- Báo cáo tháng: thu thực, thu khác, chi tiêu dùng, chi nợ, đếm số khoản,
  incomeBy/spendBy theo nhóm, flows (thu nợ, đi vay, hoàn tiền con, cho vay,
  trả nợ, lãi vào, lãi ra).
- Ngân sách: spent theo nhóm đã trừ các khoản "đã hoàn tiền con".
- Hạn mức từng con: tổng còn hiệu lực, đã dùng, đang giữ chỗ, hết hạn, đã góp.
- Vay: còn thu/còn trả, quá hạn, sắp đến hạn, đã tất toán (gồm lãi nhập gốc).
- Tài sản: tổng giá trị, vốn, lãi chưa/đã thực hiện, mua/bán trong tháng.
- Thẻ: nợ sao kê chưa trả theo từng thẻ. Đếm badge điều hướng, theo người,
  và xu hướng 6 tháng.

Client dùng số từ server khi version khớp (gồm cả khi mở lại từ snapshot
IndexedDB), không khớp thì tính tại máy như trước — không bao giờ hiển thị
số liệu của phiên cũ. Đã đối chiếu với bộ dữ liệu tính tay (test/summary.mjs,
24 mục) và dữ liệu 2.500 khoản.

Các mục đã đánh giá và giữ nguyên có chủ đích:

- SHA-256/HMAC tự cài: backend kế thừa Apps Script là đồng bộ, WebCrypto
  thì bất đồng bộ; đổi sang là đại phẫu luồng xác thực. Bản tự cài đã được
  kiểm chứng khớp từng vector với Node — giữ nguyên kèm bộ kiểm thử đó.
- Cache trong RAM (dòng đã chuyển kiểu theo rev, chuỗi list): đã đo lợi ích
  ở quy mô 10.000 khoản; SQL trong DO vẫn là nguồn sự thật, cache tự mất
  hiệu lực khi rev đổi.
- Kiểm tra định kỳ kép (alarm + maintain khi đọc): alarm là chính, maintain
  là dự phòng nếu alarm bị trễ — chi phí gần bằng không.

Quên mật khẩu: khi chưa cấu hình Resend/Brevo, server trả lỗi rõ ràng
"giữ nguyên cho mọi email" thay vì giả vờ đã gửi; khi đã cấu hình thì
luồng cũ chạy như trước (không lộ email nào tồn tại).
### Danh sách Chi tiêu truy vấn phía server + export streaming + R2 (2026-12-08)

- Action `queryList` (chỉ bố mẹ): trang Chi tiêu lấy dữ liệu bằng SQL theo
  bộ lọc đang chọn (người gửi, nhóm, khoảng ngày tạo, trạng thái, từ khoá
  không dấu), sắp xếp theo thứ tự trạng thái rồi mới nhất, phân trang keyset
  theo (thứ tự trạng thái, created, seq). Response kèm `counts` theo từng tab
  trạng thái (để vẽ chip đếm) và `total` của tab đang xem; nút "Xem thêm"
  tải trang tiếp theo. Tổng quan lấy mục "Cần xử lý" cũng qua queryList
  (preset todo).
- Payload `list` ở chế độ mới không còn kèm chi tiêu (client tự tải bằng
  queryList khi mở trang Chi tiêu; cache theo version nên dữ liệu đổi là
  tự tải lại). Client cũ không gửi cursors vẫn nhận toàn bộ như trước.
- Xuất CSV chi tiêu tải toàn bộ bản ghi đã lọc bằng queryList theo trang rồi
  mới dựng file.
- `/__export` phát streaming (ghi từng tab ra luồng, không dựng cả chuỗi
  trong bộ nhớ); vẫn giữ nguyên định dạng {ok, tabs, v}.
- Sao lưu R2: binding BACKUP_BUCKET đã khai báo trong wrangler.jsonc.
  Trước khi deploy phải tạo bucket: wrangler r2 bucket create sochitieu-backups
  Gọi POST /__backup (cần setup key) để sao lưu ngay; alarm hằng ngày cũng
  tự sao lưu. Không có bucket thì deploy sẽ lỗi — đây là bước bắt buộc nếu
  giữ nguyên binding.
- Ảo hoá danh sách (window rendering) không áp dụng: mô hình "Xem thêm"
  theo trang đã chặn số dòng trong DOM theo thao tác của người dùng, không
  cần ước lượng chiều cao thẻ (dễ gây nhảy cuộn/mất dòng với thẻ cao thấp khác nhau).

Kiểm thử: test/pagination.mjs (13 mục gồm queryList + tương thích ngược),
e2e 34/34. Trình duyệt với 2.500 khoản: Xem thêm 250 -> 500 thẻ, tìm không
dấu khớp, Cần xử lý ở Tổng quan có dữ liệu, 0 lỗi console.
### Tổng hợp bằng SQL (`summary`) + các mục giữ nguyên có chủ đích (2026-12-08)

Mọi phép tính trước đây phải tải toàn bộ dữ liệu về client rồi tự cộng nay
đều tính ở server bằng SQL (`SUM/COUNT/GROUP BY` + JOIN) và chỉ trả con số:

- Số dư: tổng thu, chi đã trừ, số dư tới hôm nay, chờ duyệt/đã duyệt, thu/
  chi/nợ tháng hiện tại (+ đếm), nợ thẻ chưa trả, chi gấp cần xác nhận.
- Báo cáo tháng: thu thực/khác, chi tiêu dùng (đã trừ khoản của con đã
  hoàn tiền), chi nợ, theo nhóm, flows; kèm số dư cuối tháng (endBalance).
- Ngân sách đã dùng theo nhóm, hạn mức từng con (tổng dùng, còn hiệu lực,
  giữ chỗ, hết hạn, đã góp), vay còn thu/trả + quá hạn/sắp đến hạn, tài sản
  (tổng giá trị/vốn/lãi + mua bán trong tháng), nợ thẻ theo từng thẻ,
  badge điều hướng, theo người, xu hướng 6 tháng, 10 khoản mới nhất.

Client dùng số server khi version khớp (kể cả mở lại từ snapshot), lệch
version hoặc chưa tải được thì tự tính như trước — không bao giờ hiển thị
số liệu của phiên cũ. Đã đối chiếu với bộ dữ liệu tính tay
(test/summary.mjs, 26 mục) và dữ liệu 2.500 khoản.

Các mục đã đánh giá và giữ nguyên có chủ đích:

- SHA-256/HMAC tự cài: backend đồng bộ theo kiến trúc cũ, WebCrypto thì
  bất đồng bộ; bản tự cài đã kiểm chứng khớp từng vector với Node.
- Cache RAM theo rev (dòng đã chuyển kiểu, từng phần payload, chuỗi list
  tối đa 4 mục): SQL vẫn là nguồn sự thật, cache tự mất hiệu lực khi rev
  đổi và đã đo được lợi ích ở quy mô 10.000 khoản.
- Kiểm tra định kỳ kép (alarm + khi đọc): alarm là chính, lớp còn lại là
  dự phòng nếu alarm bị trễ, chi phí gần bằng không.
- Danh sách Thu nhập vẫn đồng bộ toàn bộ theo trang (nhóm theo tháng cần
  đủ dữ liệu đã lọc); các phép tính tổng của nó đã chuyển sang summary.

Quên mật khẩu: khi chưa cấu hình Resend/Brevo, server trả lỗi rõ ràng
"giữ nguyên cho mọi email" thay vì giả vờ đã gửi; khi đã cấu hình thì
luồng cũ chạy như trước (không lộ email nào tồn tại). Mật khẩu plaintext
nhập từ dữ liệu cũ được tự chuyển sang hash ngay lần đăng nhập thành công.
### Bộ kiểm thử cực gắt `mega` — 500+ khẳng định (test/mega.mjs)

Chạy toàn bộ (không cần 1M):

```
npx wrangler dev --port 8787 --ip 127.0.0.1
node test/mega.mjs
```

Chạy kèm mục quy mô **1.000.000 bản ghi**: sinh + nạp dữ liệu lớn trước
(theo khối 10.000 qua `/__import` mode `append`, kèm manifest kỳ vọng ở
`data/huge-manifest.json`), rồi chạy mega với `HUGE=1`:

```
node test/gen-huge.mjs                 # 1.000.000 chi tiêu + 10.000 thu nhập
HUGE=1 node test/mega.mjs              # đối chiếu summary/queryList với manifest
HUGE=1 HUGE_N=3000 node test/mega.mjs  # bản nhỏ để thử nhanh
```

mega.mjs tự nạp dữ liệu hạt nhỏ có kiểm soát và khẳng định độc lập trên
từng mục: xác thực/token (kể cả token bị sửa/cắt, khóa tài khoản con),
ma trận phân quyền 50 action × {không token, token rác, token con},
vòng đời chi tiêu (duyệt 2 bố mẹ, mua, chi gấp, approveMany từng mục),
thu nhập, thẻ (kẹp ngày sao kê, trả sao kê bằng cả `cardId` lẫn `id`),
sổ vay (thu vượt gốc, lãi nhập gốc, xoá kéo theo), tài sản (mua/bán/rút
sổ duyệt 2 lớp, hoàn tác giao dịch gần nhất, số lượng nguyên/thập phân),
con + hạn mức FEFO (vượt hạn mức gắn `overLimit`, hoàn tiền khôi phục),
summary SQL đối chiếu số tính tay, queryList (tìm không dấu, vùng ngày
Bangkok, đi trang bằng cursor), đồng bộ delta/`notModified`, HTTP/CORS/
admin (403/400, xuất→nhập→xuất khớp), WebSocket (subprotocol + query
token, ping/pong, broadcast) và mục 1M: tổng SQL khớp manifest tới từng
đồng, trang đầu ≤ 250 dòng, `notModified` < 2 KB, ghi/xoá giữa 1M vẫn nhanh.

Lưu ý: mục 1M chạy **trước** khi mega nạp lại dữ liệu hạt nhỏ, và login
sai bị khóa sau 6 lần nên bộ test cố ý không thử sai quá số đó cho một tài khoản.
Kết quả kiểm chứng gần nhất: bản nhỏ 495/495 PASS (~9s), kèm 1M đạt 549/549 PASS. Các lỗi server được phát hiện và sửa qua bộ test này gồm: ghi đè hàm append khi thêm chế độ nạp khối, khóa cache list thiếu phân biệt paged/legacy, validate tháng summary, backup R2 dạng Blob khi nhỏ, và expression-index cho summary. Lưu ý latency summary ở 1M đo trên wrangler dev cục bộ (~5s, trong đó riêng đếm todo phải duyệt 100.000 khoản pending — dữ liệu thật chỉ có vài chục) — cần đo lại ở production khi deploy.

Vòng tối ưu thứ hai (đã kiểm chứng bằng test/timing.mjs ở 200k và mega ở 1M): `queryList` todo lọc hoàn toàn bằng SQL (kể cả `json_extract` trên cột `agreed`) thay vì kéo toàn bộ chi tiêu về JS; tìm kiếm từ khóa dùng cột `searchText` chuẩn hoá không dấu (duy trì lúc ghi ở append/appendRows/replace/update, backfill dần cho dữ liệu cũ) cộng bảng FTS5 trigram `exp_fts` khi runtime hỗ trợ (rơi về LIKE nếu không); `expensesPage` gộp đếm counts/urgent/total thành một truy vấn và dùng index theo thứ tự trang; thêm các index bao phủ cho `summary` và endpoint chẩn đoán `POST /__explain` (chỉ setup-key, chỉ SELECT). Kết quả đo ở 200.000 bản ghi trên wrangler dev: todo 5,1s -> 1,35s (phần lớn là serialize 30.000 dòng trả về — ở quy mô thật chỉ vài dòng), tìm kiếm 4,8s -> 27ms, summary 1,29s -> 0,57s; mega-test: 511/511 (nhỏ) và 566/566 (kèm 1M).
