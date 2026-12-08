// Sinh dữ liệu lớn để test quy mô thật: mặc định 1.000.000 khoản chi,
// nạp theo khối qua /__import mode=append (setup key) kèm manifest kỳ vọng.
//
// Chạy:  node test/gen-huge.mjs [soKhoanChi] [kichThuocKhoi]
//   node test/gen-huge.mjs            -> 1.000.000 khoản chi + 10.000 thu nhập
//   node test/gen-huge.mjs 20000 5000 -> bản nhỏ để thử nhanh
// Manifest ghi vào data/huge-manifest.json để test/mega.mjs đối chiếu với
// các con số server tự tính bằng SQL (summary/queryList).
//
// Công thức tất định theo chỉ số i nên mọi khối sinh độc lập, không cần RNG.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = process.env.API_URL || 'http://127.0.0.1:8787';
const KEY = process.env.SETUP_KEY || 'local-dev-key';
const TOTAL = Number(process.argv[2] || 1000000);
const CHUNK = Number(process.argv[3] || 10000);
const N_INCOME = Math.round(TOTAL / 100); // 1% số khoản chi
const START = Number(process.argv[4] || 0); // nạp tiếp từ offset này (bỏ qua đặt nền + incomes)

const here = path.dirname(fileURLToPath(import.meta.url));
const manifestPath = path.join(here, '..', 'data', 'huge-manifest.json');

const CATS = ['food', 'transport', 'shopping', 'health', 'education', 'home',
  'utilities', 'pets', 'gifts', 'entertainment', 'travel', 'other'];
const pad2 = (n) => String(n).padStart(2, '0');
const DAY0 = Date.UTC(2025, 0, 1); // 2025-01-01, trải 730 ngày tới 2026-12-30
function dayOf(i) {
  const d = new Date(DAY0 + (i % 730) * 86400000);
  return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
}
function amountOf(i) { return 10000 + (((i * 2654435761) >>> 0) % 990001); }
function statusOf(i) { const r = i % 20; return r < 2 ? 'pending' : (r < 4 ? 'approved' : 'purchased'); }
function isCredit(i) { return statusOf(i) === 'purchased' && i % 10 === 0; }

async function admin(pathname, payload) {
  const res = await fetch(BASE + pathname, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-setup-key': KEY },
    body: JSON.stringify(payload)
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* giữ text */ }
  if (!res.ok || !json || json.ok !== true) {
    throw new Error(pathname + ' HTTP ' + res.status + ': ' + String(text).slice(0, 300));
  }
  return json;
}

function expenseRow(i) {
  const createdDay = dayOf(i);
  const created = createdDay + 'T' + pad2(1 + (i % 20)) + ':' + pad2(i % 60) + ':00.000Z';
  const status = statusOf(i);
  const row = {
    id: 'exp-' + String(i).padStart(7, '0'),
    title: i % 1000 === 0 ? 'Sữa bột đặc biệt #' + i : 'Khoản chi ' + i,
    amount: amountOf(i),
    category: CATS[(i * 7 + (i >> 3)) % CATS.length],
    reason: 'Ghi chú kiểm thử quy mô ' + i,
    requester: i % 2 ? 'thuong' : 'luat',
    created: created,
    status: status,
    paymentMethod: isCredit(i) ? 'credit' : 'cash'
  };
  if (status === 'purchased') {
    row.purchasedAt = createdDay + 'T' + pad2(2 + (i % 20)) + ':' + pad2((i * 3) % 60) + ':00.000Z';
    if (isCredit(i)) row.cardId = 'card-huge';
  }
  return row;
}

function incomeRow(i) {
  return {
    id: 'inc-' + String(i).padStart(6, '0'),
    amount: 4000000 + (i % 17) * 500000,
    date: dayOf(i * 7 + 3),
    member: i % 2 ? 'thuong' : 'luat',
    note: 'Thu nhập kiểm thử ' + i,
    createdBy: i % 2 ? 'thuong' : 'luat',
    createdAt: dayOf(i * 7 + 3) + 'T01:00:00.000Z',
    category: 'salary'
  };
}

// ---------- manifest kỳ vọng (tính độc lập, không đọc lại server) ----------
const man = {
  totalExpenses: TOTAL,
  totalIncomes: N_INCOME,
  byStatus: { pending: 0, approved: 0, purchased: 0 },
  byCategory: {},
  pendingSum: 0, approvedSum: 0,
  totalOutDeducted: 0,          // purchased không nợ thẻ chưa trả
  creditUnpaidSum: 0, creditUnpaidCount: 0,
  incomeTotal: 0,
  monthSpend: {},               // theo purchasedAt (nhóm spend, mọi category thủ công)
  monthIncome: {},              // theo date (chỉ salary = income thật)
  incomeCumuByDay: {},          // cộng dồn tới từng ngày (để suy tổng tới hôm nay)
  deductedCumuByDay: {},        // cộng dồn chi đã trừ theo ngày hiệu lực
  createdInRange: { '2026-12-01..2026-12-07': 0, '2025-06-15..2025-06-21': 0 },
  keywordSuaBot: 0,
  generatedAt: new Date().toISOString()
};
function addCumu(map, day, amt) { map[day] = (map[day] || 0) + amt; }
for (let i = 0; i < TOTAL; i++) {
  const r = expenseRow(i);
  const amt = r.amount;
  man.byStatus[r.status] += 1;
  man.byCategory[r.category] = (man.byCategory[r.category] || 0) + 1;
  if (r.status === 'pending') man.pendingSum += amt;
  else if (r.status === 'approved') man.approvedSum += amt;
  else {
    const pm = r.purchasedAt.slice(0, 7);
    man.monthSpend[pm] = (man.monthSpend[pm] || 0) + amt;
    if (r.paymentMethod === 'credit') {
      man.creditUnpaidSum += amt; man.creditUnpaidCount += 1;
    } else {
      man.totalOutDeducted += amt;
      addCumu(man.deductedCumuByDay, r.purchasedAt.slice(0, 10) <= r.created.slice(0, 10) ? r.purchasedAt.slice(0, 10) : r.purchasedAt.slice(0, 10), amt);
    }
  }
  const cd = r.created.slice(0, 10);
  const bkkShifted = new Date(Date.parse(r.created) + 7 * 3600000);
  const cdBkk = bkkShifted.getUTCFullYear() + '-' + pad2(bkkShifted.getUTCMonth() + 1) + '-' + pad2(bkkShifted.getUTCDate());
  if (cdBkk >= '2026-12-01' && cdBkk <= '2026-12-07') man.createdInRange['2026-12-01..2026-12-07'] += 1;
  if (cdBkk >= '2025-06-15' && cdBkk <= '2025-06-21') man.createdInRange['2025-06-15..2025-06-21'] += 1;
  if (i % 1000 === 0) man.keywordSuaBot += 1;
}
for (let i = 0; i < N_INCOME; i++) {
  const r = incomeRow(i);
  man.incomeTotal += r.amount;
  man.monthIncome[r.date.slice(0, 7)] = (man.monthIncome[r.date.slice(0, 7)] || 0) + r.amount;
  addCumu(man.incomeCumuByDay, r.date, r.amount);
}
// biến cộng dồn theo ngày thành lũy kế thật (khóa đã sắp xếp tăng dần)
function toCumu(map) {
  const keys = Object.keys(map).sort();
  let run = 0;
  for (const k of keys) { run += map[k]; map[k] = run; }
  return map;
}
man.incomeCumuByDay = toCumu(man.incomeCumuByDay);
man.deductedCumuByDay = toCumu(man.deductedCumuByDay);

// ---------- nạp vào server ----------
const t0 = Date.now();
const members = [
  { id: 'luat', login: 'luat@example.com', name: 'Luật', role: 'Bố', password: 'matkhau1', order: 1 },
  { id: 'thuong', login: 'thuong@example.com', name: 'Thương', role: 'Mẹ', password: 'matkhau2', order: 2 }
];
const empty = { members, incomes: [], expenses: [], assets: [], assetTrades: [], children: [],
  allowances: [], childRequests: [], contributions: [], appState: [], loans: [], loanPayments: [],
  loanInterests: [], budgets: [], creditCards: [{ id: 'card-huge', bank: 'HSBC', name: 'Visa', last4: '5544', owner: 'luat', statementDay: 20, dueDay: 5, createdAt: '2025-01-01T00:00:00.000Z', createdBy: 'luat' }] };
if (START > 0) {
  console.log('CHẾ ĐỘ NẠP TIẾP từ ' + START + ' (bỏ qua đặt nền + thu nhập)');
} else {
  await admin('/__import', { tabs: empty });
  console.log('đã đặt nền (members + thẻ)');
}

async function appendInChunks(tab, total, makeRow, chunkSize, startAt) {
  let done = startAt || 0;
  while (done < total) {
    const n = Math.min(chunkSize, total - done);
    const rows = new Array(n);
    for (let k = 0; k < n; k++) rows[k] = makeRow(done + k);
    const ts = Date.now();
    await admin('/__import', { mode: 'append', tabs: { [tab]: rows } });
    done += n;
    if (done % (chunkSize * 10) === 0 || done === total) {
      console.log(tab + ': ' + done + '/' + total + ' (khối cuối ' + (Date.now() - ts) + 'ms, tổng ' + ((Date.now() - t0) / 1000).toFixed(1) + 's)');
    }
  }
}
if (START === 0) await appendInChunks('incomes', N_INCOME, incomeRow, 2000);
await appendInChunks('expenses', TOTAL, expenseRow, CHUNK, START);

fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
fs.writeFileSync(manifestPath, JSON.stringify(man, null, 1));
console.log('XONG ' + TOTAL + ' chi tiêu + ' + N_INCOME + ' thu nhập trong ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
console.log('manifest: ' + manifestPath);
console.log('byStatus=' + JSON.stringify(man.byStatus) + ' totalOutDeducted=' + man.totalOutDeducted + ' incomeTotal=' + man.incomeTotal);

// kiểm tra chéo nhanh: summary phải khớp manifest ở các tổng không phụ thuộc ngày chạy
const login = await fetch(BASE + '/', { method: 'POST', headers: { 'content-type': 'text/plain' },
  body: JSON.stringify({ action: 'login', login: 'luat@example.com', password: 'matkhau1' }) }).then(r => r.json());
const sum = await fetch(BASE + '/', { method: 'POST', headers: { 'content-type': 'text/plain' },
  body: JSON.stringify({ action: 'summary', token: login.token, month: '2026-12' }) }).then(r => r.json());
console.log('summary.totalOut khớp:', sum.balance && sum.balance.totalOut === man.totalOutDeducted,
  'totalIn khớp:', sum.balance && sum.balance.totalIn === man.incomeTotal);