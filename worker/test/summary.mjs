const B = 'http://127.0.0.1:8787';
const KEY = 'local-dev-key';
const post = (b) => fetch(B + '/', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(b) }).then(r => r.json());
const admin = (p, payload) => fetch(B + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': KEY }, body: JSON.stringify(payload) }).then(r => r.json());
const out = [];
const ok = (label, cond, extra) => out.push((cond ? 'PASS  ' : 'FAIL  ') + label + (extra !== undefined ? '  [' + extra + ']' : ''));

const pad = (n) => String(n).padStart(2, '0');
const bkkNow = new Date(Date.now() + 7 * 3600 * 1000);
const CM = bkkNow.getUTCFullYear() + '-' + pad(bkkNow.getUTCMonth() + 1);
const D = (day) => CM + '-' + pad(day);
const ISO = (day) => D(day) + 'T01:00:00.000Z';

const seed = {
  members: [
    { id: 'luat', login: 'luat@example.com', name: 'Luật', role: 'Bố', password: 'matkhau1', order: 1 },
    { id: 'thuong', login: 'thuong@example.com', name: 'Thương', role: 'Mẹ', password: 'matkhau2', order: 2 }
  ],
  children: [{ id: 'child-1', name: 'Bé An', role: 'Con', email: '', username: 'bean', password: 'bematkhau', active: 'TRUE', parentId: 'luat', createdAt: '2026-01-01T00:00:00.000Z' }],
  allowances: [
    { id: 'a1', childId: 'child-1', label: 'Đang hiệu lực', amount: 500000, used: 0, expiresAt: '2027-12-31', period: 'none', createdAt: ISO(1), createdBy: 'luat' },
    { id: 'a2', childId: 'child-1', label: 'Hết hạn', amount: 300000, used: 50000, expiresAt: '2026-01-01', period: 'none', createdAt: '2026-01-01T00:00:00.000Z', createdBy: 'luat' }
  ],
  contributions: [
    { id: 'ct1', childId: 'child-1', amount: 200000, date: D(3), note: 'nhận', status: 'received', agreed: { luat: true, thuong: true }, createdAt: ISO(3) },
    { id: 'ct2', childId: 'child-1', amount: 100000, date: D(4), note: 'chờ', status: 'pending', agreed: { luat: true }, createdAt: ISO(4) }
  ],
  childRequests: [
    { id: 'cr1', childId: 'child-1', title: 'Đồ chơi', amount: 100000, category: 'shopping', reason: '', date: D(4), status: 'pending', agreed: { luat: true }, allocations: [{ allowanceId: 'a1', amount: 100000 }], deductions: [], createdBy: 'child-1', createdAt: ISO(4) },
    { id: 'cr2', childId: 'child-1', title: 'Đã hoàn', amount: 100000, category: 'food', reason: '', date: D(2), status: 'refunded', agreed: { luat: true, thuong: true }, allocations: [{ allowanceId: 'a1', amount: 100000 }], deductions: [{ allowanceId: 'a1', amount: 100000 }], createdBy: 'child-1', createdAt: ISO(2) }
  ],
  incomes: [
    { id: 'inc-salary', amount: 30000000, date: D(5), member: 'luat', note: 'Lương', createdBy: 'luat', createdAt: ISO(5), category: 'salary' },
    { id: 'inc-bonus', amount: 5000000, date: D(5), member: 'thuong', note: 'Thưởng', createdBy: 'thuong', createdAt: ISO(5), category: 'bonus' },
    { id: 'inc-interest', amount: 100000, date: D(6), member: 'luat', note: 'Lãi cho vay', createdBy: 'luat', createdAt: ISO(6), category: 'loan_interest' },
    { id: 'inc-borrow', amount: 2000000, date: D(6), member: 'luat', note: 'Đi vay', createdBy: 'luat', createdAt: ISO(6), category: 'borrow', loanId: 'loan2' },
    { id: 'inc-refund', amount: 50000, date: D(7), member: 'thuong', note: 'Hoàn', createdBy: 'thuong', createdAt: ISO(7), category: 'child_refund' },
    { id: 'inc-past', amount: 10000000, date: '2025-01-05', member: 'luat', note: 'Lương cũ', createdBy: 'luat', createdAt: '2025-01-05T01:00:00.000Z', category: 'salary' }
  ],
  expenses: [
    { id: 'exp-food', title: 'Ăn', amount: 1000000, category: 'food', reason: '', requester: 'luat', created: ISO(6), status: 'purchased', paymentMethod: 'cash', purchasedAt: ISO(6) },
    { id: 'exp-trans-unpaid', title: 'Xe', amount: 500000, category: 'transport', reason: '', requester: 'luat', created: ISO(6), status: 'purchased', paymentMethod: 'credit', cardId: 'card-1', purchasedAt: ISO(6) },
    { id: 'exp-trans-paid', title: 'Xe đã trả', amount: 300000, category: 'transport', reason: '', requester: 'luat', created: ISO(6), status: 'purchased', paymentMethod: 'credit', cardId: 'card-1', cardPaidAt: D(7), purchasedAt: ISO(6) },
    { id: 'exp-lend', title: 'Cho vay', amount: 2000000, category: 'lend', reason: '', requester: 'luat', created: ISO(6), status: 'purchased', paymentMethod: 'cash', purchasedAt: ISO(6), loanId: 'loan1' },
    { id: 'exp-child-refunded', title: 'Chi cho con', amount: 100000, category: 'child_spend', reason: '', requester: 'luat', created: ISO(2), status: 'purchased', paymentMethod: 'cash', purchasedAt: ISO(2), childRequestId: 'cr2' },
    { id: 'exp-pending', title: 'Chờ duyệt', amount: 700000, category: 'food', reason: '', requester: 'thuong', created: ISO(6), status: 'pending', agreed: { thuong: true } },
    { id: 'exp-approved', title: 'Đã duyệt', amount: 400000, category: 'food', reason: '', requester: 'luat', created: ISO(6), status: 'approved', agreed: { luat: true, thuong: true } },
    { id: 'exp-urgent-ack', title: 'Gấp', amount: 60000, category: 'food', reason: '', requester: 'thuong', created: ISO(6), status: 'purchased', paymentMethod: 'cash', purchasedAt: ISO(6), urgent: true, urgentBy: 'thuong', urgentAt: ISO(6) },
    { id: 'exp-urgent-disputed', title: 'Tranh cãi', amount: 70000, category: 'food', reason: '', requester: 'luat', created: ISO(6), status: 'purchased', paymentMethod: 'cash', purchasedAt: ISO(6), urgent: true, urgentBy: 'luat', urgentAt: ISO(6), urgentAck: 'no' }
  ],
  loans: [
    { id: 'loan1', type: 'lend', person: 'A', amount: 5000000, date: D(1), dueDate: '2027-06-01', note: '', createdBy: 'luat', createdAt: ISO(1) },
    { id: 'loan2', type: 'borrow', person: 'B', amount: 4000000, date: D(1), dueDate: '2026-12-01', note: '', createdBy: 'luat', createdAt: ISO(1) },
    { id: 'loan3', type: 'lend', person: 'C', amount: 1000000, date: D(1), dueDate: '', note: '', createdBy: 'luat', createdAt: ISO(1) }
  ],
  loanPayments: [
    { id: 'pay1', loanId: 'loan1', amount: 2000000, date: D(3), note: '', createdBy: 'luat', createdAt: ISO(3) },
    { id: 'pay2', loanId: 'loan2', amount: 1200000, date: D(3), note: '', createdBy: 'luat', createdAt: ISO(3) },
    { id: 'pay3', loanId: 'loan3', amount: 1000000, date: D(3), note: '', createdBy: 'luat', createdAt: ISO(3) }
  ],
  loanInterests: [
    { id: 'int1', loanId: 'loan2', amount: 200000, date: D(2), note: '', mode: 'capitalize', createdBy: 'luat', createdAt: ISO(2) },
    { id: 'int2', loanId: 'loan2', amount: 50000, date: D(2), note: '', mode: 'pay', createdBy: 'luat', createdAt: ISO(2) }
  ],
  assets: [
    { id: 'asset-gold', name: 'Vàng', type: 'gold', owner: 'luat', unit: 'lượng', symbol: '', place: '', note: '', quantity: 2, cost: 180000000, price: 90000000, priceDate: D(1), status: 'holding', realized: 5000000, priceHistory: [{ date: D(1), price: 90000000 }], createdAt: ISO(1), createdBy: 'luat', termMonths: 0, startDate: '', interestRate: 0 },
    { id: 'asset-saving', name: 'Sổ tiết kiệm', type: 'saving', owner: 'thuong', unit: 'sổ', symbol: '', place: '', note: '', quantity: 1, cost: 50000000, price: 50000000, priceDate: D(1), status: 'holding', realized: 0, priceHistory: [], createdAt: ISO(1), createdBy: 'thuong', termMonths: 12, startDate: '2026-01-08', interestRate: 5 }
  ],
  assetTrades: [
    { id: 'trade-buy', assetId: 'asset-gold', kind: 'buy', quantity: 1, price: 10000000, fee: 100000, date: D(3), source: 'fund', person: 'luat', note: 'mua', status: 'done', agreed: { luat: true, thuong: true }, createdBy: 'luat', createdAt: ISO(3) },
    { id: 'trade-sell', assetId: 'asset-gold', kind: 'sell', quantity: 1, price: 12000000, fee: 200000, date: D(4), source: 'fund', person: 'thuong', note: 'bán', status: 'done', agreed: { luat: true, thuong: true }, createdBy: 'luat', createdAt: ISO(4) }
  ],
  creditCards: [{ id: 'card-1', bank: 'HSBC', name: 'Visa', last4: '5544', owner: 'luat', statementDay: 20, dueDay: 5, note: '', active: 'TRUE', createdAt: ISO(1), createdBy: 'luat' }],
  budgets: [{ category: 'food', amount: 3000000, updatedAt: ISO(1), updatedBy: 'luat' }],
  appState: []
};
console.log('import:', (await admin('/__import', { tabs: seed })).ok);
const ll = (await post({ action: 'login', login: 'luat@example.com', password: 'matkhau1' })).token;
const s = await post({ action: 'summary', token: ll });
const b = s.balance || {};
ok('balance.totalIn', b.totalIn === 47150000, b.totalIn);
ok('balance.balance (gồm cả thu nhập quá khứ như client)', b.balance === 43620000, b.balance);
ok('balance.pending/approved', b.pending === 700000 && b.approved === 400000, b.pending + '/' + b.approved);
ok('balance tháng này (thực/khác/chi/nợ)', b.monthIn === 35100000 && b.monthOtherIn === 2050000 && b.monthOut === 1930000 && b.monthDebt === 2000000, [b.monthIn, b.monthOtherIn, b.monthOut, b.monthDebt].join('/'));
ok('balance đếm tháng', b.monthInCount === 3 && b.monthOutCount === 5 && b.monthDebtCount === 1, [b.monthInCount, b.monthOutCount, b.monthDebtCount].join('/'));
ok('credit chưa trả', b.creditUnpaid === 500000 && b.creditUnpaidCount === 1, b.creditUnpaid);
ok('urgent cần xác nhận / tranh cãi (luat)', b.urgentNeedAck === 1 && b.urgentDisputed === 1, b.urgentNeedAck + '/' + b.urgentDisputed);
ok('report tháng này', s.report && s.report.realIn === 35100000 && s.report.spend === 1930000 && s.report.debt === 2000000, s.report && [s.report.realIn, s.report.spend, s.report.debt].join('/'));
ok('report incomeBy/spendBy', s.report && s.report.incomeBy.salary === 30000000 && s.report.spendBy.food === 1130000 && s.report.spendBy.transport === 800000 && s.report.spendBy.child_spend === undefined, JSON.stringify(s.report && s.report.spendBy));
ok('report flows', s.report && s.report.flows.borrow === 2000000 && s.report.flows.lend === 2000000 && s.report.flows.refund === 50000 && s.report.flows.interestIn === 100000, JSON.stringify(s.report && s.report.flows));
ok('budgetsSpend = spendBy', s.budgetsSpend && s.budgetsSpend.food === 1130000, JSON.stringify(s.budgetsSpend));
const ch = (s.children || {})['child-1'] || {};
ok('child: tổng/hạn mức còn', ch.total === 500000 && ch.available === 400000 && ch.reserved === 100000, JSON.stringify(ch));
ok('child: đã dùng/hết hạn/góp', ch.used === 50000 && ch.activeUsed === 0 && ch.expired === 250000 && ch.contributed === 200000, JSON.stringify(ch));
ok('loans totals', s.loans && s.loans.count === 3 && s.loans.receivable === 3000000 && s.loans.payable === 3000000 && s.loans.overdue === 1 && s.loans.closed === 1, JSON.stringify(s.loans));
ok('assets totals', s.assets && s.assets.totalValue === 230000000 && s.assets.totalCost === 230000000 && s.assets.realized === 5000000 && s.assets.count === 2, JSON.stringify(s.assets));
ok('assets mua/bán trong tháng', s.assets && s.assets.boughtMonth === 10100000 && s.assets.soldMonth === 11800000, s.assets && (s.assets.boughtMonth + '/' + s.assets.soldMonth));
ok('thẻ chưa trả theo thẻ', s.cards && s.cards['card-1'] === 500000, JSON.stringify(s.cards));
{
  const cycCard = (s.cardCycles || {})['card-1'] || [];
  const cycKey = CM + '-20';
  const todayStr = bkkNow.getUTCFullYear() + '-' + pad(bkkNow.getUTCMonth() + 1) + '-' + pad(bkkNow.getUTCDate());
  const cycFuture = cycKey > todayStr;
  const cycMain = cycCard.filter(function (c) { return c.key === cycKey; })[0] || {};
  const parts = CM.split('-');
  const prev = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 2, 20));
  const prevYmd = prev.getUTCFullYear() + '-' + pad(prev.getUTCMonth() + 1) + '-20';
  ok('thẻ: kỳ sao kê theo statementDay + đã trả + tách pending', cycCard.length === 1 && cycMain.start === prevYmd && cycMain.end === D(19) && cycMain.unpaid === (cycFuture ? 0 : 500000) && cycMain.unpaidCount === (cycFuture ? 0 : 1) && cycMain.pending === (cycFuture ? 500000 : 0) && cycMain.pendingCount === (cycFuture ? 1 : 0) && cycMain.paid === 300000 && cycMain.paidCount === 1 && cycMain.paidAt === D(7), JSON.stringify(cycCard));
  ok('thẻ: cardsBilled/cardsPending khớp unpaid/pending', s.cardsBilled && s.cardsBilled['card-1'] === (cycFuture ? 0 : 500000) && s.cardsPending && s.cardsPending['card-1'] === (cycFuture ? 500000 : 0), JSON.stringify({ billed: s.cardsBilled, pending: s.cardsPending }));
}
ok('counts todo/loansDue/childPending', s.counts && s.counts.todo === 3 && s.counts.loansDue === 1 && s.counts.childPending === 1, JSON.stringify(s.counts));
ok('perPerson', s.perPerson && s.perPerson.luat && s.perPerson.luat.income === 30100000 && s.perPerson.luat.spent === 1870000 && s.perPerson.thuong.income === 5000000 && s.perPerson.thuong.spent === 60000, JSON.stringify(s.perPerson));
ok('trend 6 tháng, tháng hiện tại đúng', Array.isArray(s.trend) && s.trend.length === 6 && s.trend[5].key === CM && s.trend[5].income === 35100000 && s.trend[5].spend === 1930000, JSON.stringify(s.trend && s.trend[5]));
const past = await post({ action: 'summary', token: ll, month: '2025-01' });
ok('report tháng 2025-01', past.report && past.report.realIn === 10000000 && past.report.spend === 0, past.report && past.report.realIn);
// con: chỉ thấy số liệu của mình
const lc = (await post({ action: 'login', login: 'bean', password: 'bematkhau' })).token;
const cs = await post({ action: 'summary', token: lc });
ok('con: summary chỉ chứa hạn mức của mình', cs.ok === true && cs.children && cs.children['child-1'] && cs.balance === null, JSON.stringify(Object.keys(cs)));
// đối chiếu với dữ liệu lớn page.json (quy tắc đơn giản: mọi chi đều là spend, cash)
const pageData = JSON.parse(await import('node:fs').then(fs => fs.readFileSync('data/page.json', 'utf8')));
await admin('/__import', { tabs: pageData.tabs });
const l2 = (await post({ action: 'login', login: 'luat@example.com', password: 'matkhau1' })).token;
const gs = await post({ action: 'summary', token: l2 });
const exp = await admin('/__export', undefined);
const expIn = exp.tabs.incomes.reduce((sum, i) => sum + Number(i.amount || 0), 0);
const expPending = exp.tabs.expenses.filter(e => e.status === 'pending').reduce((sum, e) => sum + Number(e.amount || 0), 0);
ok('đối chiếu 2500 khoản: totalIn khớp JS', gs.balance.totalIn === expIn, gs.balance.totalIn + '/' + expIn);
ok('đối chiếu 2500 khoản: pending khớp JS', gs.balance.pending === expPending, gs.balance.pending + '/' + expPending);
ok('endBalance tháng hiện tại', s.endBalance === 43620000, s.endBalance);
ok('endBalance 2025-01', past.endBalance === 10000000, past.endBalance);
console.log(out.join('\n'));
console.log('\n' + (out.filter(s => s.startsWith('FAIL')).length ? 'CÓ LỖI' : 'TẤT CẢ PASS') + ' (' + out.length + ')');
