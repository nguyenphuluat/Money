import fs from 'node:fs';
import XLSX from 'xlsx';
const src = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const DATE_KEYS = /^(date|startDate|priceDate|created|createdAt|approvedAt|purchasedAt|expiresAt|updatedAt)$/;
const wb = XLSX.utils.book_new();
for (const [name, rows] of Object.entries(src.tabs)) {
  const headers = [];
  for (const row of rows) for (const k of Object.keys(row)) if (!headers.includes(k)) headers.push(k);
  const vals = [headers];
  for (const row of rows) vals.push(headers.map(function (h) {
    let v = row[h] === undefined ? '' : row[h];
    if (typeof v === 'string' && DATE_KEYS.test(h)) {
      const d = new Date(v);
      if (!isNaN(d.getTime())) return d;
    }
    // cột JSON (priceHistory, agreed) giữ nguyên chuỗi để giống export thật
    return v;
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(vals), name);
}
XLSX.writeFile(wb, process.argv[3]);
console.log('wrote ' + process.argv[3]);
