// Đo số byte THỰC truyền trên dây (gzip) và dung lượng logic (JSON chưa nén).
import http from 'node:http';
import zlib from 'node:zlib';

const BASE = 'http://127.0.0.1:8787';
function raw(body, enc) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const req = http.request({ host: '127.0.0.1', port: 8787, path: '/', method: 'POST',
      headers: Object.assign({ 'content-type': 'text/plain', 'content-length': data.length },
        enc ? { 'accept-encoding': enc } : {}) }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, enc: res.headers['content-encoding'] || null, buf: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end(data);
  });
}
function decoded(r) { return r.enc === 'gzip' ? zlib.gunzipSync(r.buf).toString('utf8') : r.buf.toString('utf8'); }

const loginRes = await fetch(BASE + '/', { method: 'POST', headers: { 'content-type': 'text/plain' },
  body: JSON.stringify({ action: 'login', login: 'luat@example.com', password: 'matkhau1' }) });
const login = await loginRes.json();
if (!login.ok) { console.log('login THẤT BẠI', login); process.exit(1); }
const token = login.token;

const fullI = await raw({ action: 'list', token }, 'identity');
const fullG = await raw({ action: 'list', token }, 'gzip');
const fullText = decoded(fullG);
const full = JSON.parse(fullText);
console.log('FULL   logic=' + Buffer.byteLength(fullText) + 'B  gzip-wire=' + fullG.buf.length + 'B (enc=' + fullG.enc + ', identity-wire=' + fullI.buf.length + 'B)');
console.log('  keys:', Object.keys(full).join(','));

const sync = { app: full.app, revs: full.revs };
const sameG = await raw({ action: 'list', token, app: sync.app, revs: sync.revs }, 'gzip');
const sameText = decoded(sameG);
console.log('SAME   logic=' + Buffer.byteLength(sameText) + 'B  gzip-wire=' + sameG.buf.length + 'B  body=' + sameText);

// Đổi đúng 1 khoản thu, xem delta chỉ gửi phần nào.
await fetch(BASE + '/', { method: 'POST', headers: { 'content-type': 'text/plain' },
  body: JSON.stringify({ action: 'addIncome', token, amount: 777000, date: '2026-12-08', member: 'luat', note: 'Đo delta', category: 'bonus' }) });
const dG = await raw({ action: 'list', token, app: sync.app, revs: sync.revs }, 'gzip');
const dText = decoded(dG);
const d = JSON.parse(dText);
console.log('DELTA(1 inc) logic=' + Buffer.byteLength(dText) + 'B  gzip-wire=' + dG.buf.length + 'B');
console.log('  khoá dữ liệu gửi:', Object.keys(d).filter(k => ['ok','v','me','app','revs','notModified'].indexOf(k) === -1).join(', ') || '(không có)');

///version poll
const vG = await raw({ action: 'version' }, 'gzip');
console.log('VERSION logic=' + Buffer.byteLength(decoded(vG)) + 'B wire=' + vG.buf.length + 'B');

// Lợi ích của việc bỏ trường rỗng: so sánh gzip trước/sau khi cắt ''/false/null đệ quy.
function strip(v) {
  if (Array.isArray(v)) return v.map(strip);
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v)) {
      const val = v[k];
      if (val === '' || val === null || val === false) continue;
      o[k] = strip(val);
    }
    return o;
  }
  return v;
}
const strippedText = JSON.stringify(strip(full));
console.log('STRIP-EMPTY nếu bỏ trường rỗng: logic=' + Buffer.byteLength(strippedText) +
  'B  gzip=' + zlib.gzipSync(strippedText).length + 'B  (full gzip=' + zlib.gzipSync(fullText).length + 'B)');
