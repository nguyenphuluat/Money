const B = 'http://127.0.0.1:8787';
const KEY = 'local-dev-key';
const post = (b) => fetch(B + '/', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(b) }).then(r => r.json());
const admin = (p, payload) => fetch(B + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': KEY }, body: JSON.stringify(payload) }).then(r => r.json());
const out = [];
const ok = (label, cond, extra) => out.push((cond ? 'PASS  ' : 'FAIL  ') + label + (extra !== undefined ? '  [' + extra + ']' : ''));

const data = JSON.parse(await import('node:fs').then(fs => fs.readFileSync('data/page.json', 'utf8')));
await admin('/__import', { tabs: data.tabs });
const l = await post({ action: 'login', login: 'luat@example.com', password: 'matkhau1' });
const token = l.token;

// không lọc: chỉ 1 trang
const all = await post({ action: 'queryList', token, tab: 'expenses', filters: {}, after: null });
ok('trang đầu đúng 250 dòng', (all.rows || []).length === 250, String((all.rows || []).length));
ok('total đúng 2500', all.total === 2500, String(all.total));
ok('counts khớp dữ liệu gốc', all.counts && all.counts.all === 2500 && all.counts.pending === 500 && all.counts.purchased === 1714 && all.counts.approved === 286, JSON.stringify(all.counts));
ok('thứ tự: pending lên đầu', all.rows[0] && all.rows[0].status === 'pending', all.rows[0] && all.rows[0].status);

// ghép cursor tới hết
let rows = (all.rows || []).slice();
let cursor = all.nextCursor;
let guard = 0;
while (rows.length < all.total && guard++ < 40) {
  const p = await post({ action: 'queryList', token, tab: 'expenses', filters: {}, after: cursor });
  if (!p.ok || !p.rows.length) break;
  cursor = p.nextCursor;
  rows = rows.concat(p.rows);
}
ok('ghép cursor đủ 2500', rows.length === 2500, String(rows.length));
ok('không trùng id', new Set(rows.map(r => r.id)).size === rows.length, String(new Set(rows.map(r => r.id)).size));
const expDb = await admin('/__export', undefined);
const sumRows = rows.reduce((s, r) => s + Number(r.amount || 0), 0);
const sumDb = expDb.tabs.expenses.reduce((s, r) => s + Number(r.amount || 0), 0);
ok('tổng tiền khớp DB', sumRows === sumDb, sumRows + '/' + sumDb);

// lọc trạng thái
const pending = await post({ action: 'queryList', token, tab: 'expenses', filters: { statusTab: 'pending' }, after: null });
ok('lọc pending: 500 dòng (2 trang)', pending.total === 500 && (pending.rows || []).every(r => r.status === 'pending'), pending.total);
const urgent = await post({ action: 'queryList', token, tab: 'expenses', filters: { statusTab: 'urgent' }, after: null });
ok('lọc urgent: chỉ dòng urgent', (urgent.rows || []).every(r => r.urgent === true || r.urgent === 1), 'total=' + urgent.total);

// lọc người + nhóm + tháng
const mine = await post({ action: 'queryList', token, tab: 'expenses', filters: { person: 'luat', category: 'food' }, after: null });
ok('lọc người+nhóm', (mine.rows || []).every(r => r.requester === 'luat' && r.category === 'food'), 'total=' + mine.total);
const monthRes = await post({ action: 'queryList', token, tab: 'expenses', filters: { from: '2026-11-01', to: '2026-11-30' }, after: null });
const createdInNov = rows.filter(r => String(r.created || '').slice(0, 7) === '2026-11').length;
ok('lọc khoảng created tháng 11/2026', monthRes.total === createdInNov, monthRes.total + '/' + createdInNov);

// tìm kiếm không dấu: nhập không dấu phải khớp tiêu đề có dấu
const bySearch = await post({ action: 'queryList', token, tab: 'expenses', filters: { q: 'khoan chi so 2499' }, after: null });
ok('tìm không dấu "khoan chi so 2499"', bySearch.total === 1 && bySearch.rows[0].title === 'Khoản chi số 2499', JSON.stringify((bySearch.rows || []).map(r => r.title)));

// todo cho luat: pending của người kia + approved + urgent chưa xác nhận
const todo = await post({ action: 'queryList', token, tab: 'expenses', filters: { todo: true }, after: null });
const expTodo = expDb.tabs.expenses.filter(e => e.status === 'approved').length +
  expDb.tabs.expenses.filter(e => e.status === 'pending' && e.requester !== 'luat').length;
ok('todo đúng số lượng', todo.total === expTodo, todo.total + '/' + expTodo);

// tab không hỗ trợ + con bị chặn
const bad = await post({ action: 'queryList', token, tab: 'incomes', filters: {}, after: null });
ok('queryList incomes bị từ chối (chỉ hỗ trợ expenses)', bad.ok === false, bad.error);
const child = await post({ action: 'saveChild', token, name: 'Bé', username: 'beq', password: 'bematkhau' });
const lc = await post({ action: 'login', login: 'beq', password: 'bematkhau' });
const kid = await post({ action: 'queryList', token: lc.token, tab: 'expenses', filters: {}, after: null });
ok('con không gọi được queryList', kid.ok === false && kid.code === 'auth', kid.error);

// list mới không còn expenses khi gửi cursors; list cũ không gửi cursors vẫn đủ
const newList = await post({ action: 'list', token, cursors: {} });
ok('list có cursors: không kèm expenses', newList.expenses === undefined && newList.pages.expenses === undefined, Object.keys(newList).join(','));
const oldList = await post({ action: 'list', token });
ok('list cũ (không cursors): vẫn nhận toàn bộ', (oldList.expenses || []).length === 2500, String((oldList.expenses || []).length));

console.log(out.join('\n'));
console.log('\n' + (out.filter(s => s.startsWith('FAIL')).length ? 'CÓ LỖI' : 'TẤT CẢ PASS') + ' (' + out.length + ')');
