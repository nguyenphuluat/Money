// Đo hiệu năng thật: toàn bộ, không đổi (notModified), và delta sau 1 thay đổi.
const BASE = process.env.API_URL || 'http://127.0.0.1:8787';
const KEY = process.env.SETUP_KEY || 'local-dev-key';

async function post(body, next) {
  const start = performance.now();
  const res = await fetch(BASE + '/', {
    method: 'POST',
    headers: { 'content-type': 'text/plain' },
    body: JSON.stringify(body)
  });
  const buffer = await res.arrayBuffer();
  const ms = performance.now() - start;
  return { data: JSON.parse(new TextDecoder().decode(buffer)), bytes: buffer.byteLength, ms, next };
}

const file = process.argv[2];
if (file) {
  const data = JSON.parse(await import('node:fs').then(fs => fs.readFileSync(file, 'utf8')));
  const res = await fetch(BASE + '/__import', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-setup-key': KEY },
    body: JSON.stringify(data)
  });
  console.log('import:', JSON.stringify(await res.json()).slice(0, 300));
}

const login = await post({ action: 'login', login: 'luat@example.com', password: 'matkhau1' });
if (!login.data.ok) { console.log('login failed', login.data); process.exit(1); }
const token = login.data.token;

async function series(label, makeBody, n) {
  const rows = [];
  for (let i = 0; i < n; i++) rows.push(await post(makeBody()));
  rows.sort((a, b) => a.ms - b.ms);
  const at = q => rows[Math.min(rows.length - 1, Math.floor(rows.length * q))];
  const bytes = rows.map(r => r.bytes).sort((a, b) => a - b);
  console.log(label.padEnd(26) + 'p50=' + at(0.5).ms.toFixed(1).padStart(6) + 'ms  p95=' + at(0.95).ms.toFixed(1).padStart(6) +
    'ms  bytes=' + at(0.5).bytes + (bytes[0] !== bytes[bytes.length - 1] ? '..' + bytes[bytes.length - 1] : ''));
  return rows[rows.length - 1].data;
}

// 1. Lần đầu: toàn bộ dữ liệu.
const full = await series('list lần đầu', () => ({ action: 'list', token }), 5);
const sync = { app: full.app, revs: full.revs };
console.log('  tabs:', Object.keys(full).length, '| revs:', Object.keys(full.revs || {}).length);

// 2. Không có gì đổi: server trả 1 dòng notModified.
const same = await series('list không đổi', () => ({ action: 'list', token, app: sync.app, revs: sync.revs }), 10);
console.log('  notModified:', same.notModified === true);

// 3. Chỉ 1 khoản thu đổi: chỉ gửi incomes.
await post({ action: 'addIncome', token, amount: 1234000, date: '2026-12-08', member: 'luat', note: 'Đo delta', category: 'bonus' });
const delta = await series('list sau 1 thay đổi', () => ({ action: 'list', token, app: sync.app, revs: sync.revs }), 10);
console.log('  khoá gửi về:', Object.keys(delta).filter(k => ['ok','v','me','app','revs','notModified'].indexOf(k) === -1).join(', ') || '(không có)');

// 4. version (poll 60 giây) và login.
await series('version (poll)', () => ({ action: 'version' }), 10);
await series('login', () => ({ action: 'login', login: 'luat@example.com', password: 'matkhau1' }), 5);

// 5. Thống kê Durable Object sau toàn bộ phép thử.
const stats = await fetch(BASE + '/__stats', { headers: { 'x-setup-key': KEY } }).then(r => r.json());
console.log('DO stats:', JSON.stringify(stats.stats));
