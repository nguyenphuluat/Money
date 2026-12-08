import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const data = JSON.parse(fs.readFileSync('data/huge.json', 'utf8'));
const expenses = data.tabs.expenses;
const N = expenses.length;
console.log('dữ liệu:', N, 'chi tiêu');

function median(arr) { const s = [...arr].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; }
function bench(label, fn, reps = 7) {
  const times = [];
  let last;
  for (let i = 0; i < reps; i++) {
    const t = process.hrtime.bigint();
    last = fn();
    times.push(Number(process.hrtime.bigint() - t) / 1e6);
  }
  console.log('  ' + label.padEnd(46) + median(times).toFixed(2).padStart(9) + ' ms');
  return last;
}

// ---------- Mô hình JSON: nạp cả tab, xử lý trong JS ----------
const tabJson = JSON.stringify(expenses);
console.log('\n[JSON] (nạp cả tab rồi xử lý trong JS)');
bench('parse toàn bộ tab (cold)', () => JSON.parse(tabJson));
const parsed = JSON.parse(tabJson);
bench('tìm theo id x20 (quét dần, id ở cuối bảng)', () => {
  let hit = 0;
  for (let k = 0; k < 20; k++) {
    const id = expenses[N - 1 - k].id;
    for (const r of parsed) if (r.id === id) { hit += r.amount; break; }
  }
  return hit;
});
bench('lọc pending + cộng tiền (5000 dòng)', () => parsed.filter(r => r.status === 'pending').reduce((s, r) => s + r.amount, 0));
bench('trang cuối: cắt 250 dòng sau khi parse hết', () => JSON.parse(tabJson).slice(N - 250));
bench('sửa 1 dòng + stringify lại cả tab (ghi)', () => {
  parsed[N - 1] = { ...parsed[N - 1], amount: 424242 };
  return JSON.stringify(parsed).length;
});
bench('đếm tổng số dòng', () => parsed.length);

// ---------- Mô hình SQL: bảng có cột kiểu + khóa chính ----------
console.log('\n[SQL] (node:sqlite, bảng expenses có cột riêng)');
const db = new DatabaseSync(':memory:');
db.exec('CREATE TABLE expenses (seq INTEGER PRIMARY KEY, id TEXT UNIQUE, title TEXT, amount REAL, category TEXT, status TEXT, requester TEXT, created TEXT, reason TEXT)');
db.exec('CREATE INDEX idx_exp_status_created ON expenses(status, created)');
{
  const ins = db.prepare('INSERT INTO expenses (id, title, amount, category, status, requester, created, reason) VALUES (?,?,?,?,?,?,?,?)');
  const t0 = process.hrtime.bigint();
  db.exec('BEGIN');
  for (const r of expenses) ins.run(r.id, r.title, r.amount, r.category, r.status, r.requester, r.created, r.reason);
  db.exec('COMMIT');
  console.log('  nạp 10.000 dòng vào SQL: ' + (Number(process.hrtime.bigint() - t0) / 1e6).toFixed(1) + ' ms (một lần)');
}
const byId = db.prepare('SELECT * FROM expenses WHERE id = ?');
const page = db.prepare('SELECT * FROM expenses ORDER BY seq LIMIT 250 OFFSET ?');
const cnt = db.prepare('SELECT COUNT(*) AS n FROM expenses');
const pend = db.prepare("SELECT COUNT(*) AS n, SUM(amount) AS s FROM expenses WHERE status = 'pending'");
const upd = db.prepare('UPDATE expenses SET amount = ? WHERE id = ?');
const lastId = expenses[N - 1].id;
bench('tìm theo id x20 (khóa chính)', () => {
  let hit = 0;
  for (let k = 0; k < 20; k++) hit += byId.get(expenses[N - 1 - k].id).amount;
  return hit;
});
bench('trang cuối: LIMIT 250 OFFSET 9750', () => page.all(N - 250));
bench('trang đầu: LIMIT 250 OFFSET 0', () => page.all(0));
bench('lọc pending + SUM(amount) (index)', () => pend.get());
bench('đếm tổng số dòng COUNT(*)', () => cnt.get().n);
bench('sửa 1 dòng UPDATE WHERE id', () => upd.run(424242, lastId).changes);
bench('index-only: SELECT amount WHERE id (trang cuối)', () => db.prepare('SELECT amount FROM expenses WHERE id = ?').get(lastId).amount);

// ---------- Quy mô 100k: chỉ lọc pending bằng index vs quét JS ----------
const big = [];
for (let i = 0; i < 100000; i++) big.push({ ...expenses[i % N], id: 'exp-big-' + i });
console.log('\n[Quy mô 100.000 dòng]');
const bigJson = JSON.stringify(big);
bench('JSON: parse 100k + lọc pending', () => JSON.parse(bigJson).filter(r => r.status === 'pending').length, 3);
db.exec('CREATE TABLE IF NOT EXISTS bigexp (seq INTEGER PRIMARY KEY, id TEXT UNIQUE, amount REAL, status TEXT, created TEXT)');
db.exec('DELETE FROM bigexp');
{
  const ins2 = db.prepare('INSERT INTO bigexp (id, amount, status, created) VALUES (?,?,?,?)');
  db.exec('BEGIN');
  for (const r of big) ins2.run(r.id, r.amount, r.status, r.created);
  db.exec('COMMIT');
  db.exec('CREATE INDEX idx_big_status ON bigexp(status, created)');
}
bench('SQL: lọc pending (index, đếm 100k bảng)', () => db.prepare("SELECT COUNT(*) AS n FROM bigexp WHERE status = 'pending'").get().n, 3);
