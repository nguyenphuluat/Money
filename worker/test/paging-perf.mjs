// Đo hiệu năng phân trang ở quy mô lớn: mỗi request bị chặn theo PAGE_SIZE.
const B = 'http://127.0.0.1:8787';
const KEY = 'local-dev-key';
async function call(body) {
  const t0 = performance.now();
  const res = await fetch(B + '/', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(body) });
  const buf = await res.arrayBuffer();
  return { data: JSON.parse(new TextDecoder().decode(buf)), ms: performance.now() - t0, bytes: buf.byteLength };
}
async function admin(p, payload) {
  const res = await fetch(B + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': KEY }, body: JSON.stringify(payload) });
  return res.json();
}
const data = JSON.parse(await import('node:fs').then(fs => fs.readFileSync(process.argv[2] || 'data/huge.json', 'utf8')));
const imp = await admin('/__import', { tabs: data.tabs });
console.log('import', imp.counts.expenses, 'chi tiêu');
const l = await call({ action: 'login', login: 'luat@example.com', password: 'matkhau1' });
const token = l.data.token;
const first = await call({ action: 'list', token, cursors: {} });
const listBytes = first.bytes, listMs = first.ms;
const pages = first.data.pages || {};
console.log('list (trang đầu): ' + listMs.toFixed(1) + 'ms ' + (listBytes / 1024).toFixed(0) + 'KB | pages=' + JSON.stringify(pages));
let totalBytes = listBytes, totalMs = listMs, requests = 1;
const assembled = {};
for (const tab of Object.keys(pages)) {
  let rows = Array.isArray(first.data[tab]) ? first.data[tab].slice() : [];
  let cursor = (first.data.cursors && first.data.cursors[tab]) || 0;
  let guard = 0;
  while (rows.length < pages[tab] && guard++ < 200) {
    const p = await call({ action: 'pageList', token, tab, after: cursor });
    totalBytes += p.bytes; totalMs += p.ms; requests++;
    if (!p.data.ok || !(Number(p.data.nextCursor) > cursor)) break;
    cursor = p.data.nextCursor;
    rows = rows.concat(p.data.rows);
  }
  assembled[tab] = rows;
  console.log('  ' + tab + ': ' + rows.length + '/' + pages[tab] + ' dòng');
}
const exp = await admin('/__export', undefined);
const sum = assembled.expenses.reduce((s, r) => s + Number(r.amount || 0), 0);
const sumDb = (exp.tabs.expenses || []).reduce((s, r) => s + Number(r.amount || 0), 0);
console.log('ghép đủ: ' + (assembled.expenses.length === exp.tabs.expenses.length) + ' | tổng tiền khớp: ' + (sum === sumDb));
console.log('TỔNG client: ' + requests + ' request, ' + totalMs.toFixed(0) + 'ms, ' + (totalBytes / 1024 / 1024).toFixed(2) + 'MB');

// delta sau 1 chi tiêu
const sync = { app: first.data.app, revs: first.data.revs };
await call({ action: 'addExpense', token, id: 'exp-perf-page', title: 'Mới', amount: 1234, category: 'food', reason: 'x' });
const d = await call({ action: 'list', token, app: sync.app, revs: sync.revs, cursors: {} });
const dpages = d.data.pages || {};
let drows = (d.data.expenses || []).slice();
let dms = d.ms, dbytes = d.bytes, dreq = 1;
let dcursor = (d.data.cursors && d.data.cursors.expenses) || 0;
while (drows.length < (dpages.expenses || 0)) {
  const p = await call({ action: 'pageList', token, tab: 'expenses', after: dcursor });
  dms += p.ms; dbytes += p.bytes; dreq++;
  if (!p.data.ok || !(Number(p.data.nextCursor) > dcursor)) break;
  dcursor = p.data.nextCursor;
  drows = drows.concat(p.data.rows);
}
console.log('delta chi tiêu: trang đầu ' + d.ms.toFixed(1) + 'ms ' + (d.bytes / 1024).toFixed(0) + 'KB; cả delta ' + dreq + ' request ' + dms.toFixed(0) + 'ms ' + (dbytes / 1024 / 1024).toFixed(2) + 'MB; đủ ' + drows.length + ' dòng');
