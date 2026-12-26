// Web Push (RFC 8291 aes128gcm + RFC 8292 VAPID) bằng WebCrypto có sẵn.
// Không phụ thuộc thư viện ngoài để Worker gọn và chạy được trong Durable Object.
import { utf8, toBase64Url, fromBase64Url } from './crypto.js';

function concatBytes() {
  let total = 0;
  const parts = [];
  for (let i = 0; i < arguments.length; i++) {
    const part = arguments[i] instanceof Uint8Array ? arguments[i] : new Uint8Array(arguments[i]);
    parts.push(part);
    total += part.length;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}

function uint32BE(value) {
  return new Uint8Array([(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255]);
}

function base64UrlBytes(value) {
  try { return fromBase64Url(value); } catch (err) { return null; }
}

export function pushConfigured(env) {
  return !!(env && env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
}

export function validPushSubscription(sub) {
  if (!sub || typeof sub !== 'object') return false;
  const endpoint = String(sub.endpoint || '');
  if (!/^https:\/\/[^\s]+$/i.test(endpoint) || endpoint.length > 2048) return false;
  const keys = sub.keys || {};
  const p256dh = base64UrlBytes(keys.p256dh);
  const auth = base64UrlBytes(keys.auth);
  if (!p256dh || p256dh.length !== 65 || p256dh[0] !== 4) return false;
  if (!auth || auth.length !== 16) return false;
  return true;
}

// Mã hoá một payload JSON theo RFC 8291 (aes128gcm, một bản ghi).
export async function encryptPushPayload(payload, p256dh, authSecret) {
  const uaPublic = base64UrlBytes(p256dh);
  const auth = base64UrlBytes(authSecret);
  if (!uaPublic || uaPublic.length !== 65 || !auth || auth.length !== 16) {
    throw new Error('Khoá đăng ký thông báo không hợp lệ.');
  }
  const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const ephPubJwk = await crypto.subtle.exportKey('jwk', eph.publicKey);
  const asPublic = concatBytes(
    new Uint8Array([4]),
    base64UrlBytes(ephPubJwk.x),
    base64UrlBytes(ephPubJwk.y)
  );
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, eph.privateKey, 256));

  const extractKey = await crypto.subtle.importKey('raw', ecdhSecret, 'HKDF', false, ['deriveBits']);
  const keyInfo = concatBytes(utf8('WebPush: info\0'), uaPublic, asPublic);
  const ikm = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: auth, info: keyInfo }, extractKey, 256
  ));

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const ikmKey = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const cek = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: salt, info: utf8('Content-Encoding: aes128gcm\0') }, ikmKey, 128
  ));
  const nonce = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: salt, info: utf8('Content-Encoding: nonce\0') }, ikmKey, 96
  ));

  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const plaintext = concatBytes(utf8(JSON.stringify(payload)), new Uint8Array([2]));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce, tagLength: 128 }, aesKey, plaintext
  ));

  const header = concatBytes(salt, uint32BE(4096), new Uint8Array([65]), asPublic);
  return concatBytes(header, ciphertext);
}

// Sinh header Authorization: vapid t=<JWT ES256>, k=<public key>.
export async function vapidAuthHeader(endpoint, env, nowMs) {
  const publicKey = env && env.VAPID_PUBLIC_KEY;
  const privateKey = env && env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) throw new Error('Chưa cấu hình khoá VAPID.');
  const pubBytes = base64UrlBytes(publicKey);
  if (!pubBytes || pubBytes.length !== 65 || pubBytes[0] !== 4) throw new Error('VAPID_PUBLIC_KEY không hợp lệ.');

  const aud = new URL(endpoint).origin;
  const exp = Math.floor((nowMs || Date.now()) / 1000) + 12 * 3600;
  const signingInput = toBase64Url(utf8(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))) + '.' +
    toBase64Url(utf8(JSON.stringify({
      aud: aud,
      exp: exp,
      sub: (env && env.VAPID_SUBJECT) || 'mailto:admin@example.com'
    })));
  const jwk = {
    kty: 'EC', crv: 'P-256',
    x: toBase64Url(pubBytes.slice(1, 33)),
    y: toBase64Url(pubBytes.slice(33, 65)),
    d: String(privateKey)
  };
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8(signingInput)));
  const jwt = signingInput + '.' + toBase64Url(sig);
  return 'vapid t=' + jwt + ', k=' + publicKey;
}

// Gửi một push. Trả về { ok, status, gone } — gone = đăng ký hết hạn, nên xoá.
export async function sendWebPush(subscription, payload, env, nowMs) {
  const endpoint = String(subscription && subscription.endpoint || '');
  if (!/^https:\/\/[^\s]+$/i.test(endpoint)) throw new Error('Endpoint thông báo không hợp lệ.');
  const keys = (subscription && subscription.keys) || {};
  const body = await encryptPushPayload(payload, keys.p256dh, keys.auth);
  const authorization = await vapidAuthHeader(endpoint, env, nowMs);
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'TTL': '2419200',
      'Urgency': 'high',
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      'Authorization': authorization
    },
    body: body
  });
  const status = res.status;
  if (status === 404 || status === 410) return { ok: false, status: status, gone: true };
  if (status >= 200 && status < 300) return { ok: true, status: status, gone: false };
  return { ok: false, status: status, gone: false };
}
