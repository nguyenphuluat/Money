// Phân tích dư địa nén sâu hơn gzip trên payload list thật (dữ liệu lớn giả lập).
import fs from 'node:fs';
import zlib from 'node:zlib';

const BASE = 'http://127.0.0.1:8787';
const KEY = 'local-dev-key';

// Nạp dữ liệu lớn
const data = JSON.parse(fs.readFileSync('data/big.json', 'utf8'));
const imp = await fetch(BASE + '/__import', { method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': KEY }, body: JSON.stringify(data) });
await imp.json();

const post = (b) => fetch(BASE + '/', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(b) }).then(r => r.json());
const login = await post({ action: 'login', login: 'luat@example.com', password: 'matkhau1' });
const full = await post({ action: 'list', token: login.token });

function sizes(label, obj) {
  const text = JSON.stringify(obj);
  const gz = zlib.gzipSync(Buffer.from(text)).length;
  console.log(label.padEnd(38) + 'JSON=' + String(Buffer.byteLength(text)).padStart(8) + 'B  gzip=' + String(gz).padStart(7) + 'B');
  return gz;
}

const clone = (o) => JSON.parse(JSON.stringify(o));
sizes('baseline (đã strip rỗng + gzip tự động)', full);

// A) Ngày giờ ISO -> số epoch (theo tên khoá)
const DATE_KEY = /(date|At$|^created$)/i;
function isDateKey(k) { return DATE_KEY.test(k); }
function packDates(v) {
  if (Array.isArray(v)) return v.map(packDates);
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, val] of Object.entries(v)) {
      if (typeof val === 'string' && isDateKey(k)) {
        if (/^\d{4}-\d{2}-\d{2}T/.test(val)) { const ms = Date.parse(val); o[k] = isNaN(ms) ? val : ms; continue; }
        if (/^\d{4}-\d{2}-\d{2}$/.test(val)) { const days = Math.round(Date.parse(val + 'T00:00:00Z') / 86400000); o[k] = days; continue; }
      }
      o[k] = packDates(val);
    }
    return o;
  }
  return v;
}
sizes('A: ngày -> epoch/số ngày', packDates(clone(full)));

// B) Mã hoá enum theo tên trường (status/category/...)
const ENUM_FIELDS = ['status', 'category', 'kind', 'type', 'period', 'paymentMethod', 'member', 'requester', 'owner', 'createdBy', 'person', 'unit', 'place', 'mode', 'role'];
function packEnums(root) {
  const dicts = {};
  const collect = (v) => {
    if (Array.isArray(v)) v.forEach(collect);
    else if (v && typeof v === 'object') for (const [k, val] of Object.entries(v)) {
      if (ENUM_FIELDS.includes(k) && typeof val === 'string' && val) (dicts[k] ||= new Set()).add(val);
      collect(val);
    }
  };
  collect(root);
  const maps = {};
  for (const [k, set] of Object.entries(dicts)) { maps[k] = {}; [...set].forEach((s, i) => maps[k][s] = i); }
  const enc = (v) => {
    if (Array.isArray(v)) return v.map(enc);
    if (v && typeof v === 'object') {
      const o = {};
      for (const [k, val] of Object.entries(v)) o[k] = (maps[k] && typeof val === 'string' && val in maps[k]) ? maps[k][val] : enc(val);
      return o;
    }
    return v;
  };
  const out = enc(root);
  out.__dict = maps;
  return out;
}
sizes('B: enum -> số thứ tự (+dict)', packEnums(clone(full)));

// C) agreed object -> bitmask theo thứ tự members
function packAgreed(root) {
  const ids = (root.members || []).map(m => m.id);
  const enc = (v) => {
    if (Array.isArray(v)) return v.map(enc);
    if (v && typeof v === 'object') {
      const o = {};
      for (const [k, val] of Object.entries(v)) {
        if (k === 'agreed' && val && typeof val === 'object') {
          let mask = 0;
          ids.forEach((id, i) => { if (val[id] === true) mask |= (1 << i); else if (val[id] === false) mask |= (2 << i); });
          o[k] = mask;
        } else o[k] = enc(val);
      }
      return o;
    }
    return v;
  };
  return enc(root);
}
sizes('C: agreed -> bitmask', packAgreed(clone(full)));

// D) priceHistory [{date,price}] -> [[date,price]]
function packHistory(root) {
  const enc = (v) => {
    if (Array.isArray(v)) return v.map(enc);
    if (v && typeof v === 'object') {
      const o = {};
      for (const [k, val] of Object.entries(v)) {
        o[k] = (k === 'priceHistory' && Array.isArray(val)) ? val.map(p => [p.date, p.price]) : enc(val);
      }
      return o;
    }
    return v;
  };
  return enc(root);
}
sizes('D: priceHistory -> tuple', packHistory(clone(full)));

// E) Từ điển chuỗi lặp >=3 lần -> số thứ tự trong dict chung
function packDict(root) {
  const counts = new Map();
  const collect = (v) => {
    if (typeof v === 'string' && v.length >= 4) counts.set(v, (counts.get(v) || 0) + 1);
    else if (Array.isArray(v)) v.forEach(collect);
    else if (v && typeof v === 'object') Object.values(v).forEach(collect);
  };
  collect(root);
  const dict = [...counts.entries()].filter(([, c]) => c >= 3).sort((a, b) => b[0].length * b[1] - a[0].length * a[1]).map(([s]) => s);
  const index = new Map(dict.map((s, i) => [s, i]));
  const enc = (v) => {
    if (typeof v === 'string') return index.has(v) ? index.get(v) : v;
    if (Array.isArray(v)) return v.map(enc);
    if (v && typeof v === 'object') { const o = {}; for (const [k, val] of Object.entries(v)) o[k] = enc(val); return o; }
    return v;
  };
  const out = enc(root);
  out.__dict = dict;
  return out;
}
sizes('E: từ điển chuỗi lặp (+dict)', packDict(clone(full)));

// Tất cả gộp lại
sizes('TẤT CẢ A+B+C+D+E', packDict(packHistory(packAgreed(packEnums(packDates(clone(full)))))));
