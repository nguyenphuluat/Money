// Đo thời gian các đường nóng của backend (median 3 lần) + EXPLAIN các truy vấn chính.
const BASE = process.env.API_URL || 'http://127.0.0.1:8787';
const KEY = process.env.SETUP_KEY || 'local-dev-key';
async function timed(label, body) {
  const ts = [];
  let last = null, bytes = 0;
  for (let i = 0; i < 3; i++) {
    const t0 = Date.now();
    const r = await fetch(BASE + '/', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(body) });
    const buf = await r.arrayBuffer();
    bytes = buf.byteLength;
    last = JSON.parse(new TextDecoder().decode(buf));
    ts.push(Date.now() - t0);
  }
  ts.sort(function (a, b) { return a - b; });
  console.log(label.padEnd(28), 'median=' + ts[1] + 'ms', 'all=[' + ts.join(',') + ']', 'bytes=' + bytes, 'ok=' + (last.ok === true), 'total=' + (last.total !== undefined ? last.total : '-'), last.error || '');
  return last;
}
async function explain(label, sql, params) {
  const r = await fetch(BASE + '/__explain', { method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': KEY }, body: JSON.stringify({ sql, params: params || [] }) });
  const j = await r.json();
  console.log('\n### ' + label + '  ms=' + j.ms + ' rows=' + j.rows + (j.error ? ' ERR=' + j.error : ''));
  (j.plan || []).forEach(function (p) { console.log('   ' + p); });
}
const lg = await timed('login', { action: 'login', login: 'luat@example.com', password: 'matkhau1' });
const TK = lg.token;
await timed('queryList todo', { action: 'queryList', token: TK, tab: 'expenses', filters: { todo: true } });
await timed('queryList q=sua bot', { action: 'queryList', token: TK, tab: 'expenses', filters: { q: 'sua bot' } });
const pg = await timed('queryList purchased p1', { action: 'queryList', token: TK, tab: 'expenses', filters: { statusTab: 'purchased' } });
if (pg && pg.nextCursor) await timed('queryList purchased p2', { action: 'queryList', token: TK, tab: 'expenses', filters: { statusTab: 'purchased' }, after: pg.nextCursor });
await timed('summary 2026-12', { action: 'summary', token: TK, month: '2026-12' });
await timed('summary 2025-06', { action: 'summary', token: TK, month: '2025-06' });
const st = await fetch(BASE + '/__stats', { headers: { 'x-setup-key': KEY } }).then(r => r.json());
console.log('\nstats:', JSON.stringify(st.stats), 'fts=', st.fts);
const SO = "(CASE status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 WHEN 'purchased' THEN 2 WHEN 'rejected' THEN 3 ELSE 4 END)";
await explain('page purchased idx_exp_todo', "SELECT * FROM expenses INDEXED BY idx_exp_todo WHERE status = 'purchased' ORDER BY created DESC, seq DESC LIMIT 250");
await explain('month grouped HINT', "SELECT COALESCE(NULLIF(e.category,''),'other') AS cat, COALESCE(SUM(e.amount),0) AS total, COALESCE(SUM(CASE WHEN r.status = 'refunded' THEN e.amount ELSE 0 END),0) AS refAmt, COUNT(*) AS n FROM expenses e INDEXED BY idx_exp_month_cat LEFT JOIN childRequests r ON r.id = e.childRequestId WHERE e.status = 'purchased' AND substr(e.purchasedAt,1,7) = '2026-12' GROUP BY cat");
await explain('q MATCH sua bot', 'SELECT e.* FROM expenses e JOIN exp_fts fts ON fts.rowid = e.seq WHERE fts.txt MATCH ? ORDER BY ' + SO + ' ASC, created DESC, seq DESC LIMIT 250', ['"sua bot"']);
await explain('totalOut all', "SELECT COALESCE(SUM(amount),0) AS s FROM expenses WHERE status = 'purchased' AND NOT (paymentMethod = 'credit' AND (cardPaidAt IS NULL OR cardPaidAt = ''))");