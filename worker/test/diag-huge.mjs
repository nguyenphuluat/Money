// Đối chiếu summary theo từng tháng với manifest của gen-huge (chẩn đoán lệch ngày).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const B = process.env.API_URL || 'http://127.0.0.1:8787';
const here = path.dirname(fileURLToPath(import.meta.url));
const man = JSON.parse(fs.readFileSync(path.join(here, '..', 'data', 'huge-manifest.json'), 'utf8'));
const post = (b) => fetch(B + '/', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(b) }).then(r => r.json());
const lg = await post({ action: 'login', login: 'luat@example.com', password: 'matkhau1' });
const TK = lg.token;
function cumuAt(map, day) {
  let best = 0;
  for (const k of Object.keys(map).sort()) if (k <= day) best = map[k];
  return best;
}
const months = [...new Set([...Object.keys(man.monthSpend), ...Object.keys(man.monthIncome)])].sort();
months.push('2024-06'); // tháng trống mẫu
let bad = 0, checked = 0;
for (const m of months) {
  const r = await post({ action: 'summary', token: TK, month: m });
  const S = r.summary || r;
  const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7));
  const lastDay = m + '-' + String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, '0');
  const wantSpend = man.monthSpend[m] || 0;
  const wantIn = man.monthIncome[m] || 0;
  const wantEnd = cumuAt(man.incomeCumuByDay, lastDay) - cumuAt(man.deductedCumuByDay, lastDay);
  checked += 3;
  if (S.report.spend !== wantSpend) { bad++; console.log('SPEND lệch ' + m + ': server=' + S.report.spend + ' manifest=' + wantSpend + ' diff=' + (S.report.spend - wantSpend)); }
  if (S.report.realIn !== wantIn) { bad++; console.log('REALIN lệch ' + m + ': server=' + S.report.realIn + ' manifest=' + wantIn + ' diff=' + (S.report.realIn - wantIn)); }
  if (S.endBalance !== wantEnd) { bad++; console.log('ENDBAL lệch ' + m + ': server=' + S.endBalance + ' manifest=' + wantEnd + ' diff=' + (S.endBalance - wantEnd)); }
}
console.log('đã kiểm ' + checked + ' giá trị tháng, lệch ' + bad + ' mục. totalExpenses=' + man.totalExpenses);