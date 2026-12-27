/*
 * Lớp gọi API (Cloudflare Worker + Durable Object).
 * Dán URL Worker vào API_URL bên dưới. Hỗ trợ realtime qua WebSocket.
 */

var API_URL = 'https://sochitieu.ongluatlangvang.workers.dev';
try {
  if (typeof document !== 'undefined' && /^https:/.test(API_URL)) {
    var preconnectLink = document.createElement('link');
    preconnectLink.rel = 'preconnect';
    preconnectLink.href = new URL(API_URL).origin;
    document.head.appendChild(preconnectLink);
  }
} catch (err) { /* bỏ qua */ }

var TOKEN_KEY = 'sochitieu.token';
var lastVersion = null;

// Đồng bộ theo phần thay đổi: máy khách nhớ rev từng tab, server chỉ gửi tab đã đổi.
var syncInfo = null;
var SYNC_KEY = 'sochitieu.sync';

function tokenUserId() {
  try {
    var raw = (localStorage.getItem(TOKEN_KEY) || '').split('.')[0];
    if (!raw) return '';
    var json = atob(raw.replace(/-/g, '+').replace(/_/g, '/'));
    return (JSON.parse(json) || {}).id || '';
  } catch (err) { return ''; }
}

function persistSync() {
  try {
    if (syncInfo) localStorage.setItem(SYNC_KEY, JSON.stringify({ app: syncInfo.app, revs: syncInfo.revs, v: lastVersion, uid: tokenUserId() }));
    else localStorage.removeItem(SYNC_KEY);
  } catch (err) { /* ignore */ }
}

function rememberSync(data) {
  if (data && data.app && data.revs) {
    syncInfo = { app: data.app, revs: data.revs };
    persistSync();
  }
  return data;
}

export function resetSync() {
  syncInfo = null;
  persistSync();
}

export function restoreSync() {
  try {
    var raw = localStorage.getItem(SYNC_KEY);
    if (!raw) return false;
    var saved = JSON.parse(raw);
    if (!saved || !saved.app || !saved.revs || String(saved.uid || '') !== String(tokenUserId())) return false;
    syncInfo = { app: saved.app, revs: saved.revs };
    if (saved.v !== undefined && saved.v !== null) lastVersion = String(saved.v);
    return true;
  } catch (err) { return false; }
}

export function clearSync() {
  syncInfo = null;
  persistSync();
}

// Revs đang dùng, để lưu kèm snapshot: dữ liệu và revs phải luôn đi cùng nhau.
export function getSyncInfo() {
  return syncInfo ? { app: syncInfo.app, revs: syncInfo.revs, v: lastVersion } : null;
}

// Dùng lại đúng revs của snapshot vừa nạp. Snapshot cũ không có revs thì trả
// false để nơi gọi xoá revs và lấy lại toàn bộ dữ liệu.
export function adoptSync(info) {
  if (!info || !info.app || !info.revs) { resetSync(); return false; }
  syncInfo = { app: info.app, revs: info.revs };
  if (info.v !== undefined && info.v !== null) lastVersion = String(info.v);
  persistSync();
  return true;
}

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
    throw new ApiError('Chưa cấu hình địa chỉ máy chủ trong assets/api.js.', 'config');
  }

  var body = Object.assign({ action: action, token: getToken() }, payload || {});

  var res;
  var controller = new AbortController();
  var timer = setTimeout(function () { controller.abort(); }, 30000);
  try {
    // text/plain để tránh CORS preflight với máy chủ.
    res = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      redirect: 'follow',
      signal: controller.signal
    });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new ApiError('Máy chủ phản hồi quá lâu. Kiểm tra mạng rồi thử lại.', 'timeout');
    }
    throw new ApiError('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.', 'network');
  } finally {
    clearTimeout(timer);
  }

  var text = await res.text();
  var data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    throw new ApiError('Máy chủ trả về dữ liệu không hợp lệ. Kiểm tra lại cấu hình API.', 'badresponse');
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

/* ------------------------------ realtime ------------------------------ */

var liveWanted = false;
var liveSocket = null;
var liveTimer = null;
var liveRetry = 0;
var liveHandler = null;
var livePingTimer = null;
var livePongTimer = null;

// Nhiều tab cùng mở: chỉ một tab (leader) giữ WebSocket; tab còn lại
// (follower) nhận thông báo qua BroadcastChannel, khỏi mở kết nối trùng.
var bc = null;
var bcId = null;
var bcIsLeader = false;
var bcLeaderBeat = 0;
var bcLastBeatSent = 0;
var bcWatchTimer = null;

function bcSupported() {
  try { return typeof BroadcastChannel !== 'undefined'; } catch (err) { return false; }
}

export function startLive(onChange) {
  liveHandler = onChange || null;
  liveWanted = true;
  if (bcSupported() && !bc) {
    bcId = 'tab-' + Math.random().toString(36).slice(2, 10);
    try {
      bc = new BroadcastChannel('sochitieu-live');
      bc.onmessage = onBcMessage;
    } catch (err) { bc = null; }
  }
  if (bc) {
    bcLeaderBeat = 0;
    bcLastBeatSent = 0;
    try { bc.postMessage({ type: 'leader-request', id: bcId }); } catch (err) { /* ignore */ }
    bcWatchTimer = setInterval(bcWatchdog, 700);
  } else {
    bcIsLeader = true;
    connectLive();
  }
}

export function stopLive() {
  liveWanted = false;
  liveRetry = 0;
  if (liveTimer) { clearTimeout(liveTimer); liveTimer = null; }
  stopHeartbeatTimers();
  if (bcWatchTimer) { clearInterval(bcWatchTimer); bcWatchTimer = null; }
  if (bc) {
    try { if (bcIsLeader) bc.postMessage({ type: 'leader-gone', id: bcId }); } catch (err) { /* ignore */ }
    try { bc.close(); } catch (err) { /* ignore */ }
    bc = null;
  }
  bcIsLeader = false;
  bcLeaderBeat = 0;
  if (liveSocket) {
    try { liveSocket.close(); } catch (err) { /* ignore */ }
    liveSocket = null;
  }
}

export function isLiveConnected() {
  if (liveSocket && liveSocket.readyState === 1) return true; // 1 = WebSocket.OPEN
  return !!(bc && !bcIsLeader && bcLeaderBeat && Date.now() - bcLeaderBeat < 12000);
}

function bcWatchdog() {
  if (!liveWanted || !bc) return;
  var now = Date.now();
  if (bcIsLeader) {
    if (!bcLastBeatSent || now - bcLastBeatSent >= 5000) {
      bcLastBeatSent = now;
      try { bc.postMessage({ type: 'leader-beat', id: bcId, v: lastVersion }); } catch (err) { /* ignore */ }
    }
    return;
  }
  if (now - bcLeaderBeat > 12000) {
    bcIsLeader = true;
    bcLeaderBeat = now;
    bcLastBeatSent = 0;
    connectLive();
  }
}

function onBcMessage(event) {
  var message = event && event.data;
  if (!message || message.id === bcId) return;
  if (message.type === 'leader-request') {
    if (bcIsLeader) {
      try { bc.postMessage({ type: 'leader-alive', id: bcId, v: lastVersion }); } catch (err) { /* ignore */ }
    }
  } else if (message.type === 'leader-alive' || message.type === 'leader-beat') {
    if (!bcIsLeader) { bcLeaderBeat = Date.now(); return; }
    // Hai tab cùng tự bầu làm leader (mở gần như đồng thời): id nhỏ thắng.
    if (String(message.id) < String(bcId)) {
      bcIsLeader = false;
      bcLeaderBeat = Date.now();
      if (liveSocket) {
        try { liveSocket.close(); } catch (err) { /* ignore */ }
        liveSocket = null;
      }
    }
  } else if (message.type === 'leader-gone') {
    if (!bcIsLeader) bcLeaderBeat = 0;
  } else if (message.type === 'version') {
    if (!bcIsLeader && liveHandler) liveHandler(String(message.v));
  }
}

function bcBroadcastVersion(v) {
  if (bc && bcIsLeader) {
    try { bc.postMessage({ type: 'version', id: bcId, v: String(v) }); } catch (err) { /* ignore */ }
  }
}

function startHeartbeat() {
  stopHeartbeatTimers();
  livePingTimer = setInterval(function () {
    if (!liveSocket || liveSocket.readyState !== 1) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    try { liveSocket.send('ping'); } catch (err) { return; }
    if (!livePongTimer) {
      livePongTimer = setTimeout(function () {
        livePongTimer = null;
        // Không nhận pong: kết nối chết ngầm -> đóng để onclose tự nối lại
        // (khi nối lại, server báo ready kèm version và client tải delta bù).
        if (liveSocket) { try { liveSocket.close(); } catch (err) { /* ignore */ } }
      }, 10000);
    }
  }, 30000);
}

function stopHeartbeatTimers() {
  if (livePingTimer) { clearInterval(livePingTimer); livePingTimer = null; }
  if (livePongTimer) { clearTimeout(livePongTimer); livePongTimer = null; }
}

function liveSchedule() {
  if (!liveWanted) return;
  if (liveTimer) return;
  var wait = Math.min(30000, 1000 * Math.pow(2, Math.min(liveRetry++, 5)));
  liveTimer = setTimeout(function () {
    liveTimer = null;
    connectLive();
  }, wait);
}

function connectLive() {
  if (!liveWanted || liveSocket) return;
  // Chỉ leader (hoặc khi trình duyệt không có BroadcastChannel) mới mở WS.
  if (bc && !bcIsLeader) return;
  if (!isConfigured() || !getToken()) return;
  if (API_URL.indexOf('script.google.com') !== -1) return; // bản Apps Script không có realtime
  var url = API_URL.replace(/^http/, 'ws').replace(/\/+$/, '') + '/ws';
  var socket;
  try {
    // Token đi qua subprotocol (header) thay vì URL để không lộ vào log.
    socket = new WebSocket(url, getToken());
  } catch (err) { liveSchedule(); return; }
  liveSocket = socket;
  socket.onopen = function () { liveRetry = 0; startHeartbeat(); };
  socket.onmessage = function (event) {
    if (event.data === 'pong') {
      if (livePongTimer) { clearTimeout(livePongTimer); livePongTimer = null; }
      return;
    }
    var message;
    try { message = JSON.parse(event.data); } catch (err) { return; }
    if (!message || !liveHandler) return;
    if (message.type === 'version') {
      liveHandler(String(message.v));
      bcBroadcastVersion(message.v);
    } else if (message.type === 'ready' && lastVersion !== null && String(message.v) !== String(lastVersion)) {
      // Vừa nối lại mà server đã có version mới hơn: tải phần đã đổi ngay,
      // không cần chờ poll dự phòng.
      liveHandler(String(message.v));
      bcBroadcastVersion(message.v);
    }
  };
  socket.onclose = function () {
    stopHeartbeatTimers();
    if (liveSocket === socket) liveSocket = null;
    liveSchedule();
  };
  socket.onerror = function () {
    try { socket.close(); } catch (err) { /* ignore */ }
  };
}

export function version() {
  return post('version', {});
}

export async function login(loginValue, password) {
  var data = await post('login', { login: loginValue, password: password });
  setToken(data.token);
  syncInfo = null;
  persistSync();
  return data.member;
}

export function logout() {
  setToken('');
  syncInfo = null;
  persistSync();
}

export function load() {
  var extra = { cursors: {} };
  if (syncInfo) {
    extra.app = syncInfo.app;
    extra.revs = syncInfo.revs;
  }
  return post('list', extra).then(rememberSync).catch(function (err) {
    if (!err || (err.code !== 'network' && err.code !== 'timeout')) throw err;
    return new Promise(function (resolve) { setTimeout(resolve, 800); })
      .then(function () { return post('list', extra); })
      .then(rememberSync);
  });
}


// Tải nốt các trang của payload list. Server trả trang đầu + bản đồ tổng số
// dòng; client ghép đủ rồi mới áp dụng để mọi phép tính tiền vẫn chính xác.
export function summary(month) {
  return post('summary', month ? { month: month } : {});
}

export function queryList(tab, filters, after) {
  return post('queryList', { tab: tab, filters: filters || {}, after: after || null });
}

export function queryAllExpenses() {
  var rows = [];
  var cursor = null;
  function next() {
    return queryList('expenses', {}, cursor).then(function (res) {
      if (!res || res.ok !== true || !Array.isArray(res.rows)) {
        throw new ApiError('Không tải được danh sách chi tiêu.', 'badresponse');
      }
      rows = rows.concat(res.rows);
      if (res.nextCursor && rows.length < res.total) {
        cursor = res.nextCursor;
        return next();
      }
      return rows;
    });
  }
  return next();
}

export function pageList(tab, after) {
  return post('pageList', { tab: tab, after: after || 0 });
}

// Tải nốt các trang (keyset cursor theo seq) rồi mới áp dụng; nếu dữ liệu đổi
// giữa chừng thì ném lỗi 'stale' để nơi gọi tải lại từ đầu.
export function fetchAllPages(data) {
  if (!data || !data.pages) return Promise.resolve(data);
  var tabNames = Object.keys(data.pages);
  // Các tab tải song song với nhau; trong từng tab vẫn tuần tự theo cursor.
  var work = tabNames.map(function (tab) {
    var total = Number(data.pages[tab]) || 0;
    var rows = Array.isArray(data[tab]) ? data[tab] : [];
    var cursor = (data.cursors && Number(data.cursors[tab])) || 0;
    function next() {
      if (rows.length >= total) return Promise.resolve(null);
      return pageList(tab, cursor).then(function (res) {
        if (!res || res.ok !== true || String(res.v) !== String(data.v) ||
            !Array.isArray(res.rows) || !res.rows.length ||
            !(Number(res.nextCursor) > cursor)) {
          throw new ApiError('Dữ liệu vừa thay đổi trong lúc tải. Đang tải lại…', 'stale');
        }
        cursor = Number(res.nextCursor);
        rows = rows.concat(res.rows);
        return next();
      });
    }
    return next().then(function () {
      data[tab] = rows;
    });
  });
  return Promise.all(work).then(function () {
    delete data.pages;
    delete data.cursors;
    return data;
  });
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

export function payCreditCardStatement(cardId, date, cycle) {
  return post('payCreditCardStatement', { cardId: cardId, date: date, cycle: cycle || '' });
}

export function addCardCredit(values) {
  return post('addCardCredit', values);
}

export function refundExpense(id) {
  return post('refundExpense', { id: id });
}

export function pushState() {
  return post('pushState', {});
}

export function pushSubscribe(subscription, label) {
  return post('pushSubscribe', { subscription: subscription, label: label || '' });
}

export function pushUnsubscribe(endpoint, id) {
  return post('pushUnsubscribe', { endpoint: endpoint || '', id: id || '' });
}

export function pushTest() {
  return post('pushTest', {});
}

export function pushDiag(data) {
  return post('pushDiag', { data: data || {} });
}
