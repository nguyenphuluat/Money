import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync(':memory:');
db.exec('CREATE TABLE e (seq INTEGER PRIMARY KEY, id TEXT UNIQUE, amount REAL, status TEXT)');
const ins = db.prepare('INSERT INTO e (id, amount, status) VALUES (?,?,?)');
db.exec('BEGIN');
for (let i = 0; i < 100000; i++) ins.run('exp-' + i, 100000 + i, i % 5 === 0 ? 'pending' : 'done');
db.exec('COMMIT');
function median(a) { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; }
function bench(label, fn, reps = 9) {
  const ts = [];
  for (let i = 0; i < reps; i++) { const t = process.hrtime.bigint(); fn(); ts.push(Number(process.hrtime.bigint() - t) / 1e6); }
  console.log('  ' + label.padEnd(44) + median(ts).toFixed(2).padStart(9) + ' ms');
}
const byOffset = db.prepare('SELECT * FROM e ORDER BY seq LIMIT 250 OFFSET 99750');
const byCursor = db.prepare('SELECT * FROM e WHERE seq > 99750 ORDER BY seq LIMIT 250');
const byOffset1 = db.prepare('SELECT * FROM e ORDER BY seq LIMIT 250 OFFSET 0');
const byCursor1 = db.prepare('SELECT * FROM e WHERE seq > 0 ORDER BY seq LIMIT 250');
console.log('bảng 100.000 dòng, trang 250:');
bench('OFFSET trang đầu (0)', () => byOffset1.all().length);
bench('CURSOR trang đầu (seq > 0)', () => byCursor1.all().length);
bench('OFFSET trang cuối (offset 99750)', () => byOffset.all().length);
bench('CURSOR chỗ cuối (seq > 99750)', () => byCursor.all().length);
bench('OFFSET giữa bảng (offset 50000)', () => db.prepare('SELECT * FROM e ORDER BY seq LIMIT 250 OFFSET 50000').all().length);
bench('CURSOR giữa bảng (seq > 50000)', () => db.prepare('SELECT * FROM e WHERE seq > 50000 ORDER BY seq LIMIT 250').all().length);
