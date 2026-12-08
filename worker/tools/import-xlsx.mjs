// Nạp dữ liệu từ file Excel (.xlsx) xuống Worker.
// Dùng: node tools/import-xlsx.mjs duong-dan.xlsx https://<worker> <setup-key>
import fs from 'node:fs';
import path from 'node:path';
import XLSX from 'xlsx';

const file = process.argv[2];
const baseUrl = (process.argv[3] || 'http://127.0.0.1:8787').replace(/\/+$/, '');
const setupKey = process.argv[4] || process.env.SETUP_KEY || '';

if (!file || !fs.existsSync(file)) {
  console.error('Thiếu file xlsx. Dùng: node tools/import-xlsx.mjs <file.xlsx> [url] [setup-key]');
  process.exit(1);
}
if (!setupKey) {
  console.error('Thiếu setup key.');
  process.exit(1);
}

// Cột ngày (chỉ ngày) phải lưu 'yyyy-MM-dd'; cột thời điểm giữ ISO đầy đủ.
// Excel/Google Sheets trả ô ngày thành Date — nếu đưa nguyên ISO datetime vào
// cột ngày, logic hạn mức định kỳ sẽ hiểu sai (đã từng gây lỗi).
const DAY_KEYS = ['date', 'dueDate', 'startDate', 'priceDate', 'expiresAt'];
const DAY_MS = 7 * 3600 * 1000; // Asia/Bangkok (UTC+7)

function isDayKey(key) { return DAY_KEYS.indexOf(key) !== -1; }

function bangkokDay(value) {
  const shifted = new Date(value.getTime() + DAY_MS);
  if (isNaN(shifted.getTime())) return '';
  const p2 = function (n) { return String(n).padStart(2, '0'); };
  return shifted.getUTCFullYear() + '-' + p2(shifted.getUTCMonth() + 1) + '-' + p2(shifted.getUTCDate());
}

function normaliseDate(key, value) {
  if (value instanceof Date) {
    if (isNaN(value.getTime())) return '';
    return isDayKey(key) ? bangkokDay(value) : value.toISOString();
  }
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    if (!isDayKey(key)) return value;
    const parsed = new Date(value);
    return isNaN(parsed.getTime()) ? value.slice(0, 10) : bangkokDay(parsed);
  }
  return value;
}

const workbook = XLSX.readFile(file, { cellDates: true });
const tabs = {};
const warnings = [];

for (const name of workbook.SheetNames) {
  const raw = XLSX.utils.sheet_to_json(workbook.Sheets[name], { defval: '', raw: true });
  tabs[name] = raw.map(function (source) {
    const row = {};
    for (const key of Object.keys(source)) {
      const cleanKey = String(key).trim();
      if (!cleanKey || cleanKey.indexOf('__EMPTY') === 0) continue;
      row[cleanKey] = normaliseDate(cleanKey, source[key]);
    }
    return row;
  }).filter(function (row) { return Object.keys(row).length > 0; });
  console.log(name + ': ' + tabs[name].length + ' dòng');
}

const tabsResponse = await fetch(baseUrl + '/__tabs', { headers: { 'x-setup-key': setupKey } });
if (!tabsResponse.ok) {
  console.error('Không đọc được danh sách tab (' + tabsResponse.status + ').');
  process.exit(1);
}
const allowed = (await tabsResponse.json()).tabs || [];
for (const name of Object.keys(tabs)) {
  if (allowed.indexOf(name) === -1) warnings.push('bỏ qua sheet lạ: ' + name);
}
for (const name of allowed) {
  if (!tabs[name]) warnings.push('sheet trống/không có: ' + name);
}

const response = await fetch(baseUrl + '/__import', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-setup-key': setupKey },
  body: JSON.stringify({ tabs: tabs })
});
const result = await response.json();
console.log(JSON.stringify(result, null, 2));
if (warnings.length) console.log('\nLưu ý:\n- ' + warnings.join('\n- '));
process.exit(result.ok ? 0 : 1);
