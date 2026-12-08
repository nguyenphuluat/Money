const B = 'http://127.0.0.1:8787';
const post = (b) => fetch(B + '/', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(b) }).then(r => r.json());
const admin = (p, payload) => fetch(B + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': 'local-dev-key' }, body: JSON.stringify(payload) }).then(r => r.json());
function seedWith(allowances) {
  return { members: [
    { id: 'luat', login: 'luat@example.com', name: 'Luật', role: 'Bố', password: 'matkhau1', order: 1 },
    { id: 'thuong', login: 'thuong@example.com', name: 'Thương', role: 'Mẹ', password: 'matkhau2', order: 2 }
  ], children: [{ id: 'child-1', name: 'Bé An', role: 'Con', email: '', username: 'bean', password: 'bematkhau', active: 'TRUE', parentId: 'luat', createdAt: '2026-01-01T00:00:00.000Z' }],
  incomes: [], expenses: [], assets: [], assetTrades: [], childRequests: [], contributions: [], appState: [], loans: [], loanPayments: [], loanInterests: [], budgets: [], creditCards: [], allowances };
}
function allow(id, expiresAt, amount) { return { id, childId: 'child-1', label: id, amount, used: 0, expiresAt, period: 'none', createdAt: '2026-12-01T00:00:00.000Z', createdBy: 'luat' }; }
const cases = [
  ['plain future', [allow('a1', '2026-12-31', 500000)]],
  ['ISO future', [allow('a1', '2026-12-31T00:00:00.000Z', 500000)]],
  ['plain past', [allow('a1', '2026-11-01', 500000)]],
  ['none', []]
];
for (const [label, allowances] of cases) {
  await admin('/__import', { tabs: seedWith(allowances) });
  const lc = await post({ action: 'login', login: 'bean', password: 'bematkhau' });
  const req = await post({ action: 'addChildRequest', token: lc.token, title: 'T', amount: 100000, category: 'food', reason: 'x' });
  console.log(label.padEnd(14) + ' -> request ok=' + req.ok + ' overLimit=' + (req.request ? req.request.overLimit : '?') + ' allocations=' + JSON.stringify(req.request ? req.request.allocations : null));
}
