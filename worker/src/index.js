import { FamilyDB } from './family.js';

export { FamilyDB };

const ALLOW_HEADERS = 'content-type, x-setup-key';
const ALLOW_METHODS = 'POST, GET, OPTIONS';

const DEFAULT_ORIGINS = ['https://nguyenphuluat.github.io'];

function originAllowed(origin, env) {
  if (!origin) return false;
  // Cho phép thêm qua biến ALLOWED_ORIGINS (cách nhau bằng dấu phẩy).
  const extra = (env && env.ALLOWED_ORIGINS) || '';
  if (extra && extra.split(',').map(function (s) { return s.trim(); }).filter(Boolean).indexOf(origin) !== -1) return true;
  if (DEFAULT_ORIGINS.indexOf(origin) !== -1) return true;
  if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) return true;
  return false;
}

function corsHeaders(request, env) {
  const origin = request.headers.get('origin') || '';
  return {
    'access-control-allow-origin': originAllowed(origin, env) ? origin : 'https://invalid.local',
    'access-control-allow-methods': ALLOW_METHODS,
    'access-control-allow-headers': ALLOW_HEADERS,
    'access-control-max-age': '86400',
    'vary': 'origin'
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(request, env) });
    }

    if (url.pathname === '/ws') {
      const stub = env.FAMILY.get(env.FAMILY.idFromName('family'));
      return stub.fetch(request);
    }

    if (request.method === 'GET' && url.pathname.indexOf('/__') === 0) {
      const adminStub = env.FAMILY.get(env.FAMILY.idFromName('family'));
      return adminStub.fetch(request);
    }

    if (url.pathname === '/' && request.method === 'GET') {
      return new Response(JSON.stringify({ ok: true, service: 'so-chi-tieu', time: new Date().toISOString() }), {
        headers: Object.assign({ 'content-type': 'application/json; charset=utf-8' }, corsHeaders(request, env))
      });
    }

    if (request.method !== 'POST') {
      return new Response('Not found', { status: 404, headers: corsHeaders(request, env) });
    }

    const stub = env.FAMILY.get(env.FAMILY.idFromName('family'));
    const response = await stub.fetch(request);
    const headers = new Headers(response.headers);
    const cors = corsHeaders(request, env);
    // Giữ Vary cũ (accept-encoding) rồi bổ sung origin.
    const vary = [response.headers.get('vary'), cors.vary].filter(Boolean).join(', ');
    for (const [key, value] of Object.entries(cors)) headers.set(key, value);
    if (vary) headers.set('vary', vary);
    return new Response(response.body, { status: response.status, headers: headers });
  }
};
