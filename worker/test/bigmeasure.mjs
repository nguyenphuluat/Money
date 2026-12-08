// Đo quy mô lớn: full / không đổi / delta lặp lại từ máy B (dùng revs cũ).
// Chạy: node test/bigmeasure.mjs data/huge.json
const BASE = process.env.API_URL || 'http://127.0.0.1:8787';
const KEY = process.env.SETUP_KEY || 'local-dev-key';

async function call(body) {
  const t0 = performance.now();
  const res = await fetch(BASE + '/', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(body) });
  const buf = await res.arrayBuffer();
  return { data: JSON.parse(new TextDecoder().decode(buf)), ms: performance.now() - t0, bytes: buf.byteLength };
}
function series(label, results) {
  const ms = results.map(r => r.ms);
  const sorted = [...ms].sort((a, b) => a - b);
  console.log(label.padEnd(30) + 'ms=[' + ms.map(v => v.toFixed(0)).join(', ') + '] p50=' +
    sorted[Math.floor(sorted.length / 2)].toFixed(1) + ' bytes=' + results[results.length - 1].bytes +
    ' keys=' + Object.keys(results[results.length - 1].data).filter(k => ['ok','v','me','app','revs','notModified'].indexOf(k) === -1).join(','));
}

if (process.argv[2]) {
  const data = JSON.parse(await import('node:fs').then(fs => fs.readFileSync(process.argv[2], 'utf8')));
  const t0 = performance.now();
  const res = await fetch(BASE + '/__import', { method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': KEY }, body: JSON.stringify(data) });
  console.log('import:', (JSON.stringify(await res.json())).slice(0, 220), 'in', (performance.now() - t0).toFixed(0) + 'ms');
}
await fetch(BASE + '/__stats?reset=1', { headers: { 'x-setup-key': KEY } });

const l1 = await call({ action: 'login', login: 'luat@example.com', password: 'matkhau1' });
console.log('login luat:', l1.ms.toFixed(1) + 'ms ok=' + l1.data.ok);
const l2 = await call({ action: 'login', login: 'thuong@example.com', password: 'matkhau2' });
const tokenL = l1.data.token, tokenT = l2.data.token;

const fulls = [];
for (let i = 0; i < 3; i++) fulls.push(await call({ action: 'list', token: tokenL }));
series('list FULL x3', fulls);
const full = fulls[fulls.length - 1].data;
console.log('  expenses=' + (full.expenses || []).length + ' incomes=' + (full.incomes || []).length +
  ' assets=' + (full.assets || []).length + ' trades=' + (full.assetTrades || []).length +
  ' childRequests=' + (full.childRequests || []).length);
let sync = { app: full.app, revs: full.revs };

const same = [];
for (let i = 0; i < 5; i++) same.push(await call({ action: 'list', token: tokenL, app: sync.app, revs: sync.revs }));
series('list KHÔNG ĐỔI x5', same);

// Máy A thêm 1 chi tiêu -> máy B (vẫn revs cũ) xin delta 5 lần liên tiếp
const add = await call({ action: 'addExpense', token: tokenL, id: 'exp-big-new', title: 'Khoản lớn mới', amount: 99000, category: 'food', reason: 'Đo delta' });
console.log('addExpense:', JSON.stringify(add.data).slice(0, 120));
const dExp = [];
for (let i = 0; i < 5; i++) dExp.push(await call({ action: 'list', token: tokenT, app: sync.app, revs: sync.revs }));
series('DELTA sau 1 chi tiêu x5', dExp);
sync = { app: dExp[dExp.length - 1].data.app, revs: dExp[dExp.length - 1].data.revs };

// Máy A thêm 1 khoản thu -> máy B xin delta 5 lần
await call({ action: 'addIncome', token: tokenL, id: 'inc-big-new', amount: 111000, date: '2026-12-08', member: 'luat', note: 'Đo delta thu', category: 'bonus' });
const dInc = [];
for (let i = 0; i < 5; i++) dInc.push(await call({ action: 'list', token: tokenT, app: sync.app, revs: sync.revs }));
series('DELTA sau 1 thu nhập x5', dInc);

const stats = await fetch(BASE + '/__stats', { headers: { 'x-setup-key': KEY } }).then(r => r.json());
console.log('DO stats:', JSON.stringify(stats.stats));
