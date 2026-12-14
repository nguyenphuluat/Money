// Kiểm tra sắp xếp danh sách tài sản và lịch đáo hạn (assets/app.js) mà
// không cần mở trình duyệt. "Hôm nay" cố định 10/12/2026 để kết quả ổn định.
//   node test/frontend-assets.mjs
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
  fnText('atTime'),
  fnText('monthKey'),
  fnText('shiftMonth'),
  fnText('isTermAssetType'),
  fnText('assetValue'),
  fnText('addMonthsDay'),
  fnText('assetMaturity'),
  fnText('daysFromToday'),
  fnText('assetDueInfo'),
  fnText('snapshotSyncInfo'),
  fnText('assetExpectedInterest'),
  fnText('sortAssetsNewestFirst'),
  fnText('sortAssetsMaturityFirst'),
  fnText('assetDefaultSort'),
  fnText('assetSortedList'),
  fnText('maturityBookList'),
  fnText('maturityGroupTotals'),
  fnText('maturityCalendarGroups'),
  fnText('maturityFindGroup'),
  fnText('maturityDefaultKey')
].join('\n');

// Hôm nay cố định: 10/12/2026.
const FIXED_NOW = new Date(2026, 11, 10, 9, 0, 0).getTime();
function FakeDate() {
  const args = Array.prototype.slice.call(arguments);
  if (!args.length) return new Date(FIXED_NOW);
  // toDate() truyền thẳng chuỗi ISO (có giờ) vào new Date(value): giữ nguyên.
  if (typeof args[0] === 'string' || args[0] instanceof Date) return new Date(args[0]);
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

const factory = new Function('Date', 'var state = { assetSort: "newest" };\n' + code +
  '\nreturn { state: state, sortAssetsNewestFirst: sortAssetsNewestFirst, sortAssetsMaturityFirst: sortAssetsMaturityFirst,' +
  ' assetDefaultSort: assetDefaultSort, assetSortedList: assetSortedList, maturityBookList: maturityBookList,' +
  ' maturityCalendarGroups: maturityCalendarGroups, maturityFindGroup: maturityFindGroup, maturityDefaultKey: maturityDefaultKey,' +
  ' assetDueInfo: assetDueInfo, snapshotSyncInfo: snapshotSyncInfo };');
const api = factory(FakeDate);

let pass = 0;
function eq(actual, expected, label) {
  assert.deepEqual(actual, expected, label);
  pass += 1;
}
function ok(value, label) {
  assert.ok(value, label);
  pass += 1;
}

function asset(id, type, createdAt, extra) {
  return Object.assign({
    id: id, type: type, name: id, quantity: 1, price: 100000000, cost: 100000000,
    createdAt: createdAt, interestRate: 7.4, termMonths: 12
  }, extra || {});
}

const A = asset('A', 'saving', '2026-01-05T00:00:00Z', { startDate: '2026-06-05' });
const B = asset('B', 'saving', '2026-02-01T00:00:00Z', { startDate: '2026-08-01', price: 50000000, cost: 50000000 });
const C = asset('C', 'depositCert', '2025-11-11T00:00:00Z', { startDate: '2026-01-31', termMonths: 1, price: 10000000, cost: 10000000, interestRate: 6 });
const E = asset('E', 'saving', '2026-03-01T00:00:00Z', { startDate: '2026-12-10', price: 20000000, cost: 20000000 });
const D = asset('D', 'saving', '2026-04-01T00:00:00Z', { startDate: '2026-01-01', quantity: 0 });
const G = asset('G', 'gold', '2026-12-01T00:00:00Z');
const A2 = asset('A2', 'saving', '2026-05-01T00:00:00Z', { startDate: '2026-06-05' });

// --- Sắp xếp mới nhất trước
eq(api.sortAssetsNewestFirst([A, B, C, G]).map(function (a) { return a.id; }), ['G', 'B', 'A', 'C'],
  'mới nhất trước: giảm dần theo ngày tạo');

// --- Sắp xếp theo ngày đáo hạn gần nhất
eq(api.sortAssetsMaturityFirst([A, B, C, G]).map(function (a) { return a.id; }), ['C', 'A', 'B', 'G'],
  'đáo hạn gần nhất trước, tài sản không kỳ hạn xuống cuối');
eq(api.sortAssetsMaturityFirst([A, A2]).map(function (a) { return a.id; }), ['A2', 'A'],
  'cùng ngày đáo hạn thì tài sản tạo mới hơn lên trước');

// --- Chọn kiểu sắp xếp mặc định theo bộ lọc
eq(api.assetDefaultSort('saving'), 'maturity', 'lọc tiết kiệm -> đáo hạn gần nhất');
eq(api.assetDefaultSort('depositCert'), 'maturity', 'lọc chứng chỉ tiền gửi -> đáo hạn gần nhất');
eq(api.assetDefaultSort('all'), 'newest', 'tất cả -> mới nhất');
eq(api.assetDefaultSort('gold'), 'newest', 'vàng -> mới nhất');

api.state.assetSort = 'maturity';
eq(api.assetSortedList([A, B, C, G]).map(function (a) { return a.id; }), ['C', 'A', 'B', 'G'],
  'assetSortedList theo lựa chọn đáo hạn gần nhất');
api.state.assetSort = 'newest';
eq(api.assetSortedList([A, B, C, G]).map(function (a) { return a.id; }), ['G', 'B', 'A', 'C'],
  'assetSortedList theo lựa chọn mới nhất');

// --- Danh sách sổ đáo hạn
const books = api.maturityBookList([A, B, C, D, E, G]);
eq(books.map(function (b) { return b.asset.id; }), ['C', 'A', 'B', 'E'],
  'chỉ lấy sổ/CC còn giữ, bỏ tài sản đã đóng, vàng và khoản thiếu ngày gửi');
eq(api.maturityBookList([D, G]).length, 0, 'tài sản đã đóng không vào lịch đáo hạn');
eq(api.maturityBookList([asset('nostart', 'saving', '2026-01-01T00:00:00Z')]).length, 0,
  'sổ chưa có ngày gửi không vào lịch đáo hạn');

// --- Nhóm theo tháng: hôm nay 10/12/2026, cửa sổ 12 tháng 2026-12 .. 2027-11
const groups = api.maturityCalendarGroups([A, B, C, D, E, G], '2026-12');
eq(groups[0].key, 'overdue', 'có sổ quá hạn thì nhóm đầu là "đã đáo hạn"');
eq(groups[0].books.map(function (b) { return b.asset.id; }), ['C'], 'nhóm quá hạn chứa đúng sổ C');
eq(groups.length, 14, 'nhóm quá hạn + 12 tháng + sau 12 tháng');
eq(groups.slice(1, 13).map(function (g) { return g.key; })[0], '2026-12', 'cửa sổ bắt đầu từ tháng hiện tại');
eq(groups.slice(1, 13).map(function (g) { return g.key; })[11], '2027-11', 'cửa sổ đủ 12 tháng');
eq(groups[groups.length - 1].key, 'later', 'sổ đáo hạn sau 12 tháng gom vào nhóm cuối');
eq(groups[groups.length - 1].books.map(function (b) { return b.asset.id; }), ['E'], 'nhóm sau 12 tháng chứa sổ E');

const june = api.maturityFindGroup(groups, '2027-06');
eq(june.books.map(function (b) { return b.asset.id; }), ['A'], 'tháng 6/2027 có sổ A');
eq(june.total, 100000000, 'tổng tiền tháng 6/2027');
eq(Math.round(june.interest), 7400000, 'lãi dự kiến tháng 6/2027 tính cả kỳ');
eq(api.maturityFindGroup(groups, '2026-12').books.length, 0, 'tháng 12/2026 chưa có sổ nào');
eq(api.maturityFindGroup(groups, '2026-12').label, 'T12', 'nhãn tháng ngắn');
eq(api.maturityFindGroup(groups, '2026-12').sub, '2026', 'nhãn năm');

// --- Tháng mặc định khi mở lịch
eq(api.maturityDefaultKey(groups), 'overdue', 'mặc định mở nhóm quá hạn nếu có');
const noOverdue = api.maturityCalendarGroups([A, B, E, G], '2026-12');
eq(api.maturityDefaultKey(noOverdue), '2027-06', 'không có quá hạn thì mở tháng gần nhất có sổ');
eq(api.maturityDefaultKey(api.maturityCalendarGroups([G], '2026-12')), '2026-12',
  'không có sổ nào thì mở tháng hiện tại');

// --- Quá hạn đúng biên: đáo hạn hôm nay chưa tính quá hạn
const todayBook = asset('today', 'saving', '2026-01-01T00:00:00Z', { startDate: '2026-11-10', termMonths: 1 });
const boundary = api.maturityCalendarGroups([todayBook], '2026-12');
eq(boundary[0].key, '2026-12', 'đáo hạn hôm nay vẫn nằm trong tháng hiện tại');
eq(boundary[0].books.length, 1, 'đáo hạn hôm nay không bị đẩy sang nhóm quá hạn');

// --- Đếm ngược đáo hạn trên thẻ tài sản (giống lịch đáo hạn)
// Hôm nay 10/12/2026.
const dueToday = api.assetDueInfo(asset('t', 'saving', '2026-01-01T00:00:00Z', { startDate: '2026-11-10', termMonths: 1 }));
eq(dueToday.text, 'Đáo hạn hôm nay', 'thẻ tài sản: đáo hạn hôm nay');
eq(dueToday.tone, 'is-soon', 'thẻ tài sản: hôm nay tô màu sắp đáo hạn');

const dueSoon = api.assetDueInfo(asset('s', 'saving', '2026-01-01T00:00:00Z', { startDate: '2026-11-25', termMonths: 1 }));
eq(dueSoon.text, 'Còn 15 ngày', 'thẻ tài sản: còn 15 ngày');
eq(dueSoon.tone, 'is-soon', 'thẻ tài sản: ≤30 ngày tô màu sắp đáo hạn');

const dueFar = api.assetDueInfo(A);
eq(dueFar.text, 'Còn 177 ngày', 'thẻ tài sản: còn 177 ngày như lịch đáo hạn');
eq(dueFar.tone, '', 'thẻ tài sản: còn xa thì màu chữ thường');
eq(dueFar.maturity, '2027-06-05', 'thẻ tài sản: vẫn giữ ngày đáo hạn');

const dueLate = api.assetDueInfo(C);
eq(dueLate.text, 'Quá 285 ngày', 'thẻ tài sản: quá hạn hiện số ngày');
eq(dueLate.tone, 'is-overdue', 'thẻ tài sản: quá hạn tô đỏ');

eq(api.assetDueInfo(D).text, '', 'thẻ tài sản: tài sản đã đóng không đếm ngược');
eq(api.assetDueInfo(G).text, '', 'thẻ tài sản: tài sản không kỳ hạn không đếm ngược');

// --- Snapshot và revs phải đi cùng nhau (tránh tài sản đã xoá còn sót)
eq(api.snapshotSyncInfo({ sync: { app: 'A', revs: 'r1', v: '9' } }),
  { app: 'A', revs: 'r1', v: '9' }, 'snapshot có revs thì dùng lại đúng revs đã lưu');
eq(api.snapshotSyncInfo({ sync: { app: 'A', revs: 'r1' } }), { app: 'A', revs: 'r1', v: undefined },
  'snapshot thiếu v thì v undefined, vẫn dùng revs');
eq(api.snapshotSyncInfo({}), null, 'snapshot không có sync -> phải tải lại toàn bộ');
eq(api.snapshotSyncInfo({ sync: { app: 'A' } }), null, 'sync thiếu revs -> phải tải lại toàn bộ');
eq(api.snapshotSyncInfo(null), null, 'không có payload -> tải lại toàn bộ');
eq(api.snapshotSyncInfo({ sync: null }), null, 'sync rỗng -> tải lại toàn bộ');

console.log('FRONTEND TÀI SẢN: ' + pass + '/' + pass + ' PASS');
