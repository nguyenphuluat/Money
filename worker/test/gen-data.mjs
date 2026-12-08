// Sinh dữ liệu lớn để đo hiệu năng (không phải dữ liệu thật).
function iso(daysAgo, hour) {
  const d = new Date(Date.UTC(2026, 11, 8, hour || 3, 0, 0) - daysAgo * 86400000);
  return d.toISOString();
}
function day(daysAgo) { return iso(daysAgo).slice(0, 10); }

const N_EXP = Number(process.argv[2] || 800);
const N_INC = Math.round(N_EXP / 4);
const N_ASSET = Number(process.argv[4] || 60);
const N_TRADES = Number(process.argv[5] || 400);
const SCALE = Number(process.argv[6] || 1); // nhân các tab cố định (khoản vay, hạn mức, yêu cầu con...)

const members = [
  { id: 'luat', login: 'luat@example.com', name: 'Luật', role: 'Bố', password: 'matkhau1', order: 1 },
  { id: 'thuong', login: 'thuong@example.com', name: 'Thương', role: 'Mẹ', password: 'matkhau2', order: 2 }
];
const cats = ['food', 'transport', 'shopping', 'health', 'education', 'home', 'utilities', 'other'];
const expenses = [];
for (let i = 0; i < N_EXP; i++) {
  const days = i % 720;
  const status = i % 5 === 0 ? 'pending' : (i % 7 === 0 ? 'approved' : 'purchased');
  expenses.push({
    id: 'exp-' + String(i).padStart(6, '0'),
    title: 'Khoản chi số ' + i,
    amount: 20000 + (i * 137) % 900000,
    category: cats[i % cats.length],
    reason: 'Chi tiêu thường ngày, ghi chú số ' + i,
    requester: i % 2 ? 'luat' : 'thuong',
    created: iso(days, 2 + (i % 12)),
    status: status,
    agreed: JSON.stringify({ luat: true, thuong: true }),
    approvedAt: status === 'pending' ? '' : iso(days, 4),
    purchasedAt: status === 'purchased' ? iso(days, 6) : '',
    urgent: 'FALSE', paymentMethod: 'cash'
  });
}
const incomes = [];
for (let i = 0; i < N_INC; i++) {
  incomes.push({
    id: 'inc-' + String(i).padStart(5, '0'),
    amount: 10000000 + (i % 8) * 2500000,
    date: day(i % 720),
    member: i % 2 ? 'luat' : 'thuong',
    note: 'Thu nhập tháng ' + i,
    createdBy: i % 2 ? 'luat' : 'thuong',
    createdAt: iso(i % 720, 1),
    category: i % 3 ? 'salary' : 'bonus'
  });
}
const assets = [];
for (let i = 0; i < N_ASSET; i++) {
  const history = [];
  for (let h = 0; h < 40; h++) history.push({ date: day(h * 7), price: 50000000 + i * 1000000 + h * 50000 });
  assets.push({
    id: 'asset-' + String(i).padStart(4, '0'),
    name: 'Tài sản ' + i,
    type: i % 3 === 0 ? 'saving' : (i % 3 === 1 ? 'gold' : 'stock'),
    symbol: i % 3 === 2 ? 'STK' + i : '',
    owner: i % 2 ? 'luat' : 'thuong',
    unit: i % 3 === 0 ? 'sổ' : (i % 3 === 1 ? 'lượng' : 'cổ phiếu'),
    place: i % 4 === 0 ? 'Ngân hàng ABC' : '',
    note: 'Ghi chú tài sản ' + i,
    quantity: i % 3 === 0 ? 1 : 10 + i,
    cost: 50000000 + i * 1000000,
    price: 50000000 + i * 1000000,
    priceDate: day(i % 30),
    status: 'holding',
    realized: i % 5 === 0 ? 1200000 : 0,
    priceHistory: history,
    createdAt: iso(400 + i, 1),
    createdBy: i % 2 ? 'luat' : 'thuong',
    termMonths: i % 3 === 0 ? 12 : 0,
    startDate: i % 3 === 0 ? day(200 + i) : '',
    interestRate: i % 3 === 0 ? 5.5 : 0
  });
}
const trades = [];
for (let i = 0; i < N_TRADES; i++) {
  trades.push({
    id: 'trade-' + String(i).padStart(5, '0'),
    assetId: assets[i % N_ASSET].id,
    kind: ['buy', 'sell', 'withdraw', 'settle'][i % 4],
    quantity: 1,
    price: 50000000,
    fee: 0,
    date: day(i % 400),
    source: 'fund',
    person: i % 2 ? 'luat' : 'thuong',
    note: 'Giao dịch ' + i,
    status: i % 6 === 0 ? 'pending' : 'done',
    agreed: JSON.stringify({ luat: true, thuong: true }),
    createdBy: i % 2 ? 'luat' : 'thuong',
    createdAt: iso(i % 400, 1),
    cashId: ''
  });
}
const loans = [];
for (let i = 0; i < 20; i++) {
  loans.push({ id: 'loan-' + String(i).padStart(4, '0'), type: i % 2 ? 'lend' : 'borrow', person: 'Người ' + i, amount: 5000000 + i * 1000000, date: day(i * 10), dueDate: day(Math.max(0, i * 10 - 30)), note: 'Khoản vay ' + i, createdBy: i % 2 ? 'luat' : 'thuong', createdAt: iso(i * 10, 1) });
}
const loanPayments = [];
for (let i = 0; i < 60 * SCALE; i++) loanPayments.push({ id: 'pay-' + String(i).padStart(4, '0'), loanId: loans[i % loans.length].id, amount: 500000, date: day(i), note: 'Trả ' + i, createdBy: 'luat', createdAt: iso(i, 1) });
const loanInterests = [];
for (let i = 0; i < 20 * SCALE; i++) loanInterests.push({ id: 'int-' + String(i).padStart(4, '0'), loanId: loans[i % loans.length].id, amount: 300000, date: day(i), note: 'Lãi ' + i, mode: 'pay', createdBy: 'luat', createdAt: iso(i, 1) });

const children = [{ id: 'child-1', name: 'Bé An', role: 'Con', email: '', username: 'bean', password: 'x', active: 'TRUE', parentId: 'luat', createdAt: iso(300, 1) }];
const allowances = [];
for (let i = 0; i < 60 * SCALE; i++) allowances.push({ id: 'allow-' + String(i).padStart(4, '0'), childId: 'child-1', label: 'Tháng ' + i, amount: 500000, used: i % 7 === 0 ? 200000 : 0, expiresAt: day(-30 + i * 30), period: 'monthly', seriesId: 's1', createdAt: iso(400 - i * 5, 1), createdBy: 'luat' });
const childRequests = [];
for (let i = 0; i < 200 * SCALE; i++) childRequests.push({ id: 'creq-' + String(i).padStart(4, '0'), childId: 'child-1', title: 'Xin tiền ' + i, amount: 50000 + i * 1000, category: 'food', reason: 'Mua đồ ' + i, date: day(i), status: i % 4 ? 'purchased' : 'pending', agreed: JSON.stringify({ luat: true, thuong: true }), createdBy: 'child-1', createdAt: iso(i, 1) });
const contributions = [];
for (let i = 0; i < 40 * SCALE; i++) contributions.push({ id: 'contrib-' + String(i).padStart(4, '0'), childId: 'child-1', amount: 100000, date: day(i), note: 'Góp ' + i, status: 'received', agreed: JSON.stringify({ luat: true, thuong: true }), createdAt: iso(i, 1), receivedAt: iso(i, 2) });

const budgets = cats.map((c, i) => ({ category: c, amount: 1000000 + i * 500000, updatedAt: iso(10, 1), updatedBy: 'luat' }));
const creditCards = [
  { id: 'card-1', bank: 'HSBC', name: 'Visa', last4: '5544', owner: 'luat', statementDay: 20, dueDay: 5, note: '', active: 'TRUE', createdAt: iso(200, 1), createdBy: 'luat' },
  { id: 'card-2', bank: 'VCB', name: 'Mastercard', last4: '1234', owner: 'thuong', statementDay: 25, dueDay: 10, note: 'Phụ', active: 'TRUE', createdAt: iso(180, 1), createdBy: 'thuong' }
];

const data = {
  tabs: {
    members, incomes, expenses, assets, assetTrades: trades, children, allowances, childRequests,
    contributions, appState: [], loans, loanPayments, loanInterests, budgets, creditCards
  }
};
console.log(JSON.stringify({ rows: Object.fromEntries(Object.entries(data.tabs).map(([k, v]) => [k, v.length])) }));
await import('node:fs').then(fs => fs.writeFileSync(process.argv[3] || 'data/big.json', JSON.stringify(data)));
