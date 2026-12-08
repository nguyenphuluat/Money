// Tải toàn bộ dữ liệu về máy dưới dạng JSON.
// Dùng: node tools/backup.mjs https://<worker> <setup-key> [thu-muc]
import fs from 'node:fs';
import path from 'node:path';

const baseUrl = (process.argv[2] || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const setupKey = process.argv[3] || process.env.SETUP_KEY || '';
const dir = process.argv[4] || 'backups';

if (!setupKey) {
  console.error('Thiếu setup key.');
  process.exit(1);
}

const response = await fetch(baseUrl + '/__export', { headers: { 'x-setup-key': setupKey } });
if (!response.ok) {
  console.error('Lỗi tải dữ liệu: ' + response.status);
  process.exit(1);
}
const data = await response.json();
fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const file = path.join(dir, 'sochitieu-' + stamp + '.json');
fs.writeFileSync(file, JSON.stringify(data, null, 2));
console.log('Đã lưu ' + file);
for (const [name, rows] of Object.entries(data.tabs || {})) console.log('  ' + name + ': ' + rows.length);
