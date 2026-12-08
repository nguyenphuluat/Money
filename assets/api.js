/*
 * Lớp gọi API Google Apps Script.
 * Dán URL deployment (/exec) vào API_URL bên dưới.
 */

var API_URL = 'https://script.google.com/macros/s/AKfycbw97FA0jfkM_v-vCNth7IbU09H7mp6opPyfIkIibLnAd5h5pB0zh1C4FXXWNRcCw7F0ig/exec';
var TOKEN_KEY = 'sochitieu.token';
var lastVersion = null;

export class ApiError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'ApiError';
    this.code = code || '';
  }
}

export function isConfigured() {
  return /^https?:\/\//.test(API_URL);
}

export function hasToken() {
  try { return Boolean(localStorage.getItem(TOKEN_KEY)); } catch (err) { return false; }
}

function getToken() {
  try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (err) { return ''; }
}

function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch (err) { /* ignore */ }
}

async function post(action, payload) {
  if (!isConfigured()) {
    throw new ApiError('Chưa dán URL Apps Script vào assets/api.js.', 'config');
  }

  var body = Object.assign({ action: action, token: getToken() }, payload || {});

  var res;
  var controller = new AbortController();
  var timer = setTimeout(function () { controller.abort(); }, 30000);
  try {
    // text/plain để tránh CORS preflight với Apps Script.
    res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      redirect: 'follow',
      signal: controller.signal
    });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new ApiError('Google phản hồi quá lâu. Kiểm tra mạng rồi thử lại.', 'timeout');
    }
    throw new ApiError('Không kết nối được Google. Kiểm tra mạng rồi thử lại.', 'network');
  } finally {
    clearTimeout(timer);
  }

  var text = await res.text();
  var data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new ApiError('Google trả về dữ liệu không hợp lệ. Kiểm tra lại deployment Apps Script.', 'badresponse');
  }

  if (!data || data.ok !== true) {
    var code = (data && data.code) || '';
    if (code === 'auth') setToken('');
    throw new ApiError((data && data.error) || 'Có lỗi xảy ra.', code);
  }
  if (data.v !== undefined) lastVersion = String(data.v);
  return data;
}

export function currentVersion() {
  return lastVersion;
}

export function version() {
  return post('version', {});
}

export async function login(loginValue, password) {
  var data = await post('login', { login: loginValue, password: password });
  setToken(data.token);
  return data.member;
}

export function logout() {
  setToken('');
}

export function load() {
  return post('list', {});
}

export function addIncome(values) {
  return post('addIncome', values);
}

export function updateIncome(values) {
  return post('updateIncome', values);
}

export function deleteIncome(id) {
  return post('deleteIncome', { id: id });
}

export function addExpense(values) {
  return post('addExpense', values);
}

export function updateExpense(values) {
  return post('updateExpense', values);
}

export function approve(id) {
  return post('approve', { id: id });
}

/* Duyệt nhiều yêu cầu trong một lần gọi (server xử lý lần lượt). */
export function approveMany(items) {
  return post('approveMany', { items: items || [] });
}

export function reject(id, reason) {
  return post('reject', { id: id, reason: reason || '' });
}

export function cancel(id, reason) {
  return post('cancel', { id: id, reason: reason || '' });
}

export function purchase(id, values) {
  return post('purchase', Object.assign({ id: id }, values || {}));
}

export function unpurchaseExpense(id) {
  return post('unpurchaseExpense', { id: id });
}

export function urgentPurchase(id, values) {
  return post('urgentPurchase', Object.assign({ id: id }, values || {}));
}

export function urgentAck(id, ok, note) {
  return post('urgentAck', { id: id, ok: !!ok, note: note || '' });
}

export function deleteExpense(id) {
  return post('deleteExpense', { id: id });
}

export function addLoan(values) {
  return post('addLoan', values);
}

export function updateLoan(values) {
  return post('updateLoan', values);
}

export function deleteLoan(id) {
  return post('deleteLoan', { id: id });
}

export function addLoanPayment(values) {
  return post('addLoanPayment', values);
}

export function deleteLoanPayment(id) {
  return post('deleteLoanPayment', { id: id });
}

export function saveLoanInterest(values) {
  return post('saveLoanInterest', values);
}

export function deleteLoanInterest(loanId, id) {
  return post('deleteLoanInterest', { loanId: loanId, id: id });
}

export function saveBudgets(budgets) {
  return post('saveBudgets', { budgets: budgets });
}

export function saveMember(values) {
  return post('saveMember', values);
}

export function forgotPassword(email) {
  return post('forgot', { email: email });
}

/* ============ Tài sản, con & hạn mức, thị trường ============ */

export function loadChild(childId) {
  return post('loadChild', { childId: childId });
}

export function saveAsset(values) {
  return post('saveAsset', values);
}

export function deleteAsset(id) {
  return post('deleteAsset', { id: id });
}

export function requestAssetUndo(id) {
  return post('requestAssetUndo', { id: id });
}

export function adjustAssetQuantity(values) {
  return post('adjustAssetQuantity', values);
}

export function updateAssetPrice(values) {
  return post('updateAssetPrice', values);
}

export function saveAssetTrade(values) {
  return post('saveAssetTrade', values);
}

export function updateAssetTrade(values) {
  return post('updateAssetTrade', values);
}

export function approveAssetTrade(id) {
  return post('approveAssetTrade', { id: id });
}

export function completeAssetTrade(id) {
  return post('completeAssetTrade', { id: id });
}

export function ackAssetUrgent(id, ok) {
  return post('ackAssetUrgent', { id: id, ok: !!ok });
}

export function rejectAssetTrade(id, reason) {
  return post('rejectAssetTrade', { id: id, reason: reason || '' });
}

export function cancelAssetTrade(id, reason) {
  return post('cancelAssetTrade', { id: id, reason: reason || '' });
}

export function saveAllowance(values) {
  return post('saveAllowance', values);
}

export function addChildRequest(values) {
  return post('addChildRequest', values);
}

export function approveChildRequest(id) {
  return post('approveChildRequest', { id: id });
}

export function urgentChildRequest(id) {
  return post('urgentChildRequest', { id: id });
}

export function ackChildUrgent(id, ok, note) {
  return post('ackChildUrgent', { id: id, ok: !!ok, note: note || '' });
}

export function completeChildRequest(id) {
  return post('completeChildRequest', { id: id });
}

export function rejectChildRequest(id, reason) {
  return post('rejectChildRequest', { id: id, reason: reason || '' });
}

export function cancelChildRequest(id, reason) {
  return post('cancelChildRequest', { id: id, reason: reason || '' });
}

export function requestChildRefund(id) {
  return post('requestChildRefund', { id: id });
}

export function confirmChildRefund(id) {
  return post('confirmChildRefund', { id: id });
}

export function addContribution(values) {
  return post('addContribution', values);
}

export function confirmContribution(id) {
  return post('confirmContribution', { id: id });
}

export function refreshMarket(values) {
  return post('refreshMarket', values || {});
}

export function saveWatchlistItem(values) {
  return post('saveWatchlistItem', values);
}

export function deleteWatchlistItem(symbol) {
  return post('deleteWatchlistItem', { symbol: symbol });
}

export function saveChild(values) {
  return post('saveChild', values);
}

export function setChildActive(id, active) {
  return post('setChildActive', { id: id, active: !!active });
}

export function changeChildPassword(current, password) {
  return post('changeChildPassword', { current: current, password: password });
}

export function setChildPassword(childId, password) {
  return post('setChildPassword', { childId: childId, password: password });
}

export function saveCreditCard(values) {
  return post('saveCreditCard', values);
}

export function deleteCreditCard(id) {
  return post('deleteCreditCard', { id: id });
}

export function payCreditCardStatement(cardId, date) {
  return post('payCreditCardStatement', { cardId: cardId, date: date });
}
