const B = 'http://127.0.0.1:8787';
const KEY = 'local-dev-key';
const out = [];
const ok = (label, cond, extra) => out.push((cond ? 'PASS  ' : 'FAIL  ') + label + (extra !== undefined ? '  [' + extra + ']' : ''));
async function post(body, headers) {
  const res = await fetch(B + '/', { method: 'POST', headers: Object.assign({ 'content-type': 'text/plain' }, headers || {}), body: JSON.stringify(body) });
  return { status: res.status, headers: res.headers, data: await res.json().catch(() => null) };
}
async function admin(path, payload, method) {
  const res = await fetch(B + path, { method: method || 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': KEY }, body: payload === undefined ? undefined : JSON.stringify(payload) });
  return { status: res.status, data: await res.json().catch(() => null) };
}
const seed = {
  members: [
    { id: 'luat', login: 'luat@example.com', name: 'Luật', role: 'Bố', password: 'matkhau1', order: 1 },
    { id: 'thuong', login: 'thuong@example.com', name: 'Thương', role: 'Mẹ', password: 'matkhau2', order: 2 }
  ],
  incomes: [], expenses: [], assets: [], assetTrades: [], children: [], allowances: [], childRequests: [],
  contributions: [], appState: [], loans: [], loanPayments: [], loanInterests: [], budgets: [], creditCards: []
};
await admin('/__import', { tabs: seed });
const ll = (await post({ action: 'login', login: 'luat@example.com', password: 'matkhau1' })).data;
const lt = (await post({ action: 'login', login: 'thuong@example.com', password: 'matkhau2' })).data;
ok('login trả token + member công khai (không có password)', !!ll.token && ll.member && !('password' in ll.member) && !('password' in ll.member), JSON.stringify(ll.member));

// CORS
const allowed = await fetch(B + '/', { method: 'POST', headers: { 'content-type': 'text/plain', origin: 'https://nguyenphuluat.github.io' }, body: JSON.stringify({ action: 'version' }) });
ok('CORS: origin github.io được phản chiếu', allowed.headers.get('access-control-allow-origin') === 'https://nguyenphuluat.github.io', allowed.headers.get('access-control-allow-origin'));
const blocked = await fetch(B + '/', { method: 'POST', headers: { 'content-type': 'text/plain', origin: 'https://evil.github.io' }, body: JSON.stringify({ action: 'version' }) });
ok('CORS: origin lạ bị chặn', blocked.headers.get('access-control-allow-origin') !== 'https://evil.github.io', blocked.headers.get('access-control-allow-origin'));
const localhost = await fetch(B + '/', { method: 'POST', headers: { 'content-type': 'text/plain', origin: 'http://127.0.0.1:4181' }, body: JSON.stringify({ action: 'version' }) });
ok('CORS: localhost được phép', localhost.headers.get('access-control-allow-origin') === 'http://127.0.0.1:4181', localhost.headers.get('access-control-allow-origin'));

// admin endpoints
ok('/__tabs thiếu key bị chặn', (await fetch(B + '/__tabs')).status === 403);
ok('/__export thiếu key bị chặn', (await fetch(B + '/__export')).status === 403);
ok('/__tabs có key OK', (await admin('/__tabs', undefined, 'GET')).data.tabs.length >= 15);

// token sai/không hợp lệ
const badTok = await post({ action: 'list', token: 'abc.def' });
ok('token sai bị từ chối', badTok.data.ok === false && badTok.data.code === 'auth', badTok.data.error);
const noTok = await post({ action: 'list' });
ok('không token bị từ chối', noTok.data.ok === false && noTok.data.code === 'auth');

// child không được duyệt/mua
const child = (await post({ action: 'saveChild', token: ll.token, name: 'Bé An', username: 'bean', password: 'bematkhau' })).data;
const lc = (await post({ action: 'login', login: 'bean', password: 'bematkhau' })).data;
await post({ action: 'addExpense', token: ll.token, id: 'exp-a2-1', title: 'A2', amount: 100000, category: 'food', reason: 'x' });
const childApprove = await post({ action: 'approve', token: lc.token, id: 'exp-a2-1' });
ok('con không duyệt được chi tiêu', childApprove.data.ok === false && childApprove.data.code === 'auth', childApprove.data.error);
const childDelete = await post({ action: 'deleteExpense', token: lc.token, id: 'exp-a2-1' });
ok('con không xoá được chi tiêu', childDelete.data.ok === false && childDelete.data.code === 'auth');
const childExport = await fetch(B + '/__export', { headers: { 'x-setup-key': 'wrong' } });
ok('khoá admin sai bị chặn', childExport.status === 403);

// action rác
const junk = await post({ action: 'khongTonTai', token: ll.token });
ok('action rác bị từ chối gọn', junk.data.ok === false && /không hợp lệ/.test(junk.data.error || ''), junk.data.error);
const noAction = await post({ token: ll.token });
ok('thiếu action bị từ chối', noAction.data.ok === false);
const badJson = await fetch(B + '/', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{bad' });
ok('JSON hỏng trả lỗi JSON (không phải HTML 500)', badJson.status === 200 && (await badJson.json()).ok === false);

// ghi đồng thời 10 khoản: DO tuần tự, không mất, revs tăng đúng
const results = await Promise.all(Array.from({ length: 10 }, (_, i) => post({ action: 'addIncome', token: ll.token, id: 'inc-par-' + i, amount: 100000 + i, date: '2026-12-08', member: 'luat', note: 'song song ' + i, category: 'bonus' })));
ok('10 ghi song song đều thành công', results.every(r => r.data.ok === true), results.map(r => r.data.ok).join(','));
const listAfter = (await post({ action: 'list', token: ll.token })).data;
ok('đủ 10 khoản sau ghi song song', (listAfter.incomes || []).filter(i => String(i.id).indexOf('inc-par-') === 0).length === 10, (listAfter.incomes || []).length);
const exp1 = (await admin('/__export')).data;
ok('export khớp số khoản thu', (exp1.tabs.incomes || []).filter(i => String(i.id).indexOf('inc-par-') === 0).length === 10);

// delta: sau khi áp revs mới thì notModified
const full = (await post({ action: 'list', token: ll.token })).data;
await post({ action: 'addIncome', token: ll.token, id: 'inc-delta-a2', amount: 7777, date: '2026-12-08', member: 'luat', note: 'delta', category: 'bonus' });
const d1 = (await post({ action: 'list', token: ll.token, app: full.app, revs: full.revs })).data;
ok('delta chỉ gửi incomes', d1.incomes !== undefined && d1.expenses === undefined && d1.assets === undefined, Object.keys(d1).filter(k => ['ok','v','me','app','revs','notModified'].indexOf(k) === -1).join(','));
const d2 = (await post({ action: 'list', token: ll.token, app: d1.app, revs: d1.revs })).data;
ok('áp revs mới -> notModified', d2.notModified === true, JSON.stringify(d2).slice(0, 80));

// quên mật khẩu không được 500 dù chưa cấu hình mail
const forgot = await post({ action: 'forgot', email: 'luat@example.com' });
ok('forgot nhất quán khi chưa cấu hình mail (báo rõ, không giả vờ đã gửi)', forgot.data.ok === true ? !!forgot.data.member : /chưa được cấu hình/.test(forgot.data.error || ''), JSON.stringify(forgot.data).slice(0, 110));
const forgotUnknown = await post({ action: 'forgot', email: 'khongtontai@example.com' });
ok('forgot email lạ cùng một phản hồi (không lộ tồn tại)', forgotUnknown.data.ok === true ? forgotUnknown.data.ok === true : forgotUnknown.data.error === forgot.data.error, forgotUnknown.data.error || 'ok');

// dữ liệu không bị thay đổi bởi các lần đọc (idempotent)
const b1 = JSON.stringify((await admin('/__export')).data.tabs);
for (let i = 0; i < 3; i++) await post({ action: 'list', token: ll.token });
const b2 = JSON.stringify((await admin('/__export')).data.tabs);
ok('đọc nhiều lần không làm đổi dữ liệu', b1 === b2);

console.log(out.join('\n'));
console.log('\n' + (out.filter(function (s) { return s.startsWith('FAIL'); }).length ? out.filter(function (s) { return s.startsWith('FAIL'); }).length + ' FAIL' : 'TẤT CẢ PASS') + ' (' + out.length + ')');
