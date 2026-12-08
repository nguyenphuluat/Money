const B = 'http://127.0.0.1:8787';
const KEY = 'local-dev-key';
const post = (b) => fetch(B + '/', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(b) }).then(async r => { const t = await r.text(); try { return JSON.parse(t); } catch { return { __raw: t.slice(0, 160), __status: r.status }; } });
const admin = (p, payload) => fetch(B + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-setup-key': KEY }, body: JSON.stringify(payload) }).then(r => r.json());
const seed = { members: [
  { id: 'luat', login: 'luat@example.com', name: 'Luật', role: 'Bố', password: 'matkhau1', order: 1 },
  { id: 'thuong', login: 'thuong@example.com', name: 'Thương', role: 'Mẹ', password: 'matkhau2', order: 2 }
], incomes: [], expenses: [], assets: [], assetTrades: [], children: [], allowances: [], childRequests: [], contributions: [], appState: [], loans: [], loanPayments: [], loanInterests: [], budgets: [], creditCards: [] };
await admin('/__import', { tabs: seed });
const ll = (await post({ action: 'login', login: 'luat@example.com', password: 'matkhau1' })).token;
const lt = (await post({ action: 'login', login: 'thuong@example.com', password: 'matkhau2' })).token;
const out = [];
const ok = (label, cond, extra) => out.push((cond ? 'PASS  ' : 'FAIL  ') + label + (extra !== undefined ? '  [' + extra + ']' : ''));

// --- Tài sản: tạo vàng có đầu tư ban đầu ---
const created = await post({ action: 'saveAsset', token: ll, name: 'Vàng SQL test', type: 'gold', unit: 'lượng', quantity: 2, price: 90000000, date: '2026-12-08', source: 'outside', initialInvestment: 180000000, owner: 'luat' });
ok('tạo tài sản vàng', created.ok === true, created.error || '');
const assetId = created.asset && created.asset.id;
let list = await post({ action: 'list', token: ll });
let asset = (list.assets || []).find(a => a.id === assetId);
ok('tài sản đọc lại từ SQL (số lượng 2)', !!asset && Number(asset.quantity) === 2, asset ? ('qty=' + asset.quantity) : 'missing');
ok('priceHistory là mảng đúng dạng', !!asset && Array.isArray(asset.priceHistory) && asset.priceHistory.length >= 1, JSON.stringify(asset && asset.priceHistory).slice(0, 90));

// --- Cập nhật giá: priceHistory nối thêm ---
const upd = await post({ action: 'updateAssetPrice', token: ll, assetId, price: 91000000, date: '2026-12-08' });
ok('cập nhật giá', upd.ok === true, upd.error || '');
list = await post({ action: 'list', token: ll });
asset = (list.assets || []).find(a => a.id === assetId);
ok('giá mới + lịch sử >= 2 điểm', !!asset && Number(asset.price) === 91000000 && (asset.priceHistory || []).length >= 2, 'price=' + (asset && asset.price) + ' hist=' + (asset && asset.priceHistory && asset.priceHistory.length));

// --- Giao dịch mua bằng quỹ: tạo -> duyệt -> hoàn tất ---
const trade = await post({ action: 'saveAssetTrade', token: ll, assetId, kind: 'buy', quantity: 1, price: 91000000, fee: 0, date: '2026-12-08', source: 'fund', person: 'luat', note: 'SQL buy' });
ok('tạo giao dịch mua (quỹ)', trade.ok === true, trade.error || JSON.stringify(trade).slice(0, 120));
const tradeId = trade.trade && trade.trade.id;
const appr = await post({ action: 'approveAssetTrade', token: lt, id: tradeId });
ok('duyệt giao dịch', appr.ok === true, appr.error || '');
const comp = await post({ action: 'completeAssetTrade', token: ll, id: tradeId });
ok('hoàn tất giao dịch', comp.ok === true, comp.error || '');
list = await post({ action: 'list', token: ll });
const tRow = (list.assetTrades || []).find(t => t.id === tradeId);
ok('giao dịch trong list với trạng thái cuối', !!tRow, tRow ? tRow.status : 'missing');
asset = (list.assets || []).find(a => a.id === assetId);
ok('số lượng tăng sau mua quỹ', !!asset && Number(asset.quantity) === 3, 'qty=' + (asset && asset.quantity));

// --- Vay + trả nợ + lãi ---
const loanRes = await post({ action: 'addLoan', token: ll, type: 'lend', person: 'Người SQL', amount: 5000000, date: '2026-12-01', dueDate: '2027-01-01', note: 'vay test' });
ok('tạo khoản vay', loanRes.ok === true, loanRes.error || '');
const loanId = loanRes.loan && loanRes.loan.id;
const pay = await post({ action: 'addLoanPayment', token: ll, loanId, amount: 1000000, date: '2026-12-08', note: 'trả một ít' });
ok('ghi trả nợ', pay.ok === true, pay.error || '');
const intr = await post({ action: 'saveLoanInterest', token: ll, loanId, amount: 100000, date: '2026-12-08', note: 'lãi test', mode: 'pay' });
ok('ghi lãi vay', intr.ok === true, intr.error || '');
list = await post({ action: 'list', token: ll });
const loan = (list.loans || []).find(x => x.id === loanId);
ok('khoản vay + lãi đọc lại từ SQL', !!loan && Array.isArray(loan.interests), loan ? ('interests=' + (loan.interests || []).length) : 'missing');
ok('trả nợ đọc lại từ SQL', (list.loanPayments || []).some(p => p.loanId === loanId), String((list.loanPayments || []).length));

// --- Thẻ: tạo + trả sao kê ---
const card = await post({ action: 'saveCreditCard', token: ll, bank: 'HSBC', name: 'Visa SQL', last4: '5544', owner: 'luat', statementDay: 20, dueDay: 5 });
ok('tạo thẻ', card.ok === true, card.error || '');
const cardId = card.card && card.card.id;
const stmt = await post({ action: 'payCreditCardStatement', token: ll, cardId, date: '2026-12-08' });
ok('trả sao kê thẻ', stmt.ok === true, stmt.error || '');

// --- Export là nguồn sự thật kiểu cột ---
const exp = await admin('/__export', undefined);
const dbAsset = (exp.tabs.assets || []).find(a => a.id === assetId);
let histOk = false;
try { histOk = Array.isArray(dbAsset.priceHistory) ? dbAsset.priceHistory.every(function (h) { return typeof h.date === 'string' && typeof h.price === 'number'; }) : Array.isArray(JSON.parse(dbAsset.priceHistory)); } catch (e) { histOk = false; }
ok('export: priceHistory dạng mảng ngày/giá', histOk, String(dbAsset && dbAsset.priceHistory).slice(0, 80));
ok('export: bool urgent của giao dịch là 0/1', (exp.tabs.assetTrades || []).every(t => t.urgent === undefined || t.urgent === 0 || t.urgent === 1), JSON.stringify((exp.tabs.assetTrades || []).map(t => t.urgent)));

console.log(out.join('\n'));
console.log('\n' + (out.filter(s => s.startsWith('FAIL')).length ? 'CÓ LỖI' : 'TẤT CẢ PASS') + ' (' + out.length + ')');
