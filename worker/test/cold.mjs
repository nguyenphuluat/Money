// Đo cold-start: request đầu tiên sau khi Durable Object thức dậy (tabs chưa có trong RAM).
const BASE = 'http://127.0.0.1:8787';
async function timed(label, body) {
  const t0 = performance.now();
  const res = await fetch(BASE + '/', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(body) });
  const buf = await res.arrayBuffer();
  const ms = performance.now() - t0;
  const data = JSON.parse(new TextDecoder().decode(buf));
  console.log(label.padEnd(28) + ms.toFixed(1).padStart(7) + 'ms  bytes=' + buf.byteLength + ' ok=' + data.ok);
  return data;
}
const login = await timed('login (cold)', { action: 'login', login: 'luat@example.com', password: 'matkhau1' });
const full = await timed('list full (cold tabs)', { action: 'list', token: login.token });
await timed('list lại (notModified)', { action: 'list', token: login.token, app: full.app, revs: full.revs });
await timed('version', { action: 'version' });
const stats = await fetch(BASE + '/__stats', { headers: { 'x-setup-key': 'local-dev-key' } }).then(r => r.json());
console.log('DO stats từ lúc khởi động:', JSON.stringify(stats.stats));
