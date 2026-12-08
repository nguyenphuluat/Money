import { execSync } from 'node:child_process';
import fs from 'node:fs';
fs.mkdirSync('data', { recursive: true });
execSync('node test/make-xlsx-dates.mjs test/fixtures/date-seed.json data/date-seed.xlsx', { stdio: 'ignore' });
execSync('node tools/import-xlsx.mjs data/date-seed.xlsx http://127.0.0.1:8787 local-dev-key', { stdio: 'ignore' });
// Tự nạp dữ liệu mẫu rồi kiểm tra

const B = 'http://127.0.0.1:8787';
const post = (b) => fetch(B + '/', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(b) }).then(r => r.json());
const admin = (p, payload) => fetch(B + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': 'local-dev-key' }, body: JSON.stringify(payload) }).then(r => r.json());
const exp = await admin('/__export', undefined);
const a = (exp.tabs.allowances || [])[0];
const inc = (exp.tabs.incomes || [])[0];
const asset = (exp.tabs.assets || [])[0];
const child = (exp.tabs.children || [])[0];
console.log('allowance.expiresAt =', JSON.stringify(a && a.expiresAt));
console.log('income.date =', JSON.stringify(inc && inc.date), '| createdAt =', JSON.stringify(inc && inc.createdAt));
console.log('asset.startDate =', JSON.stringify(asset && asset.startDate), '| priceDate =', JSON.stringify(asset && asset.priceDate));
console.log('child.createdAt =', JSON.stringify(child && child.createdAt));
const lc = await post({ action: 'login', login: 'bean', password: 'bematkhau' });
const req = await post({ action: 'addChildRequest', token: lc.token, title: 'T', amount: 100000, category: 'food', reason: 'x' });
console.log('xin 100k sau import xlsx:', req.ok ? 'overLimit=' + req.request.overLimit + ' allocations=' + JSON.stringify(req.request.allocations) : req.error);
