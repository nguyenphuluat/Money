const B = 'http://127.0.0.1:8787';
const KEY = 'local-dev-key';
const post = (b) => fetch(B + '/', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(b) }).then(r => r.json());
const admin = (p, payload) => fetch(B + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': KEY }, body: JSON.stringify(payload) }).then(r => r.json());
const out = [];
const ok = (label, cond, extra) => out.push((cond ? 'PASS  ' : 'FAIL  ') + label + (extra !== undefined ? '  [' + extra + ']' : ''));

const data = JSON.parse(await import('node:fs').then(fs => fs.readFileSync('data/page.json', 'utf8')));
await admin('/__import', { tabs: data.tabs });
const l = await post({ action: 'login', login: 'luat@example.com', password: 'matkhau1' });
const list = await post({ action: 'list', token: l.token, cursors: {} });
ok('list (cursors): không kèm expenses', list.expenses === undefined, Object.keys(list).join(','));
ok('list: pages không có expenses, vẫn có incomes', list.pages && list.pages.expenses === undefined && list.pages.incomes === 625, JSON.stringify(list.pages).slice(0, 120));
ok('các tab nhỏ vẫn đầy đủ', (list.members || []).length === 2);

// Chi tiêu đi qua queryList có lọc (trang đầu + đếm theo trạng thái)
const first = await post({ action: 'queryList', token: l.token, tab: 'expenses', filters: {}, after: null });
ok('queryList trang đầu 250 dòng', (first.rows || []).length === 250, String((first.rows || []).length));
ok('queryList total + counts đúng', first.total === 2500 && first.counts && first.counts.all === 2500 && first.counts.pending === 500 && first.counts.purchased === 1714 && first.counts.approved === 286, JSON.stringify(first.counts));
ok('queryList thứ tự: pending lên đầu', first.rows[0] && first.rows[0].status === 'pending', first.rows[0] && first.rows[0].status);

// Ghép cursor tới hết
let rows = (first.rows || []).slice();
let cursor = first.nextCursor;
let guard = 0;
while (rows.length < first.total && guard++ < 80) {
  const page = await post({ action: 'queryList', token: l.token, tab: 'expenses', filters: {}, after: cursor });
  if (!page.ok || !page.rows.length) break;
  cursor = page.nextCursor;
  rows = rows.concat(page.rows);
}
ok('ghép đủ 2500 chi tiêu', rows.length === 2500, String(rows.length));
ok('không trùng id khi ghép trang', new Set(rows.map(r => r.id)).size === rows.length, String(new Set(rows.map(r => r.id)).size));
const exportData = await admin('/__export', undefined);
const sumRows = rows.reduce((s, r) => s + Number(r.amount || 0), 0);
const sumDb = (exportData.tabs.expenses || []).reduce((s, r) => s + Number(r.amount || 0), 0);
ok('tổng tiền ghép trang khớp DB', sumRows === sumDb, sumRows + ' / ' + sumDb);

// Delta: thêm 1 chi tiêu — list delta không kèm expenses (client tự tải lại bằng queryList)
await post({ action: 'addExpense', token: l.token, id: 'exp-page-new', title: 'Mới', amount: 1000, category: 'food', reason: 'x' });
const d = await post({ action: 'list', token: l.token, app: list.app, revs: list.revs, cursors: {} });
ok('delta không kèm expenses', d.expenses === undefined && d.incomes === undefined, Object.keys(d).join(','));
ok('delta vẫn báo version mới', String(d.v) !== String(list.v), list.v + '->' + d.v);
let drows = [];
let dcursor = null;
guard = 0;
let dtotal = 0;
while (guard++ < 80) {
  const page = await post({ action: 'queryList', token: l.token, tab: 'expenses', filters: {}, after: dcursor });
  if (!page.ok || !page.rows.length) break;
  dtotal = page.total;
  dcursor = page.nextCursor;
  drows = drows.concat(page.rows);
  if (drows.length >= dtotal) break;
}
ok('sau delta ghép đủ 2501', drows.length === 2501 && dtotal === 2501, drows.length + '/' + dtotal);
ok('khoản mới có trong dữ liệu tải lại', drows.some(r => r.id === 'exp-page-new'));

// Con không gọi được queryList lẫn pageList
const child = await post({ action: 'saveChild', token: l.token, name: 'Bé', username: 'becon', password: 'bematkhau' });
const lc = await post({ action: 'login', login: 'becon', password: 'bematkhau' });
const kidQuery = await post({ action: 'queryList', token: lc.token, tab: 'expenses', filters: {}, after: null });
ok('con không gọi được queryList', kidQuery.ok === false && kidQuery.code === 'auth', kidQuery.error);

// Tương thích ngược: client cũ không gửi cursors vẫn nhận toàn bộ trong 1 lần.
const legacy = await post({ action: 'list', token: l.token });
ok('client cũ (không cursors) nhận toàn bộ', (legacy.expenses || []).length === 2501 && legacy.pages === undefined, String((legacy.expenses || []).length));

console.log(out.join('\n'));
console.log('\n' + (out.filter(s => s.startsWith('FAIL')).length ? 'CÓ LỖI' : 'TẤT CẢ PASS') + ' (' + out.length + ')');
