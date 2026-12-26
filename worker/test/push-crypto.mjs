// Kiểm tra mã hoá Web Push (RFC 8291) và chữ ký VAPID (RFC 8292) bằng WebCrypto.
//   node test/push-crypto.mjs
import assert from 'node:assert/strict';
import { encryptPushPayload, vapidAuthHeader, validPushSubscription } from '../src/push.js';
import { utf8, toBase64Url, fromBase64Url } from '../src/crypto.js';

function concat() {
  const parts = Array.from(arguments).map(function (p) { return p instanceof Uint8Array ? p : new Uint8Array(p); });
  const out = new Uint8Array(parts.reduce(function (n, p) { return n + p.length; }, 0));
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

let pass = 0;
function ok(value, label) { assert.ok(value, label); pass += 1; }

// --- Bên nhận (trình duyệt) tạo khoá đăng ký ---
const uaKeys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
const uaPubJwk = await crypto.subtle.exportKey('jwk', uaKeys.publicKey);
const uaPublic = concat(new Uint8Array([4]), fromBase64Url(uaPubJwk.x), fromBase64Url(uaPubJwk.y));
const authSecret = crypto.getRandomValues(new Uint8Array(16));
const p256dh = toBase64Url(uaPublic);
const auth = toBase64Url(authSecret);
const sub = { endpoint: 'https://push.example.test/abc', keys: { p256dh: p256dh, auth: auth } };
ok(validPushSubscription(sub), 'đăng ký hợp lệ');
ok(!validPushSubscription({ endpoint: 'http://x.test/a', keys: sub.keys }), 'chặn endpoint http');
ok(!validPushSubscription({ endpoint: sub.endpoint, keys: { p256dh: 'abc', auth: 'def' } }), 'chặn khoá sai');

// --- Bên gửi mã hoá ---
const payload = { title: 'Yêu cầu chi mới', body: 'Luật gửi: Mua sữa · 45.000đ', tag: 'expense-1', url: '#expenses' };
const body = await encryptPushPayload(payload, p256dh, auth);
ok(body instanceof Uint8Array && body.length > 21 + 65 + 2, 'có header + ciphertext');

const salt = body.slice(0, 16);
const rs = new DataView(body.buffer, body.byteOffset + 16, 4).getUint32(0);
ok(rs === 4096, 'record size 4096');
const idlen = body[20];
ok(idlen === 65, 'idlen 65');
const asPublic = body.slice(21, 21 + idlen);
const ciphertext = body.slice(21 + idlen);
ok(asPublic.length === 65 && asPublic[0] === 4, 'ephemeral public key không nén');

// --- Bên nhận giải mã ---
const asKey = await crypto.subtle.importKey('raw', asPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey }, uaKeys.privateKey, 256));
const extractKey = await crypto.subtle.importKey('raw', ecdhSecret, 'HKDF', false, ['deriveBits']);
const keyInfo = concat(utf8('WebPush: info\0'), uaPublic, asPublic);
const ikm = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: authSecret, info: keyInfo }, extractKey, 256));
const ikmKey = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
const cek = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: salt, info: utf8('Content-Encoding: aes128gcm\0') }, ikmKey, 128));
const nonce = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: salt, info: utf8('Content-Encoding: nonce\0') }, ikmKey, 96));
const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, ciphertext));
const last = plain[plain.length - 1];
ok(last === 2, 'delimiter bản ghi cuối = 0x02');
const text = new TextDecoder().decode(plain.slice(0, plain.length - 1));
assert.deepEqual(JSON.parse(text), payload);
pass += 1;

// --- VAPID JWT ---
const vapKeys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const vapJwk = await crypto.subtle.exportKey('jwk', vapKeys.privateKey);
const vapPubRaw = concat(new Uint8Array([4]), fromBase64Url(vapJwk.x), fromBase64Url(vapJwk.y));
const env = { VAPID_PUBLIC_KEY: toBase64Url(vapPubRaw), VAPID_PRIVATE_KEY: vapJwk.d, VAPID_SUBJECT: 'mailto:test@example.com' };
const header = await vapidAuthHeader('https://fcm.googleapis.com/fcm/send/xyz', env, 1700000000000);
ok(header.indexOf('vapid t=') === 0 && header.indexOf(', k=' + env.VAPID_PUBLIC_KEY) !== -1, 'cấu trúc Authorization');
const jwt = header.slice('vapid t='.length).split(', k=')[0];
const parts = jwt.split('.');
ok(parts.length === 3, 'JWT 3 phần');
const jwtHeader = JSON.parse(new TextDecoder().decode(fromBase64Url(parts[0])));
const claims = JSON.parse(new TextDecoder().decode(fromBase64Url(parts[1])));
ok(jwtHeader.alg === 'ES256' && jwtHeader.typ === 'JWT', 'header ES256');
ok(claims.aud === 'https://fcm.googleapis.com' && claims.sub === 'mailto:test@example.com' && claims.exp === 1700043200, 'claims VAPID');
const verifyKey = await crypto.subtle.importKey('raw', vapPubRaw, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
const validSig = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, verifyKey, fromBase64Url(parts[2]), utf8(parts[0] + '.' + parts[1]));
ok(validSig, 'chữ ký ES256 hợp lệ');

console.log('PUSH CRYPTO: ' + pass + '/' + pass + ' PASS');
