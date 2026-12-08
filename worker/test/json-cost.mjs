import fs from 'node:fs';
const d = JSON.parse(fs.readFileSync(process.argv[2] || 'data/big.json', 'utf8'));
const small = { expenses: d.tabs.expenses.slice(0, 34), assets: d.tabs.assets.slice(0, 45), incomes: d.tabs.incomes.slice(0, 12) };
const cases = [['dữ liệu thật (~34 chi, 45 tài sản, 12 thu)', small], ['10.000 khoản (giả lập)', d.tabs]];
for (const [name, obj] of cases) {
  const text = JSON.stringify(obj);
  let best = Infinity;
  for (let i = 0; i < 9; i++) { const t = process.hrtime.bigint(); JSON.stringify(obj); const ms = Number(process.hrtime.bigint() - t) / 1e6; if (ms < best) best = ms; }
  const buf = Buffer.from(text);
  let pb = Infinity;
  for (let i = 0; i < 9; i++) { const t = process.hrtime.bigint(); JSON.parse(buf); const ms = Number(process.hrtime.bigint() - t) / 1e6; if (ms < pb) pb = ms; }
  console.log(name + ': ' + (Buffer.byteLength(text) / 1024).toFixed(0) + ' KB | stringify ' + best.toFixed(2) + ' ms | parse ' + pb.toFixed(2) + ' ms');
}
