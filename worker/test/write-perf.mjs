const B = 'http://127.0.0.1:8787';
const post = (b) => fetch(B + '/', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(b) }).then(r => r.json());
const admin = (p, payload) => fetch(B + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': 'local-dev-key' }, body: JSON.stringify(payload) }).then(r => r.json());
const data = JSON.parse(await import('node:fs').then(fs => fs.readFileSync('data/huge.json', 'utf8')));
await admin('/__import', { tabs: data.tabs });
const ll = (await post({ action: 'login', login: 'luat@example.com', password: 'matkhau1' })).token;
const lt = (await post({ action: 'login', login: 'thuong@example.com', password: 'matkhau2' })).token;
async function timed(label, body) {
  const t = performance.now();
  const r = await post(body);
  console.log(label.padEnd(28) + (performance.now() - t).toFixed(1).padStart(7) + 'ms ok=' + r.ok + ' v=' + r.v);
  return r;
}
await timed('thêm chi tiêu (10k)', { action: 'addExpense', token: ll, id: 'exp-write-1', title: 'W', amount: 1000, category: 'food', reason: 'x' });
await timed('duyệt chi tiêu', { action: 'approve', token: lt, id: 'exp-write-1' });
await timed('thêm thu nhập', { action: 'addIncome', token: ll, id: 'inc-write-1', amount: 1000, date: '2026-12-08', member: 'luat', note: 'x', category: 'bonus' });
await timed('list delta trang đầu', { action: 'list', token: ll });
