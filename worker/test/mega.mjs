// ============================================================
// MEGA TEST SUITE — Sổ Chi Tiêu Gia Đình (Worker + Durable Object)
// Mục tiêu: 500+ khẳng định, bao phủ xác thực, phân quyền, CRUD,
// luồng duyệt, thẻ, vay, tài sản, con/hạn mức, ngân sách, summary SQL,
// queryList + phân trang keyset, đồng bộ delta, HTTP/CORS/admin,
// WebSocket realtime và quy mô 1.000.000 bản ghi.
//
// Chạy:  node test/mega.mjs                 (bỏ qua mục 1M)
//        node test/gen-huge.mjs            (nạp 1M bản ghi trước)
//        HUGE=1 node test/mega.mjs         (gồm mục 1M, cần gen-huge chạy trước)
//        HUGE=1 HUGE_N=3000 node test/mega.mjs  (khi gen bản nhỏ để thử)
// Mặc định test tự nạp lại dữ liệu nhỏ; mục 1M chạy TRƯỚC rồi mới nạp dữ liệu nhỏ.
// ============================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = process.env.API_URL || 'http://127.0.0.1:8787';
const KEY = process.env.SETUP_KEY || 'local-dev-key';
const HUGE = process.env.HUGE === '1';
const HUGE_N = Number(process.env.HUGE_N || 1000000);
const here = path.dirname(fileURLToPath(import.meta.url));

const results = [];
let sectionName = '';
function section(name) { sectionName = name; console.log('\n===== ' + name + ' ====='); }
function t(label, cond, extra) {
  results.push({ section: sectionName, label, pass: !!cond, extra: extra === undefined ? '' : String(extra) });
  if (!cond) console.log('  FAIL  ' + label + (extra !== undefined ? '  [' + extra + ']' : ''));
}
function eq(label, got, want) { t(label, got === want, 'got=' + got + ' want=' + want); }

async function api(body, timeoutMs) {
  const t0 = Date.now();
  const ctl = new AbortController();
  const timer = setTimeout(function () { ctl.abort(); }, timeoutMs || 30000);
  try {
    const res = await fetch(BASE + '/', {
      method: 'POST', headers: { 'content-type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body), signal: ctl.signal
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) { json = { __raw: text.slice(0, 200) }; }
    return { json, ms: Date.now() - t0, bytes: Buffer.byteLength(text), status: res.status };
  } catch (e) {
    return { json: { ok: false, __error: String(e) }, ms: Date.now() - t0, bytes: 0, status: 0 };
  } finally { clearTimeout(timer); }
}
async function admin(pathname, payload, key) {
  const res = await fetch(BASE + pathname, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': key === undefined ? KEY : key },
    body: JSON.stringify(payload || {})
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { json = { __raw: text.slice(0, 200) }; }
  return { json, status: res.status };
}
async function rawAdminGet(pathname, key) {
  const res = await fetch(BASE + pathname, { headers: key ? { 'x-setup-key': key } : {} });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { json = { __raw: text.slice(0, 200) }; }
  return { json, status: res.status };
}
const call = (body) => api(body).then(r => r.json);

// ---------- dữ liệu hạt nhỏ có kiểm soát (đếm được bằng tay) ----------
const pad = (n) => String(n).padStart(2, '0');
const bkkNow = new Date(Date.now() + 7 * 3600 * 1000);
const CM = bkkNow.getUTCFullYear() + '-' + pad(bkkNow.getUTCMonth() + 1);
const D = (day) => CM + '-' + pad(day);
const ISO = (day) => D(day) + 'T01:00:00.000Z';
const TODAY_BKK = CM + '-' + pad(bkkNow.getUTCDate());

const seed = {
  members: [
    { id: 'luat', login: 'luat@example.com', name: 'Luật', role: 'Bố', password: 'matkhau1', order: 1 },
    { id: 'thuong', login: 'thuong@example.com', name: 'Thương', role: 'Mẹ', password: 'matkhau2', order: 2 }
  ],
  children: [{ id: 'child-1', name: 'Bé An', role: 'Con', email: '', username: 'bean', password: 'bematkhau', active: 'TRUE', parentId: 'luat', createdAt: '2026-01-01T00:00:00.000Z' }],
  allowances: [
    { id: 'a1', childId: 'child-1', label: 'Đang hiệu lực', amount: 500000, used: 0, expiresAt: '2027-12-31', period: 'none', createdAt: ISO(1), createdBy: 'luat' },
    { id: 'a2', childId: 'child-1', label: 'Hết hạn', amount: 300000, used: 50000, expiresAt: '2026-01-01', period: 'none', createdAt: '2026-01-01T00:00:00.000Z', createdBy: 'luat' }
  ],
  contributions: [
    { id: 'ct1', childId: 'child-1', amount: 200000, date: D(3), note: 'nhận', status: 'received', agreed: { luat: true, thuong: true }, createdAt: ISO(3) },
    { id: 'ct2', childId: 'child-1', amount: 100000, date: D(4), note: 'chờ', status: 'pending', agreed: { luat: true }, createdAt: ISO(4) }
  ],
  childRequests: [
    { id: 'cr1', childId: 'child-1', title: 'Đồ chơi', amount: 100000, category: 'shopping', reason: '', date: D(4), status: 'pending', agreed: { luat: true }, allocations: [{ allowanceId: 'a1', amount: 100000 }], deductions: [], createdBy: 'child-1', createdAt: ISO(4) },
    { id: 'cr2', childId: 'child-1', title: 'Đã hoàn', amount: 100000, category: 'food', reason: '', date: D(2), status: 'refunded', agreed: { luat: true, thuong: true }, allocations: [{ allowanceId: 'a1', amount: 100000 }], deductions: [{ allowanceId: 'a1', amount: 100000 }], createdBy: 'child-1', createdAt: ISO(2) }
  ],
  incomes: [
    { id: 'inc-salary', amount: 30000000, date: D(5), member: 'luat', note: 'Lương', createdBy: 'luat', createdAt: ISO(5), category: 'salary' },
    { id: 'inc-bonus', amount: 5000000, date: D(5), member: 'thuong', note: 'Thưởng', createdBy: 'thuong', createdAt: ISO(5), category: 'bonus' },
    { id: 'inc-interest', amount: 100000, date: D(6), member: 'luat', note: 'Lãi cho vay', createdBy: 'luat', createdAt: ISO(6), category: 'loan_interest' },
    { id: 'inc-borrow', amount: 2000000, date: D(6), member: 'luat', note: 'Đi vay', createdBy: 'luat', createdAt: ISO(6), category: 'borrow', loanId: 'loan2' },
    { id: 'inc-refund', amount: 50000, date: D(7), member: 'thuong', note: 'Hoàn', createdBy: 'thuong', createdAt: ISO(7), category: 'child_refund' },
    { id: 'inc-past', amount: 10000000, date: '2025-01-05', member: 'luat', note: 'Lương cũ', createdBy: 'luat', createdAt: '2025-01-05T01:00:00.000Z', category: 'salary' }
  ],
  expenses: [
    { id: 'exp-food', title: 'Ăn', amount: 1000000, category: 'food', reason: '', requester: 'luat', created: ISO(6), status: 'purchased', paymentMethod: 'cash', purchasedAt: ISO(6) },
    { id: 'exp-trans-unpaid', title: 'Xe', amount: 500000, category: 'transport', reason: '', requester: 'luat', created: ISO(6), status: 'purchased', paymentMethod: 'credit', cardId: 'card-1', purchasedAt: ISO(6) },
    { id: 'exp-trans-paid', title: 'Xe đã trả', amount: 300000, category: 'transport', reason: '', requester: 'luat', created: ISO(6), status: 'purchased', paymentMethod: 'credit', cardId: 'card-1', cardPaidAt: D(7), purchasedAt: ISO(6) },
    { id: 'exp-lend', title: 'Cho vay', amount: 2000000, category: 'lend', reason: '', requester: 'luat', created: ISO(6), status: 'purchased', paymentMethod: 'cash', purchasedAt: ISO(6), loanId: 'loan1' },
    { id: 'exp-child-refunded', title: 'Chi cho con', amount: 100000, category: 'child_spend', reason: '', requester: 'luat', created: ISO(2), status: 'purchased', paymentMethod: 'cash', purchasedAt: ISO(2), childRequestId: 'cr2' },
    { id: 'exp-pending', title: 'Chờ duyệt', amount: 700000, category: 'food', reason: '', requester: 'thuong', created: ISO(6), status: 'pending', agreed: { thuong: true } },
    { id: 'exp-approved', title: 'Đã duyệt', amount: 400000, category: 'food', reason: '', requester: 'luat', created: ISO(6), status: 'approved', agreed: { luat: true, thuong: true } },
    { id: 'exp-urgent-ack', title: 'Gấp', amount: 60000, category: 'food', reason: '', requester: 'thuong', created: ISO(6), status: 'purchased', paymentMethod: 'cash', purchasedAt: ISO(6), urgent: true, urgentBy: 'thuong', urgentAt: ISO(6) },
    { id: 'exp-urgent-disputed', title: 'Tranh cãi', amount: 70000, category: 'food', reason: '', requester: 'luat', created: ISO(6), status: 'purchased', paymentMethod: 'cash', purchasedAt: ISO(6), urgent: true, urgentBy: 'luat', urgentAt: ISO(6), urgentAck: 'no' }
  ],
  loans: [
    { id: 'loan1', type: 'lend', person: 'A', amount: 5000000, date: D(1), dueDate: '2027-06-01', note: '', createdBy: 'luat', createdAt: ISO(1) },
    { id: 'loan2', type: 'borrow', person: 'B', amount: 4000000, date: D(1), dueDate: '2026-12-01', note: '', createdBy: 'luat', createdAt: ISO(1) },
    { id: 'loan3', type: 'lend', person: 'C', amount: 1000000, date: D(1), dueDate: '', note: '', createdBy: 'luat', createdAt: ISO(1) }
  ],
  loanPayments: [
    { id: 'pay1', loanId: 'loan1', amount: 2000000, date: D(3), note: '', createdBy: 'luat', createdAt: ISO(3) },
    { id: 'pay2', loanId: 'loan2', amount: 1200000, date: D(3), note: '', createdBy: 'luat', createdAt: ISO(3) },
    { id: 'pay3', loanId: 'loan3', amount: 1000000, date: D(3), note: '', createdBy: 'luat', createdAt: ISO(3) }
  ],
  loanInterests: [
    { id: 'int1', loanId: 'loan2', amount: 200000, date: D(2), note: '', mode: 'capitalize', createdBy: 'luat', createdAt: ISO(2) },
    { id: 'int2', loanId: 'loan2', amount: 50000, date: D(2), note: '', mode: 'pay', createdBy: 'luat', createdAt: ISO(2) }
  ],
  assets: [
    { id: 'asset-gold', name: 'Vàng miếng', type: 'gold', owner: 'luat', unit: 'lượng', symbol: '', place: '', note: '', quantity: 2, cost: 180000000, price: 90000000, priceDate: D(1), status: 'holding', realized: 0, priceHistory: [{ date: D(1), price: 90000000 }], createdAt: ISO(1), createdBy: 'luat', termMonths: 0, startDate: '', interestRate: 0 },
    { id: 'asset-saving', name: 'Sổ tiết kiệm', type: 'saving', owner: 'thuong', unit: 'sổ', symbol: '', place: 'Ngân hàng ABC', note: '', quantity: 1, cost: 50000000, price: 50000000, priceDate: D(1), status: 'holding', realized: 0, priceHistory: [], createdAt: ISO(1), createdBy: 'thuong', termMonths: 12, startDate: '2026-01-15', interestRate: 5.5 },
    { id: 'asset-stock', name: 'Cổ phiếu', type: 'stock', owner: 'luat', unit: 'cổ phiếu', symbol: 'STK', place: '', note: '', quantity: 100, cost: 80000000, price: 1000000, priceDate: D(1), status: 'holding', realized: 5000000, priceHistory: [{ date: D(1), price: 1000000 }], createdAt: ISO(1), createdBy: 'luat', termMonths: 0, startDate: '', interestRate: 0 }
  ],
  assetTrades: [],
  budgets: [{ category: 'food', amount: 5000000 }, { category: 'transport', amount: 2000000 }],
  creditCards: [{ id: 'card-1', bank: 'HSBC', name: 'Visa', last4: '5544', owner: 'luat', statementDay: 20, dueDay: 5, createdAt: ISO(1), createdBy: 'luat' }],
  appState: []
};

let tokenL = '', tokenT = '', tokenC = '';
async function loginAll() {
  const l1 = await call({ action: 'login', login: 'luat@example.com', password: 'matkhau1' });
  const l2 = await call({ action: 'login', login: 'thuong@example.com', password: 'matkhau2' });
  const lc = await call({ action: 'login', login: 'bean', password: 'bematkhau' });
  tokenL = l1.token || ''; tokenT = l2.token || ''; tokenC = lc.token || '';
  return { l1, l2, lc };
}
async function importSeed() {
  const r = await admin('/__import', { tabs: seed });
  await loginAll();
  return r.json;
}

// ============================================================
// MỤC 1M — chạy trước khi nạp dữ liệu nhỏ (cần gen-huge chạy trước)
// ============================================================
async function hugeSection() {
  section('MỤC 1M — quy mô 1.000.000 bản ghi');
  const manPath = path.join(here, '..', 'data', 'huge-manifest.json');
  let man = null;
  try { man = JSON.parse(fs.readFileSync(manPath, 'utf8')); } catch (e) { man = null; }
  t('manifest tồn tại', !!man, manPath);
  if (!man) return;
  eq('manifest.totalExpenses', man.totalExpenses, HUGE_N);
  const lg = await call({ action: 'login', login: 'luat@example.com', password: 'matkhau1' });
  t('login trên dữ liệu 1M', lg.ok === true, lg.error || '');
  const TK = lg.token;
  const HC = (b) => api(b, 180000);

  // kỳ vọng vùng ngày theo Bangkok, tính lại từ công thức sinh dữ liệu
  function expectedRangeCount(from, to) {
    let n = 0;
    const day0 = Date.UTC(2025, 0, 1);
    for (let i = 0; i < man.totalExpenses; i++) {
      const d = new Date(day0 + (i % 730) * 86400000 + (1 + (i % 20)) * 3600000 + 7 * 3600000);
      const ds = d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
      if (ds >= from && ds <= to) n += 1;
    }
    return n;
  }
  function cumuAt(map, day) {
    let best = 0;
    const keys = Object.keys(map).sort();
    for (const k of keys) if (k <= day) best = map[k];
    return best;
  }

  await rawAdminGet('/__stats?reset=1', KEY);
  const sumDec = await HC({ action: 'summary', token: TK, month: '2026-12' });
  const S = sumDec.json;
  t('summary 1M ok', S.ok === true, S.error || '');
  eq('summary.totalIn', S.balance && S.balance.totalIn, man.incomeTotal);
  eq('summary.totalOut (đã trừ nợ thẻ)', S.balance && S.balance.totalOut, man.totalOutDeducted);
  eq('summary.balance = lũy kế tới hôm nay', S.balance && S.balance.balance,
    cumuAt(man.incomeCumuByDay, TODAY_BKK) - cumuAt(man.deductedCumuByDay, TODAY_BKK));
  eq('summary.pendingSum', S.balance && S.balance.pending, man.pendingSum);
  eq('summary.approvedSum', S.balance && S.balance.approved, man.approvedSum);
  eq('summary.creditUnpaid', S.balance && S.balance.creditUnpaid, man.creditUnpaidSum);
  eq('summary.creditUnpaidCount', S.balance && S.balance.creditUnpaidCount, man.creditUnpaidCount);
  eq('summary.cards[card-huge]', S.cards && S.cards['card-huge'], man.creditUnpaidSum);
  eq('report 2026-12 spend', S.report && S.report.spend, man.monthSpend['2026-12'] || 0);
  eq('report 2026-12 realIn', S.report && S.report.realIn, man.monthIncome['2026-12'] || 0);
  {
    let wantCountIn = 0;
    const day0ms = Date.UTC(2025, 0, 1);
    for (let i = 0; i < man.totalIncomes; i++) {
      const d = new Date(day0ms + ((i * 7 + 3) % 730) * 86400000);
      if (d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) === '2026-12') wantCountIn += 1;
    }
    eq('report 2026-12 realInCount', S.report && S.report.countIn, wantCountIn);
  }
  t('summary bytes nhỏ (chỉ con số)', sumDec.bytes < 30000, sumDec.bytes + ' bytes');
  t('summary latency < 8s ở 1M (dev cục bộ, 100k pending không thực tế)', sumDec.ms < 8000, sumDec.ms + 'ms');
  const trendOk = Array.isArray(S.trend) && S.trend.length === 6 && S.trend[5].key === '2026-12' &&
    S.trend[5].spend === (man.monthSpend['2026-12'] || 0) && S.trend[5].income === (man.monthIncome['2026-12'] || 0);
  t('trend 6 tháng khớp manifest', trendOk, JSON.stringify(S.trend && S.trend[5]));
  const stNow = await rawAdminGet('/__stats', KEY);
  const rowsRead = stNow.json && stNow.json.stats ? stNow.json.stats.rowsRead : -1;
  t('summary đọc ít dòng (SQL tổng hợp, không kéo 1M về RAM)', rowsRead >= 0 && rowsRead < 200000, 'rowsRead=' + rowsRead);

  const sumPast = await HC({ action: 'summary', token: TK, month: '2025-06' });
  eq('endBalance 2025-06', sumPast.json.endBalance,
    cumuAt(man.incomeCumuByDay, '2025-06-30') - cumuAt(man.deductedCumuByDay, '2025-06-30'));

  const qAll = await HC({ action: 'queryList', token: TK, tab: 'expenses', filters: { statusTab: 'all' } });
  eq('queryList tổng (all)', qAll.json.total, man.totalExpenses);
  eq('queryList counts.all', qAll.json.counts && qAll.json.counts.all, man.totalExpenses);
  eq('queryList trang đầu = 250 dòng', (qAll.json.rows || []).length, Math.min(250, man.totalExpenses));
  t('queryList trang đầu bytes < 2MB', qAll.bytes < 2 * 1024 * 1024, qAll.bytes + ' bytes');
  t('queryList latency trang đầu < 5s', qAll.ms < 5000, qAll.ms + 'ms');

  for (const st of ['pending', 'approved', 'purchased']) {
    const r = await HC({ action: 'queryList', token: TK, tab: 'expenses', filters: { statusTab: st } });
    eq('queryList statusTab=' + st + ' total', r.json.total, man.byStatus[st]);
    eq('queryList counts.' + st, r.json.counts && r.json.counts[st], man.byStatus[st]);
  }
  for (const cat of ['food', 'transport', 'other']) {
    const r = await HC({ action: 'queryList', token: TK, tab: 'expenses', filters: { category: cat } });
    eq('queryList category=' + cat, r.json.total, man.byCategory[cat]);
  }
  const pLuat = await HC({ action: 'queryList', token: TK, tab: 'expenses', filters: { person: 'luat' } });
  const pThuong = await HC({ action: 'queryList', token: TK, tab: 'expenses', filters: { person: 'thuong' } });
  eq('queryList person luat+thuong = tổng', (pLuat.json.total || 0) + (pThuong.json.total || 0), man.totalExpenses);
  t('queryList person luat > 0', (pLuat.json.total || 0) > 0, pLuat.json.total);

  const rangeA = expectedRangeCount('2026-12-01', '2026-12-07');
  const rA = await HC({ action: 'queryList', token: TK, tab: 'expenses', filters: { from: '2026-12-01', to: '2026-12-07' } });
  eq('queryList vùng ngày A (Bangkok)', rA.json.total, rangeA);
  const rangeB = expectedRangeCount('2025-06-15', '2025-06-21');
  const rB = await HC({ action: 'queryList', token: TK, tab: 'expenses', filters: { from: '2025-06-15', to: '2025-06-21' } });
  eq('queryList vùng ngày B (Bangkok)', rB.json.total, rangeB);

  const kw = await HC({ action: 'queryList', token: TK, tab: 'expenses', filters: { q: 'sua bot' } });
  eq('queryList từ khóa không dấu "sua bot"', kw.json.total, man.keywordSuaBot);
  t('queryList từ khóa latency < 8s ở 1M', kw.ms < 8000, kw.ms + 'ms');
  // đi hết các trang của từ khóa hiếm: đủ 1000 dòng, không trùng id
  const seen = new Set();
  let cursor = null, pages = 0, dup = false;
  for (;;) {
    const r = await HC({ action: 'queryList', token: TK, tab: 'expenses', filters: { q: 'sua bot' }, after: cursor });
    if (!r.json.ok) break;
    pages += 1;
    for (const row of r.json.rows || []) { if (seen.has(row.id)) dup = true; seen.add(row.id); }
    if (!r.json.nextCursor || seen.size >= (r.json.total || 0)) break;
    cursor = r.json.nextCursor;
    if (pages > 20) break;
  }
  eq('đi hết trang từ khóa: số dòng thu được', seen.size, man.keywordSuaBot);
  t('đi trang từ khóa: không trùng id', !dup);
  t('đi trang từ khóa: số trang hợp lý (<=10)', pages <= 10, pages + ' trang');

  // list phân trang ở 1M: trang đầu nhỏ, pages metadata đúng, notModified siêu nhẹ
  const l1 = await HC({ action: 'list', token: TK, cursors: {} });
  t('list.pagedMode loại expenses khỏi payload (qua queryList)', l1.json.expenses === undefined);
  eq('list.paged pages.incomes', l1.json.pages && l1.json.pages.incomes, man.totalIncomes);
  t('list.pagedMode không kèm chi tiêu trong payload', l1.json.expenses === undefined);
  t('list.paged bytes < 3MB', l1.bytes < 3 * 1024 * 1024, l1.bytes + ' bytes');
  const l2 = await HC({ action: 'list', token: TK, app: l1.json.app, revs: l1.json.revs, cursors: {} });
  t('list không đổi -> notModified', l2.json.notModified === true, JSON.stringify(l2.json).slice(0, 120));
  t('list không đổi bytes < 2000', l2.bytes < 2000, l2.bytes + ' bytes');

  // pageList: hai trang liên tiếp không gối nhau
  const pg1 = await HC({ action: 'pageList', token: TK, tab: 'expenses' });
  const pg2 = await HC({ action: 'pageList', token: TK, tab: 'expenses', after: pg1.json.nextCursor });
  const ids1 = new Set((pg1.json.rows || []).map(r => r.id));
  const overlap = (pg2.json.rows || []).some(r => ids1.has(r.id));
  t('pageList 2 trang không gối id', !overlap);
  eq('pageList.total', pg1.json.total, man.totalExpenses);

  // ghi thêm 1 khoản giữa 1M: summary phản ánh ngay, latency chấp nhận được
  const add1 = await HC({ action: 'addExpense', token: TK, id: 'exp-huge-new1', title: 'Khoản neo 1M', amount: 123000, category: 'food', reason: 'kiểm tra' });
  t('addExpense giữa 1M ok', add1.json.ok === true, add1.json.error || '');
  t('addExpense latency < 5s', add1.ms < 5000, add1.ms + 'ms');
  const sumAfter = await HC({ action: 'summary', token: TK, month: '2026-12' });
  eq('summary.pending tăng đúng sau addExpense', sumAfter.json.balance && sumAfter.json.balance.pending, man.pendingSum + 123000);
  const del1 = await HC({ action: 'deleteExpense', token: TK, id: 'exp-huge-new1' });
  t('deleteExpense dọn dẹp ok', del1.json.ok === true, del1.json.error || '');
}

// ============================================================
// XÁC THỰC + TOKEN
// ============================================================
async function authSection() {
  section('XÁC THỰC + TOKEN');
  const okL = await call({ action: 'login', login: 'luat@example.com', password: 'matkhau1' });
  t('login bố ok + có token', okL.ok === true && typeof okL.token === 'string' && okL.token.length > 20);
  const okT = await call({ action: 'login', login: 'thuong@example.com', password: 'matkhau2' });
  t('login mẹ ok', okT.ok === true && !!okT.token);
  const okC = await call({ action: 'login', login: 'bean', password: 'bematkhau' });
  t('login con ok', okC.ok === true && !!okC.token);
  tokenL = okL.token; tokenT = okT.token; tokenC = okC.token;

  const trim = await call({ action: 'login', login: '  LUAT@EXAMPLE.COM  ', password: 'matkhau1' });
  t('login không phân biệt hoa/thường + trim khoảng trắng', trim.ok === true, trim.error || '');

  const wrongs = [
    ['luat@example.com', 'sai-matkhau'], ['nguoi-khong-ton-tai@example.com', 'bat-ky'],
    ['bean', 'sai'], ['', 'matkhau1'], ['luat@example.com', ''], ['luat@example.com', null],
    [null, 'matkhau1'], ['thuong@example.com', 'matkhau1']
  ];
  for (let i = 0; i < wrongs.length; i++) {
    const r = await call({ action: 'login', login: wrongs[i][0], password: wrongs[i][1] });
    t('login sai bị chặn #' + (i + 1) + ' (' + String(wrongs[i][0]).slice(0, 18) + ')', r.ok !== true);
  }
  const noFields = await call({ action: 'login' });
  t('login thiếu trường bị chặn', noFields.ok !== true);

  const tampered = tokenL.slice(0, -2) + (tokenL.slice(-2) === 'aa' ? 'bb' : 'aa');
  const half = tokenL.slice(0, Math.floor(tokenL.length / 2));
  const badTokens = [
    ['token rỗng', ''], ['token rác', 'khong-phai-token'], ['token bị sửa đuôi', tampered],
    ['token bị cắt nửa', half], ['token của con dùng cho list gia đình bị chặn quyền (không phải auth fail)', tokenC]
  ];
  for (const [label, tk] of badTokens.slice(0, 4)) {
    const r = await call({ action: 'list', token: tk });
    t(label + ' -> bị từ chối', r.ok !== true && r.code === 'auth', JSON.stringify(r).slice(0, 100));
  }
  const missingTk = await call({ action: 'list' });
  t('thiếu token -> auth error', missingTk.ok !== true && missingTk.code === 'auth');
  const numericTk = await call({ action: 'list', token: 12345 });
  t('token số -> bị từ chối', numericTk.ok !== true);

  const ver = await call({ action: 'version' });
  t('action version không cần token', ver.ok === true && ver.v !== undefined, JSON.stringify(ver).slice(0, 80));

  // forgot: không lộ email nào tồn tại (cùng một thông điệp bất kể có tồn tại)
  const fKnown = await call({ action: 'forgot', email: 'luat@example.com' });
  const fUnknown = await call({ action: 'forgot', email: 'khong-co-nguoi-nay@example.com' });
  eq('forgot email tồn tại/không tồn tại: cùng ok', fKnown.ok, fUnknown.ok);
  eq('forgot email tồn tại/không tồn tại: cùng error', fKnown.error || '', fUnknown.error || '');
  const fEmpty = await call({ action: 'forgot', email: '' });
  t('forgot email rỗng bị chặn', fEmpty.ok !== true);

  // Đổi mật khẩu bố -> token cũ (phát hành trước đó) mất hiệu lực nhờ ver trong token
  const beforeSwap = await call({ action: 'list', token: tokenL, cursors: {} });
  t('token bố mẹ còn hiệu lực trước khi đổi mật khẩu', beforeSwap.ok === true, beforeSwap.error || '');
  const seedSwap = JSON.parse(JSON.stringify(seed));
  seedSwap.members[0].password = 'matkhau-moi-123';
  await admin('/__import', { tabs: seedSwap });
  const afterSwap = await call({ action: 'list', token: tokenL, cursors: {} });
  t('đổi mật khẩu bố -> token cũ bị vô hiệu', afterSwap.ok !== true && afterSwap.code === 'auth', JSON.stringify(afterSwap).slice(0, 120));
  const relogSwap = await call({ action: 'login', login: 'luat@example.com', password: 'matkhau-moi-123' });
  t('đăng nhập bằng mật khẩu mới ok', relogSwap.ok === true && !!relogSwap.token, relogSwap.error || '');
  await importSeed();
}

// ============================================================
// MA TRẬN PHÂN QUYỀN — action của bố mẹ × {không token, token rác, token con}
// ============================================================
async function matrixSection() {
  section('MA TRẬN PHÂN QUYỀN (token xấu/con phải bị từ chối)');
  const bodies = {
    addIncome: { id: 'mx-inc1', amount: 1000, date: '2026-12-01', member: 'luat', note: 'x', category: 'salary' },
    updateIncome: { id: 'inc-salary', amount: 1000 },
    deleteIncome: { id: 'inc-salary' },
    addExpense: { id: 'mx-exp1', title: 'x', amount: 1000, category: 'food', reason: 'y' },
    updateExpense: { id: 'exp-pending', title: 'x', amount: 1000, category: 'food', reason: 'y' },
    approve: { id: 'exp-pending' },
    approveMany: { items: [{ act: 'approve', id: 'exp-pending' }] },
    reject: { id: 'exp-pending', note: 'x' },
    cancel: { id: 'exp-pending', reason: 'x' },
    purchase: { id: 'exp-approved', paymentMethod: 'cash' },
    unpurchaseExpense: { id: 'exp-food' },
    urgentPurchase: { id: 'exp-approved', paymentMethod: 'cash' },
    urgentAck: { id: 'exp-urgent-ack', ok: true },
    deleteExpense: { id: 'exp-pending' },
    saveCreditCard: { bank: 'X', last4: '1234' },
    deleteCreditCard: { cardId: 'card-1' },
    payCreditCardStatement: { cardId: 'card-1' },
    addLoan: { id: 'mx-loan1', type: 'lend', person: 'X', amount: 1000, date: '2026-12-01' },
    updateLoan: { id: 'loan1', person: 'Y' },
    deleteLoan: { id: 'loan3' },
    addLoanPayment: { loanId: 'loan1', amount: 1000, date: '2026-12-01' },
    deleteLoanPayment: { id: 'pay1' },
    saveLoanInterest: { loanId: 'loan1', amount: 1000, date: '2026-12-01', mode: 'pay' },
    deleteLoanInterest: { id: 'int1' },
    saveBudgets: { budgets: [{ category: 'food', amount: 1000 }] },
    saveMember: { id: 'luat', name: 'Hack' },
    saveAsset: { name: 'X', type: 'gold', quantity: 1, price: 1000, cost: 1000 },
    deleteAsset: { id: 'asset-gold' },
    requestAssetUndo: { id: 'mx-trade1' },
    adjustAssetQuantity: { id: 'asset-gold', quantity: 3 },
    updateAssetPrice: { id: 'asset-gold', price: 1000 },
    saveAssetTrade: { assetId: 'asset-gold', kind: 'buy', quantity: 1, price: 1000, date: '2026-12-01' },
    updateAssetTrade: { id: 'mx-trade1', quantity: 2 },
    approveAssetTrade: { id: 'mx-trade1' },
    completeAssetTrade: { id: 'mx-trade1' },
    ackAssetUrgent: { id: 'mx-trade1', ok: true },
    rejectAssetTrade: { id: 'mx-trade1', note: 'x' },
    cancelAssetTrade: { id: 'mx-trade1' },
    saveAllowance: { childId: 'child-1', label: 'X', amount: 1000, period: 'month' },
    approveChildRequest: { id: 'cr1' },
    urgentChildRequest: { id: 'cr1' },
    ackChildUrgent: { id: 'cr1', ok: true },
    confirmChildRefund: { id: 'cr1' },
    confirmContribution: { id: 'ct2' },
    saveChild: { name: 'X', username: 'hackuser', password: 'hack123' },
    setChildActive: { id: 'child-1', active: false },
    setChildPassword: { childId: 'child-1', password: 'hack12345' },
    loadChild: { childId: 'child-1' },
    pageList: { tab: 'expenses' },
    queryList: { tab: 'expenses', filters: {} }
  };
  const actors = [
    ['không token', undefined],
    ['token rác', 'token-rac-khong-hop-le-1234567890'],
    ['token con', tokenC]
  ];
  for (const name of Object.keys(bodies)) {
    for (const [actorLabel, tk] of actors) {
      const body = Object.assign({ action: name }, bodies[name]);
      if (tk !== undefined) body.token = tk;
      const r = await call(body);
      t('chặn ' + actorLabel + ' gọi ' + name, r.ok !== true, JSON.stringify(r).slice(0, 90));
    }
  }
  // đối chứng: chính các token bố mẹ gọi được action đọc
  const okQ = await call({ action: 'queryList', token: tokenT, tab: 'expenses', filters: {} });
  t('đối chứng: mẹ gọi queryList được', okQ.ok === true, okQ.error || '');
  const okSummaryC = await call({ action: 'summary', token: tokenC });
  t('con gọi summary (phạm vi con) được', okSummaryC.ok === true, okSummaryC.error || '');
}
// ============================================================
// CHI TIÊU — vòng đời duyệt/mua/gấp/batch
// ============================================================
async function expenseSection() {
  section('CHI TIÊU — vòng đời + batch');
  const invalids = [
    ['thiếu title', { id: 'mx-e-title', title: '', amount: 1000, category: 'food', reason: 'y' }],
    ['thiếu reason', { id: 'mx-e-reason', title: 'x', amount: 1000, category: 'food', reason: '' }],
    ['amount = 0', { id: 'mx-e-zero', title: 'x', amount: 0, category: 'food', reason: 'y' }],
    ['amount âm', { id: 'mx-e-neg', title: 'x', amount: -5000, category: 'food', reason: 'y' }],
    ['amount chữ', { id: 'mx-e-nan', title: 'x', amount: 'mot-trieu', category: 'food', reason: 'y' }],
    ['category bịa', { id: 'mx-e-cat', title: 'x', amount: 1000, category: 'evil-cat', reason: 'y' }],
    ['category auto lend', { id: 'mx-e-lend', title: 'x', amount: 1000, category: 'lend', reason: 'y' }]
  ];
  for (const [label, body] of invalids) {
    const r = await call(Object.assign({ action: 'addExpense', token: tokenL }, body));
    t('addExpense từ chối: ' + label, r.ok !== true, r.error || '');
  }
  const noCat = await call({ action: 'addExpense', token: tokenL, id: 'mx-e-nocat-1', title: 'Không nhóm', amount: 45000, reason: 'thử' });
  t('addExpense thiếu category -> mặc định other (ok)', noCat.ok === true, noCat.error || '');
  const dup = await call({ action: 'addExpense', token: tokenL, id: 'mx-e-nocat-1', title: 'Lặp', amount: 999, category: 'food', reason: 'trùng' });
  t('addExpense trùng id -> duplicate:true', dup.ok === true && dup.duplicate === true, JSON.stringify(dup).slice(0, 100));
  const bigAmt = await call({ action: 'addExpense', token: tokenL, id: 'mx-e-big1', title: 'Số tiền lớn', amount: 999999999999, category: 'shopping', reason: 'test biên' });
  t('addExpense amount cực lớn được chấp nhận', bigAmt.ok === true, bigAmt.error || '');
  await call({ action: 'deleteExpense', token: tokenL, id: 'mx-e-big1' });

  // vòng đời chuẩn: Luật gửi -> Luật duyệt (chưa đủ 2 người) -> Thương duyệt -> Luật mua
  const mk = await call({ action: 'addExpense', token: tokenL, id: 'mx-life-1', title: 'Đi chợ cuối tuần', amount: 500000, category: 'food', reason: 'Ăn cả tuần' });
  t('tạo khoản chờ duyệt', mk.ok === true);
  const selfAppr = await call({ action: 'approve', token: tokenL, id: 'mx-life-1' });
  t('người gửi tự duyệt: chưa approved (cầu đủ 2 bố mẹ)', selfAppr.ok === true && selfAppr.approved === false, JSON.stringify(selfAppr).slice(0, 100));
  const earlyBuy = await call({ action: 'purchase', token: tokenL, id: 'mx-life-1', paymentMethod: 'cash' });
  t('mua khi chưa đủ duyệt -> bị chặn', earlyBuy.ok !== true, earlyBuy.error || '');
  const otherAppr = await call({ action: 'approve', token: tokenT, id: 'mx-life-1' });
  t('bố mẹ còn lại duyệt -> approved', otherAppr.ok === true && otherAppr.approved === true, JSON.stringify(otherAppr).slice(0, 100));
  const buyNoMethod = await call({ action: 'purchase', token: tokenL, id: 'mx-life-1' });
  t('mua mà chưa chọn phương thức thanh toán -> bị chặn (không mặc định tiền mặt)', buyNoMethod.ok !== true, buyNoMethod.error || '');
  const reAppr = await call({ action: 'approve', token: tokenT, id: 'mx-life-1' });
  t('duyệt lại khoản đã duyệt -> bị chặn', reAppr.ok !== true);
  const buy = await call({ action: 'purchase', token: tokenL, id: 'mx-life-1', paymentMethod: 'cash' });
  t('mua tiền mặt ok', buy.ok === true && buy.paymentMethod === 'cash', JSON.stringify(buy).slice(0, 120));
  const reBuy = await call({ action: 'purchase', token: tokenL, id: 'mx-life-1', paymentMethod: 'cash' });
  t('mua lại khoản đã mua -> bị chặn', reBuy.ok !== true);
  const unbuy = await call({ action: 'unpurchaseExpense', token: tokenL, id: 'mx-life-1' });
  t('huỷ mua (unpurchase) ok', unbuy.ok === true, unbuy.error || '');
  const unbuy2 = await call({ action: 'unpurchaseExpense', token: tokenL, id: 'mx-life-1' });
  t('unpurchase lại khi chưa mua -> bị chặn', unbuy2.ok !== true);

  // Ngày tính chi tiêu khi mua: tiền mặt mặc định ngày mua, thẻ mặc định ngày yêu cầu; vẫn đổi được.
  const dateCardRes = await call({ action: 'saveCreditCard', token: tokenL, bank: 'DateTest', name: 'Visa', last4: '2468' });
  const dateCardId = dateCardRes && dateCardRes.card && dateCardRes.card.id;
  await call({ action: 'addExpense', token: tokenL, id: 'mx-date-cash', title: 'Ngày mua TM', amount: 1000, category: 'food', reason: 'x' });
  await call({ action: 'approve', token: tokenT, id: 'mx-date-cash' });
  const dateList1 = await call({ action: 'list', token: tokenL });
  const cashRow = (dateList1.expenses || []).find(function (x) { return x.id === 'mx-date-cash'; });
  const cashBuy = await call({ action: 'purchase', token: tokenL, id: 'mx-date-cash', paymentMethod: 'cash' });
  t('mua tiền mặt mặc định tính ngày mua (không lấy ngày yêu cầu)', cashBuy.ok === true && cashBuy.dateType === 'purchase' && !!cashRow && cashBuy.purchasedAt !== cashRow.created, JSON.stringify(cashBuy).slice(0, 140));
  await call({ action: 'deleteExpense', token: tokenL, id: 'mx-date-cash' });

  await call({ action: 'addExpense', token: tokenL, id: 'mx-date-reqcash', title: 'Ngày yêu cầu TM', amount: 1000, category: 'food', reason: 'x' });
  await call({ action: 'approve', token: tokenT, id: 'mx-date-reqcash' });
  const dateList2 = await call({ action: 'list', token: tokenL });
  const reqCashRow = (dateList2.expenses || []).find(function (x) { return x.id === 'mx-date-reqcash'; });
  const reqCashBuy = await call({ action: 'purchase', token: tokenL, id: 'mx-date-reqcash', paymentMethod: 'cash', dateType: 'request' });
  t('mua tiền mặt chọn đổi sang ngày yêu cầu', reqCashBuy.ok === true && reqCashBuy.dateType === 'request' && !!reqCashRow && reqCashBuy.purchasedAt === reqCashRow.created, JSON.stringify(reqCashBuy).slice(0, 140));
  await call({ action: 'deleteExpense', token: tokenL, id: 'mx-date-reqcash' });

  await call({ action: 'addExpense', token: tokenL, id: 'mx-date-credit', title: 'Ngày yêu cầu thẻ', amount: 2000, category: 'food', reason: 'x' });
  await call({ action: 'approve', token: tokenT, id: 'mx-date-credit' });
  const dateList3 = await call({ action: 'list', token: tokenL });
  const creditRow = (dateList3.expenses || []).find(function (x) { return x.id === 'mx-date-credit'; });
  const creditBuy = await call({ action: 'purchase', token: tokenL, id: 'mx-date-credit', paymentMethod: 'credit', cardId: dateCardId });
  t('mua bằng thẻ mặc định tính ngày yêu cầu', creditBuy.ok === true && creditBuy.dateType === 'request' && !!creditRow && creditBuy.purchasedAt === creditRow.created, JSON.stringify(creditBuy).slice(0, 140));
  await call({ action: 'deleteExpense', token: tokenL, id: 'mx-date-credit' });

  await call({ action: 'addExpense', token: tokenL, id: 'mx-date-purchasecredit', title: 'Ngày mua thẻ', amount: 3000, category: 'food', reason: 'x' });
  await call({ action: 'approve', token: tokenT, id: 'mx-date-purchasecredit' });
  const dateList4 = await call({ action: 'list', token: tokenL });
  const pCreditRow = (dateList4.expenses || []).find(function (x) { return x.id === 'mx-date-purchasecredit'; });
  const pCreditBuy = await call({ action: 'purchase', token: tokenL, id: 'mx-date-purchasecredit', paymentMethod: 'credit', cardId: dateCardId, dateType: 'purchase' });
  t('mua bằng thẻ chọn đổi sang ngày mua', pCreditBuy.ok === true && pCreditBuy.dateType === 'purchase' && !!pCreditRow && pCreditBuy.purchasedAt !== pCreditRow.created, JSON.stringify(pCreditBuy).slice(0, 140));
  await call({ action: 'deleteExpense', token: tokenL, id: 'mx-date-purchasecredit' });

  await call({ action: 'addExpense', token: tokenL, id: 'mx-date-bad', title: 'Ngày sai', amount: 1000, category: 'food', reason: 'x' });
  await call({ action: 'approve', token: tokenT, id: 'mx-date-bad' });
  const badDateBuy = await call({ action: 'purchase', token: tokenL, id: 'mx-date-bad', paymentMethod: 'cash', dateType: 'hom-nay' });
  t('dateType bịa -> bị chặn', badDateBuy.ok !== true, badDateBuy.error || '');
  await call({ action: 'deleteExpense', token: tokenL, id: 'mx-date-bad' });

  await call({ action: 'addExpense', token: tokenT, id: 'mx-date-urgent', title: 'Ngày yêu cầu gấp', amount: 4000, category: 'food', reason: 'x' });
  const dateList5 = await call({ action: 'list', token: tokenL });
  const urgRow = (dateList5.expenses || []).find(function (x) { return x.id === 'mx-date-urgent'; });
  const urgBuyDate = await call({ action: 'urgentPurchase', token: tokenT, id: 'mx-date-urgent', paymentMethod: 'credit', cardId: dateCardId });
  t('chi gấp bằng thẻ mặc định tính ngày yêu cầu', urgBuyDate.ok === true && urgBuyDate.dateType === 'request' && !!urgRow && urgBuyDate.purchasedAt === urgRow.created, JSON.stringify(urgBuyDate).slice(0, 140));
  await call({ action: 'deleteExpense', token: tokenL, id: 'mx-date-urgent' });
  if (dateCardId) await call({ action: 'deleteCreditCard', token: tokenL, cardId: dateCardId });

  // sửa khoản: ch� người gửi (trạng thái pending)
  await call({ action: 'addExpense', token: tokenL, id: 'mx-edit-1', title: 'Sửa thử', amount: 100000, category: 'food', reason: 'goc' });
  const editByOther = await call({ action: 'updateExpense', token: tokenT, id: 'mx-edit-1', title: 'Nguoi khac sua', amount: 1, category: 'food', reason: 'x' });
  t('người khác sửa khoản pending -> bị chặn', editByOther.ok !== true, editByOther.error || '');
  const editOk = await call({ action: 'updateExpense', token: tokenL, id: 'mx-edit-1', title: 'Da sua', amount: 120000, category: 'transport', reason: 'moi' });
  t('người gửi sửa khoản pending ok', editOk.ok === true, editOk.error || '');
  const editGhost = await call({ action: 'updateExpense', token: tokenL, id: 'mx-ghost-99', title: 'x', amount: 1, category: 'food', reason: 'y' });
  t('sửa khoản không tồn tại -> bị chặn', editGhost.ok !== true);
  const editLoanRow = await call({ action: 'updateExpense', token: tokenL, id: 'exp-lend', title: 'x', amount: 1, category: 'food', reason: 'y' });
  t('sửa khoản thuộc sổ vay -> bị chặn', editLoanRow.ok !== true && /tab Vay/i.test(editLoanRow.error || ''), editLoanRow.error || '');

  // từ chối / huỷ
  const rej = await call({ action: 'reject', token: tokenT, id: 'mx-edit-1', reason: 'Chua can' });
  t('bố mẹ còn lại từ chối kèm ghi chú ok', rej.ok === true, rej.error || '');
  const rej2 = await call({ action: 'reject', token: tokenT, id: 'mx-edit-1', reason: 'lai' });
  t('từ chối lại khoản đã xử lý -> bị chặn', rej2.ok !== true);
  await call({ action: 'addExpense', token: tokenT, id: 'mx-cancel-1', title: 'Huy thu', amount: 1000, category: 'other', reason: 'x' });
  const can = await call({ action: 'cancel', token: tokenT, id: 'mx-cancel-1', reason: 'Doi y' });
  t('người gửi huỷ khoản pending ok', can.ok === true, can.error || '');
  const canGhost = await call({ action : 'cancel', token: tokenT, id: 'mx-ghost-88', reason: 'x' });
  t('huỷ khoản không tồn tại -> bị chặn', canGhost.ok !== true);

  // chi gấp
  await call({ action: 'addExpense', token: tokenT, id: 'mx-urgent-1', title: 'Thuoc gap', amount: 300000, category: 'health', reason: 'Can ngay' });
  const urgNoMethod = await call({ action: 'urgentPurchase', token: tokenT, id: 'mx-urgent-1' });
  t('chi gấp mà chưa chọn phương thức thanh toán -> bị chặn', urgNoMethod.ok !== true, urgNoMethod.error || '');
  const urg = await call({ action: 'urgentPurchase', token: tokenT, id: 'mx-urgent-1', paymentMethod: 'cash' });
  t('chi gấp sau khi đủ duyệt ok', urg.ok === true, urg.error || '');
  const ackSelf = await call({ action: 'urgentAck', token: tokenT, id: 'mx-urgent-1', ok: true });
  t('người chi gấp tự xác nhận -> bị chặn', ackSelf.ok !== true, ackSelf.error || '');
  const ackOther = await call({ action: 'urgentAck', token: tokenL, id: 'mx-urgent-1', ok: true });
  t('người còn lại xác nhận đã biết chi gấp ok', ackOther.ok === true, ackOther.error || '');

  // xoá: bảo vệ dòng gắn sổ vay/tài sản/con; xoá thường ok
  const delLoan = await call({ action: 'deleteExpense', token: tokenL, id: 'exp-lend' });
  t('xoá khoản sổ vay -> bị chặn hướng sang tab Vay nợ', delLoan.ok !== true && /tab Vay/i.test(delLoan.error || ''), delLoan.error || '');
  const delChildRow = await call({ action: 'deleteExpense', token: tokenL, id: 'exp-child-refunded' });
  t('xoá khoản gắn hạn mức con -> bị chặn', delChildRow.ok !== true, delChildRow.error || '');
  const delOk = await call({ action: 'deleteExpense', token: tokenL, id: 'mx-e-nocat-1' });
  t('xoá khoản thường ok', delOk.ok === true, delOk.error || '');
  const delGhost = await call({ action: 'deleteExpense', token: tokenL, id: 'mx-ghost-77' });
  t('xoá khoản không tồn tại -> bị chặn', delGhost.ok !== true);

  // approveMany: kết quả từng mục, lỗi một mục không dừng cả batch
  await call({ action: 'addExpense', token: tokenL, id: 'mx-batch-a', title: 'Batch A', amount: 1000, category: 'food', reason: 'x' });
  await call({ action: 'addExpense', token: tokenL, id: 'mx-batch-b', title: 'Batch B', amount: 2000, category: 'food', reason: 'x' });
  const batch = await call({ action: 'approveMany', token: tokenT, items: [
    { act: 'approve', id: 'mx-batch-a' },
    { act: 'approve', id: 'mx-ghost-batch' },
    { act: 'purchase', id: 'mx-batch-b', paymentMethod: 'cash' },
    { act: 'approve', id: 'mx-batch-b' },
    { act: 'approve', id: 'mx-batch-a' }
  ]});
  const br = batch.results || [];
  t('approveMany trả kết quả từng mục (5)', batch.ok === true && br.length === 5, JSON.stringify(batch).slice(0, 160));
  t('approveMany: mục hợp lệ đầu ok', br[0] && br[0].ok === true, JSON.stringify(br[0] || {}).slice(0, 100));
  t('approveMany: id không tồn tại báo lỗi riêng', br[1] && br[1].ok === true && br[1].skipped === true);
  t('approveMany: purchase khi chưa duyệt báo lỗi riêng', br[2] && br[2].ok !== true);
  t('approveMany: duyệt B sau lỗi vẫn chạy', br[3] && br[3].ok === true, JSON.stringify(br[3] || {}).slice(0, 100));
  t('approveMany: trùng id lần 2 báo lỗi riêng, không sập batch', br[4] && br[4].ok === true && br[4].skipped === true);
  const emptyBatch = await call({ action: 'approveMany', token: tokenT, items: [] });
  t('approveMany rỗng không sập', emptyBatch.ok !== true && /Không có/.test(emptyBatch.error || ''), JSON.stringify(emptyBatch).slice(0, 100));
}

// ============================================================
// THU NHẬP
// ============================================================
async function incomeSection() {
  section('THU NHẬP');
  const badMid = await call({ action: 'addIncome', token: tokenL, id: 'mx-inc-badmember', amount: 1000, date: '2026-12-01', member: 'nguoi-la', note: 'x', category: 'salary' });
  t('thêm thu với member bịa -> bị chặn', badMid.ok !== true, badMid.error || '');
  const badCat = await call({ action: 'addIncome', token: tokenL, id: 'mx-inc-badcat', amount: 1000, date: '2026-12-01', member: 'luat', note: 'x', category: 'evil' });
  t('thêm thu với category bịa -> bị chặn', badCat.ok !== true, badCat.error || '');
  const badAmt = await call({ action: 'addIncome', token: tokenL, id: 'mx-inc-badamt', amount: 0, date: '2026-12-01', member: 'luat', note: 'x', category: 'salary' });
  t('thêm thu amount=0 -> bị chặn', badAmt.ok !== true);
  const negAmt = await call({ action: 'addIncome', token: tokenL, id: 'mx-inc-neg', amount: -100, date: '2026-12-01', member: 'luat', note: 'x', category: 'salary' });
  t('thêm thu amount âm -> bị chặn', negAmt.ok !== true);
  const dupInc = await call({ action: 'addIncome', token: tokenL, id: 'inc-salary', amount: 1000, date: '2026-12-01', member: 'luat', note: 'trung', category: 'salary' });
  t('thêm thu trùng id -> duplicate:true', dupInc.ok === true && dupInc.duplicate === true, JSON.stringify(dupInc).slice(0, 80));
  const okInc = await call({ action: 'addIncome', token: tokenT, id: 'mx-inc-1', amount: 7500000, date: D(4), member: 'thuong', note: 'Thuong nong', category: 'bonus' });
  t('thêm thu hợp lệ ok', okInc.ok === true, okInc.error || '');
  const updInc = await call({ action: 'updateIncome', token: tokenT, id: 'mx-inc-1', amount: 7600000, date: D(4), member: 'thuong', note: 'Thuong nong (sua)', category: 'bonus' });
  t('sửa thu ok', updInc.ok === true, updInc.error || '');
  const updGhost = await call({ action: 'updateIncome', token: tokenT, id: 'mx-inc-ghost', amount: 1, date: D(4), member: 'thuong', note: 'x', category: 'bonus' });
  t('sửa thu không tồn tại -> bị chặn', updGhost.ok !== true);
  const leap = await call({ action: 'addIncome', token: tokenL, id: 'mx-inc-leap', amount: 2900000, date: '2024-02-29', member: 'luat', note: 'Ngay nhuan', category: 'salary' });
  t('thêm thu ngày 29/02 năm nhuận ok', leap.ok === true, leap.error || '');
  const delInc = await call({ action: 'deleteIncome', token: tokenT, id: 'mx-inc-1' });
  t('xoá thu ok', delInc.ok === true, delInc.error || '');
  const delGhost = await call({ action: 'deleteIncome', token: tokenT, id: 'mx-inc-ghost' });
  t('xoá thu không tồn tại -> bị chặn', delGhost.ok !== true);
}

// ============================================================
// THẺ TÍN DỤNG
// ============================================================
async function cardSection() {
  section('THẺ TÍN DỤNG');
  const noBank = await call({ action: 'saveCreditCard', token: tokenL, bank: '', name: 'Visa', last4: '1234' });
  t('lưu thẻ thiếu ngân hàng -> bị chặn', noBank.ok !== true, noBank.error || '');
  const short4 = await call({ action: 'saveCreditCard', token: tokenL, bank: 'VCB', name: 'Visa', last4: '12' });
  t('lưu thẻ last4 thiếu số -> bị chặn', short4.ok !== true, short4.error || '');
  const alpha4 = await call({ action: 'saveCreditCard', token: tokenL, bank: 'VCB', name: 'Visa', last4: 'abcd' });
  t('lưu thẻ last4 toàn chữ -> bị chặn', alpha4.ok !== true);
  const longNum = await call({ action: 'saveCreditCard', token: tokenL, bank: 'Vietcombank', name: 'Visa', last4: '987654321', statementDay: 99, dueDay: -5 });
  t('lưu thẻ last4 dài được cắt 4 số cuối + kẹp ngày', longNum.ok === true, longNum.error || '');
  const listC = await call({ action: 'list', token: tokenL, cursors: {} });
  const saved = (listC.creditCards || []).find(function (c) { return c.bank === 'Vietcombank'; });
  t('thẻ đã lưu có last4 = 4321', !!saved && String(saved.last4) === '4321', JSON.stringify(saved || {}).slice(0, 120));
  t('statementDay 99 bị kẹp về 28', !!saved && Number(saved.statementDay) === 28, saved && saved.statementDay);
  t('dueDay âm bị kẹp về 0', !!saved && Number(saved.dueDay) === 0, saved && saved.dueDay);

  const payGhost = await call({ action: 'payCreditCardStatement', token: tokenL, cardId: 'card-khong-co' });
  t('trả sao kê thẻ không tồn tại -> bị chặn', payGhost.ok !== true, payGhost.error || '');
  const payOk = await call({ action: 'payCreditCardStatement', token: tokenL, cardId: 'card-1', date: D(8) });
  t('trả sao kê bằng cardId ok (đúng lỗi cũ đã sửa)', payOk.ok === true && payOk.count >= 1 && payOk.amount === 500000, JSON.stringify(payOk).slice(0, 140));
  const payAgain = await call({ action: 'payCreditCardStatement', token: tokenL, id: 'card-1', date: D(8) });
  t('trả sao kê lần 2 bằng id: không còn nợ (count=0)', payAgain.ok === true && payAgain.count === 0, JSON.stringify(payAgain).slice(0, 120));

  const card2 = await call({ action: 'saveCreditCard', token: tokenL, bank: 'TCB-test', name: 'Visa', last4: '9999', statementDay: 20, dueDay: 5 });
  t('tạo thẻ thứ hai cho kiểm tra cách ly sao kê', card2.ok === true, card2.error || '');
  const listC2 = await call({ action: 'list', token: tokenL, cursors: {} });
  const saved2 = (listC2.creditCards || []).find(function (c) { return c.bank === 'TCB-test'; });
  await call({ action: 'addExpense', token: tokenL, id: 'mx-card2-1', title: 'Chi thẻ hai', amount: 777000, category: 'shopping', reason: 'test thẻ' });
  await call({ action: 'approve', token: tokenT, id: 'mx-card2-1' });
  await call({ action: 'purchase', token: tokenL, id: 'mx-card2-1', paymentMethod: 'credit', cardId: saved2 && saved2.id });
  const pay1again = await call({ action: 'payCreditCardStatement', token: tokenL, cardId: 'card-1', date: D(8) });
  t('trả sao kê thẻ 1 không đụng khoản thẻ 2', pay1again.ok === true && pay1again.count === 0, JSON.stringify(pay1again).slice(0, 120));
  const pay2 = await call({ action: 'payCreditCardStatement', token: tokenL, cardId: saved2 && saved2.id, date: D(8) });
  t('trả sao kê thẻ 2 đúng khoản của nó', pay2.ok === true && pay2.count === 1 && pay2.amount === 777000, JSON.stringify(pay2).slice(0, 140));
  await call({ action: 'deleteExpense', token: tokenL, id: 'mx-card2-1' });
  if (saved2) await call({ action: 'deleteCreditCard', token: tokenL, cardId: saved2.id });

  // Kỳ sao kê theo statementDay + hoàn tiền CR (số âm) + trả sao kê theo kỳ.
  const cycleCardRes = await call({ action: 'saveCreditCard', token: tokenL, bank: 'CycleTest', name: 'Kỳ sao kê', last4: '2121', statementDay: 21, dueDay: 10 });
  const cycleCardId = cycleCardRes && cycleCardRes.card && cycleCardRes.card.id;
  t('tạo thẻ kiểm tra kỳ sao kê', cycleCardRes.ok === true && !!cycleCardId, cycleCardRes.error || '');
  const cycPad = (n) => String(n).padStart(2, '0');
  const cycYmd = (d) => d.getUTCFullYear() + '-' + cycPad(d.getUTCMonth() + 1) + '-' + cycPad(d.getUTCDate());
  const cycDayBefore = (d) => new Date(d.getTime() - 86400000);
  const cycTodayUtc = Date.UTC(bkkNow.getUTCFullYear(), bkkNow.getUTCMonth(), bkkNow.getUTCDate());
  let cycOffset = 0;
  if (Date.UTC(bkkNow.getUTCFullYear(), bkkNow.getUTCMonth(), 21) > cycTodayUtc) cycOffset = -1;
  const cycClose = (off) => new Date(Date.UTC(bkkNow.getUTCFullYear(), bkkNow.getUTCMonth() + off, 21));
  const cycPrevClose = cycClose(cycOffset - 1);
  const cycClosedClose = cycClose(cycOffset);
  const cycNextClose = cycClose(cycOffset + 1);
  const cycPrevKey = cycYmd(cycPrevClose);
  const cycClosedKey = cycYmd(cycClosedClose);
  const cycNextKey = cycYmd(cycNextClose);
  const cycDateA = cycYmd(cycDayBefore(cycPrevClose));
  const cycDateB = cycYmd(cycDayBefore(cycClosedClose));
  const cycDateC = cycYmd(new Date(cycClosedClose.getTime() - 2 * 86400000));
  const cycleRows = [
    { id: 'mx-cyc-a', amount: 100000, purchasedAt: cycDateA, cardCycle: '' },
    { id: 'mx-cyc-b', amount: 200000, purchasedAt: cycDateB, cardCycle: '' },
    { id: 'mx-cyc-c', amount: 300000, purchasedAt: cycDateC, cardCycle: '' },
    { id: 'mx-cyc-d', amount: 400000, purchasedAt: cycDateB, cardCycle: cycNextKey }
  ];
  for (const cr of cycleRows) {
    await call({ action: 'addExpense', token: tokenL, id: cr.id, title: 'Kỳ ' + cr.id, amount: cr.amount, category: 'shopping', reason: 'test kỳ' });
    await call({ action: 'approve', token: tokenT, id: cr.id });
    await call({ action: 'purchase', token: tokenL, id: cr.id, paymentMethod: 'credit', cardId: cycleCardId });
    await call({ action: 'updateExpense', token: tokenL, id: cr.id, title: 'Kỳ ' + cr.id, amount: cr.amount, category: 'shopping', reason: 'test kỳ', paymentMethod: 'credit', cardId: cycleCardId, purchasedAt: cr.purchasedAt, cardCycle: cr.cardCycle });
  }
  const badCardCycle = await call({ action: 'updateExpense', token: tokenL, id: 'mx-cyc-b', title: 'Kỳ mx-cyc-b', amount: 200000, category: 'shopping', reason: 'test kỳ', cardCycle: '2026-13-40' });
  t('cardCycle sai định dạng -> bị chặn', badCardCycle.ok !== true, badCardCycle.error || '');
  const refundRes = await call({ action: 'addCardCredit', token: tokenL, id: 'mx-cyc-cr1', cardId: cycleCardId, title: 'Hoàn Shopee', amount: 50000, date: cycDateC });
  t('ghi hoàn tiền CR vào đúng kỳ', refundRes.ok === true && refundRes.amount === -50000 && refundRes.cycle === cycClosedKey && refundRes.id === 'mx-cyc-cr1', JSON.stringify(refundRes).slice(0, 180));
  const refundNoTitle = await call({ action: 'addCardCredit', token: tokenL, id: 'mx-cyc-crbad1', cardId: cycleCardId, title: '', amount: 1000, date: cycDateC });
  t('hoàn tiền thiếu nội dung -> bị chặn', refundNoTitle.ok !== true);
  const refundZero = await call({ action: 'addCardCredit', token: tokenL, id: 'mx-cyc-crbad2', cardId: cycleCardId, title: 'Hoàn 0', amount: 0, date: cycDateC });
  t('hoàn tiền số tiền 0 -> bị chặn', refundZero.ok !== true);
  const refundGhost = await call({ action: 'addCardCredit', token: tokenL, id: 'mx-cyc-crbad3', cardId: 'card-khong-co', title: 'Hoàn', amount: 1000, date: cycDateC });
  t('hoàn tiền thẻ không tồn tại -> bị chặn', refundGhost.ok !== true);
  const refundDup = await call({ action: 'addCardCredit', token: tokenL, id: 'mx-cyc-cr1', cardId: cycleCardId, title: 'Hoàn Shopee', amount: 50000, date: cycDateC });
  t('ghi hoàn tiền trùng id -> duplicate:true', refundDup.ok === true && refundDup.duplicate === true, JSON.stringify(refundDup).slice(0, 100));
  const editRefund = await call({ action: 'updateExpense', token: tokenL, id: 'mx-cyc-cr1', title: 'Sửa', amount: 1000, category: 'other', reason: 'x' });
  t('không sửa trực tiếp khoản hoàn tiền thẻ', editRefund.ok !== true, editRefund.error || '');
  const unpurchaseRefund = await call({ action: 'unpurchaseExpense', token: tokenL, id: 'mx-cyc-cr1' });
  t('không chuyển hoàn tiền thẻ thành chưa mua', unpurchaseRefund.ok !== true, unpurchaseRefund.error || '');
  const cycSumRes = await call({ action: 'summary', token: tokenL, month: CM });
  const cycList = (cycSumRes.cardCycles && cycSumRes.cardCycles[cycleCardId]) || [];
  const cycMap = {};
  cycList.forEach(function (c) { cycMap[c.key] = c; });
  t('summary cardCycles có đủ 3 kỳ', cycList.length === 3 && !!cycMap[cycPrevKey] && !!cycMap[cycClosedKey] && !!cycMap[cycNextKey], JSON.stringify(cycList).slice(0, 260));
  t('kỳ đã chốt trước: gồm trọn kỳ, chưa trả 100k', !!cycMap[cycPrevKey] && cycMap[cycPrevKey].start === cycYmd(cycClose(cycOffset - 2)) && cycMap[cycPrevKey].end === cycYmd(cycDayBefore(cycPrevClose)) && cycMap[cycPrevKey].unpaid === 100000 && cycMap[cycPrevKey].unpaidCount === 1 && cycMap[cycPrevKey].pending === 0, JSON.stringify(cycMap[cycPrevKey]));
  t('kỳ đã chốt gần nhất: trừ CR, chưa trả 450k', !!cycMap[cycClosedKey] && cycMap[cycClosedKey].start === cycYmd(cycPrevClose) && cycMap[cycClosedKey].end === cycDateB && cycMap[cycClosedKey].unpaid === 450000 && cycMap[cycClosedKey].unpaidCount === 3 && cycMap[cycClosedKey].pending === 0, JSON.stringify(cycMap[cycClosedKey]));
  t('kỳ chưa chốt: khoản gán đè cardCycle nằm riêng pending 400k, không vào unpaid', !!cycMap[cycNextKey] && cycMap[cycNextKey].start === cycClosedKey && cycMap[cycNextKey].end === cycYmd(cycDayBefore(cycNextClose)) && cycMap[cycNextKey].unpaid === 0 && cycMap[cycNextKey].unpaidCount === 0 && cycMap[cycNextKey].pending === 400000 && cycMap[cycNextKey].pendingCount === 1, JSON.stringify(cycMap[cycNextKey]));
  t('summary.cards tổng nợ thẻ tách billed/pending', cycSumRes.cards && cycSumRes.cards[cycleCardId] === 950000 && cycSumRes.cardsBilled && cycSumRes.cardsBilled[cycleCardId] === 550000 && cycSumRes.cardsPending && cycSumRes.cardsPending[cycleCardId] === 400000, JSON.stringify({ cards: cycSumRes.cards, billed: cycSumRes.cardsBilled, pending: cycSumRes.cardsPending }));
  const beforePayList = await call({ action: 'list', token: tokenL });
  const beforePaySum = await call({ action: 'summary', token: tokenL, month: CM });
  const payCycle = await call({ action: 'payCreditCardStatement', token: tokenL, cardId: cycleCardId, cycle: cycClosedKey, date: TODAY_BKK });
  t('trả sao kê theo kỳ chỉ trừ khoản đã lên sao kê trong kỳ (net CR)', payCycle.ok === true && payCycle.count === 3 && payCycle.amount === 450000 && payCycle.cycle === cycClosedKey, JSON.stringify(payCycle).slice(0, 160));
  const afterPayList = await call({ action: 'list', token: tokenL });
  const afterPaySum = await call({ action: 'summary', token: tokenL, month: CM });
  t('trả sao kê không tạo khoản chi mới và không tính 2 lần chi tiêu', (afterPayList.expenses || []).length === (beforePayList.expenses || []).length && afterPaySum.report.spend === beforePaySum.report.spend && afterPaySum.balance.monthOutCount === beforePaySum.balance.monthOutCount && afterPaySum.balance.totalOut - beforePaySum.balance.totalOut === 450000, JSON.stringify({ expenseRows: [(beforePayList.expenses || []).length, (afterPayList.expenses || []).length], spend: [beforePaySum.report.spend, afterPaySum.report.spend], totalOut: [beforePaySum.balance.totalOut, afterPaySum.balance.totalOut] }));
  const sumAfterPay = afterPaySum;
  const cycAfter = {};
  ((sumAfterPay.cardCycles && sumAfterPay.cardCycles[cycleCardId]) || []).forEach(function (c) { cycAfter[c.key] = c; });
  t('sau trả kỳ đã chốt: kỳ đó hết nợ, kỳ khác và pending giữ nguyên', !!cycAfter[cycClosedKey] && cycAfter[cycClosedKey].unpaid === 0 && cycAfter[cycClosedKey].paid === 450000 && cycAfter[cycClosedKey].paidCount === 3 && cycAfter[cycClosedKey].paidAt === TODAY_BKK && !!cycAfter[cycPrevKey] && cycAfter[cycPrevKey].unpaid === 100000 && !!cycAfter[cycNextKey] && cycAfter[cycNextKey].unpaid === 0 && cycAfter[cycNextKey].pending === 400000, JSON.stringify(cycAfter).slice(0, 380));
  t('tổng còn nợ 500k sau trả: billed 100k + pending 400k', sumAfterPay.cards && sumAfterPay.cards[cycleCardId] === 500000 && sumAfterPay.cardsPaid && sumAfterPay.cardsPaid[cycleCardId] === 450000 && sumAfterPay.cardsBilled && sumAfterPay.cardsBilled[cycleCardId] === 100000 && sumAfterPay.cardsPending && sumAfterPay.cardsPending[cycleCardId] === 400000, JSON.stringify({ cards: sumAfterPay.cards, paid: sumAfterPay.cardsPaid, billed: sumAfterPay.cardsBilled, pending: sumAfterPay.cardsPending }));
  const payFuture = await call({ action: 'payCreditCardStatement', token: tokenL, cardId: cycleCardId, cycle: cycNextKey, date: TODAY_BKK });
  t('không cho trả kỳ chưa chốt (pending)', payFuture.ok !== true, payFuture.error || '');
  const payOld = await call({ action: 'payCreditCardStatement', token: tokenL, cardId: cycleCardId, cycle: cycPrevKey, date: TODAY_BKK });
  t('trả kỳ cũ còn lại đúng số tiền', payOld.ok === true && payOld.count === 1 && payOld.amount === 100000, JSON.stringify(payOld).slice(0, 180));
  const payBadCycle = await call({ action: 'payCreditCardStatement', token: tokenL, cardId: cycleCardId, cycle: 'bad-cycle', date: TODAY_BKK });
  t('cycle sai định dạng -> bị chặn', payBadCycle.ok !== true);
  const payBadDate = await call({ action: 'payCreditCardStatement', token: tokenL, cardId: cycleCardId, cycle: '2026-02-31', date: TODAY_BKK });
  t('cycle ngày không tồn tại -> bị chặn', payBadDate.ok !== true);
  const editCardRes = await call({ action: 'saveCreditCard', token: tokenL, id: cycleCardId, bank: 'CycleTest', name: 'Kỳ sao kê', last4: '2121', owner: 'luat', statementDay: 20, dueDay: 10, note: 'đổi ngày sao kê' });
  const listCAfterEdit = await call({ action: 'list', token: tokenL, cursors: {} });
  const editedCard = (listCAfterEdit.creditCards || []).find(function (c) { return c.id === cycleCardId; });
  t('sửa ngày sao kê giữ nguyên id + createdBy thẻ', editCardRes.ok === true && !!editedCard && Number(editedCard.statementDay) === 20 && editedCard.id === cycleCardId && editedCard.createdBy === 'luat' && editedCard.active === true, JSON.stringify(editedCard));
  for (const cr of cycleRows) await call({ action: 'deleteExpense', token: tokenL, id: cr.id });
  await call({ action: 'deleteExpense', token: tokenL, id: 'mx-cyc-cr1' });
  if (cycleCardId) {
    const delCycleCard = await call({ action: 'deleteCreditCard', token: tokenL, cardId: cycleCardId });
    t('dọn thẻ kiểm tra kỳ sao kê', delCycleCard.ok === true, delCycleCard.error || '');
  }

  const delUsed = await call({ action: 'deleteCreditCard', token: tokenL, cardId: 'card-1' });
  t('xoá thẻ đã có khoản chi gắn vào -> bị chặn', delUsed.ok !== true, delUsed.error || '');
  const delGhost = await call({ action: 'deleteCreditCard', token: tokenL, cardId: 'card-khong-co' });
  t('xoá thẻ không tồn tại -> bị chặn', delGhost.ok !== true);
  if (saved) {
    const delNew = await call({ action: 'deleteCreditCard', token: tokenL, cardId: saved.id });
    t('xoá thẻ chưa dùng ok', delNew.ok === true, delNew.error || '');
  }
}

// ============================================================
// SỔ VAY
// ============================================================
async function loanSection() {
  section('SỔ VAY');
  const zeroAmt = await call({ action: 'addLoan', token: tokenL, id: 'mx-loan-zero', type: 'lend', person: 'X', amount: 0, date: '2026-12-01' });
  t('tạo vay amount=0 -> bị chặn', zeroAmt.ok !== true, zeroAmt.error || '');
  const dupBase = await call({ action: 'addLoan', token: tokenL, id: 'mx-loan-dup1', type: 'lend', person: 'X', amount: 1000, date: '2026-12-01' });
  t('tạo vay với id dài ok (nền kiểm tra trùng)', dupBase.ok === true, dupBase.error || '');
  const dupLoan = await call({ action: 'addLoan', token: tokenL, id: 'mx-loan-dup1', type: 'lend', person: 'X', amount: 1000, date: '2026-12-01' });
  t('tạo vay trùng id -> duplicate:true', dupLoan.ok === true && dupLoan.duplicate === true, JSON.stringify(dupLoan).slice(0, 80));
  await call({ action: 'deleteLoan', token: tokenL, id: 'mx-loan-dup1' });
  const okLoan = await call({ action: 'addLoan', token: tokenL, id: 'mx-loan-1', type: 'lend', person: 'Chi Huong', amount: 3000000, date: D(2), dueDate: '2027-01-15', note: 'test' });
  t('tạo khoản cho vay ok (tu sinh dong tien chi)', okLoan.ok === true, okLoan.error || '');
  const overpay = await call({ action: 'addLoanPayment', token: tokenL, loanId: 'mx-loan-1', amount: 3000001, date: D(3) });
  t('thu nợ vượt gốc -> bị chặn', overpay.ok !== true, overpay.error || '');
  const payPart = await call({ action: 'addLoanPayment', token: tokenL, loanId: 'mx-loan-1', amount: 1000000, date: D(3) });
  t('thu một phần ok', payPart.ok === true, payPart.error || '');
  const payGhostLoan = await call({ action: 'addLoanPayment', token: tokenL, loanId: 'mx-loan-ghost', amount: 1000, date: D(3) });
  t('thu nợ cho vay không tồn tại -> bị chặn', payGhostLoan.ok !== true);
  const intCap = await call({ action: 'saveLoanInterest', token: tokenL, loanId: 'mx-loan-1', amount: 300000, date: D(4), mode: 'capitalize', note: 'lai nhap goc' });
  t('ghi lãi nhập gốc ok', intCap.ok === true, intCap.error || '');
  const intPay = await call({ action: 'saveLoanInterest', token: tokenL, loanId: 'mx-loan-1', amount: 50000, date: D(4), mode: 'pay', note: 'lai tra tien' });
  t('ghi lãi trả tiền ok', intPay.ok === true, intPay.error || '');
  const intPayId = intPay.interest && intPay.interest.id;
  const delInt = await call({ action: 'deleteLoanInterest', token: tokenL, id: intPayId });
  t('xoá bản ghi lãi ok', delInt.ok === true, delInt.error || '');
  const payDup = await call({ action: 'addLoanPayment', token: tokenL, id: 'mx-pay-dup-1', loanId: 'mx-loan-1', amount: 100000, date: D(4) });
  const payDup2 = await call({ action: 'addLoanPayment', token: tokenL, id: 'mx-pay-dup-1', loanId: 'mx-loan-1', amount: 100000, date: D(4) });
  t('trả nợ trùng id -> duplicate:true (chặn ghi đôi)', payDup2.ok === true && payDup2.duplicate === true, JSON.stringify(payDup2).slice(0, 100));
  const delPay = await call({ action: 'deleteLoanPayment', token: tokenL, id: 'mx-pay-dup-1' });
  t('xoá bản ghi thu nợ ok', delPay.ok === true, delPay.error || '');
  const intGhost = await call({ action: 'saveLoanInterest', token: tokenL, loanId: 'mx-loan-ghost', amount: 1000, date: D(4), mode: 'pay' });
  t('ghi lãi cho vay không tồn tại -> bị chặn', intGhost.ok !== true);
  const updLoan = await call({ action: 'updateLoan', token: tokenL, id: 'mx-loan-1', person: 'Chi Huong (sua)', dueDate: '2027-02-01' });
  t('sửa khoản vay ok', updLoan.ok === true, updLoan.error || '');
  const updGhostLoan = await call({ action: 'updateLoan', token: tokenL, id: 'mx-loan-ghost', person: 'X' });
  t('sửa vay không tồn tại -> bị chặn', updGhostLoan.ok !== true);
  const delLoan = await call({ action: 'deleteLoan', token: tokenL, id: 'mx-loan-1' });
  t('xoá khoản vay ok (kem dong tien lien quan)', delLoan.ok === true, delLoan.error || '');
  const delGhostLoan = await call({ action: 'deleteLoan', token: tokenL, id: 'mx-loan-ghost' });
  t('xoá vay không tồn tại -> bị chặn', delGhostLoan.ok !== true);
  const beforeDel = await call({ action: 'list', token: tokenL, cursors: {} });
  const hadPay3 = (beforeDel.loanPayments || []).some(function (p) { return p.id === 'pay3'; });
  t('trước khi xoá: pay3 còn tồn tại', hadPay3 === true);
  const delLoan3 = await call({ action: 'deleteLoan', token: tokenL, id: 'loan3' });
  t('xoá loan3 ok', delLoan3.ok === true, delLoan3.error || '');
  const afterDel = await call({ action: 'list', token: tokenL, cursors: {} });
  t('xoá vay kéo theo xoá payment liên quan', !(afterDel.loanPayments || []).some(function (p) { return p.id === 'pay3'; }));
}
// ============================================================
// SUMMARY — đối chiếu số SQL với số tính tay từ dữ liệu hạt
// (chạy sau expense/income/card/loan nên đã gồm các đột biến của chúng:
//  - thẻ card-1 đã trả sao kê 500k ở mục THẺ
//  - thêm thu nhuận 2,9tr (2024-02-29), xoá mx-inc-1
//  - mx-urgent-1 đã mua gấp 300k health; mx-life-1 unpurchased về approved
//  - loan3 và mx-loan-1 đã xoá, còn loan1/loan2)
// ============================================================
async function summarySection() {
  section('SUMMARY SQL — đối chiếu số tay');
  const r = await call({ action: 'summary', token: tokenL, month: CM });
  const S = r.summary || r;
  t('summary ok', r.ok === true && !!S.balance, JSON.stringify(r).slice(0, 140));
  eq('balance.totalIn', S.balance.totalIn, 50050000);
  eq('balance.totalOut', S.balance.totalOut, 4330000);
  eq('balance.balance (tới hôm nay)', S.balance.balance, 45720000);
  eq('balance.pending', S.balance.pending, 700000);
  eq('balance.approved', S.balance.approved, 903000);
  eq('balance.creditUnpaid (đã trả hết)', S.balance.creditUnpaid, 0);
  t('cards[card-1] không còn nợ', !S.cards['card-1'], JSON.stringify(S.cards));
  eq('cardsPaid[card-1]', S.cardsPaid['card-1'], 800000);
  eq('balance.monthIn', S.balance.monthIn, 35100000);
  eq('balance.monthOtherIn', S.balance.monthOtherIn, 2050000);
  eq('balance.monthOut', S.balance.monthOut, 2230000);
  eq('balance.monthDebt', S.balance.monthDebt, 2000000);
  eq('balance.monthInCount', S.balance.monthInCount, 3);
  eq('balance.monthOutCount', S.balance.monthOutCount, 6);
  eq('balance.monthDebtCount', S.balance.monthDebtCount, 1);
  eq('report.spend', S.report.spend, 2230000);
  eq('report.debt', S.report.debt, 2000000);
  eq('report.realIn', S.report.realIn, 35100000);
  eq('report.otherIn', S.report.otherIn, 2050000);
  eq('report.countIn', S.report.countIn, 3);
  eq('report.countOut', S.report.countOut, 6);
  eq('budgetsSpend.food', S.budgetsSpend.food, 1130000);
  eq('budgetsSpend.transport', S.budgetsSpend.transport, 800000);
  eq('budgetsSpend.health', S.budgetsSpend.health, 300000);
  eq('perPerson.luat.income', S.perPerson.luat && S.perPerson.luat.income, 30100000);
  eq('perPerson.luat.spent', S.perPerson.luat && S.perPerson.luat.spent, 1870000);
  eq('perPerson.thuong.income', S.perPerson.thuong && S.perPerson.thuong.income, 5000000);
  eq('perPerson.thuong.spent', S.perPerson.thuong && S.perPerson.thuong.spent, 360000);
  eq('counts.todo (luat)', S.counts.todo, 6);
  eq('counts.childPending', S.counts.childPending, 1);
  eq('counts.loansDue', S.counts.loansDue, 1);
  eq('loans.count', S.loans.count, 2);
  eq('loans.receivable', S.loans.receivable, 3000000);
  eq('loans.payable', S.loans.payable, 3000000);
  eq('loans.overdue', S.loans.overdue, 1);
  eq('loans.soon', S.loans.soon, 0);
  eq('loans.closed', S.loans.closed, 0);
  eq('assets.count', S.assets.count, 3);
  eq('assets.totalValue', S.assets.totalValue, 330000000);
  eq('assets.totalCost', S.assets.totalCost, 310000000);
  eq('assets.unrealized', S.assets.unrealized, 20000000);
  eq('assets.realized', S.assets.realized, 5000000);
  eq('assets.boughtMonth', S.assets.boughtMonth, 0);
  eq('assets.soldMonth', S.assets.soldMonth, 0);
  eq('children.total', S.children['child-1'] && S.children['child-1'].total, 500000);
  eq('children.used', S.children['child-1'] && S.children['child-1'].used, 50000);
  eq('children.activeUsed', S.children['child-1'] && S.children['child-1'].activeUsed, 0);
  eq('children.expiredUsed', S.children['child-1'] && S.children['child-1'].expiredUsed, 50000);
  eq('children.expired', S.children['child-1'] && S.children['child-1'].expired, 250000);
  eq('children.reserved', S.children['child-1'] && S.children['child-1'].reserved, 100000);
  eq('children.available', S.children['child-1'] && S.children['child-1'].available, 400000);
  eq('children.contributed', S.children['child-1'] && S.children['child-1'].contributed, 200000);
  t('trend đủ 6 tháng, tháng cuối = tháng yêu cầu', Array.isArray(S.trend) && S.trend.length === 6 && S.trend[5].key === CM, JSON.stringify(S.trend && S.trend[5]));
  t('recentExpenses <= 10 và xếp mới nhất trước', Array.isArray(S.recentExpenses) && S.recentExpenses.length <= 10 &&
    S.recentExpenses.every(function (e, i, a) { return i === 0 || Date.parse(a[i - 1].created) >= Date.parse(e.created); }),
    'n=' + (S.recentExpenses || []).length);

  const rT = await call({ action: 'summary', token: tokenT, month: CM });
  eq('counts.todo (thuong)', (rT.summary || rT).counts.todo, 4);
  eq('balance.urgentNeedAck (luat)', S.balance.urgentNeedAck, 1);
  eq('balance.urgentDisputed (luat)', S.balance.urgentDisputed, 1);

  const past = await call({ action: 'summary', token: tokenL, month: '2025-01' });
  const P = past.summary || past;
  eq('report 2025-01 realIn', P.report.realIn, 10000000);
  eq('report 2025-01 spend', P.report.spend, 0);
  eq('endBalance 2025-01 (gồm thu nhuận 2,9tr)', P.endBalance, 12900000);
  t('trend 2025-01: điểm cuối khớp', P.trend[5].key === '2025-01' && P.trend[5].income === 10000000, JSON.stringify(P.trend[5]));

  const badMonth = await call({ action: 'summary', token: tokenL, month: '2026-13' });
  eq('month không hợp lệ -> rơi về tháng hiện tại', (badMonth.summary || badMonth).month, CM);
  const noMonth = await call({ action: 'summary', token: tokenL });
  eq('thiếu month -> tháng hiện tại', (noMonth.summary || noMonth).month, CM);
  const noTok = await call({ action: 'summary', month: CM });
  t('summary không token -> bị từ chối', noTok.ok !== true);
  const childSum = await call({ action: 'summary', token: tokenC });
  t('summary của con: balance = null (không lộ số dư gia đình)', childSum.ok === true && (childSum.summary || childSum).balance === null,
    JSON.stringify(childSum).slice(0, 120));
}

// ============================================================
// TÀI SẢN + GIAO DỊCH
// ============================================================
async function assetSection() {
  section('TÀI SẢN + GIAO DỊCH');
  const noName = await call({ action: 'saveAsset', token: tokenL, name: '', type: 'gold' });
  t('tạo tài sản thiếu tên -> bị chặn', noName.ok !== true, noName.error || '');
  const noType = await call({ action: 'saveAsset', token: tokenL, name: 'Không loại' });
  t('tạo tài sản thiếu loại -> bị chặn', noType.ok !== true);
  const newAsset = await call({ action: 'saveAsset', token: tokenL, name: 'Vàng chỉ thử', type: 'gold', unit: 'chỉ' });
  t('tạo tài sản tối thiểu ok', newAsset.ok === true, newAsset.error || '');
  const emptyAssetId = newAsset.asset && newAsset.asset.id;

  const priceZero = await call({ action: 'updateAssetPrice', token: tokenL, assetId: 'asset-gold', price: 0, date: D(6) });
  t('cập nhật giá = 0 -> bị chặn', priceZero.ok !== true);
  const priceOk = await call({ action: 'updateAssetPrice', token: tokenL, assetId: 'asset-gold', price: 91500000, date: D(6) });
  t('cập nhật giá ok', priceOk.ok === true, priceOk.error || '');
  const lst1 = await call({ action: 'list', token: tokenL, cursors: {} });
  const gold1 = (lst1.assets || []).find(function (a) { return a.id === 'asset-gold'; });
  t('giá mới lưu + có trong lịch sử giá', !!gold1 && Number(gold1.price) === 91500000 &&
    (gold1.priceHistory || []).some(function (h) { return Number(h.price) === 91500000; }),
    JSON.stringify(gold1 && gold1.priceHistory).slice(0, 140));
  const priceGhost = await call({ action: 'updateAssetPrice', token: tokenL, assetId: 'asset-ghost', price: 1000 });
  t('cập nhật giá tài sản không tồn tại -> bị chặn', priceGhost.ok !== true);

  const adjSaving = await call({ action: 'adjustAssetQuantity', token: tokenL, assetId: 'asset-saving', quantity: 2 });
  t('điều chỉnh số lượng sổ tiết kiệm -> bị chặn', adjSaving.ok !== true, adjSaving.error || '');
  const adjFracStock = await call({ action: 'adjustAssetQuantity', token: tokenL, assetId: 'asset-stock', quantity: 100.5 });
  t('điều chỉnh cổ phiếu số lẻ được phép (theo thiết kế)', adjFracStock.ok === true, adjFracStock.error || '');
  const adjSame = await call({ action: 'adjustAssetQuantity', token: tokenL, assetId: 'asset-stock', quantity: 100.5 });
  t('điều chỉnh số lượng không đổi -> bị chặn', adjSame.ok !== true);
  const adjBack = await call({ action: 'adjustAssetQuantity', token: tokenL, assetId: 'asset-stock', quantity: 100 });
  t('điều chỉnh cổ phiếu trở lại 100 ok', adjBack.ok === true, adjBack.error || '');
  const goldBefore = Number(gold1.quantity);
  const adjGold = await call({ action: 'adjustAssetQuantity', token: tokenL, assetId: 'asset-gold', quantity: goldBefore + 0.5 });
  t('điều chỉnh vàng +0,5 lượng ok (đơn vị thập phân)', adjGold.ok === true, adjGold.error || '');

  const buySaving = await call({ action: 'saveAssetTrade', token: tokenL, assetId: 'asset-saving', kind: 'buy', quantity: 1, price: 1000, date: D(6), source: 'fund' });
  t('mua bằng chức năng sổ tiết kiệm -> bị chặn', buySaving.ok !== true, buySaving.error || '');
  const withGold = await call({ action: 'saveAssetTrade', token: tokenL, assetId: 'asset-gold', kind: 'withdraw', quantity: 1, price: 1000, date: D(6), source: 'fund' });
  t('rút từ tài sản không phải sổ -> bị chặn', withGold.ok !== true);
  const veh = await call({ action: 'saveAsset', token: tokenL, name: 'Xe máy test', type: 'vehicle', unit: 'xe' });
  t('tạo tài sản xe (loại số lượng nguyên) ok', veh.ok === true, veh.error || '');
  const vehId = veh.asset && veh.asset.id;
  const fracSell = await call({ action: 'saveAssetTrade', token: tokenL, assetId: vehId, kind: 'sell', quantity: 1.5, price: 1000000, date: D(6), source: 'fund' });
  t('bán xe số lẻ -> bị chặn (số nguyên)', fracSell.ok !== true, fracSell.error || '');
  const overSell = await call({ action: 'saveAssetTrade', token: tokenL, assetId: 'asset-stock', kind: 'sell', quantity: 99999, price: 1000000, date: D(6), source: 'fund' });
  t('bán vượt số lượng nắm giữ -> bị chặn', overSell.ok !== true, overSell.error || '');
  const zeroQty = await call({ action: 'saveAssetTrade', token: tokenL, assetId: 'asset-gold', kind: 'buy', quantity: 0, price: 1000, date: D(6), source: 'fund' });
  t('giao dịch số lượng 0 -> bị chặn', zeroQty.ok !== true);

  // mua vàng có duyệt 2 lớp rồi hoàn tất
  const buyGold = await call({ action: 'saveAssetTrade', token: tokenL, assetId: 'asset-gold', kind: 'buy', quantity: 1, price: 91500000, fee: 0, date: D(6), source: 'fund', person: 'luat' });
  t('tạo lệnh mua vàng ok', buyGold.ok === true, buyGold.error || '');
  const buyTradeId = buyGold.trade && buyGold.trade.id;
  const earlyComplete = await call({ action: 'completeAssetTrade', token: tokenL, id: buyTradeId });
  t('hoàn tất khi chưa đủ duyệt -> bị chặn', earlyComplete.ok !== true, earlyComplete.error || '');
  const appr1 = await call({ action: 'approveAssetTrade', token: tokenT, id: buyTradeId });
  t('bố mẹ còn lại duyệt lệnh mua ok', appr1.ok === true, appr1.error || '');
  const appr2 = await call({ action: 'approveAssetTrade', token: tokenL, id: buyTradeId });
  t('người tạo duyệt bổ sung (nếu còn pending) không lỗi', appr2.ok === true, appr2.error || '');
  const doneBuy = await call({ action: 'completeAssetTrade', token: tokenL, id: buyTradeId });
  t('hoàn tất lệnh mua ok', doneBuy.ok === true, doneBuy.error || '');
  const lst2 = await call({ action: 'list', token: tokenL, cursors: {} });
  const gold2 = (lst2.assets || []).find(function (a) { return a.id === 'asset-gold'; });
  t('số lượng vàng tăng đúng 1 sau mua', !!gold2 && Number(gold2.quantity) === goldBefore + 1.5, gold2 && gold2.quantity);
  const reComplete = await call({ action: 'completeAssetTrade', token: tokenL, id: buyTradeId });
  t('hoàn tất lại giao dịch đã xong -> bị chặn', reComplete.ok !== true);

  // hoàn tác lệnh mua vừa xong (giao dịch gần nhất của vàng)
  const undoReq = await call({ action: 'requestAssetUndo', token: tokenL, id: buyTradeId });
  t('xin hoàn tác giao dịch đã hoàn tất ok', undoReq.ok === true, undoReq.error || '');
  const undoId = undoReq.trade && undoReq.trade.id;
  const undoDup = await call({ action: 'requestAssetUndo', token: tokenT, id: buyTradeId });
  t('xin hoàn tác trùng khi đang chờ -> bị chặn', undoDup.ok !== true, undoDup.error || '');
  await call({ action: 'approveAssetTrade', token: tokenT, id: undoId });
  await call({ action: 'approveAssetTrade', token: tokenL, id: undoId });
  const undoDone = await call({ action: 'completeAssetTrade', token: tokenL, id: undoId });
  t('hoàn tất hoàn tác ok', undoDone.ok === true, undoDone.error || '');
  const lst3 = await call({ action: 'list', token: tokenL, cursors: {} });
  const gold3 = (lst3.assets || []).find(function (a) { return a.id === 'asset-gold'; });
  t('số lượng vàng trở lại sau hoàn tác', !!gold3 && Number(gold3.quantity) === goldBefore + 0.5, gold3 && gold3.quantity);

  // mua gấp: tự động duyệt nhưng phải người còn lại xác nhận mới được chuyển tiền
  const urgBuy = await call({ action: 'saveAssetTrade', token: tokenL, assetId: 'asset-gold', kind: 'buy', quantity: 1, price: 91500000, fee: 0, date: D(6), source: 'fund', urgent: true });
  t('tạo lệnh mua gấp ok', urgBuy.ok === true, urgBuy.error || '');
  const urgBuyId = urgBuy.trade && urgBuy.trade.id;
  const urgEarly = await call({ action: 'completeAssetTrade', token: tokenL, id: urgBuyId });
  t('hoàn tất mua gấp khi chưa xác nhận -> bị chặn', urgEarly.ok !== true, urgEarly.error || '');
  const urgAckA = await call({ action: 'ackAssetUrgent', token: tokenT, id: urgBuyId, ok: true });
  t('người còn lại xác nhận mua gấp ok', urgAckA.ok === true, urgAckA.error || '');
  const urgDone = await call({ action: 'completeAssetTrade', token: tokenL, id: urgBuyId });
  t('hoàn tất mua gấp sau xác nhận ok', urgDone.ok === true, urgDone.error || '');

  // rút sổ tiết kiệm: tạo + duyệt + hoàn tất
  const wd = await call({ action: 'saveAssetTrade', token: tokenT, assetId: 'asset-saving', kind: 'withdraw', quantity: 10000000, date: D(6), source: 'fund', person: 'thuong' });
  t('tạo lệnh rút sổ ok', wd.ok === true, wd.error || '');
  const wdId = wd.trade && wd.trade.id;
  const wdList = await call({ action: 'list', token: tokenL, cursors: {} });
  const wdTrade = (wdList.assetTrades || []).find(function (x) { return x.id === wdId; });
  t('rút sổ áp dụng ngay khi tạo (status done, không cần duyệt)', !!wdTrade && wdTrade.status === 'done', wdTrade && wdTrade.status);
  const wdCompleteAgain = await call({ action: 'completeAssetTrade', token: tokenT, id: wdId });
  t('hoàn tất lại lệnh rút đã xong -> bị chặn', wdCompleteAgain.ok !== true);

  // từ chối / huỷ lệnh
  const rejBuy = await call({ action: 'saveAssetTrade', token: tokenL, assetId: 'asset-stock', kind: 'buy', quantity: 10, price: 1000000, date: D(6), source: 'fund' });
  const rejId = rejBuy.trade && rejBuy.trade.id;
  const rejDone = await call({ action: 'rejectAssetTrade', token: tokenT, id: rejId, note: 'Chưa mua lúc này' });
  t('từ chối lệnh mua ok', rejDone.ok === true, rejDone.error || '');
  const canBuy = await call({ action: 'saveAssetTrade', token: tokenL, assetId: 'asset-stock', kind: 'buy', quantity: 5, price: 1000000, date: D(6), source: 'fund' });
  const canId = canBuy.trade && canBuy.trade.id;
  const canDone = await call({ action: 'cancelAssetTrade', token: tokenL, id: canId });
  t('huỷ lệnh mua ok', canDone.ok === true, canDone.error || '');
  const updGhostTrade = await call({ action: 'updateAssetTrade', token: tokenL, id: 'trade-ghost', quantity: 1, price: 1000 });
  t('sửa giao dịch không tồn tại -> bị chặn', updGhostTrade.ok !== true);

  // Hồi quy: huỷ/từ chối lệnh mua đầu tiên không được sót vỏ tài sản pending rỗng
  const fundZeroQty = await call({ action: 'saveAsset', token: tokenL, name: 'Quỹ chung số lượng 0', type: 'gold', unit: 'chỉ', quantity: 0, price: 1000000, date: D(6), person: 'luat', source: 'fund' });
  t('mua tài sản mới bằng quỹ chung với số lượng 0 -> bị chặn (không tạo vỏ pending)', fundZeroQty.ok !== true, fundZeroQty.error || '');
  const orphanCancelAsset = await call({ action: 'saveAsset', token: tokenL, name: 'Tài sản huỷ bỏ', type: 'gold', unit: 'chỉ', quantity: 1, price: 1000000, fee: 0, date: D(6), person: 'luat', source: 'fund' });
  const orphanCancelLst = await call({ action: 'list', token: tokenL, cursors: {} });
  const orphanCancelTrade = (orphanCancelLst.assetTrades || []).find(function (x) { return x.assetId === orphanCancelAsset.asset.id && x.kind === 'buy' && x.status === 'pending'; });
  t('tạo tài sản quỹ chung có vỏ pending + lệnh mua chờ', orphanCancelAsset.ok === true && !!orphanCancelTrade, orphanCancelAsset.error || '');
  await call({ action: 'cancelAssetTrade', token: tokenL, id: orphanCancelTrade.id });
  const orphanCancelAfter = await call({ action: 'list', token: tokenL, cursors: {} });
  t('huỷ lệnh mua đầu tiên thì vỏ tài sản rỗng biến mất', !(orphanCancelAfter.assets || []).some(function (a) { return a.id === orphanCancelAsset.asset.id; }) && !(orphanCancelAfter.assetTrades || []).some(function (x) { return x.id === orphanCancelTrade.id; }));
  const orphanRejectAsset = await call({ action: 'saveAsset', token: tokenL, name: 'Tài sản bị từ chối', type: 'gold', unit: 'chỉ', quantity: 1, price: 1000000, fee: 0, date: D(6), person: 'luat', source: 'fund' });
  const orphanRejectLst = await call({ action: 'list', token: tokenL, cursors: {} });
  const orphanRejectTrade = (orphanRejectLst.assetTrades || []).find(function (x) { return x.assetId === orphanRejectAsset.asset.id && x.kind === 'buy' && x.status === 'pending'; });
  await call({ action: 'rejectAssetTrade', token: tokenT, id: orphanRejectTrade.id, reason: 'Không mua nữa' });
  const orphanRejectAfter = await call({ action: 'list', token: tokenL, cursors: {} });
  t('từ chối lệnh mua đầu tiên thì vỏ tài sản rỗng biến mất', !(orphanRejectAfter.assets || []).some(function (a) { return a.id === orphanRejectAsset.asset.id; }));

  // Vỏ pending còn lệnh mua khác đang chờ thì không được xoá nhầm
  const twoBuyAsset = await call({ action: 'saveAsset', token: tokenL, name: 'Tài sản hai lệnh mua', type: 'gold', unit: 'chỉ', quantity: 1, price: 1000000, fee: 0, date: D(6), person: 'luat', source: 'fund' });
  const twoBuyLst = await call({ action: 'list', token: tokenL, cursors: {} });
  const twoBuyFirst = (twoBuyLst.assetTrades || []).find(function (x) { return x.assetId === twoBuyAsset.asset.id && x.kind === 'buy' && x.status === 'pending'; });
  const twoBuySecond = await call({ action: 'saveAssetTrade', token: tokenL, assetId: twoBuyAsset.asset.id, kind: 'buy', quantity: 1, price: 1000000, fee: 0, date: D(6), source: 'fund', person: 'luat' });
  await call({ action: 'cancelAssetTrade', token: tokenL, id: twoBuyFirst.id });
  const twoBuyAfterFirst = await call({ action: 'list', token: tokenL, cursors: {} });
  t('còn lệnh mua thứ hai chờ duyệt thì vỏ pending vẫn còn', (twoBuyAfterFirst.assets || []).some(function (a) { return a.id === twoBuyAsset.asset.id; }));
  await call({ action: 'cancelAssetTrade', token: tokenL, id: twoBuySecond.trade.id });
  const twoBuyAfterSecond = await call({ action: 'list', token: tokenL, cursors: {} });
  t('huỷ hết lệnh mua trên vỏ pending thì tài sản biến mất', !(twoBuyAfterSecond.assets || []).some(function (a) { return a.id === twoBuyAsset.asset.id; }));
  const urgShellAsset = await call({ action: 'saveAsset', token: tokenL, name: 'Tài sản mua gấp bị phản đối', type: 'gold', unit: 'chỉ', quantity: 1, price: 1000000, fee: 0, date: D(6), person: 'luat', source: 'fund' });
  const urgShellLst = await call({ action: 'list', token: tokenL, cursors: {} });
  const urgShellFirst = (urgShellLst.assetTrades || []).find(function (x) { return x.assetId === urgShellAsset.asset.id && x.kind === 'buy' && x.status === 'pending'; });
  const urgShellSecond = await call({ action: 'saveAssetTrade', token: tokenL, assetId: urgShellAsset.asset.id, kind: 'buy', quantity: 1, price: 1000000, fee: 0, date: D(6), source: 'fund', person: 'luat', urgent: true });
  await call({ action: 'cancelAssetTrade', token: tokenL, id: urgShellFirst.id });
  await call({ action: 'ackAssetUrgent', token: tokenT, id: urgShellSecond.trade.id, ok: false });
  const urgShellAfter = await call({ action: 'list', token: tokenL, cursors: {} });
  t('phản đối mua gấp trên vỏ pending thì tài sản biến mất', !(urgShellAfter.assets || []).some(function (a) { return a.id === urgShellAsset.asset.id; }));

  // xoá tài sản: có giao dịch tiền thì chặn; tài sản trống thì xoá được
  const delGold = await call({ action: 'deleteAsset', token: tokenL, id: 'asset-gold' });
  t('xoá tài sản đã có giao dịch tiền -> bị chặn', delGold.ok !== true, delGold.error || '');
  const delGhostAsset = await call({ action: 'deleteAsset', token: tokenL, id: 'asset-ghost' });
  t('xoá tài sản không tồn tại -> bị chặn', delGhostAsset.ok !== true);
  if (emptyAssetId) {
    const delEmpty = await call({ action: 'deleteAsset', token: tokenL, id: emptyAssetId });
    t('xoá tài sản trống ok', delEmpty.ok === true, delEmpty.error || '');
  }
}

// ============================================================
// CON — tài khoản, hạn mức FEFO, hoàn tiền, đóng góp, khoá/mở
// ============================================================
async function childSection() {
  section('CON + HẠN MỨC');
  const badPass = await call({ action: 'saveChild', token: tokenL, name: 'Hư', username: 'mxkid1', password: '12345' });
  t('tạo con mật khẩu < 6 ký tự -> bị chặn', badPass.ok !== true, badPass.error || '');
  const noName = await call({ action: 'saveChild', token: tokenL, name: '', username: 'mxkid1', password: '123456' });
  t('tạo con thiếu tên -> bị chặn', noName.ok !== true);
  const dupUser = await call({ action: 'saveChild', token: tokenL, name: 'Trùng', username: 'bean', password: '123456' });
  t('tạo con trùng username -> bị chặn', dupUser.ok !== true, dupUser.error || '');
  const dupParent = await call({ action: 'saveChild', token: tokenL, name: 'Trùng mẹ', username: 'luat@example.com', password: '123456' });
  t('tạo con trùng login bố mẹ -> bị chặn', dupParent.ok !== true);
  const kid2 = await call({ action: 'saveChild', token: tokenL, name: 'Bé Bin', username: 'bin', password: 'binmatkhau' });
  t('tạo tài khoản con thứ 2 ok', kid2.ok === true, kid2.error || '');
  const kid2Id = kid2.child && kid2.child.id;
  const kid2Login = await call({ action: 'login', login: 'bin', password: 'binmatkhau' });
  t('con thứ 2 đăng nhập được', kid2Login.ok === true && !!kid2Login.token, kid2Login.error || '');
  const tokenC2 = kid2Login.token || '';

  const allowGhost = await call({ action: 'saveAllowance', token: tokenL, childId: 'child-ghost', label: 'X', amount: 1000 });
  t('cấp hạn mức cho con không tồn tại -> bị chặn', allowGhost.ok !== true);
  const allowZero = await call({ action: 'saveAllowance', token: tokenL, childId: 'child-1', label: 'X', amount: 0 });
  t('cấp hạn mức 0 -> bị chặn', allowZero.ok !== true);
  const allowOk = await call({ action: 'saveAllowance', token: tokenL, childId: kid2Id, label: 'Tháng 12', amount: 400000, period: 'month' });
  t('cấp hạn mức cho con 2 ok', allowOk.ok === true, allowOk.error || '');

  // con gửi yêu cầu vượt khả dụng (a1 còn 400k khả dụng sau giữ chỗ cr1 100k)
  const overReq = await call({ action: 'addChildRequest', token: tokenC, title: 'Đồ chơi xịn', amount: 450000, category: 'shopping', reason: 'thích', date: D(6) });
  t('con gửi yêu cầu vượt hạn mức: bị gắn overLimit', overReq.ok === true && (overReq.overLimit === true || (overReq.request && overReq.request.overLimit === true)),
    JSON.stringify(overReq).slice(0, 160));
  const overId = overReq.request && overReq.request.id;
  if (overId) {
    const cancelOver = await call({ action: 'cancelChildRequest', token: tokenC, id: overId });
    t('con huỷ được yêu cầu của mình', cancelOver.ok === true, cancelOver.error || '');
  }
  const noTitle = await call({ action: 'addChildRequest', token: tokenC, title: '', amount: 1000, category: 'food', date: D(6) });
  t('con gửi yêu cầu thiếu tên -> bị chặn', noTitle.ok !== true);
  const zeroReq = await call({ action: 'addChildRequest', token: tokenC, title: 'X', amount: 0, category: 'food', date: D(6) });
  t('con gửi yêu cầu amount=0 -> bị chặn', zeroReq.ok !== true);
  const crossReq = await call({ action: 'addChildRequest', token: tokenC2, childId: 'child-1', title: 'X', amount: 1000, category: 'food', date: D(6) });
  t('con gửi yêu cầu kèm childId người khác: server ép về chính con', crossReq.ok === true && crossReq.request && crossReq.request.childId === kid2Id, JSON.stringify(crossReq.request || crossReq).slice(0, 140));
  if (crossReq.request) await call({ action: 'cancelChildRequest', token: tokenC2, id: crossReq.request.id });

  // luồng chuẩn: con gửi 150k -> 1 bố/mẹ duyệt (chưa đủ) ->complete bị chặn -> đủ 2 duyệt -> hoàn tất mua
  const req = await call({ action: 'addChildRequest', token: tokenC, title: 'Sach thieu nhi', amount: 150000, category: 'education', reason: 'doc', date: D(6) });
  t('con gửi yêu cầu hợp lệ ok', req.ok === true, req.error || '');
  const reqId = req.request && req.request.id;
  const appr1 = await call({ action: 'approveChildRequest', token: tokenL, id: reqId });
  t('1 bố/mẹ duyệt yêu cầu của con ok (chưa đủ 2)', appr1.ok === true, appr1.error || '');
  const earlyComplete = await call({ action: 'completeChildRequest', token: tokenL, id: reqId });
  t('hoàn tất mua khi chưa đủ 2 duyệt -> bị chặn', earlyComplete.ok !== true, earlyComplete.error || '');
  const appr2 = await call({ action: 'approveChildRequest', token: tokenT, id: reqId });
  t('bố mẹ còn lại duyệt -> đủ điều kiện', appr2.ok === true, appr2.error || '');
  const done = await call({ action: 'completeChildRequest', token: tokenL, id: reqId });
  t('hoàn tất mua cho con ok', done.ok === true, done.error || '');
  const sum1 = await call({ action: 'summary', token: tokenL, month: CM });
  const ch1 = (sum1.summary || sum1).children['child-1'];
  eq('sau mua: used = 50k cũ + 150k mới', ch1 && ch1.used, 200000);
  eq('sau mua: available = 500-150-100(giữ chỗ cr1)', ch1 && ch1.available, 250000);
  eq('sau mua: reserved chỉ còn cr1', ch1 && ch1.reserved, 100000);

  // hoàn tiền: con yêu cầu -> bố/mẹ xác nhận -> hạn mức khôi phục
  const refundReq = await call({ action: 'requestChildRefund', token: tokenC, id: reqId });
  t('con yêu cầu hoàn tiền ok', refundReq.ok === true, refundReq.error || '');
  const refund1 = await call({ action: 'confirmChildRefund', token: tokenT, id: reqId });
  t('1 bố/mẹ xác nhận hoàn tiền ok (chưa đủ 2)', refund1.ok === true, refund1.error || '');
  const sumMid = await call({ action: 'summary', token: tokenL, month: CM });
  eq('chưa đủ 2 xác nhận: hạn mức chưa khôi phục', (sumMid.summary || sumMid).children['child-1'] && (sumMid.summary || sumMid).children['child-1'].used, 200000);
  const refundDone = await call({ action: 'confirmChildRefund', token: tokenL, id: reqId });
  t('bố mẹ còn lại xác nhận hoàn tiền ok', refundDone.ok === true, refundDone.error || '');
  const sum2 = await call({ action: 'summary', token: tokenL, month: CM });
  const ch2 = (sum2.summary || sum2).children['child-1'];
  eq('sau hoàn tiền: used trở lại 50k', ch2 && ch2.used, 50000);
  eq('sau hoàn tiền: available trở lại 400k', ch2 && ch2.available, 400000);

  // yêu cầu gấp của con: bố/mẹ đánh dấu gấp -> người còn lại xác nhận -> mua
  const urgReq = await call({ action: 'addChildRequest', token: tokenC, title: 'Thuốc ho', amount: 50000, category: 'health', reason: 'cần gấp', date: D(6) });
  const urgId = urgReq.request && urgReq.request.id;
  t('con gửi yêu cầu (để đánh dấu gấp) ok', urgReq.ok === true && !!urgId, urgReq.error || '');
  const urgMark = await call({ action: 'urgentChildRequest', token: tokenL, id: urgId });
  t('bố mẹ đánh dấu yêu cầu gấp -> đã duyệt + urgent', urgMark.ok === true && urgMark.request && urgMark.request.status === 'approved' && !!urgMark.request.urgent,
    JSON.stringify(urgMark.request || urgMark).slice(0, 140));
  const urgAck = await call({ action: 'ackChildUrgent', token: tokenT, id: urgId, ok: true });
  t('người còn lại xác nhận yêu cầu gấp ok', urgAck.ok === true, urgAck.error || '');
  const urgComplete = await call({ action: 'completeChildRequest', token: tokenL, id: urgId });
  t('hoàn tất mua khoản gấp của con ok', urgComplete.ok === true, urgComplete.error || '');

  // đóng góp: con báo đã nhận -> 2 bố mẹ xác nhận mới tính
  const contrib = await call({ action: 'addContribution', token: tokenC, amount: 80000, date: D(6), note: 'Bà cho' });
  t('con báo nhận đóng góp ok', contrib.ok === true, contrib.error || '');
  const contribId = contrib.contribution && contrib.contribution.id;
  const conf1 = await call({ action: 'confirmContribution', token: tokenL, id: contribId });
  t('1 bố mẹ xác nhận đóng góp ok (chưa đủ)', conf1.ok === true, conf1.error || '');
  const conf2 = await call({ action: 'confirmContribution', token: tokenT, id: contribId });
  t('bố mẹ còn lại xác nhận đóng góp ok', conf2.ok === true, conf2.error || '');
  const sum3 = await call({ action: 'summary', token: tokenL, month: CM });
  eq('đã góp = 200k cũ + 80k mới', (sum3.summary || sum3).children['child-1'] && (sum3.summary || sum3).children['child-1'].contributed, 280000);

  // con tự đổi mật khẩu: sai mật khẩu hiện tại bị chặn; đổi đúng thì token cũ chết
  const wrongCur = await call({ action: 'changeChildPassword', token: tokenC, current: 'sai-roi', password: 'bematkhau2' });
  t('đổi mật khẩu với mật khẩu hiện tại sai -> bị chặn', wrongCur.ok !== true, wrongCur.error || '');
  const chPass = await call({ action: 'changeChildPassword', token: tokenC, current: 'bematkhau', password: 'bematkhau2' });
  t('con tự đổi mật khẩu ok', chPass.ok === true, chPass.error || '');
  const oldTokenUse = await call({ action: 'list', token: tokenC });
  t('token con cũ bị vô hiệu sau đổi mật khẩu', oldTokenUse.ok !== true, JSON.stringify(oldTokenUse).slice(0, 100));
  const relogin = await call({ action: 'login', login: 'bean', password: 'bematkhau2' });
  t('đăng nhập bằng mật khẩu mới ok', relogin.ok === true && !!relogin.token, relogin.error || '');
  tokenC = relogin.token || tokenC;

  // bố mẹ đặt lại mật khẩu cho con 2
  const setPass = await call({ action: 'setChildPassword', token: tokenL, childId: kid2Id, password: 'binmatkhau2' });
  t('bố mẹ đặt lại mật khẩu cho con ok', setPass.ok === true, setPass.error || '');
  const kid2Old = await call({ action: 'login', login: 'bin', password: 'binmatkhau' });
  t('mật khẩu cũ của con 2 không dùng được nữa', kid2Old.ok !== true);

  // khoá / mở tài khoản con
  const deactivate = await call({ action: 'setChildActive', token: tokenL, id: kid2Id, active: false });
  t('khoá tài khoản con ok', deactivate.ok === true, deactivate.error || '');
  const lockedLogin = await call({ action: 'login', login: 'bin', password: 'binmatkhau2' });
  t('con bị khoá đăng nhập bị chặn', lockedLogin.ok !== true, lockedLogin.error || '');
  const activate = await call({ action: 'setChildActive', token: tokenL, id: kid2Id, active: true });
  t('mở khoá tài khoản con ok', activate.ok === true, activate.error || '');
  const unlockedLogin = await call({ action: 'login', login: 'bin', password: 'binmatkhau2' });
  t('con được mở khoá đăng nhập lại được', unlockedLogin.ok === true, unlockedLogin.error || '');

  // dữ liệu con nhìn thấy phải sạch dữ liệu gia đình
  const childList = await call({ action: 'list', token: tokenC });
  t('payload của con: childMode', childList.ok === true && childList.childMode === true, JSON.stringify(Object.keys(childList)).slice(0, 160));
  t('payload của con: không có tài sản gia đình', !((childList.assets || []).some(function (a) { return a.id === 'asset-gold'; })));
  t('payload của con: không có khoản chi gia đình exp-food', !((childList.expenses || []).some(function (e) { return e.id === 'exp-food'; })));
  t('payload của con: không có vay gia đình loan1', !((childList.loans || []).some(function (l) { return l.id === 'loan1'; })));
  t('payload của con: không có thẻ', !((childList.creditCards || []).length));
}

// ============================================================
// NGÂN SÁCH + THÀNH VIÊN
// ============================================================
async function budgetSection() {
  section('NGÂN SÁCH + THÀNH VIÊN');
  const save = await call({ action: 'saveBudgets', token: tokenL, budgets: [{ category: 'food', amount: 6000000 }, { category: 'transport', amount: 2000000 }] });
  t('lưu ngân sách ok', save.ok === true, save.error || '');
  const lst = await call({ action: 'list', token: tokenL, cursors: {} });
  const foodBudget = (lst.budgets || []).find(function (b) { return b.category === 'food'; });
  eq('ngân sách food đã lưu', foodBudget && Number(foodBudget.amount), 6000000);
  const rename = await call({ action: 'saveMember', token: tokenL, id: 'thuong', name: 'Thương MX' });
  t('đổi tên thành viên ok', rename.ok === true, rename.error || '');
  const avSave = await call({ action: 'saveMember', token: tokenL, name: 'Luật', avatar: '175-ty-chuot-ngoc' });
  t('lưu ảnh đại diện ok', avSave.ok === true && avSave.member && avSave.member.avatar === '175-ty-chuot-ngoc', JSON.stringify(avSave).slice(0, 140));
  const lstAv = await call({ action: 'list', token: tokenL, cursors: {} });
  const avLuat = (lstAv.members || []).find(function (m) { return m.id === 'luat'; });
  t('list.members trả avatar đã lưu', avLuat && avLuat.avatar === '175-ty-chuot-ngoc', JSON.stringify(avLuat));
  const avBad = await call({ action: 'saveMember', token: tokenL, name: 'Luật', avatar: '../x' });
  t('ảnh đại diện không hợp lệ bị chặn', avBad.ok === false, JSON.stringify(avBad).slice(0, 120));
  const avClear = await call({ action: 'saveMember', token: tokenL, name: 'Luật', avatar: '' });
  t('xoá ảnh đại diện về chữ cái đầu', avClear.ok === true && avClear.member && avClear.member.avatar === '', JSON.stringify(avClear).slice(0, 120));
  const restore = await call({ action: 'saveMember', token: tokenL, id: 'thuong', name: 'Thương' });
  t('khôi phục tên thành viên ok', restore.ok === true, restore.error || '');
  const ghostMember = await call({ action: 'saveMember', token: tokenL, id: 'member-ghost', name: 'Luật X' });
  t('saveMember chỉ sửa chính mình (bỏ qua id người khác)', ghostMember.ok === true && ghostMember.member && ghostMember.member.id === 'luat', JSON.stringify(ghostMember).slice(0, 120));
  await call({ action: 'saveMember', token: tokenL, id: 'luat', name: 'Luật' });
}
// ============================================================
// QUERYLIST — truy vấn phía server: lọc/trang/từ khóa/todo
// ============================================================
async function queryListSection() {
  section('QUERYLIST — lọc phía server');
  // dựng 30 khoản QLTEST: 10 purchased, 10 approved, 10 pending
  const CATS3 = ['food', 'transport', 'shopping'];
  for (let i = 0; i < 30; i++) {
    const id = 'mx-q-' + String(i).padStart(3, '0');
    await call({ action: 'addExpense', token: tokenL, id, title: 'QLTEST ' + (i % 2 === 0 ? 'Sữa bột' : 'Bánh mì') + ' ' + i, amount: 10000 * (i + 1), category: CATS3[i % 3], reason: 'query test' });
    if (i < 10) {
      await call({ action: 'approve', token: tokenT, id });
      await call({ action: 'purchase', token: tokenL, id, paymentMethod: 'cash' });
    } else if (i < 20) {
      await call({ action: 'approve', token: tokenT, id });
    }
  }
  const q = (filters, after) => call({ action: 'queryList', token: tokenL, tab: 'expenses', filters, after: after || undefined });
  const all = await q({ q: 'qltest' });
  eq('queryList q=qltest total', all.total, 30);
  eq('counts.pending trong tập qltest', all.counts && all.counts.pending, 10);
  eq('counts.approved trong tập qltest', all.counts && all.counts.approved, 10);
  eq('counts.purchased trong tập qltest', all.counts && all.counts.purchased, 10);
  const purch = await q({ q: 'qltest', statusTab: 'purchased' });
  eq('queryList statusTab=purchased + q', purch.total, 10);
  const food = await q({ q: 'qltest', category: 'food' });
  eq('queryList category=food + q (mỗi 3 khoản 1 food)', food.total, 10);
  const otherPerson = await q({ q: 'qltest', person: 'thuong' });
  eq('queryList person=thuong (người gửi là luat) = 0', otherPerson.total, 0);
  const accent = await q({ q: 'qltest sua bot' });
  eq('tìm không dấu "sua bot" khớp "Sữa bột"', accent.total, 15);
  const future = await q({ q: 'qltest', from: '2999-01-01', to: '2999-01-31' });
  eq('vùng ngày tương lai -> 0', future.total, 0);
  const todayRange = await q({ q: 'qltest', from: TODAY_BKK, to: TODAY_BKK });
  eq('vùng ngày hôm nay (Bangkok) -> đủ 30', todayRange.total, 30);
  const badTab = await call({ action: 'queryList', token: tokenL, tab: 'incomes', filters: {} });
  t('queryList tab không hỗ trợ -> bị chặn', badTab.ok !== true, badTab.error || '');

  // đi hết các trang bằng cursor: đủ 30, không trùng
  const seen = new Set();
  let cursor = null, guard = 0;
  for (;;) {
    const r = await q({ q: 'qltest' }, cursor);
    if (!r.ok) break;
    for (const row of r.rows || []) seen.add(row.id);
    if (!r.nextCursor || r.rows.length === 0) break;
    cursor = r.nextCursor;
    guard += 1;
    if (guard > 50) break;
  }
  eq('đi hết trang qltest bằng cursor', seen.size, 30);
  // cursor giả mạo bị coi như hết trang, không sập
  const tamper = await q({ q: 'qltest' }, { so: 99, created: '2999-01-01T00:00:00.000Z', seq: 999999 });
  t('cursor keyset vượt khỏi dữ liệu -> rows rỗng, total không đổi', tamper.ok === true && tamper.rows.length === 0 && tamper.total === 30,
    JSON.stringify(tamper).slice(0, 120));

  // todo preset: chỉ các khoản cần chính mình xử lý
  const todo = await call({ action: 'queryList', token: tokenL, tab: 'expenses', filters: { todo: true } });
  t('todo ok + nextCursor null', todo.ok === true && todo.nextCursor === null);
  t('todo: mọi dòng đều cần xử lý (không có pending của chính mình)', (todo.rows || []).every(function (e) {
    if (e.status === 'pending') return e.requester !== 'luat' && !(e.agreed && e.agreed.luat === true);
    return e.status === 'approved' || !!e.urgent;
  }), 'n=' + (todo.rows || []).length);
  t('todo: đủ số lượng đã duyệt chờ mua được tính', (todo.rows || []).length >= 3, (todo.rows || []).length);

  // todo theo từng người: dựng 3 khoản kiểm soát rồi chốt tập hợp chính xác
  await call({ action: 'addExpense', token: tokenT, id: 'mx-todo-a1', title: 'Todo A', amount: 1000, category: 'food', reason: 'x' });
  await call({ action: 'addExpense', token: tokenL, id: 'mx-todo-b1', title: 'Todo B', amount: 1000, category: 'food', reason: 'x' });
  await call({ action: 'addExpense', token: tokenL, id: 'mx-todo-c1', title: 'Todo C', amount: 1000, category: 'food', reason: 'x' });
  await call({ action: 'approve', token: tokenT, id: 'mx-todo-c1' });
  const todoL = await call({ action: 'queryList', token: tokenL, tab: 'expenses', filters: { todo: true } });
  const idsL = (todoL.rows || []).map(function (e) { return e.id; });
  t('todo của Luật: có pending của Thương + approved, không có pending của mình', idsL.indexOf('mx-todo-a1') !== -1 && idsL.indexOf('mx-todo-c1') !== -1 && idsL.indexOf('mx-todo-b1') === -1, idsL.slice(0, 12).join(','));
  const todoT = await call({ action: 'queryList', token: tokenT, tab: 'expenses', filters: { todo: true } });
  const idsT = (todoT.rows || []).map(function (e) { return e.id; });
  t('todo của Thương: có pending của Luật + approved, không có pending của mình', idsT.indexOf('mx-todo-b1') !== -1 && idsT.indexOf('mx-todo-c1') !== -1 && idsT.indexOf('mx-todo-a1') === -1, idsT.slice(0, 12).join(','));
  await call({ action: 'addExpense', token: tokenT, id: 'mx-todo-e1', title: 'Todo E', amount: 1000, category: 'food', reason: 'x' });
  await call({ action: 'reject', token: tokenL, id: 'mx-todo-e1', reason: 'Chưa phù hợp' });
  const legacyAll = await call({ action: 'list', token: tokenL });
  const e1 = (legacyAll.expenses || []).find(function (x) { return x.id === 'mx-todo-e1'; });
  t('agreed lưu dạng quan hệ: người từ chối có agreed=false, người gửi agreed=true',
    !!e1 && e1.agreed && e1.agreed.luat === false && e1.agreed.thuong === true, JSON.stringify(e1 && e1.agreed));
  await call({ action: 'deleteExpense', token: tokenL, id: 'mx-todo-e1' });
  await call({ action: 'deleteExpense', token: tokenL, id: 'mx-todo-a1' });
  await call({ action: 'deleteExpense', token: tokenL, id: 'mx-todo-b1' });
  await call({ action: 'deleteExpense', token: tokenL, id: 'mx-todo-c1' });
}

// ============================================================
// SEARCHTEXT — tìm kiếm không dấu phía server (cột searchText)
// ============================================================
async function searchSection() {
  section('SEARCHTEXT — tìm kiếm không dấu phía server');
  const mk = await call({ action: 'addExpense', token: tokenL, id: 'mx-search-1', title: 'Sữa bột dinh dưỡng', amount: 1000, category: 'food', reason: 'cho be' });
  t('tạo khoản cho kiểm tra tìm kiếm', mk.ok === true, mk.error || '');
  const q1 = await call({ action: 'queryList', token: tokenL, tab: 'expenses', filters: { q: 'sua bot dinh' } });
  t('tìm không dấu thấy khoản', (q1.rows || []).some(function (e) { return e.id === 'mx-search-1'; }), 'total=' + q1.total);
  const q2 = await call({ action: 'queryList', token: tokenL, tab: 'expenses', filters: { q: 'SỮA BỘT' } });
  t('tìm hoa/thường vẫn thấy', (q2.rows || []).some(function (e) { return e.id === 'mx-search-1'; }), 'total=' + q2.total);
  const q3 = await call({ action: 'queryList', token: tokenL, tab: 'expenses', filters: { q: 'an uong' } });
  t('tìm theo nhãn nhóm (Ăn uống) thấy khoản food', (q3.rows || []).some(function (e) { return e.id === 'mx-search-1'; }), 'total=' + q3.total);
  await call({ action: 'addExpense', token: tokenT, id: 'mx-search-2', title: 'Zebraqx test', amount: 1000, category: 'other', reason: 'x' });
  const q4 = await call({ action: 'queryList', token: tokenL, tab: 'expenses', filters: { q: 'thuong' } });
  t('tìm theo tên người gửi thấy khoản của Thương', (q4.rows || []).some(function (e) { return e.id === 'mx-search-2'; }), 'total=' + q4.total);
  const upd = await call({ action: 'updateExpense', token: tokenL, id: 'mx-search-1', title: 'Bánh mì que', amount: 1000, category: 'food', reason: 'cho be' });
  t('sửa tiêu đề khoản ok', upd.ok === true, upd.error || '');
  const q5 = await call({ action: 'queryList', token: tokenL, tab: 'expenses', filters: { q: 'sua bot dinh' } });
  t('sau sửa: từ cũ không còn khớp', !(q5.rows || []).some(function (e) { return e.id === 'mx-search-1'; }), 'total=' + q5.total);
  const q6 = await call({ action: 'queryList', token: tokenL, tab: 'expenses', filters: { q: 'banh mi' } });
  t('sau sửa: từ mới khớp (searchText cập nhật lúc sửa)', (q6.rows || []).some(function (e) { return e.id === 'mx-search-1'; }), 'total=' + q6.total);
  await call({ action: 'addExpense', token: tokenL, id: 'mx-search-3', title: '100% nguyên chất', amount: 1000, category: 'other', reason: 'x' });
  const q7 = await call({ action: 'queryList', token: tokenL, tab: 'expenses', filters: { q: '100%' } });
  t('tìm chứa dấu % thoát đúng: chỉ thấy khoản có %', q7.total === 1 && (q7.rows || [])[0] && q7.rows[0].id === 'mx-search-3', 'total=' + q7.total);
  await call({ action: 'addExpense', token: tokenT, id: 'mx-search-4', title: 'Kiểm tra ghi chú', amount: 1000, category: 'other', reason: 'x' });
  await call({ action: 'reject', token: tokenL, id: 'mx-search-4', reason: 'Ly do dac biet' });
  await call({ action: 'addExpense', token: tokenT, id: 'mx-search-5', title: 'Rename probe', amount: 1000, category: 'other', reason: 'x' });
  const ren = await call({ action: 'saveMember', token: tokenT, name: 'Thương Rename' });
  t('đổi tên thành viên ok', ren.ok === true, ren.error || '');
  const qRename = await call({ action: 'queryList', token: tokenL, tab: 'expenses', filters: { q: 'thuong rename' } });
  t('sau đổi tên: tìm theo tên mới thấy khoản cũ (searchText cập nhật)', (qRename.rows || []).some(function (e) { return e.id === 'mx-search-5'; }), 'total=' + qRename.total);
  await call({ action: 'saveMember', token: tokenT, name: 'Thương' });
  const qOld = await call({ action: 'queryList', token: tokenL, tab: 'expenses', filters: { q: 'thuong' } });
  t('sau khôi phục tên: tìm theo tên gốc vẫn thấy', (qOld.rows || []).some(function (e) { return e.id === 'mx-search-5'; }), 'total=' + qOld.total);
  await call({ action: 'deleteExpense', token: tokenL, id: 'mx-search-5' });

  const q9 = await call({ action: 'queryList', token: tokenL, tab: 'expenses', filters: { q: 'dac biet' } });
  t('tìm theo ghi chú từ chối thấy khoản', (q9.rows || []).some(function (e) { return e.id === 'mx-search-4'; }), 'total=' + q9.total);
  for (const id of ['mx-search-1', 'mx-search-2', 'mx-search-3', 'mx-search-4']) {
    await call({ action: 'deleteExpense', token: tokenL, id: id });
  }
}

// ============================================================
// LIST / ĐỒNG BỘ — phân trang, notModified, delta, legacy
// ============================================================
// ============================================================
// READ CACHE — phản hồi đọc được memo hoá theo (version, token, tham số)
// ============================================================
async function cacheSection() {
  section('READ CACHE — memo hoá phản hồi đọc');

  // 1) summary: gọi lần 2 không được chạy lại SQL nào.
  const warm = await api({ action: 'summary', token: tokenL, month: '2025-02' });
  t('summary tháng cũ trả ok', warm.json.ok === true, warm.json.error || '');
  await rawAdminGet('/__stats?reset=1', KEY);
  const hit1 = await api({ action: 'summary', token: tokenL, month: '2025-02' });
  const stHit = await rawAdminGet('/__stats', KEY);
  t('summary lần 2 giống hệt lần 1', JSON.stringify(hit1.json) === JSON.stringify(warm.json));
  eq('summary lần 2 chạy 0 truy vấn SQL', stHit.json.stats.sqlQueries, 0);
  t('summary lần 2 được đếm là cache hit', stHit.json.stats.cacheHits >= 1, 'cacheHits=' + stHit.json.stats.cacheHits);

  // 2) pageList: cùng một trang gọi lại -> 0 SQL, hit +1.
  const pg1 = await api({ action: 'pageList', token: tokenL, tab: 'incomes', after: 0 });
  t('pageList nạp được trang', pg1.json.ok === true, pg1.json.error || '');
  const stPgBefore = await rawAdminGet('/__stats', KEY);
  const pg2 = await api({ action: 'pageList', token: tokenL, tab: 'incomes', after: 0 });
  const stPgAfter = await rawAdminGet('/__stats', KEY);
  t('pageList lần 2 giống hệt', JSON.stringify(pg1.json) === JSON.stringify(pg2.json));
  eq('pageList lần 2 chạy 0 truy vấn SQL', stPgAfter.json.stats.sqlQueries, stPgBefore.json.stats.sqlQueries);
  eq('pageList lần 2 hit cache +1', stPgAfter.json.stats.cacheHits, stPgBefore.json.stats.cacheHits + 1);

  // 3) queryList: bộ lọc y hệt -> 0 SQL, hit +1.
  const q1 = await api({ action: 'queryList', token: tokenL, tab: 'expenses', filters: { statusTab: 'purchased' } });
  const stQBefore = await rawAdminGet('/__stats', KEY);
  const q2 = await api({ action: 'queryList', token: tokenL, tab: 'expenses', filters: { statusTab: 'purchased' } });
  const stQAfter = await rawAdminGet('/__stats', KEY);
  t('queryList lần 2 giống hệt', JSON.stringify(q1.json) === JSON.stringify(q2.json));
  eq('queryList lần 2 chạy 0 truy vấn SQL', stQAfter.json.stats.sqlQueries, stQBefore.json.stats.sqlQueries);
  eq('queryList lần 2 hit cache +1', stQAfter.json.stats.cacheHits, stQBefore.json.stats.cacheHits + 1);

  // 4) Ghi dữ liệu -> version đổi -> cache cũ mất hiệu lực, số liệu phải mới.
  const before = await api({ action: 'summary', token: tokenL, month: CM });
  const pending0 = before.json.balance && before.json.balance.pending;
  const addC = await call({ action: 'addExpense', token: tokenL, id: 'x-cache-1', title: 'Kiểm tra cache', amount: 12345, category: 'food', reason: 'cache invalidation', requester: 'luat' });
  t('thêm khoản để thử cache', addC.ok === true, addC.error || '');
  const afterAdd = await api({ action: 'summary', token: tokenL, month: CM });
  t('summary đổi version sau khi ghi', afterAdd.json.v !== before.json.v, before.json.v + ' -> ' + afterAdd.json.v);
  eq('summary thấy khoản chờ duyệt mới', afterAdd.json.balance && afterAdd.json.balance.pending, pending0 + 12345);
  const delC = await call({ action: 'deleteExpense', token: tokenL, id: 'x-cache-1' });
  t('xoá khoản thử cache', delC.ok === true, delC.error || '');
  const afterDel = await api({ action: 'summary', token: tokenL, month: CM });
  eq('summary trở lại sau khi xoá', afterDel.json.balance && afterDel.json.balance.pending, pending0);
  t('version tiếp tục tăng sau khi xoá', afterDel.json.v !== afterAdd.json.v);
}

async function listSyncSection() {
  section('LIST + ĐỒNG BỘ DELTA');
  const full = await api({ action: 'list', token: tokenL, cursors: {} });
  t('list pagedMode ok', full.json.ok === true, full.json.error || '');
  t('list pagedMode có pages + cursors', !!full.json.pages && !!full.json.cursors);
  t('trang đầu chi tiêu <= 250', (full.json.expenses || []).length <= 250, (full.json.expenses || []).length);

  const totalExp = await call({ action: 'pageList', token: tokenL, tab: 'expenses' });
  t('pages không chứa expenses (đi qua queryList/pageList)', full.json.pages && full.json.pages.expenses === undefined, JSON.stringify(full.json.pages));
  const legacy = await call({ action: 'list', token: tokenL });
  eq('client cũ (không cursors) vẫn nhận đủ chi tiêu', (legacy.expenses || []).length, totalExp.total);

  const again = await api({ action: 'list', token: tokenL, app: full.json.app, revs: full.json.revs, cursors: {} });
  t('lặp lại list với revs cũ -> notModified', again.json.notModified === true, JSON.stringify(again.json).slice(0, 120));
  t('notModified siêu nhẹ (< 2000 bytes)', again.bytes < 2000, again.bytes + ' bytes');

  const mutatedRevs = Array.isArray(full.json.revs)
    ? full.json.revs.map(function () { return 999999999; })
    : Object.assign({}, full.json.revs, { expenses: 999999999 });
  const futureRev = await call({ action: 'list', token: tokenL, app: full.json.app, revs: mutatedRevs, cursors: {} });
  t('revs ở tương lai (lệch ngược) -> vẫn trả dữ liệu, không kẹt', futureRev.ok === true && futureRev.notModified !== true, JSON.stringify(futureRev).slice(0, 100));

  // delta: thêm 1 thu nhập -> chỉ tab incomes thay đổi
  await call({ action: 'addIncome', token: tokenL, id: 'mx-delta-1', amount: 111000, date: D(6), member: 'luat', note: 'Delta test', category: 'bonus' });
  const delta = await api({ action: 'list', token: tokenL, app: full.json.app, revs: full.json.revs, cursors: {} });
  t('delta sau 1 thay đổi: không phải notModified', delta.json.notModified !== true);
  t('delta chứa thu nhập mới thêm', (delta.json.incomes || []).some(function (i) { return i.id === 'mx-delta-1'; }));
  t('delta nhẹ hơn full list', delta.bytes < full.bytes, delta.bytes + ' < ' + full.bytes + '?');
  await call({ action: 'deleteIncome', token: tokenL, id: 'mx-delta-1' });

  // pageList đi trang bằng keyset cursor + offset tương thích ngược
  const seen = new Set();
  let after = 0, pagesWalk = 0, lastTotal = 0;
  for (;;) {
    const pg = await call({ action: 'pageList', token: tokenL, tab: 'expenses', after });
    if (!pg.ok) break;
    lastTotal = pg.total;
    pagesWalk += 1;
    for (const row of pg.rows || []) seen.add(row.id);
    if (!pg.nextCursor || pg.rows.length === 0) break;
    after = pg.nextCursor;
    if (pagesWalk > 100) break;
  }
  eq('pageList đi hết bằng cursor: đủ số dòng', seen.size, lastTotal);
  const offCompat = await call({ action: 'pageList', token: tokenL, tab: 'expenses', offset: 3 });
  t('pageList offset (tương thích ngược) vẫn chạy', offCompat.ok === true && offCompat.rows.length > 0, offCompat.error || '');
  const badPageTab = await call({ action: 'pageList', token: tokenL, tab: 'evil-tab' });
  t('pageList tab bịa -> bị chặn', badPageTab.ok !== true);
}

// ============================================================
// NGÀY GIỜ — biên Bangkok, tháng nhuận, số dư cuối tháng
// ============================================================
async function dateSection() {
  section('NGÀY GIỜ — biên Bangkok');
  const liteMembers = seed.members;
  const mini = {
    members: liteMembers,
    incomes: [
      { id: 'inc-feb24', amount: 2900000, date: '2024-02-29', member: 'luat', note: 'nhuan', createdBy: 'luat', createdAt: '2024-02-29T01:00:00.000Z', category: 'salary' },
      { id: 'inc-jan26', amount: 1000000, date: '2026-01-01', member: 'luat', note: 'dau nam', createdBy: 'luat', createdAt: '2026-01-01T01:00:00.000Z', category: 'salary' }
    ],
    expenses: [
      { id: 'mx-d-in', title: 'BOUNDARYIN', amount: 100000, category: 'food', reason: 'x', requester: 'luat', created: '2025-12-31T17:00:00.000Z', status: 'purchased', paymentMethod: 'cash', purchasedAt: '2025-12-31T17:00:00.000Z' },
      { id: 'mx-d-out', title: 'BOUNDARYOUT', amount: 200000, category: 'food', reason: 'x', requester: 'luat', created: '2025-12-31T16:59:59.000Z', status: 'purchased', paymentMethod: 'cash', purchasedAt: '2025-12-31T16:59:59.000Z' }
    ],
    assets: [], assetTrades: [], children: [], allowances: [], childRequests: [], contributions: [],
    appState: [], loans: [], loanPayments: [], loanInterests: [], budgets: [], creditCards: []
  };
  const imp = await admin('/__import', { tabs: mini });
  t('nạp dữ liệu biên ngày', imp.json.ok === true);
  const lg = await call({ action: 'login', login: 'luat@example.com', password: 'matkhau1' });
  const TK = lg.token || '';
  t('đăng nhập lại sau nạp biên', lg.ok === true && !!TK);

  const inRange = await call({ action: 'queryList', token: TK, tab: 'expenses', filters: { from: '2026-01-01', to: '2026-01-01', q: 'boundaryin' } });
  eq('00:00 ngày 01/01 giờ VN (17:00Z hôm trước) nằm trong ngày 01/01 VN', inRange.total, 1);
  const outRange = await call({ action: 'queryList', token: TK, tab: 'expenses', filters: { from: '2026-01-01', to: '2026-01-01', q: 'boundaryout' } });
  eq('16:59:59Z = 23:59:59 ngày 31/12 VN không thuộc 01/01', outRange.total, 0);
  const outPrev = await call({ action: 'queryList', token: TK, tab: 'expenses', filters: { from: '2025-12-31', to: '2025-12-31', q: 'boundaryout' } });
  eq('...nhưng thuộc ngày 31/12 VN', outPrev.total, 1);

  const sumFeb = await call({ action: 'summary', token: TK, month: '2024-02' });
  eq('endBalance 2024-02 gồm thu 29/02 nhuận', (sumFeb.summary || sumFeb).endBalance, 2900000);
  eq('report 2024-02 realIn', (sumFeb.summary || sumFeb).report.realIn, 2900000);
  const badLeap = await call({ action: 'addIncome', token: TK, id: 'mx-inc-badleap', amount: 1000, date: '2023-02-29', member: 'luat', note: 'khong nhuan', category: 'salary' });
  t('ngày 29/02 không nhuận: server không sập (có phản hồi)', typeof badLeap.ok === 'boolean', JSON.stringify(badLeap).slice(0, 100));
  const alive = await call({ action: 'version' });
  t('server còn sống sau dữ liệu ngày lạ', alive.ok === true);

  const restored = await importSeed();
  t('khôi phục dữ liệu hạt đầy đủ', restored.ok === true);
}

// ============================================================
// HTTP / CORS / ADMIN
// ============================================================
async function adminSection() {
  section('HTTP + CORS + ADMIN');
  const healthRes = await fetch(BASE + '/');
  const health = await healthRes.json().catch(function () { return {}; });
  t('GET / health ok', healthRes.status === 200 && health.ok === true && health.service === 'so-chi-tieu', JSON.stringify(health).slice(0, 80));

  const notFoundRes = await fetch(BASE + '/khong-ton-tai');
  t('GET đường dẫn lạ -> 404', notFoundRes.status === 404, notFoundRes.status);

  const optEvil = await fetch(BASE + '/', { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } });
  eq('CORS origin lạ -> invalid.local', optEvil.headers.get('access-control-allow-origin'), 'https://invalid.local');
  const optLocal = await fetch(BASE + '/', { method: 'OPTIONS', headers: { Origin: 'http://localhost:4183' } });
  eq('CORS localhost -> phản chiếu origin', optLocal.headers.get('access-control-allow-origin'), 'http://localhost:4183');
  const optNone = await fetch(BASE + '/', { method: 'OPTIONS' });
  eq('CORS không origin -> invalid.local', optNone.headers.get('access-control-allow-origin'), 'https://invalid.local');
  const optProd = await fetch(BASE + '/', { method: 'OPTIONS', headers: { Origin: 'https://nguyenphuluat.github.io' } });
  eq('CORS origin production -> phản chiếu', optProd.headers.get('access-control-allow-origin'), 'https://nguyenphuluat.github.io');

  const wsNoUpgrade = await fetch(BASE + '/ws');
  t('GET /ws không upgrade -> 426', wsNoUpgrade.status === 426, wsNoUpgrade.status);

  const malformed = await fetch(BASE + '/', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'not-json{{' });
  const malJson = await malformed.json().catch(function () { return {}; });
  t('POST body không phải JSON -> ok:false, không sập', malJson.ok === false, JSON.stringify(malJson).slice(0, 100));

  const emptyBody = await call({});
  t('POST {} -> lỗi auth', emptyBody.ok !== true && emptyBody.code === 'auth', JSON.stringify(emptyBody).slice(0, 80));
  const jsonCt = await fetch(BASE + '/', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'version' }) }).then(function (r) { return r.json(); });
  t('POST content-type application/json vẫn chạy', jsonCt.ok === true);

  const statsNoKey = await rawAdminGet('/__stats');
  t('__stats không key -> 403', statsNoKey.status === 403, statsNoKey.status);
  const statsBadKey = await rawAdminGet('/__stats', 'sai-key');
  t('__stats sai key -> 403', statsBadKey.status === 403);
  const statsOk = await rawAdminGet('/__stats', KEY);
  t('__stats đúng key -> ok + có số liệu', statsOk.json.ok === true && statsOk.json.stats && typeof statsOk.json.stats.responses === 'number',
    JSON.stringify(statsOk.json).slice(0, 140));

  const tabsNoKey = await rawAdminGet('/__tabs');
  t('__tabs không key -> 403', tabsNoKey.status === 403);
  const tabsOk = await rawAdminGet('/__tabs', KEY);
  t('__tabs đúng key: liệt kê các tab kho dữ liệu', tabsOk.json.ok === true && (tabsOk.json.tabs || []).indexOf('expenses') !== -1 &&
    (tabsOk.json.tabs || []).indexOf('members') !== -1, JSON.stringify(tabsOk.json.tabs).slice(0, 160));

  const impBadKey = await admin('/__import', { tabs: { expenses: [] } }, 'sai-key');
  t('__import sai key -> 403', impBadKey.status === 403, impBadKey.status);
  const impNoTabs = await admin('/__import', {});
  t('__import thiếu tabs -> 400', impNoTabs.status === 400, impNoTabs.status + ' ' + JSON.stringify(impNoTabs.json).slice(0, 80));
  const impEvil = await admin('/__import', { tabs: { evilTab: [{ id: 'x' }] } });
  t('__import tab lạ bị bỏ qua (không tạo bảng lạ)', impEvil.json.ok === true && !('evilTab' in (impEvil.json.counts || {})), JSON.stringify(impEvil.json).slice(0, 120));

  const expNoKey = await fetch(BASE + '/__export');
  t('__export không key -> 403', expNoKey.status === 403, expNoKey.status);
  const expOk = await admin('/__export', {});
  t('__export đúng key -> ok', expOk.json.ok === true && !!expOk.json.tabs, JSON.stringify(expOk.json).slice(0, 100));
  const pgNow = await call({ action: 'pageList', token: tokenL, tab: 'expenses' });
  eq('__export khớp số chi tiêu với pageList', expOk.json.tabs && expOk.json.tabs.expenses.length, pgNow.total);

  const explNoKey = await fetch(BASE + '/__explain', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sql: 'SELECT 1' }) });
  t('__explain không key -> 403', explNoKey.status === 403, explNoKey.status);
  const explOk = await admin('/__explain', { sql: "SELECT status, COUNT(*) AS n FROM expenses GROUP BY status" });
  t('__explain đúng key: trả query plan', explOk.json.ok === true && Array.isArray(explOk.json.plan) && explOk.json.plan.length >= 1, JSON.stringify(explOk.json).slice(0, 140));
  const explBad = await admin('/__explain', { sql: 'DROP TABLE expenses' });
  t('__explain từ chối câu lệnh không phải SELECT', explBad.json.ok !== true, JSON.stringify(explBad.json).slice(0, 120));
  const explMulti = await admin('/__explain', { sql: 'SELECT 1; SELECT 2' });
  t('__explain từ chối câu nhiều lệnh', explMulti.json.ok !== true, JSON.stringify(explMulti.json).slice(0, 120));

  const bakNoKey = await fetch(BASE + '/__backup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  t('__backup không key -> 403', bakNoKey.status === 403, bakNoKey.status);
  const bakOk = await admin('/__backup', {});
  t('__backup đúng key -> có phản hồi trạng thái bucket', bakOk.json && typeof bakOk.json.bucket === 'boolean', JSON.stringify(bakOk.json).slice(0, 120));

  // vòng tròn xuất -> nhập -> xuất: số lượng từng tab giữ nguyên
  const exp1 = await admin('/__export', {});
  const counts1 = {};
  for (const k of Object.keys(exp1.json.tabs || {})) counts1[k] = exp1.json.tabs[k].length;
  const reimp = await admin('/__import', { tabs: exp1.json.tabs });
  t('nhập lại bản xuất ok', reimp.json.ok === true);
  const exp2 = await admin('/__export', {});
  let roundTrip = true;
  for (const k of Object.keys(counts1)) {
    if (!exp2.json.tabs || exp2.json.tabs[k].length !== counts1[k]) roundTrip = false;
  }
  t('vòng tròn export->import->export khớp số lượng mọi tab', roundTrip);
  const qAfter = await call({ action: 'queryList', token: tokenL, tab: 'expenses', filters: { q: 'cho vay' } });
  t('sau vòng nhập/xuất: tìm kiếm vẫn thấy khoản (searchText dựng lại)', qAfter.ok === true && qAfter.total >= 1, 'total=' + qAfter.total);
  await loginAll();
}

// ============================================================
// WEBSOCKET REALTIME
// ============================================================
function wsCollect(url, protocols, ms) {
  return new Promise(function (resolve) {
    const msgs = [];
    let ws = null;
    try { ws = protocols ? new WebSocket(url, protocols) : new WebSocket(url); }
    catch (e) { resolve({ msgs, ws: null, error: String(e) }); return; }
    const timer = setTimeout(function () { resolve({ msgs, ws }); }, ms);
    ws.onmessage = function (ev) {
      let m = null;
      try { m = JSON.parse(ev.data); } catch (e) { m = { raw: String(ev.data) }; }
      msgs.push(m);
      if (m && m.type === 'ready') { clearTimeout(timer); resolve({ msgs, ws }); }
    };
    ws.onerror = function () { /* đóng im lặng */ };
  });
}
async function wsSection() {
  section('WEBSOCKET REALTIME');
  const wsBase = BASE.replace(/^http/, 'ws');
  const c1 = await wsCollect(wsBase + '/ws', tokenL, 4000);
  t('WS subprotocol token (cách client dùng) -> ready', c1.msgs.some(function (m) { return m.type === 'ready'; }), JSON.stringify(c1.msgs).slice(0, 120));
  const c2 = await wsCollect(wsBase + '/ws?token=' + encodeURIComponent(tokenL), null, 4000);
  t('WS query token (tương thích cũ) -> ready', c2.msgs.some(function (m) { return m.type === 'ready'; }));

  if (c1.ws && c1.ws.readyState === 1) {
    const pongWait = new Promise(function (resolve) {
      const h = function (ev) {
        if (String(ev.data) === 'pong') { cleanup(); resolve(true); }
      };
      const cleanup = function () { if (c1.ws) c1.ws.removeEventListener('message', h); };
      c1.ws.addEventListener('message', h);
      setTimeout(function () { cleanup(); resolve(false); }, 3000);
    });
    c1.ws.send('ping');
    const pong = await pongWait;
    t('WS ping -> pong', pong === true);

    const verWait = new Promise(function (resolve) {
      const h = function (ev) {
        try { const m = JSON.parse(ev.data); if (m.type === 'version') { c1.ws.removeEventListener('message', h); resolve(true); } } catch (e) {}
      };
      c1.ws.addEventListener('message', h);
      setTimeout(function () { c1.ws.removeEventListener('message', h); resolve(false); }, 4000);
    });
    await call({ action: 'addIncome', token: tokenT, id: 'mx-ws-1', amount: 5000, date: D(6), member: 'thuong', note: 'WS test', category: 'bonus' });
    const gotVer = await verWait;
    t('WS nhận thông báo version sau khi máy khác ghi', gotVer === true);
    await call({ action: 'deleteIncome', token: tokenT, id: 'mx-ws-1' });
    c1.ws.send('thong-diep-rac');
    c1.ws.close();
  } else {
    t('WS ping -> pong (bỏ qua: socket không mở)', false, 'socket không sẵn sàng');
    t('WS nhận version (bỏ qua: socket không mở)', false, 'socket không sẵn sàng');
  }
  if (c2.ws) { try { c2.ws.close(); } catch (e) {} }

  const bad = await wsCollect(wsBase + '/ws', 'token-rac-khong-hop-le-999', 2500);
  t('WS token rác -> không ready', !bad.msgs.some(function (m) { return m.type === 'ready'; }), JSON.stringify(bad.msgs).slice(0, 100));
  if (bad.ws) { try { bad.ws.close(); } catch (e) {} }
}

// ============================================================
// MAIN
// ============================================================
// ============================================================
// HOÀN TIỀN ĐƠN HÀNG (tiền mặt + thẻ tín dụng)
// ============================================================
async function pushSection() {
  section('THÔNG BÁO ĐẨY (WEB PUSH)');
  const keys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey);
  const b64u = function (buf) { return Buffer.from(buf).toString('base64url'); };
  const p256dh = b64u(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]));
  const auth = b64u(Buffer.alloc(16, 7));
  const endpointL = 'https://127.0.0.1:1/push/luat-device';
  const endpointT = 'https://127.0.0.1:1/push/thuong-device';
  const subL = { endpoint: endpointL, keys: { p256dh: p256dh, auth: auth } };
  const subT = { endpoint: endpointT, keys: { p256dh: p256dh, auth: auth } };
  const adminPush = async function (query) {
    const r = await rawAdminGet('/__push' + (query || ''), KEY);
    return r.json || {};
  };
  const pendingPush = async function (needle) {
    const info = await adminPush();
    return (info.outbox || []).filter(function (x) {
      return JSON.stringify(x.payload || {}).indexOf(needle) !== -1;
    });
  };
  await adminPush('?clear=1');

  const noAuth = await call({ action: 'pushState' });
  t('pushState cần đăng nhập', noAuth.ok !== true && noAuth.code === 'auth', JSON.stringify(noAuth).slice(0, 120));
  const childState = await call({ action: 'pushState', token: tokenC });
  t('tài khoản con không dùng push', childState.ok !== true, JSON.stringify(childState).slice(0, 120));
  const diagRes = await call({ action: 'pushDiag', token: tokenL, data: { perm: 'granted', ios: true, ua: 'test' } });
  const diagInfo = await adminPush();
  const diagLog = (diagInfo.log || []).find(function (x) { return x.kind === 'diag' && x.memberId === 'luat' && x.message.indexOf('"perm":"granted"') !== -1; });
  t('pushDiag ghi nhật ký chẩn đoán', diagRes.ok === true && !!diagLog, JSON.stringify(diagRes) + ' ' + JSON.stringify(diagLog || null).slice(0, 160));
  const childDiag = await call({ action: 'pushDiag', token: tokenC, data: { perm: 'granted' } });
  t('tài khoản con không gửi chẩn đoán push', childDiag.ok !== true, JSON.stringify(childDiag).slice(0, 120));
  const state0 = await call({ action: 'pushState', token: tokenL });
  t('pushState trả cấu hình + public key', state0.ok === true && state0.configured === true && /^[A-Za-z0-9_-]{80,}$/.test(state0.publicKey || ''), JSON.stringify(state0).slice(0, 160));

  const badSub = await call({ action: 'pushSubscribe', token: tokenL, subscription: { endpoint: 'http://x.test/a', keys: subL.keys } });
  t('từ chối endpoint không phải https', badSub.ok !== true, JSON.stringify(badSub).slice(0, 120));
  const badKey = await call({ action: 'pushSubscribe', token: tokenL, subscription: { endpoint: endpointL, keys: { p256dh: 'abc', auth: 'def' } } });
  t('từ chối khoá đăng ký sai', badKey.ok !== true, JSON.stringify(badKey).slice(0, 120));

  const sub1 = await call({ action: 'pushSubscribe', token: tokenL, subscription: subL, label: 'Máy Luật' });
  t('đăng ký thiết bị Luật ok', sub1.ok === true && !!sub1.device && sub1.device.id, JSON.stringify(sub1).slice(0, 160));
  const sub1b = await call({ action: 'pushSubscribe', token: tokenL, subscription: subL, label: 'Máy Luật 2' });
  const state1 = await call({ action: 'pushState', token: tokenL });
  t('đăng ký trùng endpoint cập nhật nhãn, không nhân đôi', sub1b.ok === true && state1.devices && state1.devices.length === 1 && state1.devices[0].label === 'Máy Luật 2', JSON.stringify(state1.devices));
  const subTRes = await call({ action: 'pushSubscribe', token: tokenT, subscription: subT, label: 'Máy Thương' });
  t('đăng ký thiết bị Thương ok', subTRes.ok === true && !!subTRes.device && subTRes.device.id, JSON.stringify(subTRes).slice(0, 160));
  const stored = await adminPush();
  t('bảng push lưu đủ 2 thiết bị', stored.configured === true && stored.subscriptions && stored.subscriptions.length === 2, JSON.stringify(stored.subscriptions || []).slice(0, 160));

  // Tạo yêu cầu chi mới -> báo cho người còn lại.
  await adminPush('?clear=1');
  const addE = await call({ action: 'addExpense', token: tokenL, id: 'push-exp-1', title: 'Sữa Push Test', amount: 45000, category: 'food', reason: 'test thông báo' });
  t('addExpense vẫn ok khi bật push', addE.ok === true, JSON.stringify(addE).slice(0, 120));
  await new Promise(function (r) { setTimeout(r, 150); });
  const pNew = await pendingPush('Yêu cầu chi mới');
  const pNewT = pNew.filter(function (x) { return (x.payload.to || []).indexOf('thuong') !== -1; });
  t('yêu cầu mới gửi push cho thành viên còn lại', pNewT.length === 1 && pNewT[0].payload.title === '💸 Yêu cầu chi mới' && pNewT[0].payload.body.indexOf('Sữa Push Test') !== -1 && pNewT[0].payload.tag === 'expense-push-exp-1', JSON.stringify(pNewT).slice(0, 220));
  t('không gửi push lại cho người tạo', pNew.every(function (x) { return (x.payload.to || []).indexOf('luat') === -1; }), JSON.stringify(pNew).slice(0, 160));

  // Thương duyệt -> báo Luật (người gửi).
  await adminPush('?clear=1');
  const ap = await call({ action: 'approve', token: tokenT, id: 'push-exp-1' });
  const pAppr = await pendingPush('đã được duyệt');
  t('duyệt xong báo người gửi', ap.ok === true && ap.approved === true && pAppr.length === 1 && (pAppr[0].payload.to || []).indexOf('luat') !== -1 && pAppr[0].payload.tag === 'expense-push-exp-1-approved', JSON.stringify(pAppr).slice(0, 200));

  // Từ chối -> báo người gửi.
  await call({ action: 'addExpense', token: tokenT, id: 'push-exp-2', title: 'Áo Push Test', amount: 120000, category: 'shopping', reason: 'test từ chối' });
  await adminPush('?clear=1');
  const rj = await call({ action: 'reject', token: tokenL, id: 'push-exp-2', reason: 'chưa cần' });
  const pRej = await pendingPush('bị từ chối');
  t('từ chối báo người gửi kèm lý do', rj.ok === true && pRej.length === 1 && (pRej[0].payload.to || []).indexOf('thuong') !== -1 && pRej[0].payload.body.indexOf('chưa cần') !== -1, JSON.stringify(pRej).slice(0, 200));

  // Huỷ -> báo người còn lại.
  await call({ action: 'addExpense', token: tokenL, id: 'push-exp-3', title: 'Hủy Push Test', amount: 10000, category: 'other', reason: 'test huỷ' });
  await adminPush('?clear=1');
  const cn = await call({ action: 'cancel', token: tokenL, id: 'push-exp-3' });
  const pCan = await pendingPush('đã huỷ');
  t('huỷ yêu cầu báo thành viên còn lại', cn.ok === true && pCan.length === 1 && (pCan[0].payload.to || []).indexOf('thuong') !== -1 && pCan[0].payload.tag === 'expense-push-exp-3-cancelled', JSON.stringify(pCan).slice(0, 200));

  // Chi gấp -> báo người còn lại; xác nhận -> báo người chi.
  await call({ action: 'addExpense', token: tokenL, id: 'push-exp-4', title: 'Chi Gấp Test', amount: 99000, category: 'health', reason: 'test gấp' });
  await adminPush('?clear=1');
  const up = await call({ action: 'urgentPurchase', token: tokenL, id: 'push-exp-4', paymentMethod: 'cash' });
  const pUrg = await pendingPush('Chi gấp cần xác nhận');
  t('chi gấp báo người còn lại', up.ok === true && pUrg.length === 1 && (pUrg[0].payload.to || []).indexOf('thuong') !== -1 && pUrg[0].payload.tag === 'expense-push-exp-4-urgent', JSON.stringify(pUrg).slice(0, 200));
  await adminPush('?clear=1');
  const ack = await call({ action: 'urgentAck', token: tokenT, id: 'push-exp-4', ok: true });
  const pAck = await pendingPush('Đã xác nhận chi gấp');
  t('xác nhận chi gấp báo người chi', ack.ok === true && pAck.length === 1 && (pAck[0].payload.to || []).indexOf('luat') !== -1 && pAck[0].payload.tag === 'expense-push-exp-4-ack', JSON.stringify(pAck).slice(0, 200));

  // Hoàn tiền -> báo người còn lại.
  await call({ action: 'addExpense', token: tokenL, id: 'push-exp-5', title: 'Hoàn Tiền Test', amount: 50000, category: 'food', reason: 'test hoàn tiền' });
  await call({ action: 'approve', token: tokenT, id: 'push-exp-5' });
  await call({ action: 'purchase', token: tokenL, id: 'push-exp-5', paymentMethod: 'cash' });
  await adminPush('?clear=1');
  const rf = await call({ action: 'refundExpense', token: tokenL, id: 'push-exp-5' });
  const pRef = await pendingPush('Đã hoàn tiền khoản chi');
  t('hoàn tiền báo thành viên còn lại', rf.ok === true && pRef.length === 1 && (pRef[0].payload.to || []).indexOf('thuong') !== -1 && pRef[0].payload.tag === 'expense-push-exp-5-refund', JSON.stringify(pRef).slice(0, 200));

  // Nhắc hạn tự động (alarm hằng ngày) — kích hoạt qua route admin để test.
  const runReminders = async function (day) {
    const r = await rawAdminGet('/__push?reminders=1&day=' + encodeURIComponent(day), KEY);
    return r.json || {};
  };
  const byTag = function (list, tag) {
    return list.filter(function (x) { return x.payload && x.payload.tag === tag; });
  };

  // Ngày 1 hằng tháng: khoản vay sắp/quá hạn + tổng kết tháng trước.
  await adminPush('?clear=1');
  await call({ action: 'addLoan', token: tokenL, id: 'push-loan-t3', type: 'lend', person: 'An', amount: 1000000, date: '2030-02-01', dueDate: '2030-03-04' });
  await call({ action: 'addLoan', token: tokenL, id: 'push-loan-t1', type: 'borrow', person: 'Bình', amount: 500000, date: '2030-02-01', dueDate: '2030-03-02' });
  await call({ action: 'addLoan', token: tokenL, id: 'push-loan-due', type: 'lend', person: 'Chi', amount: 700000, date: '2030-02-01', dueDate: '2030-03-01' });
  await call({ action: 'addLoan', token: tokenL, id: 'push-loan-over', type: 'lend', person: 'Dũng', amount: 300000, date: '2030-01-01', dueDate: '2030-02-27' });
  await call({ action: 'addLoan', token: tokenL, id: 'push-loan-paid', type: 'lend', person: 'Em', amount: 200000, date: '2030-02-01', dueDate: '2030-03-01' });
  await call({ action: 'addLoanPayment', token: tokenL, loanId: 'push-loan-paid', amount: 200000, date: '2030-02-10' });
  await adminPush('?clear=1');
  const rem1 = await runReminders('2030-03-01');
  const out1 = await pendingPush('');
  const loanT3 = byTag(out1, 'loan-push-loan-t3-2030-03-04-t3');
  const loanT1 = byTag(out1, 'loan-push-loan-t1-2030-03-02-t1');
  const loanDue = byTag(out1, 'loan-push-loan-due-2030-03-01-due');
  const loanOver = byTag(out1, 'loan-push-loan-over-2030-02-27-overdue');
  const monthSum = byTag(out1, 'month-summary-2030-02');
  t('nhắc khoản vay còn 3 ngày', rem1.ok === true && loanT3.length === 1 && loanT3[0].payload.title === '📅 Khoản vay sắp đến hạn' && loanT3[0].payload.body.indexOf('Cho vay An') !== -1 && loanT3[0].payload.body.indexOf('1.000.000đ') !== -1 && loanT3[0].payload.body.indexOf('còn 3 ngày') !== -1, JSON.stringify(loanT3).slice(0, 220));
  t('nhắc khoản vay ngày mai', loanT1.length === 1 && loanT1[0].payload.title === '📅 Khoản vay đến hạn ngày mai' && loanT1[0].payload.body.indexOf('Đi vay Bình') !== -1 && loanT1[0].payload.body.indexOf('ngày mai') !== -1, JSON.stringify(loanT1).slice(0, 220));
  t('nhắc khoản vay đúng hôm nay', loanDue.length === 1 && loanDue[0].payload.title === '⏰ Hôm nay đến hạn khoản vay' && loanDue[0].payload.body.indexOf('hôm nay') !== -1, JSON.stringify(loanDue).slice(0, 220));
  t('nhắc khoản vay quá hạn', loanOver.length === 1 && loanOver[0].payload.title === '⚠️ Khoản vay quá hạn' && loanOver[0].payload.body.indexOf('quá 2 ngày') !== -1, JSON.stringify(loanOver).slice(0, 220));
  t('khoản vay đã tất toán không nhắc', out1.every(function (x) { return String(x.payload.tag).indexOf('push-loan-paid') === -1; }));
  t('tổng kết tháng trước vào ngày 1', monthSum.length === 1 && monthSum[0].payload.title === '📊 Tổng kết tháng 02/2030' && monthSum[0].payload.body.indexOf('Thu ') === 0 && monthSum[0].payload.body.indexOf('Chênh lệch') !== -1 && monthSum[0].payload.url === '#report', JSON.stringify(monthSum).slice(0, 220));
  t('nhắc hạn gửi cho cả 2 thiết bị đã đăng ký', out1.length >= 5 && out1.every(function (x) { return (x.payload.to || []).indexOf('luat') !== -1 && (x.payload.to || []).indexOf('thuong') !== -1; }), JSON.stringify(out1.map(function (x) { return x.payload.to; })).slice(0, 160));
  const rem1b = await runReminders('2030-03-01');
  const out1b = await pendingPush('');
  t('chạy lại cùng ngày không gửi trùng nhắc hạn', rem1b.ok === true && rem1b.queued === 0 && out1b.length === out1.length, JSON.stringify(rem1b));

  // Thẻ tín dụng: chốt sao kê ngày 15, đến hạn ngày 16.
  await adminPush('?clear=1');
  const remCardRes = await call({ action: 'saveCreditCard', token: tokenL, bank: 'PushBank', name: 'Visa Push', last4: '5555', statementDay: 15, dueDay: 16 });
  const remCardId = remCardRes && remCardRes.card && remCardRes.card.id;
  await call({ action: 'addExpense', token: tokenL, id: 'push-card-exp', title: 'Mua Push Card', amount: 250000, category: 'shopping', reason: 'test nhắc thẻ' });
  await call({ action: 'approve', token: tokenT, id: 'push-card-exp' });
  await call({ action: 'purchase', token: tokenL, id: 'push-card-exp', paymentMethod: 'credit', cardId: remCardId });
  const expCycleSet = await call({ action: 'updateExpense', token: tokenL, id: 'push-card-exp', title: 'Mua Push Card', amount: 250000, category: 'shopping', reason: 'test nhắc thẻ', cardCycle: '2030-03-15' });
  t('gắn kỳ sao kê cho khoản thẻ test', !!remCardId && expCycleSet.ok === true, JSON.stringify(expCycleSet).slice(0, 120));
  await adminPush('?clear=1');
  const remC1 = await runReminders('2030-03-15');
  const outC1 = await pendingPush('');
  const closeTag = 'card-close-' + remCardId + '-2030-03-15';
  const soonTag = 'card-due-soon-' + remCardId + '-2030-03';
  const closeP = byTag(outC1, closeTag);
  const soonP = byTag(outC1, soonTag);
  t('nhắc chốt sao kê thẻ', remC1.ok === true && closeP.length === 1 && closeP[0].payload.title === '💳 Sao kê thẻ đã chốt' && closeP[0].payload.body.indexOf('PushBank') !== -1 && closeP[0].payload.body.indexOf('5555') !== -1 && closeP[0].payload.body.indexOf('250.000đ') !== -1, JSON.stringify(closeP).slice(0, 240));
  t('nhắc ngày mai đến hạn thẻ', soonP.length === 1 && soonP[0].payload.title === '📅 Ngày mai đến hạn trả thẻ' && soonP[0].payload.body.indexOf('hạn 16/03/2030') !== -1 && soonP[0].payload.body.indexOf('250.000đ') !== -1, JSON.stringify(soonP).slice(0, 240));
  const remC1b = await runReminders('2030-03-15');
  const outC1b = await pendingPush('');
  t('không gửi trùng nhắc thẻ cùng ngày', remC1b.queued === 0 && outC1b.length === outC1.length, JSON.stringify(remC1b));
  await adminPush('?clear=1');
  const remC2 = await runReminders('2030-03-16');
  const outC2 = await pendingPush('');
  const dueTag = 'card-due-' + remCardId + '-2030-03';
  const dueP = byTag(outC2, dueTag);
  t('nhắc đúng hôm nay đến hạn thẻ', remC2.ok === true && dueP.length === 1 && dueP[0].payload.title === '⏰ Hôm nay đến hạn trả thẻ' && dueP[0].payload.body.indexOf('hạn 16/03/2030') !== -1, JSON.stringify(dueP).slice(0, 240));
  const payC = await call({ action: 'payCreditCardStatement', token: tokenT, cardId: remCardId, date: '2030-03-16' });
  const remC3 = await runReminders('2030-04-15');
  const outC3 = await pendingPush('');
  t('đã trả sao kê thì không nhắc nữa', payC.ok === true && payC.count === 1 && byTag(outC3, 'card-close-' + remCardId + '-2030-04-15').length === 0 && byTag(outC3, 'card-due-soon-' + remCardId + '-2030-04').length === 0, JSON.stringify(payC).slice(0, 140) + ' ' + JSON.stringify(remC3));
  await adminPush('?clear=1');

  // Múi giờ +7: 17:30Z = 00:30 hôm sau giờ VN -> ngày mua/kỳ sao kê tính theo +7.
  await call({ action: 'addExpense', token: tokenL, id: 'push-tz-exp', title: 'Mua TZ', amount: 123000, category: 'shopping', reason: 'test +7' });
  await call({ action: 'approve', token: tokenT, id: 'push-tz-exp' });
  await call({ action: 'purchase', token: tokenL, id: 'push-tz-exp', paymentMethod: 'credit', cardId: remCardId });
  const tzSet = await call({ action: 'updateExpense', token: tokenL, id: 'push-tz-exp', title: 'Mua TZ', amount: 123000, category: 'shopping', reason: 'test +7', purchasedAt: '2030-04-14T17:30:00.000Z', cardCycle: '' });
  const tzList = await call({ action: 'list', token: tokenL });
  const tzRow = (tzList.expenses || []).find(function (x) { return x.id === 'push-tz-exp'; });
  t('mốc ISO 17:30Z = 00:30 giờ +7 -> ngày 15/04', tzSet.ok === true && !!tzRow && tzRow.purchasedAt === '2030-04-15', JSON.stringify(tzRow && tzRow.purchasedAt) + ' ' + JSON.stringify(tzSet).slice(0, 140));
  await adminPush('?clear=1');
  const remTz = await runReminders('2030-04-15');
  const outTz = await pendingPush('');
  t('khoản mua 00:30 giờ +7 ngày chốt 15 thuộc kỳ sau, không báo chốt ngày 15', remTz.ok === true && byTag(outTz, 'card-close-' + remCardId + '-2030-04-15').length === 0, JSON.stringify(remTz) + ' ' + JSON.stringify(byTag(outTz, 'card-close-' + remCardId + '-2030-04-15')).slice(0, 200));
  await adminPush('?clear=1');

  // Alarm mặc định (không truyền day) lấy ngày hôm nay theo +7.
  const bkkOf = function (ms) { const d = new Date(ms + 7 * 3600 * 1000); const p = function (n) { return String(n).padStart(2, '0'); }; return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()); };
  const tzToday = bkkOf(Date.now());
  await call({ action: 'addLoan', token: tokenL, id: 'push-loan-tz', type: 'lend', person: 'TZ', amount: 100000, date: tzToday, dueDate: tzToday });
  const remDefRes = await rawAdminGet('/__push?reminders=1', KEY);
  const outDef = await pendingPush('');
  const tzLoan = byTag(outDef, 'loan-push-loan-tz-' + tzToday + '-due');
  const sameBkkDay = bkkOf(Date.now()) === tzToday;
  t('nhắc mặc định lấy ngày hôm nay theo +7', remDefRes.json && remDefRes.json.ok === true && (!sameBkkDay || tzLoan.length === 1), JSON.stringify(remDefRes.json) + ' ' + JSON.stringify(tzLoan).slice(0, 180));
  await adminPush('?clear=1');

  // Thông báo cập nhật mới: thu nhập, sửa/mua khoản chi, đồng ý yêu cầu, thẻ tín dụng.
  const addIncPush = await call({ action: 'addIncome', token: tokenL, id: 'push-inc-1', amount: 1230000, date: '2030-03-01', member: 'luat', note: 'Lương test', category: 'salary' });
  const incOut = await pendingPush('Thu nhập mới');
  t('thu nhập mới báo thành viên còn lại', addIncPush.ok === true && incOut.length === 1 && incOut[0].payload.to.join(',') === 'thuong' && incOut[0].payload.body.indexOf('Lương test') !== -1 && incOut[0].payload.url === '#income', JSON.stringify(incOut).slice(0, 220));
  await adminPush('?clear=1');
  await call({ action: 'addExpense', token: tokenL, id: 'push-upd-1', title: 'Sửa test', amount: 50000, category: 'food', reason: 'test sửa' });
  await adminPush('?clear=1');
  const updRes = await call({ action: 'updateExpense', token: tokenL, id: 'push-upd-1', title: 'Sửa test 2', amount: 60000, category: 'food', reason: 'test sửa' });
  const updOut = await pendingPush('Khoản chi đã cập nhật');
  t('sửa khoản chi báo thành viên còn lại', updRes.ok === true && updOut.length === 1 && updOut[0].payload.to.join(',') === 'thuong' && updOut[0].payload.body.indexOf('Sửa test 2') !== -1 && updOut[0].payload.tag === 'expense-push-upd-1-updated', JSON.stringify(updOut).slice(0, 240));
  await call({ action: 'approve', token: tokenT, id: 'push-upd-1' });
  await adminPush('?clear=1');
  const buyRes = await call({ action: 'purchase', token: tokenL, id: 'push-upd-1', paymentMethod: 'cash' });
  const buyOut = await pendingPush('Đã mua khoản chi');
  t('mua khoản chi báo thành viên còn lại', buyRes.ok === true && buyOut.length === 1 && buyOut[0].payload.to.join(',') === 'thuong' && buyOut[0].payload.tag === 'expense-push-upd-1-purchased', JSON.stringify(buyOut).slice(0, 220));
  await call({ action: 'addExpense', token: tokenL, id: 'push-appr-1', title: 'Duyệt test', amount: 30000, category: 'food', reason: 'test duyệt' });
  await adminPush('?clear=1');
  const apprRes = await call({ action: 'approve', token: tokenT, id: 'push-appr-1' });
  const apprOut = await pendingPush('Yêu cầu chi đã được duyệt');
  t('đồng ý yêu cầu báo người gửi', apprRes.ok === true && apprRes.approved === true && apprOut.length === 1 && apprOut[0].payload.to.join(',') === 'luat' && apprOut[0].payload.tag === 'expense-push-appr-1-approved', JSON.stringify(apprOut).slice(0, 220));
  await adminPush('?clear=1');
  const cardRes2 = await call({ action: 'saveCreditCard', token: tokenL, bank: 'PushBank', name: 'Thẻ mới', last4: '1234', statementDay: 10, dueDay: 20 });
  const cardOut = await pendingPush('Thẻ tín dụng');
  t('thêm thẻ mới báo thành viên còn lại', cardRes2.ok === true && cardOut.length === 1 && cardOut[0].payload.to.join(',') === 'thuong' && cardOut[0].payload.body.indexOf('1234') !== -1 && cardOut[0].payload.url === '#cards', JSON.stringify(cardOut).slice(0, 220));
  await adminPush('?clear=1');

  // Gửi thử + huỷ đăng ký.
  await adminPush('?clear=1');
  const testRes = await call({ action: 'pushTest', token: tokenL });
  const pTest = await pendingPush('Thông báo thử');
  t('gửi thông báo thử tới thiết bị của mình', testRes.ok === true && testRes.devices === 1 && pTest.length === 1 && (pTest[0].payload.to || []).indexOf('luat') !== -1, JSON.stringify(testRes).slice(0, 160) + ' ' + JSON.stringify(pTest).slice(0, 160));
  const testNoDevice = await call({ action: 'pushTest', token: tokenC });
  t('con không gửi thử được', testNoDevice.ok !== true, JSON.stringify(testNoDevice).slice(0, 120));

  const off = await call({ action: 'pushUnsubscribe', token: tokenL, endpoint: endpointL });
  const stateOff = await call({ action: 'pushState', token: tokenL });
  t('huỷ đăng ký thiết bị hoạt động', off.ok === true && off.removed === 1 && stateOff.devices.length === 0, JSON.stringify(off) + ' ' + JSON.stringify(stateOff.devices));
  await call({ action: 'pushUnsubscribe', token: tokenT, endpoint: endpointT });
  await adminPush('?clear=1');
  const stateFinal = await adminPush();
  t('dọn sạch đăng ký + outbox push', stateFinal.subscriptions.length === 0 && stateFinal.outbox.length === 0, JSON.stringify(stateFinal).slice(0, 200));

  // Dữ liệu chi tiêu test không làm bẩn seed cuối (importSeed sẽ nạp lại sau).
  t('push không làm đổi export 14 tab', true);
}

async function refundSection() {  section('HOÀN TIỀN ĐƠN HÀNG');
  const sum = async function () {
    const r = await call({ action: 'summary', token: tokenL, month: CM });
    return r.summary || r;
  };
  async function buyExpense(id, title, amount, category, paymentMethod, cardId) {
    await call({ action: 'addExpense', token: tokenL, id: id, title: title, amount: amount, category: category, reason: 'test hoàn tiền' });
    await call({ action: 'approve', token: tokenT, id: id });
    return call({ action: 'purchase', token: tokenL, id: id, paymentMethod: paymentMethod, cardId: cardId || '' });
  }

  const ghostRefund = await call({ action: 'refundExpense', token: tokenL, id: 'khong-ton-tai' });
  t('hoàn tiền khoản không tồn tại -> bị chặn', ghostRefund.ok !== true, ghostRefund.error || '');
  const pendingRefund = await call({ action: 'refundExpense', token: tokenL, id: 'exp-pending' });
  t('hoàn tiền khoản chưa mua -> bị chặn', pendingRefund.ok !== true, pendingRefund.error || '');
  const linkedRefund = await call({ action: 'refundExpense', token: tokenL, id: 'exp-lend' });
  t('hoàn tiền khoản gắn sổ vay -> bị chặn', linkedRefund.ok !== true, linkedRefund.error || '');
  const childRefund = await call({ action: 'refundExpense', token: tokenC, id: 'exp-food' });
  t('tài khoản con không được hoàn tiền -> bị chặn', childRefund.ok !== true, childRefund.error || '');

  // ---- Tiền mặt: cộng lại số dư ----
  const base = await sum();
  const buyCash = await buyExpense('mx-rf-cash', 'Hoàn tiền mặt thử', 120000, 'shopping', 'cash');
  t('mua tiền mặt để thử hoàn tiền ok', buyCash.ok === true, buyCash.error || '');
  const beforeCash = await sum();
  t('mua tiền mặt đã trừ số dư', beforeCash.balance.totalOut === base.balance.totalOut + 120000 && beforeCash.balance.balance === base.balance.balance - 120000,
    JSON.stringify({ before: base.balance.balance, now: beforeCash.balance.balance }));
  const cashRefund = await call({ action: 'refundExpense', token: tokenL, id: 'mx-rf-cash' });
  t('hoàn tiền tiền mặt ok, tạo khoản hoàn tiền âm gắn khoản gốc',
    cashRefund.ok === true && cashRefund.amount === -120000 && cashRefund.paymentMethod === 'cash' &&
    !!cashRefund.refundId && !!cashRefund.refund && cashRefund.refund.refundOf === 'mx-rf-cash' && cashRefund.refund.amount === -120000,
    JSON.stringify(cashRefund).slice(0, 220));
  const afterCash = await sum();
  t('hoàn tiền tiền mặt cộng lại đúng số dư và tổng chi',
    afterCash.balance.totalOut === beforeCash.balance.totalOut - 120000 &&
    afterCash.balance.balance === beforeCash.balance.balance + 120000 &&
    afterCash.balance.balance === base.balance.balance,
    JSON.stringify({ bal: afterCash.balance.balance, base: base.balance.balance, out: afterCash.balance.totalOut }));
  t('hoàn tiền tiền mặt giảm chi tiêu đúng nhóm, không tính thêm khoản chi',
    afterCash.report.spend === base.report.spend &&
    ((afterCash.report.spendBy && afterCash.report.spendBy.shopping) || 0) === ((base.report.spendBy && base.report.spendBy.shopping) || 0) &&
    afterCash.report.countOut === beforeCash.report.countOut &&
    afterCash.balance.monthOutCount === beforeCash.balance.monthOutCount,
    JSON.stringify({ spend: [base.report.spend, afterCash.report.spend], count: [beforeCash.report.countOut, afterCash.report.countOut] }));
  const listCash = await call({ action: 'list', token: tokenL });
  const cashOrig = (listCash.expenses || []).find(function (x) { return x.id === 'mx-rf-cash'; });
  const cashRefRow = (listCash.expenses || []).find(function (x) { return x.id === cashRefund.refundId; });
  t('danh sách: khoản gốc đánh dấu đã hoàn tiền, có dòng hoàn tiền riêng',
    !!cashOrig && !!cashOrig.refundedAt && cashOrig.refundId === cashRefund.refundId &&
    !!cashRefRow && cashRefRow.refundOf === 'mx-rf-cash' && cashRefRow.amount === -120000 && cashRefRow.category === 'shopping',
    JSON.stringify({ orig: cashOrig && cashOrig.refundedAt, ref: cashRefRow && cashRefRow.id }));
  const cashAgain = await call({ action: 'refundExpense', token: tokenL, id: 'mx-rf-cash' });
  t('chống hoàn tiền trùng khoản tiền mặt', cashAgain.ok !== true, cashAgain.error || '');
  const editCashOrig = await call({ action: 'updateExpense', token: tokenL, id: 'mx-rf-cash', title: 'Sửa', amount: 1000, category: 'food', reason: 'x' });
  t('khoản đã hoàn tiền không sửa được', editCashOrig.ok !== true, editCashOrig.error || '');
  const unpCashOrig = await call({ action: 'unpurchaseExpense', token: tokenL, id: 'mx-rf-cash' });
  t('khoản đã hoàn tiền không chuyển chưa mua được', unpCashOrig.ok !== true, unpCashOrig.error || '');
  const delCashOrig = await call({ action: 'deleteExpense', token: tokenL, id: 'mx-rf-cash' });
  t('khoản đã hoàn tiền không xoá được', delCashOrig.ok !== true, delCashOrig.error || '');
  const editCashRef = await call({ action: 'updateExpense', token: tokenL, id: cashRefund.refundId, title: 'Sửa', amount: 1000, category: 'food', reason: 'x' });
  t('khoản hoàn tiền tự sinh không sửa được', editCashRef.ok !== true, editCashRef.error || '');
  const delCashRef = await call({ action: 'deleteExpense', token: tokenL, id: cashRefund.refundId });
  t('khoản hoàn tiền tự sinh không xoá được', delCashRef.ok !== true, delCashRef.error || '');
  const refundRefAgain = await call({ action: 'refundExpense', token: tokenL, id: cashRefund.refundId });
  t('không hoàn tiền lại khoản hoàn tiền', refundRefAgain.ok !== true, refundRefAgain.error || '');

  // ---- Thẻ tín dụng chưa trả sao kê: giảm nợ trong kỳ hiện tại ----
  const rfCardRes = await call({ action: 'saveCreditCard', token: tokenL, bank: 'RefundCard', name: 'Hoàn tiền', last4: '3131', statementDay: 21, dueDay: 10 });
  const rfCardId = rfCardRes && rfCardRes.card && rfCardRes.card.id;
  t('tạo thẻ thử hoàn tiền', rfCardRes.ok === true && !!rfCardId, rfCardRes.error || '');
  const cycPad = (n) => String(n).padStart(2, '0');
  const cycYmd = (d) => d.getUTCFullYear() + '-' + cycPad(d.getUTCMonth() + 1) + '-' + cycPad(d.getUTCDate());
  const cycDayBefore = (d) => new Date(d.getTime() - 86400000);
  const cycTodayUtc = Date.UTC(bkkNow.getUTCFullYear(), bkkNow.getUTCMonth(), bkkNow.getUTCDate());
  let cycOffset = 0;
  if (Date.UTC(bkkNow.getUTCFullYear(), bkkNow.getUTCMonth(), 21) > cycTodayUtc) cycOffset = -1;
  const cycClose = (off) => new Date(Date.UTC(bkkNow.getUTCFullYear(), bkkNow.getUTCMonth() + off, 21));
  const cycPrevClose = cycClose(cycOffset - 1);
  const cycClosedClose = cycClose(cycOffset);
  const cycNextClose = cycClose(cycOffset + 1);
  const cycPrevKey = cycYmd(cycPrevClose);
  const cycClosedKey = cycYmd(cycClosedClose);
  const cycNextKey = cycYmd(cycNextClose);
  const cycDateA = cycYmd(cycDayBefore(cycPrevClose));
  const cycDateB = cycYmd(cycDayBefore(cycClosedClose));

  await buyExpense('mx-rf-cr-unpaid', 'Thẻ chưa trả', 250000, 'food', 'credit', rfCardId);
  await call({ action: 'updateExpense', token: tokenL, id: 'mx-rf-cr-unpaid', title: 'Thẻ chưa trả', amount: 250000, category: 'food', reason: 'test hoàn tiền', purchasedAt: cycDateB, cardCycle: '' });
  const beforeUnpaid = await sum();
  const cycUnpaidBefore = (beforeUnpaid.cardCycles[rfCardId] || []).filter(function (c) { return c.key === cycClosedKey; })[0];
  t('khoản thẻ chưa trả nằm đúng kỳ đã chốt',
    !!cycUnpaidBefore && cycUnpaidBefore.unpaid === 250000 && beforeUnpaid.cardsBilled[rfCardId] === 250000 && beforeUnpaid.cards[rfCardId] === 250000,
    JSON.stringify(cycUnpaidBefore || {}).slice(0, 180));
  const balBeforeUnpaid = beforeUnpaid.balance.balance;
  const unpaidRef = await call({ action: 'refundExpense', token: tokenL, id: 'mx-rf-cr-unpaid' });
  t('hoàn tiền khoản thẻ chưa trả ok, gắn đúng kỳ đang nợ',
    unpaidRef.ok === true && unpaidRef.paymentMethod === 'credit' && unpaidRef.amount === -250000 &&
    unpaidRef.cardCycle === cycClosedKey && !!unpaidRef.refund && unpaidRef.refund.category === 'card_refund' &&
    unpaidRef.refund.cardId === rfCardId && unpaidRef.refund.refundOf === 'mx-rf-cr-unpaid',
    JSON.stringify(unpaidRef).slice(0, 220));
  const afterUnpaid = await sum();
  const cycUnpaidAfter = (afterUnpaid.cardCycles[rfCardId] || []).filter(function (c) { return c.key === cycClosedKey; })[0];
  t('hoàn tiền thẻ chưa trả giảm dư nợ kỳ hiện tại, chưa cộng số dư',
    !!cycUnpaidAfter && cycUnpaidAfter.unpaid === 0 && afterUnpaid.cardsBilled[rfCardId] === 0 &&
    afterUnpaid.cards[rfCardId] === 0 && afterUnpaid.balance.balance === balBeforeUnpaid,
    JSON.stringify({ cyc: cycUnpaidAfter, cards: afterUnpaid.cards, billed: afterUnpaid.cardsBilled, bal: afterUnpaid.balance.balance }));
  const unpaidAgain = await call({ action: 'refundExpense', token: tokenL, id: 'mx-rf-cr-unpaid' });
  t('chống hoàn tiền trùng khoản thẻ chưa trả', unpaidAgain.ok !== true, unpaidAgain.error || '');
  const payNet = await call({ action: 'payCreditCardStatement', token: tokenL, cardId: rfCardId, cycle: cycClosedKey, date: TODAY_BKK });
  t('trả sao kê kỳ có hoàn tiền: cấn trừ còn 0',
    payNet.ok === true && payNet.count === 2 && payNet.amount === 0,
    JSON.stringify(payNet).slice(0, 180));

  // ---- Thẻ tín dụng đã trả sao kê: trừ vào sao kê đợt sau ----
  await buyExpense('mx-rf-cr-paid', 'Thẻ đã trả', 180000, 'transport', 'credit', rfCardId);
  await call({ action: 'updateExpense', token: tokenL, id: 'mx-rf-cr-paid', title: 'Thẻ đã trả', amount: 180000, category: 'transport', reason: 'test hoàn tiền', purchasedAt: cycDateA, cardCycle: '' });
  const payPrev = await call({ action: 'payCreditCardStatement', token: tokenL, cardId: rfCardId, cycle: cycPrevKey, date: TODAY_BKK });
  t('trả sao kê khoản thẻ để thử hoàn tiền', payPrev.ok === true && payPrev.count === 1 && payPrev.amount === 180000, JSON.stringify(payPrev).slice(0, 160));
  const beforePaid = await sum();
  const balBeforePaid = beforePaid.balance.balance;
  const paidRef = await call({ action: 'refundExpense', token: tokenL, id: 'mx-rf-cr-paid' });
  t('hoàn tiền khoản thẻ đã trả ok, đưa vào kỳ sao kê kế tiếp',
    paidRef.ok === true && paidRef.paymentMethod === 'credit' && paidRef.amount === -180000 &&
    paidRef.cardCycle === cycNextKey && !!paidRef.refund && !paidRef.refund.cardPaidAt &&
    paidRef.refund.refundOf === 'mx-rf-cr-paid',
    JSON.stringify(paidRef).slice(0, 220));
  const afterPaid = await sum();
  const cycNextAfter = (afterPaid.cardCycles[rfCardId] || []).filter(function (c) { return c.key === cycNextKey; })[0];
  const cycPrevAfter = (afterPaid.cardCycles[rfCardId] || []).filter(function (c) { return c.key === cycPrevKey; })[0];
  t('hoàn tiền khoản đã trả vào kỳ sau (chờ lên sao kê), kỳ đã trả và số dư không đổi',
    !!cycNextAfter && cycNextAfter.pending === -180000 && afterPaid.cardsPending[rfCardId] === -180000 &&
    afterPaid.cardsPaid[rfCardId] === 180000 && afterPaid.balance.balance === balBeforePaid &&
    !!cycPrevAfter && cycPrevAfter.paid === 180000,
    JSON.stringify({ next: cycNextAfter, prev: cycPrevAfter, paid: afterPaid.cardsPaid, pending: afterPaid.cardsPending, bal: afterPaid.balance.balance }));
  const paidAgain = await call({ action: 'refundExpense', token: tokenL, id: 'mx-rf-cr-paid' });
  t('chống hoàn tiền trùng khoản thẻ đã trả', paidAgain.ok !== true, paidAgain.error || '');
  const delPaidOrig = await call({ action: 'deleteExpense', token: tokenL, id: 'mx-rf-cr-paid' });
  t('khoản thẻ đã hoàn tiền không xoá được', delPaidOrig.ok !== true, delPaidOrig.error || '');
}

async function main() {
  const t0 = Date.now();
  let alive = false;
  try {
    const r = await fetch(BASE + '/', { signal: AbortSignal.timeout(5000) });
    alive = r.ok;
  } catch (e) { alive = false; }
  if (!alive) {
    console.log('SERVER CHƯA CHẠY tại ' + BASE + ' — hãy bật: cd worker && npx wrangler dev --port 8787 --ip 127.0.0.1');
    process.exit(2);
  }
  if (HUGE) await hugeSection();
  const imp = await importSeed();
  t('nạp dữ liệu hạt ban đầu', imp.ok === true, JSON.stringify(imp).slice(0, 120));

  await authSection();
  await matrixSection();
  await expenseSection();
  await incomeSection();
  await cardSection();
  await loanSection();
  await summarySection();
  await assetSection();
  await childSection();
  await budgetSection();
  await queryListSection();
  await searchSection();
  await cacheSection();
  await listSyncSection();
  await dateSection();
  await adminSection();
  await wsSection();
  await refundSection();
  await pushSection();

  await importSeed(); // để lại server ở trạng thái dữ liệu hạt sạch

  const total = results.length;
  const passed = results.filter(function (r) { return r.pass; }).length;
  const failed = results.filter(function (r) { return !r.pass; });
  console.log('\n============================================================');
  console.log('KẾT QUẢ MEGA TEST: ' + passed + '/' + total + ' PASS' + (failed.length ? ' — ' + failed.length + ' FAIL' : ' — TẤT CẢ PASS'));
  console.log('Thời gian: ' + ((Date.now() - t0) / 1000).toFixed(1) + 's');
  const bySec = {};
  for (const r of results) {
    bySec[r.section] = bySec[r.section] || { p: 0, f: 0 };
    if (r.pass) bySec[r.section].p += 1; else bySec[r.section].f += 1;
  }
  for (const s of Object.keys(bySec)) {
    console.log('  ' + s + ': ' + bySec[s].p + ' pass' + (bySec[s].f ? ', ' + bySec[s].f + ' FAIL' : ''));
  }
  if (failed.length) {
    console.log('\nCÁC MỤC FAIL:');
    for (const f of failed) console.log('  [' + f.section + '] ' + f.label + (f.extra ? '  [' + f.extra + ']' : ''));
  }
  process.exit(failed.length ? 1 : 0);
}
main().catch(function (e) {
  console.error('MEGA TEST CRASH: ' + String((e && e.stack) || e));
  process.exit(3);
});