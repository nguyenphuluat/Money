import crypto from 'node:crypto';
import * as mod from '../src/crypto.js';
let fail = 0;
const cases = ['', 'abc', 'mật khẩu tiếng Việt 😀', 'a'.repeat(200), 'x'.repeat(100000)];
for (const c of cases) {
  const mine = Buffer.from(mod.sha256Bytes(Buffer.from(c, 'utf8'))).toString('hex');
  const ref = crypto.createHash('sha256').update(c, 'utf8').digest('hex');
  if (mine !== ref) { fail++; console.log('SHA MISMATCH len=' + c.length); }
}
for (const k of ['secret', 'k'.repeat(100), 'khóa-đặc-biệt-😀']) {
  const mine = Buffer.from(mod.hmacSha256(Buffer.from(k, 'utf8'), Buffer.from('payload', 'utf8'))).toString('hex');
  const ref = crypto.createHmac('sha256', Buffer.from(k, 'utf8')).update('payload', 'utf8').digest('hex');
  if (mine !== ref) { fail++; console.log('HMAC MISMATCH keylen=' + k.length); }
}
for (let i = 0; i < 300; i++) {
  const len = Math.floor(Math.random() * 80);
  const buf = crypto.randomBytes(len);
  const b64 = mod.toBase64Url(new Uint8Array(buf));
  const back = Buffer.from(mod.fromBase64Url(b64));
  if (back.toString('hex') !== buf.toString('hex')) { fail++; console.log('ROUNDTRIP FAIL len=' + len); break; }
  if (b64 !== buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')) { fail++; console.log('B64 MISMATCH len=' + len); break; }
}
console.log(fail ? 'CRYPTO FAIL ' + fail : 'CRYPTO ALL OK (5 sha256, 3 hmac, 300 base64url)');
