// Kiểm thử end-to-end chạy trên wrangler dev (Durable Object SQLite thật).
const BASE = process.env.API_URL || 'http://127.0.0.1:8787';
const SETUP_KEY = process.env.SETUP_KEY || 'local-dev-key';

const results = [];
function ok(label, cond, extra) {
  results.push((cond ? 'PASS  ' : 'FAIL  ') + label + (extra ? '  [' + extra + ']' : ''));
}
async function api(body) {
  const res = await fetch(BASE + '/', {
    method: 'POST',
    headers: { 'content-type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(body)
  });
  return res.json();
}
async function call(body) {
  try { return await api(body); } catch (e) { return { __error: String(e) }; }
}
async function admin(path, payload) {
  const res = await fetch(BASE + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-setup-key': SETUP_KEY },
    body: JSON.stringify(payload || {})
  });
  return res.json();
}

function member(id, login, name, role, password, order) {
  return { id, login, name, role, password, order };
}

const seed = {
  members: [
    member('luat', 'luat@example.com', 'Luật', 'Bố', 'matkhau1', 1),
    member('thuong', 'thuong@example.com', 'Thương', 'Mẹ', 'matkhau2', 2)
  ],
  incomes: [], expenses: [], assets: [], assetTrades: [], children: [],
  allowances: [], childRequests: [], contributions: [], appState: [],
  loans: [], loanPayments: [], loanInterests: [], budgets: [], creditCards: []
};

const imported = await admin('/__import', { tabs: seed });
ok('nạp dữ liệu ban đầu', imported.ok === true, JSON.stringify(imported).slice(0, 120));

const bad = await call({ action: 'login', login: 'luat@example.com', password: 'sai' });
ok('login sai bị chặn', bad.ok !== true, bad.error || '');

const l1 = await call({ action: 'login', login: 'luat@example.com', password: 'matkhau1' });
ok('login luật', l1.ok === true, l1.error || '');
const tokenL = l1.token;
const l2 = await call({ action: 'login', login: 'thuong@example.com', password: 'matkhau2' });
ok('login thương', l2.ok === true, l2.error || '');
const tokenT = l2.token;

const e1 = await call({ action: 'addExpense', token: tokenL, id: 'exp-0001', title: 'Mua sữa', amount: 120000, category: 'food', reason: 'Cho con' });
ok('thêm chi tiêu', e1.ok === true, e1.error || '');
await call({ action: 'addExpense', token: tokenL, id: 'exp-0002', title: 'Đổ xăng', amount: 200000, category: 'transport', reason: 'Đi làm' });
await call({ action: 'addExpense', token: tokenT, id: 'exp-0003', title: 'Thuốc', amount: 90000, category: 'health', reason: 'Ốm' });

const a1 = await call({ action: 'approve', token: tokenT, id: 'exp-0001' });
ok('duyệt exp1', a1.ok === true, a1.error || '');
const p1 = await call({ action: 'purchase', token: tokenL, id: 'exp-0001', paymentMethod: 'cash' });
ok('mua exp1', p1.ok === true, p1.error || '');

const many = await call({ action: 'approveMany', token: tokenT, items: [{ act: 'approve', id: 'exp-0002' }, { act: 'approve', id: 'exp-0003' }] });
ok('approveMany 2 mục', many.ok === true && (many.results || []).length === 2, JSON.stringify(many).slice(0, 140));

const inc = await call({ action: 'addIncome', token: tokenL, id: 'inc-0001', amount: 30000000, date: '2026-12-01', member: 'luat', note: 'Lương', category: 'salary' });
ok('thêm thu nhập', inc.ok === true, inc.error || '');

const bud = await call({ action: 'saveBudgets', token: tokenL, budgets: [{ category: 'food', amount: 5000000 }, { category: 'transport', amount: 1000000 }] });
ok('lưu ngân sách', bud.ok === true, bud.error || '');

const card = await call({ action: 'saveCreditCard', token: tokenL, bank: 'HSBC', name: 'Visa', last4: '5544', statementDay: 20, dueDay: 5 });
ok('thêm thẻ', card.ok === true, card.error || '');

const list1 = await call({ action: 'list', token: tokenL });
ok('list ok', list1.ok === true, list1.error || '');
ok('list có 3 chi tiêu', (list1.expenses || []).length === 3, String((list1.expenses || []).length));
ok('list trả version', list1.v !== undefined, String(list1.v));
ok('ngân sách 2 dòng', (list1.budgets || []).length === 2, String((list1.budgets || []).length));
ok('thẻ 1 dòng', (list1.creditCards || []).length === 1, String((list1.creditCards || []).length));

// sửa/xoá
const upd = await call({ action: 'updateIncome', token: tokenL, id: 'inc-0001', amount: 31000000, date: '2026-12-02', member: 'luat', note: 'Lương + thưởng', category: 'salary' });
ok('sửa thu nhập', upd.ok === true, upd.error || '');
const list2 = await call({ action: 'list', token: tokenL });
ok('thu nhập đã sửa', (list2.incomes || [])[0] && Number(list2.incomes[0].amount) === 31000000, String((list2.incomes || [])[0] && list2.incomes[0].amount));

// hạn mức + con + dữ liệu nhạy cảm
const child = await call({ action: 'saveChild', token: tokenL, name: 'Bé An', username: 'bean', password: 'bematkhau' });
ok('tạo tài khoản con', child.ok === true, child.error || '');
const childId = child.child && child.child.id;
const allow = await call({ action: 'saveAllowance', token: tokenL, childId: childId, label: 'Tháng 12', amount: 500000, period: 'month' });
ok('tạo hạn mức', allow.ok === true, allow.error || '');

const lc = await call({ action: 'login', login: 'bean', password: 'bematkhau' });
ok('con đăng nhập được', lc.ok === true, lc.error || '');
const listChild = await call({ action: 'list', token: lc.token });
ok('con chỉ thấy dữ liệu của mình', listChild.ok === true && listChild.childMode === true && listChild.restricted !== false, JSON.stringify(listChild).slice(0, 160));
ok('con không thấy tài sản', !('assets' in listChild) || (listChild.assets || []).length === 0);
const childHack = await call({ action: 'addExpense', token: lc.token, id: 'exp-0009', title: 'Hack', amount: 1, category: 'food', reason: 'x' });
ok('con không gọi được quyền bố mẹ', childHack.ok !== true && childHack.code === 'auth', JSON.stringify(childHack).slice(0, 120));

// realtime
const wsUrl = BASE.replace(/^http/, 'ws') + '/ws?token=' + encodeURIComponent(tokenL);
const received = [];
const ws = new WebSocket(wsUrl);
const wsReady = new Promise(function (resolve) {
  const timer = setTimeout(function () { resolve(false); }, 3000);
  ws.onmessage = function (event) {
    try { received.push(JSON.parse(event.data)); } catch (e) {}
    if (received.some(function (m) { return m.type === 'ready'; })) { clearTimeout(timer); resolve(true); }
  };
  ws.onerror = function () { clearTimeout(timer); resolve(false); };
});
const ready = await wsReady;
ok('websocket kết nối', ready, JSON.stringify(received).slice(0, 120));
const before = received.length;
const moved = await call({ action: 'updateIncome', token: tokenL, id: 'inc-0001', amount: 32000000, date: '2026-12-02', member: 'luat', note: 'Sửa lần 2', category: 'salary' });
await new Promise(function (r) { setTimeout(r, 400); });
const gotVersion = received.slice(before).some(function (m) { return m.type === 'version'; });
ok('websocket nhận thay đổi', gotVersion, JSON.stringify(received.slice(before)).slice(0, 160));
try { ws.close(); } catch (e) {}

const badSocketResult = await new Promise(function (resolve) {
  var socket = new WebSocket(BASE.replace(/^http/, 'ws') + '/ws?token=bad');
  var timer = setTimeout(function () { resolve('timeout'); }, 3000);
  socket.onopen = function () { clearTimeout(timer); resolve('open'); };
  socket.onerror = function () { clearTimeout(timer); resolve('rejected'); };
  socket.onclose = function () { clearTimeout(timer); resolve('rejected'); };
});
ok('ws từ chối token sai', badSocketResult === 'rejected', badSocketResult);

// export
const exported = await admin('/__export');
ok('export đủ tab', exported.ok === true && Object.keys(exported.tabs || {}).length >= 15, String(Object.keys(exported.tabs || {}).length));
ok('export giữ 3 chi tiêu', ((exported.tabs || {}).expenses || []).length === 3, String(((exported.tabs || {}).expenses || []).length));

// dữ liệu lớn: 20 yêu cầu trong 1 batch + không mất mát
const items = [];
for (let i = 0; i < 20; i++) items.push({ act: 'approve', id: 'exp-0002' });
const dup = await call({ action: 'approveMany', token: tokenT, items: items });
ok('batch 20 mục trả đủ kết quả', dup.ok === true && (dup.results || []).length === 20, String((dup.results || []).length));
ok('mục đã xử lý bị bỏ qua, không lỗi', (dup.results || []).every(function (r) { return r.ok === true; }), JSON.stringify((dup.results || [])[0]).slice(0, 120));


// stats cần setup key + websocket qua subprotocol + ping/pong
const statsNoKey = await fetch(BASE + '/__stats');
ok('stats chặn khi không có setup key', statsNoKey.status === 403, String(statsNoKey.status));
const statsRes = await fetch(BASE + '/__stats', { headers: { 'x-setup-key': SETUP_KEY } });
const statsJson = await statsRes.json();
ok('stats mở bằng setup key', statsRes.status === 200 && statsJson.stats !== undefined && 'alarm' in statsJson, 'alarm=' + statsJson.alarm);
const ws2 = new WebSocket(BASE.replace(/^http/, 'ws') + '/ws', tokenL);
const pong = await new Promise(function (resolve) {
  const timer = setTimeout(function () { resolve('timeout'); }, 4000);
  ws2.onmessage = function (event) { if (event.data === 'pong') { clearTimeout(timer); resolve('pong'); } };
  ws2.onopen = function () { try { ws2.send('ping'); } catch (e) {} };
  ws2.onerror = function () { clearTimeout(timer); resolve('error'); };
});
ok('websocket subprotocol + ping/pong', pong === 'pong', pong);
try { ws2.close(); } catch (e) {}

console.log(results.join('\n'));
const failed = results.filter(function (r) { return r.startsWith('FAIL'); }).length;
console.log('\n' + (failed ? failed + ' FAIL' : 'TẤT CẢ PASS') + ' (' + results.length + ' kiểm tra)');
process.exit(failed ? 1 : 0);
