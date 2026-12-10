// Kiểm tra công thức "lãi dự kiến" của màn Tài sản (assets/app.js) mà không
// cần mở trình duyệt. Các hàm thuần được tách ra khỏi bundle nguồn và chạy với
// một "hôm nay" cố định, nên kết quả không phụ thuộc ngày chạy máy.
//   node test/frontend-interest.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../assets/app.js', import.meta.url), 'utf8');
const lines = src.split('\n');

function fnText(name) {
  const start = lines.findIndex(function (line) { return line.includes('function ' + name + '('); });
  if (start === -1) throw new Error('Không tìm thấy hàm ' + name);
  let end = start;
  while (end < lines.length && lines[end] !== '  }') end += 1;
  if (end >= lines.length) throw new Error('Không thấy điểm kết thúc hàm ' + name);
  return lines.slice(start, end + 1).join('\n');
}

const pad2Line = lines.find(function (line) { return line.includes('var pad2 = function'); });
if (!pad2Line) throw new Error('Không tìm thấy pad2');

const code = [
  pad2Line,
  fnText('toDate'),
  fnText('isTermAssetType'),
  fnText('assetValue'),
  fnText('addMonthsDay'),
  fnText('assetMaturity'),
  fnText('daysFromToday'),
  fnText('assetExpectedInterest')
].join('\n');

// Hôm nay cố định: 10/12/2026. FakeDate trả về Date thật nên mọi phép đọc
// ngày/tháng/năm và so sánh thời gian bên trong hàm vẫn chuẩn.
const FIXED_NOW = new Date(2026, 11, 10, 9, 0, 0).getTime();
function FakeDate() {
  const args = Array.prototype.slice.call(arguments);
  if (!args.length) return new Date(FIXED_NOW);
  // Mặc định chỉ áp dụng cho undefined: ngày 0 vẫn phải là "ngày cuối tháng trước"
  // (addMonthsDay dùng new Date(y, m + 1, 0) để lấy số ngày của tháng).
  const y = args[0];
  const mo = args[1] === undefined ? 0 : args[1];
  const d = args[2] === undefined ? 1 : args[2];
  const h = args[3] === undefined ? 0 : args[3];
  const mi = args[4] === undefined ? 0 : args[4];
  const s = args[5] === undefined ? 0 : args[5];
  const ms = args[6] === undefined ? 0 : args[6];
  return new Date(y, mo, d, h, mi, s, ms);
}
FakeDate.now = function () { return FIXED_NOW; };

const factory = new Function('Date', code + '\nreturn { assetExpectedInterest: assetExpectedInterest, assetMaturity: assetMaturity, daysFromToday: daysFromToday };');
const api = factory(FakeDate);

let pass = 0;
function eq(actual, expected, label) {
  assert.equal(actual, expected, label);
  pass += 1;
}
function close(actual, expected, label) {
  assert.ok(Math.abs(actual - expected) < 0.01, label + ' (nhận ' + actual + ', cần ' + expected + ')');
  pass += 1;
}

// Giữ đúng mốc ngày để công thức bám ngày đáo hạn, không phải cả kỳ hạn.
eq(api.daysFromToday('2027-06-05'), 177, 'số ngày còn lại tới đáo hạn');

const saving = { type: 'saving', quantity: 1, price: 100000000, cost: 100000000, interestRate: 7.4, termMonths: 12, startDate: '2026-06-05' };
eq(api.assetMaturity(saving), '2027-06-05', 'ngày đáo hạn');
close(api.assetExpectedInterest(saving), 100000000 * 0.074 * 177 / 365, 'lãi dự kiến theo số ngày còn lại');

// Chưa ghi ngày gửi: dùng trọn kỳ hạn.
const noStart = { type: 'saving', quantity: 1, price: 100000000, cost: 100000000, interestRate: 7.4, termMonths: 12 };
close(api.assetExpectedInterest(noStart), 7400000, 'chưa có ngày gửi thì tính trọn kỳ hạn');

// Kỳ hạn 24 tháng: đáo hạn 2028-06-05, còn 543 ngày (2028 là năm nhuận).
const twoYears = { type: 'saving', quantity: 1, price: 100000000, cost: 100000000, interestRate: 7.4, termMonths: 24, startDate: '2026-06-05' };
eq(api.assetMaturity(twoYears), '2028-06-05', 'đáo hạn kỳ hạn 24 tháng');
eq(api.daysFromToday(api.assetMaturity(twoYears)), 543, 'số ngày còn lại của kỳ hạn 24 tháng');
close(api.assetExpectedInterest(twoYears), 100000000 * 0.074 * 543 / 365, 'lãi dự kiến kỳ hạn 24 tháng');

// Tài sản đã tất toán (số lượng 0) không còn lãi dự kiến.
eq(api.assetExpectedInterest({ type: 'saving', quantity: 0, price: 100000000, cost: 100000000, interestRate: 7.4, termMonths: 12, startDate: '2026-06-05' }), 0, 'tài sản đã đóng');

// Đã đáo hạn thì không cộng thêm lãi dự kiến.
const matured = { type: 'saving', quantity: 1, price: 100000000, cost: 100000000, interestRate: 7.4, termMonths: 12, startDate: '2025-01-01' };
eq(api.assetExpectedInterest(matured), 0, 'đã đáo hạn thì lãi dự kiến bằng 0');

// Không có lãi suất / không kỳ hạn / không phải tài sản lãi cố định.
eq(api.assetExpectedInterest({ type: 'saving', quantity: 1, price: 100000000, cost: 100000000, termMonths: 12, startDate: '2026-06-05' }), 0, 'thiếu lãi suất');
eq(api.assetExpectedInterest({ type: 'saving', quantity: 1, price: 100000000, cost: 100000000, interestRate: 7.4, startDate: '2026-06-05' }), 0, 'không kỳ hạn');
eq(api.assetExpectedInterest({ type: 'gold', quantity: 2, price: 50000000, cost: 100000000, interestRate: 7.4, termMonths: 12, startDate: '2026-06-05' }), 0, 'vàng không có lãi dự kiến');

// Giấy tờ có giá cũng dùng chung công thức.
const cert = { type: 'depositCert', quantity: 1, price: 100000000, cost: 100000000, interestRate: 7.4, termMonths: 12, startDate: '2026-06-05' };
close(api.assetExpectedInterest(cert), 100000000 * 0.074 * 177 / 365, 'chứng chỉ tiền gửi');

// Không có giá vốn thì lấy giá trị hiện tại làm gốc tính lãi.
const noCost = { type: 'saving', quantity: 100, price: 1000000, cost: 0, interestRate: 7.4, termMonths: 12, startDate: '2026-06-05' };
close(api.assetExpectedInterest(noCost), 100000000 * 0.074 * 177 / 365, 'gốc tính lãi lấy theo giá trị hiện tại khi thiếu giá vốn');

// Ngày đáo hạn kẹp đúng cuối tháng (31/1 + 1 tháng) và năm nhuận.
eq(api.assetMaturity({ type: 'saving', termMonths: 1, startDate: '2026-01-31' }), '2026-02-28', 'kẹp cuối tháng 2/2026');
eq(api.assetMaturity({ type: 'saving', termMonths: 1, startDate: '2024-01-31' }), '2024-02-29', 'kẹp cuối tháng 2 năm nhuận');
eq(api.assetMaturity({ type: 'gold', termMonths: 12, startDate: '2026-01-31' }), '', 'tài sản không kỳ hạn không có ngày đáo hạn');

// Bắt đầu trong tương lai vẫn tính được (chỉ dựa trên ngày đáo hạn).
const future = { type: 'saving', quantity: 1, price: 100000000, cost: 100000000, interestRate: 7.4, termMonths: 12, startDate: '2027-01-01' };
close(api.assetExpectedInterest(future), 100000000 * 0.074 * 387 / 365, 'khoản gửi bắt đầu trong tương lai');

console.log('FRONTEND LÃI DỰ KIẾN: ' + pass + '/' + pass + ' PASS');
