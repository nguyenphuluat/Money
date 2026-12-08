const B = 'http://127.0.0.1:8787';
const KEY = 'local-dev-key';
const post = (b) => fetch(B + '/', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(b) }).then(async r => { const t = await r.text(); try { return JSON.parse(t); } catch { return { __raw: t.slice(0, 120) }; } });
const admin = (p, payload) => fetch(B + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': KEY }, body: JSON.stringify(payload) }).then(r => r.json());
const out = [];
const ok = (label, cond, extra) => out.push((cond ? 'PASS  ' : 'FAIL  ') + label + (extra !== undefined ? '  [' + extra + ']' : ''));

const seed = {
  members: [
    { id: 'luat', login: 'luat@example.com', name: 'Luật', role: 'Bố', password: 'matkhau1', order: 1 },
    { id: 'thuong', login: 'thuong@example.com', name: 'Thương', role: 'Mẹ', password: 'matkhau2', order: 2 }
  ],
  children: [{ id: 'child-1', name: 'Bé An', role: 'Con', email: '', username: 'bean', password: 'bematkhau', active: 'TRUE', parentId: 'luat', createdAt: '2026-01-01T00:00:00.000Z' }],
  allowances: [{ id: 'a1', childId: 'child-1', label: 'Tháng này', amount: 500000, used: 0, expiresAt: '2027-12-31', period: 'none', createdAt: '2026-12-01T00:00:00.000Z', createdBy: 'luat' }],
  incomes: [{ id: 'inc-1', amount: 10000000, date: '2026-12-05', member: 'luat', note: 'Lương', createdBy: 'luat', createdAt: '2026-12-05T01:00:00.000Z', category: 'salary' }],
  expenses: [], assets: [], assetTrades: [], childRequests: [], contributions: [], appState: [], loans: [], loanPayments: [], loanInterests: [], budgets: [], creditCards: []
};
const imp = await admin('/__import', { tabs: seed });
ok('import seed', imp.ok === true, JSON.stringify(imp).slice(0, 80));
const lt = (await post({ action: 'login', login: 'thuong@example.com', password: 'matkhau2' })).token;
const ll = (await post({ action: 'login', login: 'luat@example.com', password: 'matkhau1' })).token;
const lc = (await post({ action: 'login', login: 'bean', password: 'bematkhau' })).token;
ok('con đăng nhập (tự chuyển mật khẩu plaintext -> hash)', !!lc);

// mật khẩu trong DB sau đăng nhập phải là hash, không còn plaintext
const exp1 = await admin('/__export', undefined);
const childRow = (exp1.tabs.children || [])[0] || {};
ok('mật khẩu con đã hash sau đăng nhập', String(childRow.password || '').indexOf('v1$') === 0, String(childRow.password).slice(0, 30));
const memberRow = (exp1.tabs.members || []).find(m => m.id === 'luat') || {};
ok('mật khẩu bố đã hash sau đăng nhập', String(memberRow.password || '').indexOf('v1$') === 0, String(memberRow.password).slice(0, 30));

// con xin 200k
const req = await post({ action: 'addChildRequest', token: lc, title: 'Đồ chơi', amount: 200000, category: 'shopping', reason: 'sinh nhật', date: '2026-12-08' });
ok('con tạo yêu cầu', req.ok === true, req.error || '');
const reqId = req.request && req.request.id;
ok('yêu cầu phân bổ đúng hạn mức', req.request && req.request.overLimit === false && req.request.allocations && req.request.allocations[0].amount === 200000, JSON.stringify(req.request && req.request.allocations));

// bố mẹ duyệt (cần cả hai)
const a1 = await post({ action: 'approveChildRequest', token: ll, id: reqId });
ok('bố duyệt lần 1 vẫn chờ', a1.ok === true, a1.error || '');
const a2 = await post({ action: 'approveChildRequest', token: lt, id: reqId });
ok('mẹ duyệt -> approved', a2.ok === true && a2.request && a2.request.status === 'approved', a2.request && a2.request.status);

// con xác nhận đã mua
const comp = await post({ action: 'completeChildRequest', token: lc, id: reqId });
ok('con xác nhận đã mua', comp.ok === true, comp.error || '');
let s = await post({ action: 'summary', token: ll });
let ch = (s.children || {})['child-1'] || {};
ok('sau mua: đã dùng 200k, còn giữ chỗ 0, còn 300k', ch.used === 200000 && ch.reserved === 0 && ch.available === 300000, JSON.stringify(ch));
ok('sau mua: chi tiêu tháng gồm khoản của con', s.balance.monthOut === 200000, s.balance && s.balance.monthOut);

// xin hoàn tiền + bố mẹ xác nhận hoàn
const rr = await post({ action: 'requestChildRefund', token: lc, id: reqId });
ok('con xin hoàn tiền', rr.ok === true, rr.error || '');
const c1 = await post({ action: 'confirmChildRefund', token: ll, id: reqId });
ok('bố xác nhận hoàn (vẫn chờ mẹ)', c1.ok === true, c1.error || '');
const c2 = await post({ action: 'confirmChildRefund', token: lt, id: reqId });
ok('mẹ xác nhận hoàn -> refunded', c2.ok === true && c2.request && c2.request.status === 'refunded', c2.request && c2.request.status);
s = await post({ action: 'summary', token: ll });
ch = (s.children || {})['child-1'] || {};
ok('sau hoàn: hạn mức được khôi phục', ch.used === 0 && ch.available === 500000, JSON.stringify(ch));
ok('sau hoàn: chi tháng không còn gồm khoản của con', s.balance.monthOut === 0, s.balance && s.balance.monthOut);
const list = await post({ action: 'list', token: ll });
const expRow = (list.expenses || []).find(e => e.childRequestId === reqId);
ok('list cũ không cursors vẫn kèm chi tiêu (tương thích ngược)', Array.isArray(list.expenses) && list.expenses.length === 1, String(list.expenses && list.expenses.length));

// Đối chiếu số dư trên dữ liệu 2500 khoản vs tự tính từ export
const pageData = JSON.parse(await import('node:fs').then(fs => fs.readFileSync('data/page.json', 'utf8')));
await admin('/__import', { tabs: pageData.tabs });
const l2 = (await post({ action: 'login', login: 'luat@example.com', password: 'matkhau1' })).token;
const gs = await post({ action: 'summary', token: l2 });
const exp2 = await admin('/__export', undefined);
const expInToday = exp2.tabs.incomes.reduce((sum, i) => sum + Number(i.amount || 0), 0);
const expOutToday = exp2.tabs.expenses.filter(e => e.status === 'purchased').reduce((sum, e) => sum + Number(e.amount || 0), 0);
ok('đối chiếu 2500: balance = totalIn - purchased (cash)', gs.balance.balance === expInToday - expOutToday, gs.balance.balance + ' vs ' + (expInToday - expOutToday));
ok('đối chiếu 2500: recentExpenses đúng 10', Array.isArray(gs.recentExpenses) && gs.recentExpenses.length === 10, String(gs.recentExpenses && gs.recentExpenses.length));

console.log(out.join('\n'));
console.log('\n' + (out.filter(s => s.startsWith('FAIL')).length ? 'CÓ LỖI' : 'TẤT CẢ PASS') + ' (' + out.length + ')');
