import fs from 'node:fs';
import XLSX from 'xlsx';

const source = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const workbook = XLSX.utils.book_new();
for (const [name, rows] of Object.entries(source.tabs)) {
  const headers = [];
  for (const row of rows) for (const key of Object.keys(row)) if (headers.indexOf(key) === -1) headers.push(key);
  const values = [headers];
  for (const row of rows) values.push(headers.map(function (key) { return row[key] === undefined ? '' : row[key]; }));
  const sheet = XLSX.utils.aoa_to_sheet(values);
  XLSX.utils.book_append_sheet(workbook, sheet, name);
}
XLSX.writeFile(workbook, process.argv[3]);
console.log('wrote ' + process.argv[3] + ' (' + workbook.SheetNames.length + ' sheets)');
