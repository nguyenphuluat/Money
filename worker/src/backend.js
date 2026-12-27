/*
 * Sổ Chi Tiêu Gia Đình — logic nghiệp vụ.
 * Bản gốc: apps-script/Code.gs (v18, đang chạy thật) — giữ nguyên toàn bộ nghiệp vụ.
 * Đã thay: tầng Google Sheet/Firestore -> Durable Object SQLite (xem KHO DỮ LIỆU),
 *          HTTP Apps Script -> Worker (src/index.js), tiện ích Google -> src/crypto.js.
 * File này là nguồn duy nhất của backend; không sinh tự động.
 */
/* eslint-disable */
export function createBackend(host) {
  var TZ = 'Asia/Bangkok';
  var Utilities = host.utilities;
  var PropertiesService = { getScriptProperties: function () { return host.props(); } };
  var CacheService = { getScriptCache: function () { return host.cache(); } };
  var MailApp = {
    sendEmail: function (message) { return host.mail(message); },
    getRemainingDailyQuota: function () { return host.mailQuota(); }
  };
  var Logger = { log: function (message) { host.log(message); } };
  var Session = { getScriptTimeZone: function () { return TZ; } };
  var hostRevs = host.revs || function () { return {}; };

/**
 * SỔ CHI TIÊU GIA ĐÌNH — Backend Google Apps Script
 * ------------------------------------------------
 * Cách dùng:
 *   1. Tạo Google Sheet mới.
 *   2. Extensions → Apps Script → dán toàn bộ file này vào Code.gs.
 *   3. Deploy → New deployment → Web app
 *        - Execute as: Me
 *        - Who has access: Anyone
 *      Copy URL kết thúc bằng /exec, dán vào assets/api.js trong web app.
 *
 * Lần chạy đầu tiên script tự tạo các tab; tài khoản được thêm vào tab members.
 * Để khởi tạo tài khoản mới, để trống cột password rồi dùng Quên mật khẩu.
 * Mật khẩu được lưu dạng hash trong cột "password" (không lưu plaintext).
 * Đổi mật khẩu bằng liên kết "Quên mật khẩu" trên web app.
 * KHÔNG đổi cột "id" sau khi đã có dữ liệu (dữ liệu tham chiếu theo id).
 *
 * Sau khi cập nhật code, chạy hàm setupSchema() một lần trong editor
 * để thêm cột/tab mới vào Sheet hiện tại (không xoá dữ liệu cũ).
 */

var TABS = {
  members: ['id', 'login', 'name', 'role', 'password', 'order', 'avatar'],
  incomes: ['id', 'amount', 'date', 'member', 'note', 'createdBy', 'createdAt',
            'category', 'loanId', 'assetId', 'childId', 'childRequestId'],
  expenses: ['id', 'title', 'amount', 'category', 'reason', 'requester', 'created',
             'status', 'agreed', 'approvedAt', 'purchasedAt', 'rejectedBy', 'rejectedAt',
             'cancelledBy', 'cancelledAt', 'cancelReason', 'rejectNote',
             'urgent', 'urgentAt', 'urgentBy', 'urgentAck', 'urgentAckAt', 'urgentAckNote',
             'loanId', 'assetId', 'childId', 'childRequestId',
             'paymentMethod', 'cardId', 'cardPaidAt', 'cardCycle',
             'refundOf', 'refundId', 'refundedAt', 'searchText'],
  assets: ['id', 'name', 'type', 'symbol', 'owner', 'unit', 'place', 'note',
           'quantity', 'cost', 'price', 'priceDate', 'status', 'realized', 'priceHistory',
           'createdAt', 'createdBy', 'termMonths', 'startDate', 'interestRate'],
  assetTrades: ['id', 'assetId', 'kind', 'quantity', 'price', 'fee', 'date', 'source',
                'person', 'note', 'status', 'agreed', 'urgent', 'urgentBy', 'urgentAt',
                'urgentAck', 'urgentAckBy', 'urgentAckAt', 'urgentAckNote',
                'createdBy', 'createdAt', 'approvedAt', 'completedAt', 'cashId',
                'undoOf', 'undone', 'undoneAt', 'undoTradeId',
                'qtyDelta', 'costDelta', 'realizedDelta', 'realized',
                'rejectedBy', 'rejectedAt', 'rejectNote', 'updatedAt'],
  children: ['id', 'name', 'role', 'email', 'username', 'password', 'active',
             'parentId', 'createdAt'],
  allowances: ['id', 'childId', 'label', 'amount', 'used', 'expiresAt', 'period',
               'seriesId', 'generatedFrom', 'createdAt', 'createdBy'],
  childRequests: ['id', 'childId', 'title', 'amount', 'category', 'reason', 'date',
                  'status', 'agreed', 'urgent', 'urgentBy', 'urgentAt', 'urgentAck',
                  'urgentAckAt', 'urgentAckNote', 'createdBy', 'createdAt',
                  'approvedAt', 'purchasedAt', 'purchasedBy', 'rejectedBy', 'rejectedAt',
                  'rejectNote', 'cancelledBy', 'cancelledAt', 'cancelReason',
                  'overLimit', 'allocations', 'deductions',
                  'refundRequestedAt', 'refundAgreed', 'refundedAt'],
  contributions: ['id', 'childId', 'amount', 'date', 'note', 'status', 'agreed',
                  'createdAt', 'receivedAt', 'receivedBy'],
  loans: ['id', 'type', 'person', 'amount', 'date', 'dueDate', 'note',
          'createdBy', 'createdAt', 'updatedAt', 'cashId'],
  loanPayments: ['id', 'loanId', 'amount', 'date', 'note',
                 'createdBy', 'createdAt', 'cashId'],
  loanInterests: ['id', 'loanId', 'amount', 'date', 'note', 'mode',
                  'createdBy', 'createdAt', 'cashId'],
  budgets: ['category', 'amount', 'updatedAt', 'updatedBy'],
  creditCards: ['id', 'bank', 'name', 'last4', 'owner', 'statementDay', 'dueDay', 'note', 'active', 'createdAt', 'createdBy']
};

var EXPENSE_MANUAL_CATEGORIES = [
  'home', 'utilities', 'food', 'transport', 'shopping', 'pets',
  'health', 'education', 'gifts', 'entertainment', 'travel', 'other'
];
var EXPENSE_AUTO_CATEGORIES = ['lend', 'repay', 'loan_interest'];
var INCOME_MANUAL_CATEGORIES = [
  'salary', 'bonus', 'business', 'interest', 'gift', 'other_income', 'refund'
];
var INCOME_AUTO_CATEGORIES = ['collect', 'borrow', 'loan_interest'];
var CONSUMPTION_CATEGORIES = EXPENSE_MANUAL_CATEGORIES.slice();

// SHA-256 fingerprints of credentials that were previously published as defaults.
// Keep these rejected even if an older Sheet still contains their password hashes.
var REVOKED_PASSWORD_SHA256 = [
  '171d0816a2ee0f42ff8f3fab6488b7086ef56b52a33c6d85c60b257bd2ff818d',
  '66709ebaff2f8d12e5d45c969fc3d66ffa6ab003e4023f8349b461b2cb6d4d0e'
];

var TOKEN_DAYS = 30;
var RESET_MINUTES = 15;
var APP_URL = 'https://nguyenphuluat.github.io/Money/';

/* ========================== DISPATCH ========================== */

var WRITE_ACTIONS = {
  addIncome: 1,
  updateIncome: 1,
  deleteIncome: 1,
  addExpense: 1,
  updateExpense: 1,
  approve: 1,
  approveMany: 1,
  reject: 1,
  cancel: 1,
  purchase: 1,
  unpurchaseExpense: 1,
  urgentPurchase: 1,
  urgentAck: 1,
  deleteExpense: 1,
  addLoan: 1,
  updateLoan: 1,
  deleteLoan: 1,
  addLoanPayment: 1,
  deleteLoanPayment: 1,
  saveLoanInterest: 1,
  deleteLoanInterest: 1,
  saveBudgets: 1,
  saveMember: 1,
  saveAsset: 1,
  deleteAsset: 1,
  requestAssetUndo: 1,
  adjustAssetQuantity: 1,
  updateAssetPrice: 1,
  saveAssetTrade: 1,
  updateAssetTrade: 1,
  approveAssetTrade: 1,
  completeAssetTrade: 1,
  ackAssetUrgent: 1,
  rejectAssetTrade: 1,
  cancelAssetTrade: 1,
  saveAllowance: 1,
  addChildRequest: 1,
  approveChildRequest: 1,
  urgentChildRequest: 1,
  ackChildUrgent: 1,
  completeChildRequest: 1,
  rejectChildRequest: 1,
  cancelChildRequest: 1,
  requestChildRefund: 1,
  confirmChildRefund: 1,
  addContribution: 1,
  confirmContribution: 1,
  saveChild: 1,
  setChildActive: 1,
  changeChildPassword: 1,
  setChildPassword: 1,
  saveCreditCard: 1,
  deleteCreditCard: 1,
  addCardCredit: 1,
  payCreditCardStatement: 1,
  refundExpense: 1
};

var CHILD_ACTIONS = {
  list: 1,
  summary: 1,
  addChildRequest: 1,
  addContribution: 1,
  completeChildRequest: 1,
  requestChildRefund: 1,
  cancelChildRequest: 1,
  changeChildPassword: 1
};

function handle(body) {
  var action = String(body.action || '');

  if (action === 'version') {
    // Giữ thật nhẹ: chỉ đọc Script Properties, không đụng dữ liệu.
    return { ok: true, v: getVersion() };
  }

  if (action === 'login') {
    ensureSheets();
    var loginRes = doLogin(body.login, body.password);
    return loginRes;
  }

  if (action === 'forgot') {
    ensureSheets();
    var forgotRes = doForgot(body.email);
    return forgotRes;
  }

  if (action === 'resetPassword') {
    ensureSheets();
    return withLock(function () {
      var resetRes = doResetPassword(body.token, body.password);
      if (!resetRes) resetRes = { ok: true };
      resetRes.v = bumpVersion();
      return resetRes;
    });
  }

  ensureSchema();

  var me = requireAuth(body.token);

  if (me.child && CHILD_ACTIONS[action] !== 1) {
    var childErr = new Error('Tài khoản con không có quyền xem hoặc sửa dữ liệu của gia đình.');
    childErr.code = 'auth';
    throw childErr;
  }

  // Thông báo đẩy: không đổi dữ liệu nghiệp vụ nên không bump version / không phát WS.
  if (action === 'pushState') return doPushState(me, body);
  if (action === 'pushSubscribe') return withLock(function () { return doPushSubscribe(me, body); });
  if (action === 'pushUnsubscribe') return withLock(function () { return doPushUnsubscribe(me, body); });
  if (action === 'pushTest') return withLock(function () { return doPushTest(me, body); });
  if (action === 'pushDiag') return withLock(function () { return doPushDiag(me, body); });

  if (WRITE_ACTIONS[action] === 1) {
    return withLock(function () {
      var res = dispatch(action, me, body);
      if (!res) res = { ok: true };
      res.v = bumpVersion();
      notifyUpdatePush(action, me, body, res);
      return res;
    });
  }

  var readRes = dispatch(action, me, body);
  return readRes;
}

function dispatch(action, me, body) {
  switch (action) {
    case 'list': return doList(me, body.cursors !== undefined ? body.cursors : null);
    case 'pageList': return nfPageList(me, body);
    case 'queryList': return nfQueryList(me, body);
    case 'summary': return nfSummary(me, body);
    case 'addIncome': return doAddIncome(me, body);
    case 'updateIncome': return doUpdateIncome(me, body);
    case 'deleteIncome': return doDeleteIncome(me, body);
    case 'addExpense': return doAddExpense(me, body);
    case 'updateExpense': return doUpdateExpense(me, body);
    case 'approve': return doApprove(me, body);
    case 'approveMany': return doApproveMany(me, body);
    case 'reject': return doReject(me, body);
    case 'cancel': return doCancel(me, body);
    case 'purchase': return doPurchase(me, body);
    case 'unpurchaseExpense': return doUnpurchaseExpense(me, body);
    case 'urgentPurchase': return doUrgentPurchase(me, body);
    case 'saveCreditCard': return doSaveCreditCard(me, body);
    case 'deleteCreditCard': return doDeleteCreditCard(me, body);
    case 'addCardCredit': return doAddCardCredit(me, body);
    case 'payCreditCardStatement': return doPayCreditCardStatement(me, body);
    case 'refundExpense': return doRefundExpense(me, body);
    case 'urgentAck': return doUrgentAck(me, body);
    case 'deleteExpense': return doDeleteExpense(me, body);
    case 'addLoan': return doAddLoan(me, body);
    case 'updateLoan': return doUpdateLoan(me, body);
    case 'deleteLoan': return doDeleteLoan(me, body);
    case 'addLoanPayment': return doAddLoanPayment(me, body);
    case 'deleteLoanPayment': return doDeleteLoanPayment(me, body);
    case 'saveLoanInterest': return doSaveLoanInterest(me, body);
    case 'deleteLoanInterest': return doDeleteLoanInterest(me, body);
    case 'saveBudgets': return doSaveBudgets(me, body);
    case 'saveMember': return doSaveMember(me, body);
    case 'loadChild': return nfLoadChild(me, body);
    case 'saveAsset': return nfSaveAsset(me, body);
    case 'deleteAsset': return nfDeleteAsset(me, body);
    case 'requestAssetUndo': return nfRequestAssetUndo(me, body);
    case 'adjustAssetQuantity': return nfAdjustAssetQuantity(me, body);
    case 'updateAssetPrice': return nfUpdateAssetPrice(me, body);
    case 'saveAssetTrade': return nfSaveAssetTrade(me, body);
    case 'updateAssetTrade': return nfUpdateAssetTrade(me, body);
    case 'approveAssetTrade': return nfApproveAssetTrade(me, body);
    case 'completeAssetTrade': return nfCompleteAssetTrade(me, body);
    case 'ackAssetUrgent': return nfAckAssetUrgent(me, body);
    case 'rejectAssetTrade': return nfRejectAssetTrade(me, body);
    case 'cancelAssetTrade': return nfCancelAssetTrade(me, body);
    case 'saveAllowance': return nfSaveAllowance(me, body);
    case 'addChildRequest': return nfAddChildRequest(me, body);
    case 'approveChildRequest': return nfApproveChildRequest(me, body);
    case 'urgentChildRequest': return nfUrgentChildRequest(me, body);
    case 'ackChildUrgent': return nfAckChildUrgent(me, body);
    case 'completeChildRequest': return nfCompleteChildRequest(me, body);
    case 'rejectChildRequest': return nfRejectChildRequest(me, body);
    case 'cancelChildRequest': return nfCancelChildRequest(me, body);
    case 'requestChildRefund': return nfRequestChildRefund(me, body);
    case 'confirmChildRefund': return nfConfirmChildRefund(me, body);
    case 'addContribution': return nfAddContribution(me, body);
    case 'confirmContribution': return nfConfirmContribution(me, body);
    case 'saveChild': return nfSaveChild(me, body);
    case 'setChildActive': return nfSetChildActive(me, body);
    case 'changeChildPassword': return nfChangeChildPassword(me, body);
    case 'setChildPassword': return nfSetChildPassword(me, body);
    default: return { ok: false, error: 'Hành động không hợp lệ: ' + action };
  }
}

/* =========================== AUTH ============================ */

function doLogin(loginValue, password) {
  var login = String(loginValue || '').trim().toLowerCase();
  var pass = String(password || '');
  if (!login || !pass) throw new Error('Nhập tên đăng nhập và mật khẩu.');
  if (isRevokedPassword(pass)) {
    throw new Error('Mật khẩu mặc định cũ đã bị vô hiệu hoá. Dùng “Quên mật khẩu” để đặt mật khẩu mới.');
  }

  var cache = CacheService.getScriptCache();
  var failKey = 'fail:' + login;
  var fails = Number(cache.get(failKey) || 0);
  if (fails >= 6) throw new Error('Sai quá nhiều lần. Thử lại sau 10 phút.');

  var row = null;
  var rows = readRows('members');
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].login || '').trim().toLowerCase() === login) { row = rows[i]; break; }
  }

  if (!row) {
    var child = nfFindChildByLogin(login);
    if (child) {
      if (child.active === false) throw new Error('Tài khoản con đã bị khoá.');
      if (!verifyPassword(child.password, pass)) {
        cache.put(failKey, String(fails + 1), 600);
        throw new Error('Sai tên đăng nhập hoặc mật khẩu.');
      }
      cache.remove(failKey);
      if (!isHashedPassword(child.password)) {
        updateById('children', child.id, { password: createPasswordHash(pass) });
        child = nfChildById(child.id) || child;
      }
      var kid = nfPublicChild(child);
      return {
        ok: true,
        token: signToken({ id: kid.id, kind: 'child', ver: passVersion(child.password), exp: Date.now() + TOKEN_DAYS * 86400000 }),
        member: kid
      };
    }
  }

  if (!row || !verifyPassword(row.password, pass)) {
    cache.put(failKey, String(fails + 1), 600);
    throw new Error('Sai tên đăng nhập hoặc mật khẩu.');
  }

  cache.remove(failKey);
  if (!isHashedPassword(row.password)) {
    updateById('members', row.id, { password: createPasswordHash(pass) });
    row = memberById(row.id) || row;
  }
  var member = publicMember(row);
  return {
    ok: true,
    token: signToken({ id: member.id, ver: passVersion(row.password), exp: Date.now() + TOKEN_DAYS * 86400000 }),
    member: member
  };
}

function doForgot(emailValue) {
  var login = String(emailValue || '').trim().toLowerCase();
  if (!login) return { ok: false, error: 'Nhập email tài khoản.' };
  // Chưa cấu hình nhà gửi email thì báo rõ ràng (giống nhau cho mọi email,
  // kể cả không tồn tại) thay vì giả vờ đã gửi thư.
  if (host.mailConfigured && !host.mailConfigured()) {
    return { ok: false, error: 'Tính năng đặt lại mật khẩu qua email chưa được cấu hình trên máy chủ.' };
  }

  var rows = memberRows();
  var row = null;
  for (var i = 0; i < rows.length; i++) {
    if (str(rows[i].login).trim().toLowerCase() === login) { row = rows[i]; break; }
  }
  if (!row) return { ok: true, member: { name: '', email: login } };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(str(row.login))) {
    return { ok: true, member: { name: '', email: login } };
  }

  var cache = CacheService.getScriptCache();
  var key = 'forgot:' + login;
  if (cache.get(key)) return { ok: true, member: { name: '', email: login } };

  var token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  cache.put('reset:' + token, JSON.stringify({
    id: str(row.id),
    ver: passVersion(row.password)
  }), RESET_MINUTES * 60);

  var resetUrl = APP_URL + 'reset-password.html?token=' + encodeURIComponent(token);
  try {
    MailApp.sendEmail({
      to: row.login,
      name: 'Sổ Chi Tiêu Gia Đình',
      subject: 'Đặt lại mật khẩu sổ chi tiêu gia đình',
      body: 'Xin chào ' + str(row.name) + ',\n\nMở liên kết sau để đặt lại mật khẩu (chỉ dùng một lần, hết hạn sau ' + RESET_MINUTES + ' phút):\n' + resetUrl + '\n\nNếu không phải bạn yêu cầu, hãy bỏ qua email này.',
      htmlBody:
        '<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#0F172A">' +
        '<p>Xin chào <b>' + escapeHtml(row.name) + '</b>,</p>' +
        '<p>Bạn vừa yêu cầu đặt lại mật khẩu sổ chi tiêu gia đình. Bấm nút bên dưới để tạo mật khẩu mới:</p>' +
        '<p><a href="' + resetUrl + '" style="display:inline-block;background:#0F766E;color:#FFFFFF;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:10px">Đặt lại mật khẩu</a></p>' +
        '<p style="color:#64748B">Liên kết chỉ dùng một lần và hết hạn sau ' + RESET_MINUTES + ' phút. Nếu không phải bạn yêu cầu, hãy bỏ qua email này; mật khẩu hiện tại không thay đổi.</p>' +
        '<p style="color:#64748B">Mở sổ tại <a href="' + APP_URL + '">' + APP_URL + '</a>.</p>' +
        '</div>'
    });
  } catch (mailError) {
    cache.remove('reset:' + token);
    Logger.log('Password reset email failed: ' + String(mailError && mailError.message || mailError));
    return { ok: true, member: { name: '', email: login } };
  }

  cache.put(key, '1', 300);
  return { ok: true, member: { name: '', email: login } };
}

function doResetPassword(tokenValue, passwordValue) {
  var token = String(tokenValue || '').trim();
  var pass = String(passwordValue || '');
  if (!token) throw new Error('Liên kết đặt lại mật khẩu không hợp lệ.');
  if (pass.length < 8) throw new Error('Mật khẩu mới cần ít nhất 8 ký tự.');
  if (pass.length > 128) throw new Error('Mật khẩu mới quá dài.');
  if (isRevokedPassword(pass)) throw new Error('Mật khẩu này đã bị vô hiệu hoá. Hãy chọn mật khẩu khác.');

  var cache = CacheService.getScriptCache();
  var key = 'reset:' + token;
  var raw = cache.get(key);
  if (!raw) throw new Error('Liên kết đã hết hạn hoặc đã được sử dụng.');

  var payload = null;
  try { payload = JSON.parse(raw); } catch (err) { payload = null; }
  if (!payload || !payload.id) {
    cache.remove(key);
    throw new Error('Liên kết đặt lại mật khẩu không hợp lệ.');
  }

  var row = memberById(payload.id);
  if (!row) {
    cache.remove(key);
    throw new Error('Tài khoản không còn tồn tại.');
  }
  if (payload.ver !== passVersion(row.password)) {
    cache.remove(key);
    throw new Error('Liên kết đã hết hạn hoặc đã được sử dụng.');
  }

  updateById('members', row.id, { password: createPasswordHash(pass) });
  cache.remove(key);
  return { ok: true };
}

function authorizeMail() {
  return MailApp.getRemainingDailyQuota();
}

function requireAuth(token) {
  var payload = verifyToken(token);
  if (!payload) {
    var err = new Error('Phiên đăng nhập đã hết hạn. Đăng nhập lại.');
    err.code = 'auth';
    throw err;
  }
  if (payload.kind === 'child') {
    var kid = nfChildById(payload.id);
    if (!kid) {
      var kidErr = new Error('Tài khoản con không còn tồn tại.');
      kidErr.code = 'auth';
      throw kidErr;
    }
    if (!payload.ver || payload.ver !== passVersion(kid.password)) {
      var kidErr2 = new Error('Mật khẩu đã thay đổi. Đăng nhập lại.');
      kidErr2.code = 'auth';
      throw kidErr2;
    }
    if (kid.active === false) {
      var kidErr3 = new Error('Tài khoản con đã bị khoá.');
      kidErr3.code = 'auth';
      throw kidErr3;
    }
    var publicKid = nfPublicChild(kid);
    publicKid.child = true;
    return publicKid;
  }
  var row = memberById(payload.id);
  if (!row) {
    var err2 = new Error('Tài khoản không còn tồn tại.');
    err2.code = 'auth';
    throw err2;
  }
  if (!payload.ver || payload.ver !== passVersion(row.password)) {
    var err3 = new Error('Mật khẩu đã thay đổi. Đăng nhập lại.');
    err3.code = 'auth';
    throw err3;
  }
  return publicMember(row);
}

function getSecret() {
  var props = PropertiesService.getScriptProperties();
  var secret = props.getProperty('TOKEN_SECRET');
  if (!secret) {
    secret = Utilities.getUuid() + Utilities.getUuid();
    props.setProperty('TOKEN_SECRET', secret);
    Logger.log('[secret] TOKEN_SECRET chưa đặt: đã tự sinh. Hãy đặt TOKEN_SECRET bằng wrangler secret TRƯỚC lần đăng nhập đầu tiên, nếu không mật khẩu cũ (tạo bằng secret khác) sẽ không đăng nhập được.');
  }
  return secret;
}

function passVersion(password) {
  var sig = Utilities.computeHmacSha256Signature(String(password || ''), getSecret());
  return Utilities.base64EncodeWebSafe(sig).slice(0, 22);
}

function hashPassword(password, salt) {
  var sig = Utilities.computeHmacSha256Signature(
    String(salt) + ':' + String(password || ''),
    getSecret()
  );
  return Utilities.base64EncodeWebSafe(sig);
}

function isHashedPassword(value) {
  var parts = String(value || '').split('$');
  return parts.length === 3 && parts[0] === 'v1' &&
    parts[1].length >= 16 && parts[2].length >= 20;
}

function createPasswordHash(password) {
  var salt = Utilities.getUuid().replace(/-/g, '');
  return 'v1$' + salt + '$' + hashPassword(password, salt);
}

function isRevokedPassword(password) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(password || ''));
  var digest = bytes.map(function (b) {
    return ('0' + ((b + 256) % 256).toString(16)).slice(-2);
  }).join('');
  return REVOKED_PASSWORD_SHA256.indexOf(digest) !== -1;
}

function safeEqual(a, b) {
  var left = String(a || '');
  var right = String(b || '');
  if (left.length !== right.length) return false;
  var diff = 0;
  for (var i = 0; i < left.length; i++) {
    diff |= left.charCodeAt(i) ^ right.charCodeAt(i);
  }
  return diff === 0;
}

function verifyPassword(stored, password) {
  var value = String(stored || '');
  if (isHashedPassword(value)) {
    var parts = value.split('$');
    return safeEqual(stripB64(hashPassword(password, parts[1])), stripB64(parts[2]));
  }
  // Dữ liệu cũ còn plaintext: cho đăng nhập một lần rồi migrateMemberPasswords() thay bằng hash.
  return safeEqual(value, String(password || ''));
}

function migrateMemberPasswords() {
  var rows = readRows('members');
  rows.forEach(function (row) {
    if (!str(row.id)) return;
    var value = String(row.password || '');
    if (!value || isHashedPassword(value)) return;
    updateById('members', row.id, { password: createPasswordHash(value) });
  });
}

function getVersion() {
  return PropertiesService.getScriptProperties().getProperty('DATA_VERSION') || '1';
}

function bumpVersion() {
  var props = PropertiesService.getScriptProperties();
  var next = Number(props.getProperty('DATA_VERSION') || '1') + 1;
  props.setProperty('DATA_VERSION', String(next));
  return next;
}

function signToken(payload) {
  var body = Utilities.base64EncodeWebSafe(JSON.stringify(payload));
  var sig = Utilities.base64EncodeWebSafe(
    Utilities.computeHmacSha256Signature(body, getSecret())
  );
  return body + '.' + sig;
}

function verifyToken(token) {
  var parts = String(token || '').split('.');
  if (parts.length !== 2) return null;
  var expected = Utilities.base64EncodeWebSafe(
    Utilities.computeHmacSha256Signature(parts[0], getSecret())
  );
  if (!safeEqual(expected, parts[1])) return null;
  try {
    var payload = JSON.parse(
      Utilities.newBlob(Utilities.base64DecodeWebSafe(parts[0])).getDataAsString()
    );
    if (!payload || !payload.id || !payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch (err) {
    return null;
  }
}

/* ============================ DATA ============================ */

/* ==================== KHO DỮ LIỆU: DURABLE OBJECT SQLITE ==================== */

// Toàn bộ dữ liệu nằm trong Durable Object của Cloudflare (SQLite).
// Mọi thao tác đọc/ghi đều đồng bộ nên logic nghiệp vụ giữ nguyên như bản Apps Script.

function storageDriver() { return 'sqlite'; }

function readRows(name) { return host.readRows(name); }
// Dữ liệu thô trong bộ nhớ (không copy) — chỉ dùng để dựng chỉ mục và nfAll,
// nơi mọi dòng đều được chuyển thành object mới qua nfRow.
function readRowsRaw(name) {
  return host.rawRows ? host.rawRows(name) : readRows(name);
}

var NF_RAW_INDEX = {};
function rawRowIndex(name) {
  var map = NF_RAW_INDEX[name];
  if (map) return map;
  map = new Map();
  var rows = readRowsRaw(name);
  for (var i = 0; i < rows.length; i++) {
    var key = str(rows[i].id);
    if (key) map.set(key, rows[i]);
  }
  NF_RAW_INDEX[name] = map;
  return map;
}
function resetRowIndex() { /* chỉ mục id nằm trong SQL, không cần dọn */ }
function findRow(name, id) {
  if (!id) return null;
  if (host.findById) return host.findById(name, id);
  var rows = readRowsRaw(name);
  for (var i = 0; i < rows.length; i++) {
    if (str(rows[i].id) === String(id)) return Object.assign({}, rows[i]);
  }
  return null;
}

function appendRaw(name, obj) {
  return host.append(name, obj);
}

function appendObject(name, obj) {
  NF_CACHE[name] = null;
  NF_CACHE_REV[name] = null;
  appendRaw(name, obj);
}

function updateRaw(name, id, patch) {
  return host.update(name, id, patch, TABS[name] || null);
}

function updateById(name, id, patch) {
  NF_CACHE[name] = null;
  NF_CACHE_REV[name] = null;
  updateRaw(name, id, patch);
}

function deleteRaw(name, id, required) {
  return host.del(name, id, required);
}

function deleteById(name, id) {
  NF_CACHE[name] = null;
  NF_CACHE_REV[name] = null;
  deleteRaw(name, id, true);
}

function deleteIfExists(name, id) {
  if (!id) return;
  NF_CACHE[name] = null;
  NF_CACHE_REV[name] = null;
  deleteRaw(name, id, false);
}

function replaceRows(name, rows) { NF_RAW_INDEX[name] = null; host.replace(name, rows); }

// Durable Object xử lý tuần tự và code đồng bộ, nên không cần khoá.
function withLock(fn) { return fn(); }

function ensureSchema() {}

function ensureSheets() {}

function setupSchema() { return 'Kho dữ liệu Durable Object đã sẵn sàng.'; }

function fsFlush() {}

function stripB64(v) { return String(v || '').replace(/=+$/, ''); }
/* ========================== HELPERS =========================== */

function nowIso() { return new Date().toISOString(); }

function isoValue(v) {
  if (!v) return '';
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

function dayValue(v) {
  if (!v) return '';
  var tz = Session.getScriptTimeZone();
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return '';
    return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  }
  var s = String(v).trim();
  if (!s) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  // Mốc ISO có giờ phải quy sang ngày theo +7 (Asia/Bangkok), không lấy
  // nguyên phần ngày UTC (00:00–06:59 giờ +7 sẽ bị lùi sang hôm trước).
  var d = new Date(s);
  if (!isNaN(d.getTime())) return Utilities.formatDate(d, tz, 'yyyy-MM-dd');
  return s.slice(0, 10);
}

function validDay(v) {
  var s = String(v || '');
  return /^\d{4}-\d{2}-\d{2}$/.test(s);
}

function num(v) {
  var n = Number(v);
  return isFinite(n) ? n : 0;
}

function str(v) { return v === null || v === undefined ? '' : String(v); }

function isOn(v) {
  var s = str(v).trim().toLowerCase();
  return s === '1' || s === 'true' || s === 'yes';
}

function formatVnd(n) {
  return String(Math.round(num(n))).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function parseAgreed(v) {
  if (v && typeof v === 'object') return v;
  try { return JSON.parse(String(v || '{}')); } catch (err) { return {}; }
}

function publicMember(row) {
  return {
    id: str(row.id),
    name: str(row.name) || 'Thành viên',
    role: str(row.role),
    email: str(row.login),
    avatar: str(row.avatar)
  };
}

function memberRows() {
  return readRows('members').filter(function (r) { return str(r.id); });
}

function memberById(id) { return findRow('members', id); }

function memberIds() {
  return memberRows()
    .sort(function (a, b) { return num(a.order) - num(b.order); })
    .map(function (r) { return str(r.id); });
}

function cleanAmount(v) {
  var n = num(v);
  if (!(n > 0)) throw new Error('Số tiền phải lớn hơn 0.');
  return Math.round(n);
}

function safeId(value) {
  var s = str(value);
  if (/^[A-Za-z0-9_-]{8,80}$/.test(s)) return s;
  return Utilities.getUuid();
}

function safeText(value) {
  var s = str(value);
  return /^[=+\-@]/.test(s) ? '\u200B' + s : s;
}

function manualExpenseCategory(value) {
  var id = str(value) || 'other';
  if (EXPENSE_MANUAL_CATEGORIES.indexOf(id) === -1) {
    throw new Error('Nhóm chi không hợp lệ.');
  }
  return id;
}

function manualIncomeCategory(value) {
  var id = str(value) || 'other_income';
  if (INCOME_MANUAL_CATEGORIES.indexOf(id) === -1) {
    throw new Error('Nhóm thu không hợp lệ.');
  }
  return id;
}

function isAutoExpenseCategory(id) {
  return EXPENSE_AUTO_CATEGORIES.indexOf(str(id)) !== -1;
}

function isAutoIncomeCategory(id) {
  return INCOME_AUTO_CATEGORIES.indexOf(str(id)) !== -1;
}

function allAgreed() {
  var agreed = {};
  memberIds().forEach(function (id) { agreed[id] = true; });
  return JSON.stringify(agreed);
}

/* ========================= WEB PUSH NOTIFY ========================= */

// Gửi thông báo đẩy tới các thành viên (mỗi người có thể nhiều thiết bị).
// Thất bại không được làm hỏng thao tác ghi chính.
function otherMemberIds(meId) {
  return memberIds().filter(function (id) { return id !== String(meId); });
}

function pushName(id) {
  var row = memberById(id);
  return row ? (str(row.name) || 'Thành viên') : 'Thành viên';
}

function pushMoney(value) {
  var n = Math.round(num(value) || 0);
  var s = String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (n < 0 ? '-' : '') + s + 'đ';
}

function pushClean(value, max) {
  var s = str(value).replace(/\s+/g, ' ').trim();
  if (s.length > max) s = s.slice(0, max - 1).trim() + '…';
  return s;
}

function notifyPush(toIds, title, body, tag, url) {
  try {
    if (typeof host.push !== 'function') return;
    var targets = [];
    (toIds || []).forEach(function (id) {
      id = str(id);
      if (id && targets.indexOf(id) === -1) targets.push(id);
    });
    if (!targets.length) return;
    host.push({
      to: targets,
      title: pushClean(title, 80),
      body: pushClean(body, 200),
      tag: str(tag),
      url: str(url) || '#expenses'
    });
  } catch (err) {
    Logger.log('[push] ' + String(err && err.message || err));
  }
}

function pushActor(me) {
  return str(me && me.name) || pushName(me && me.id);
}

var UPDATE_PUSH_SKIP = {
  addExpense: 1, approve: 1, reject: 1, cancel: 1, urgentPurchase: 1, urgentAck: 1, refundExpense: 1,
  addChildRequest: 1, approveMany: 1, saveMember: 1, changeChildPassword: 1, setChildPassword: 1,
  updateAssetPrice: 1
};

function fmtCardLabel(card) {
  if (!card) return 'thẻ tín dụng';
  var parts = [str(card.bank), str(card.name)].filter(Boolean).join(' ');
  var tail = str(card.last4) ? ' ••••' + str(card.last4) : '';
  return (parts || 'Thẻ tín dụng') + tail;
}

// Thông báo cho thành viên còn lại mỗi khi có cập nhật mới (thêm/sửa/xoá/mua/duyệt…).
function notifyUpdatePush(action, me, body, res) {
  try {
    if (UPDATE_PUSH_SKIP[action] === 1) return;
    if (!res || res.ok === false || res.duplicate === true) return;
    var actor = pushActor(me);
    var b = body || {};
    var title = '';
    var text = '';
    var url = '#overview';
    var tag = 'update-' + action + '-' + str(b.id || b.cardId || b.loanId || b.assetId || b.childId || Date.now());
    var row = null;
    var card = null;
    var asset = null;
    var req = null;
    switch (action) {
      case 'addIncome':
        row = findIncome(b.id);
        title = '💰 Thu nhập mới';
        text = actor + ' đã thêm khoản thu' + (row ? ': ' + (str(row.note) || 'Thu nhập') + ' · ' + pushMoney(row.amount) : '') ;
        url = '#income'; tag = 'income-new-' + str(b.id);
        break;
      case 'updateIncome':
        row = findIncome(b.id);
        title = '✏️ Thu nhập đã cập nhật';
        text = actor + ' đã sửa khoản thu' + (row ? ': ' + (str(row.note) || 'Thu nhập') + ' · ' + pushMoney(row.amount) : '');
        url = '#income'; tag = 'income-' + str(b.id) + '-updated';
        break;
      case 'deleteIncome':
        title = '🗑️ Đã xoá khoản thu';
        text = actor + ' đã xoá khoản thu';
        url = '#income'; tag = 'income-' + str(b.id) + '-deleted';
        break;
      case 'updateExpense':
        row = findExpense(b.id);
        title = '✏️ Khoản chi đã cập nhật';
        text = actor + ' đã sửa: ' + (row ? str(row.title) + ' · ' + pushMoney(row.amount) : 'một khoản chi');
        url = '#expenses'; tag = 'expense-' + str(b.id) + '-updated';
        break;
      case 'purchase':
        row = findExpense(b.id);
        title = '🛒 Đã mua khoản chi';
        text = actor + ' đã mua: ' + (row ? str(row.title) + ' · ' + pushMoney(row.amount) : 'một khoản chi');
        url = '#expenses'; tag = 'expense-' + str(b.id) + '-purchased';
        break;
      case 'unpurchaseExpense':
        row = findExpense(b.id);
        title = '↩️ Khoản chi chưa mua';
        text = actor + ' đã chuyển lại chưa mua: ' + (row ? str(row.title) + ' · ' + pushMoney(row.amount) : 'một khoản chi');
        url = '#expenses'; tag = 'expense-' + str(b.id) + '-unpurchased';
        break;
      case 'deleteExpense':
        title = '🗑️ Đã xoá khoản chi';
        text = actor + ' đã xoá khoản chi';
        url = '#expenses'; tag = 'expense-' + str(b.id) + '-deleted';
        break;
      case 'saveCreditCard':
        card = (res && res.card) || nfFind('creditCards', b.id);
        title = b.id ? '💳 Thẻ tín dụng đã cập nhật' : '💳 Thẻ tín dụng mới';
        text = actor + ' đã ' + (b.id ? 'cập nhật ' : 'thêm ') + fmtCardLabel(card);
        url = '#cards'; tag = 'card-' + str(card && card.id || b.id) + (b.id ? '-updated' : '-new');
        break;
      case 'deleteCreditCard':
        title = '🗑️ Đã xoá thẻ tín dụng';
        text = actor + ' đã xoá thẻ tín dụng';
        url = '#cards'; tag = 'card-' + str(b.cardId || b.id) + '-deleted';
        break;
      case 'addCardCredit':
        card = nfFind('creditCards', b.cardId || b.id);
        title = '💳 Ghi có thẻ tín dụng';
        text = actor + ' đã ghi có ' + pushMoney(b.amount) + ' vào ' + fmtCardLabel(card);
        url = '#cards'; tag = 'card-' + str(b.id) + '-credit';
        break;
      case 'payCreditCardStatement':
        card = nfFind('creditCards', b.cardId || b.id);
        title = '✅ Đã trả sao kê thẻ';
        text = actor + ' đã ghi trả sao kê ' + fmtCardLabel(card) +
          (res && Number(res.count) > 0 ? ' · ' + Number(res.count) + ' khoản · ' + pushMoney(res.amount) : '');
        url = '#cards'; tag = 'card-' + str(b.cardId || b.id) + '-paid-' + str((res && res.cardPaidAt) || b.date);
        break;
      case 'addLoan':
        row = (res && res.loan) || findLoan(b.id);
        title = str(row && row.type) === 'borrow' ? '🏦 Khoản vay mới' : '🏦 Cho vay mới';
        text = actor + ': ' + (row ? (str(row.type) === 'borrow' ? 'Vay ' : 'Cho vay ') + str(row.person) + ' · ' + pushMoney(row.amount) : 'khoản vay mới');
        url = '#loans'; tag = 'loan-new-' + str(b.id);
        break;
      case 'updateLoan':
        row = findLoan(b.id);
        title = '✏️ Khoản vay đã cập nhật';
        text = actor + ': ' + (row ? (str(row.type) === 'borrow' ? 'Vay ' : 'Cho vay ') + str(row.person) + ' · ' + pushMoney(row.amount) : 'đã sửa khoản vay');
        url = '#loans'; tag = 'loan-' + str(b.id) + '-updated';
        break;
      case 'deleteLoan':
        title = '🗑️ Đã xoá khoản vay';
        text = actor + ' đã xoá khoản vay';
        url = '#loans'; tag = 'loan-' + str(b.id) + '-deleted';
        break;
      case 'addLoanPayment':
        row = findLoan(b.loanId);
        title = str(row && row.type) === 'borrow' ? '💵 Đã trả nợ' : '💵 Đã thu nợ';
        text = actor + ': ' + (row ? str(row.person) : 'khoản vay') + ' · ' + pushMoney(b.amount);
        url = '#loans'; tag = 'loan-' + str(b.loanId) + '-pay-' + str(b.id);
        break;
      case 'deleteLoanPayment':
        title = '🗑️ Đã xoá lần trả vay';
        text = actor + ' đã xoá lần trả vay';
        url = '#loans'; tag = 'loan-pay-' + str(b.id) + '-deleted';
        break;
      case 'saveLoanInterest':
        title = '✏️ Lãi vay đã cập nhật';
        text = actor + ' đã cập nhật lãi vay' + (b.amount ? ' · ' + pushMoney(b.amount) : '');
        url = '#loans'; tag = 'loan-interest-' + str(b.id || b.loanId) + '-saved';
        break;
      case 'deleteLoanInterest':
        title = '🗑️ Đã xoá lãi vay';
        text = actor + ' đã xoá lãi vay';
        url = '#loans'; tag = 'loan-interest-' + str(b.id) + '-deleted';
        break;
      case 'saveBudgets':
        title = '📊 Ngân sách đã cập nhật';
        text = actor + ' đã cập nhật ngân sách chi tiêu';
        url = '#overview'; tag = 'budgets-' + str(b.month || Date.now());
        break;
      case 'saveAsset':
        asset = (res && res.asset) || nfAssetById(b.id);
        title = b.id ? '📈 Tài sản đã cập nhật' : '📈 Tài sản mới';
        text = actor + ' đã ' + (b.id ? 'cập nhật ' : 'thêm ') + (asset ? str(asset.name) : 'tài sản');
        url = '#assets'; tag = 'asset-' + str(asset && asset.id || b.id) + (b.id ? '-updated' : '-new');
        break;
      case 'deleteAsset':
        title = '🗑️ Đã xoá tài sản';
        text = actor + ' đã xoá tài sản';
        url = '#assets'; tag = 'asset-' + str(b.id) + '-deleted';
        break;
      case 'requestAssetUndo':
        title = '↩️ Yêu cầu hoàn tác giao dịch tài sản';
        text = actor + ' đã gửi yêu cầu hoàn tác giao dịch tài sản';
        url = '#assets'; tag = 'asset-undo-' + str(b.id || Date.now());
        break;
      case 'adjustAssetQuantity':
        asset = (res && res.asset) || nfAssetById(b.assetId);
        title = '✏️ Tài sản đã điều chỉnh';
        text = actor + ' đã điều chỉnh ' + (asset ? str(asset.name) : 'tài sản') + (asset ? ' · số lượng ' + num(asset.quantity) : '');
        url = '#assets'; tag = 'asset-' + str(b.assetId) + '-adjust';
        break;
      case 'saveAssetTrade':
        row = (res && res.trade) || null;
        asset = row ? nfAssetById(row.assetId) : nfAssetById(b.assetId);
        title = '📈 Giao dịch tài sản mới';
        text = actor + ' đã tạo giao dịch ' + (asset ? str(asset.name) : 'tài sản') + (row ? ' · SL ' + num(row.quantity) : '');
        url = '#assets'; tag = 'trade-' + str(row && row.id || Date.now()) + '-new';
        break;
      case 'updateAssetTrade':
        row = (res && res.trade) || nfFind('assetTrades', b.id);
        asset = row ? nfAssetById(row.assetId) : null;
        title = '✏️ Giao dịch tài sản đã sửa';
        text = actor + ' đã sửa giao dịch ' + (asset ? str(asset.name) : 'tài sản') + (row ? ' · SL ' + num(row.quantity) : '');
        url = '#assets'; tag = 'trade-' + str(b.id) + '-updated';
        break;
      case 'approveAssetTrade':
        row = (res && res.trade) || nfFind('assetTrades', b.id);
        title = row && str(row.status) === 'approved' ? '✅ Giao dịch tài sản đã được duyệt' : '✅ Đã đồng ý giao dịch tài sản';
        text = actor + (row && str(row.status) === 'approved' ? ' đã duyệt giao dịch tài sản' : ' đã đồng ý giao dịch tài sản');
        url = '#assets'; tag = 'trade-' + str(b.id) + (row && str(row.status) === 'approved' ? '-approved' : '-agreed');
        break;
      case 'completeAssetTrade':
        row = (res && res.trade) || nfFind('assetTrades', b.id);
        asset = row ? nfAssetById(row.assetId) : null;
        title = '✅ Giao dịch tài sản đã hoàn tất';
        text = actor + ' đã hoàn tất giao dịch ' + (asset ? str(asset.name) : 'tài sản') + (row ? ' · SL ' + num(row.quantity) : '');
        url = '#assets'; tag = 'trade-' + str(b.id) + '-done';
        break;
      case 'ackAssetUrgent':
        title = b.ok ? '✅ Đã xác nhận giao dịch gấp' : '⚠️ Phản hồi giao dịch gấp';
        text = actor + (b.ok ? ' đã xác nhận giao dịch tài sản gấp' : ' đã phản đối giao dịch tài sản gấp');
        url = '#assets'; tag = 'trade-' + str(b.id) + '-ack';
        break;
      case 'rejectAssetTrade':
        title = '❌ Giao dịch tài sản bị từ chối';
        text = actor + ' đã từ chối một giao dịch tài sản' + (b.reason ? ' — ' + str(b.reason) : '');
        url = '#assets'; tag = 'trade-' + str(b.id) + '-rejected';
        break;
      case 'cancelAssetTrade':
        title = '🚫 Giao dịch tài sản đã huỷ';
        text = actor + ' đã huỷ giao dịch tài sản';
        url = '#assets'; tag = 'trade-' + str(b.id) + '-cancelled';
        break;
      case 'approveChildRequest':
        req = (res && res.request) || nfFindRequest(b.id);
        title = req && str(req.status) === 'approved' ? '✅ Yêu cầu của con đã được duyệt' : '✅ Đã đồng ý yêu cầu của con';
        text = actor + ': ' + (req ? str(req.title) + ' · ' + pushMoney(req.amount) : 'yêu cầu mua cho con');
        url = '#children'; tag = 'childreq-' + str(b.id) + '-approved';
        break;
      case 'urgentChildRequest':
        req = (res && res.request) || nfFindRequest(b.id);
        title = '🚨 Yêu cầu gấp cho con';
        text = actor + ': ' + (req ? str(req.title) + ' · ' + pushMoney(req.amount) : 'yêu cầu mua gấp cho con');
        url = '#children'; tag = 'childreq-' + str(b.id) + '-urgent';
        break;
      case 'ackChildUrgent':
        title = b.ok ? '✅ Đã xác nhận yêu cầu gấp của con' : '⚠️ Phản hồi yêu cầu gấp của con';
        text = actor + (b.ok ? ' đã xác nhận yêu cầu gấp cho con' : ' đã phản đối yêu cầu gấp cho con');
        url = '#children'; tag = 'childreq-' + str(b.id) + '-ack';
        break;
      case 'completeChildRequest':
        req = (res && res.request) || nfFindRequest(b.id);
        title = '✅ Yêu cầu của con đã được mua';
        text = actor + ': ' + (req ? str(req.title) + ' · ' + pushMoney(req.amount) : 'đã mua cho con');
        url = '#children'; tag = 'childreq-' + str(b.id) + '-done';
        break;
      case 'rejectChildRequest':
        req = (res && res.request) || nfFindRequest(b.id);
        title = '❌ Yêu cầu của con bị từ chối';
        text = actor + ': ' + (req ? str(req.title) + ' · ' + pushMoney(req.amount) : 'yêu cầu mua cho con') + (b.reason ? ' — ' + str(b.reason) : '');
        url = '#children'; tag = 'childreq-' + str(b.id) + '-rejected';
        break;
      case 'cancelChildRequest':
        req = (res && res.request) || nfFindRequest(b.id);
        title = '🚫 Yêu cầu của con đã huỷ';
        text = actor + ': ' + (req ? str(req.title) + ' · ' + pushMoney(req.amount) : 'yêu cầu mua cho con');
        url = '#children'; tag = 'childreq-' + str(b.id) + '-cancelled';
        break;
      case 'requestChildRefund':
        req = (res && res.request) || nfFindRequest(b.id);
        title = '↩️ Yêu cầu hoàn tiền cho con';
        text = actor + ': ' + (req ? str(req.title) + ' · ' + pushMoney(req.amount) : 'yêu cầu hoàn tiền');
        url = '#children'; tag = 'childreq-' + str(b.id) + '-refund';
        break;
      case 'confirmChildRefund':
        req = (res && res.request) || nfFindRequest(b.id);
        title = '↩️ Đã hoàn tiền cho con';
        text = actor + ': ' + (req ? str(req.title) + ' · ' + pushMoney(req.amount) : 'đã hoàn tiền');
        url = '#children'; tag = 'childreq-' + str(b.id) + '-refunded';
        break;
      case 'addContribution':
        row = (res && res.contribution) || null;
        title = '🎁 Khoản đóng góp mới';
        text = actor + ' đã gửi đóng góp' + (row ? ' · ' + pushMoney(row.amount) : '');
        url = '#children'; tag = 'contribution-' + str(row && row.id || Date.now()) + '-new';
        break;
      case 'confirmContribution':
        row = (res && res.contribution) || nfFind('contributions', b.id);
        title = row && str(row.status) === 'received' ? '✅ Đã nhận đóng góp' : '✅ Đã đồng ý khoản đóng góp';
        text = actor + (row ? ': ' + pushMoney(row.amount) : ' đã xác nhận khoản đóng góp');
        url = '#children'; tag = 'contribution-' + str(b.id) + '-confirmed';
        break;
      case 'saveAllowance':
        row = (res && res.allowance) || null;
        title = '💵 Hạn mức mới cho con';
        text = actor + ' đã cấp hạn mức' + (row ? ' · ' + pushMoney(row.amount) + (str(row.label) ? ' (' + str(row.label) + ')' : '') : '');
        url = '#children'; tag = 'allowance-' + str(row && row.id || Date.now()) + '-new';
        break;
      case 'saveChild':
        row = (res && res.child) || null;
        title = '🧒 Tài khoản con mới';
        text = actor + ' đã tạo tài khoản cho ' + (row ? str(row.name) : 'con');
        url = '#children'; tag = 'child-' + str(row && row.id || Date.now()) + '-new';
        break;
      case 'setChildActive':
        row = (res && res.child) || nfChildById(b.id);
        title = '🧒 Tài khoản con đã cập nhật';
        text = actor + ' đã ' + (b.active ? 'mở lại' : 'tạm khoá') + ' tài khoản của ' + (row ? str(row.name) : 'con');
        url = '#children'; tag = 'child-' + str(b.id) + '-active';
        break;
    }
    if (!title) return;
    notifyPush(otherMemberIds(me.id), title, text, tag, url);
  } catch (err) {
    Logger.log('[push] ' + String(err && err.message || err));
  }
}

function doPushState(me, body) {
  var configured = typeof host.pushConfigured === 'function' ? !!host.pushConfigured() : false;
  var publicKey = typeof host.pushPublicKey === 'function' ? String(host.pushPublicKey() || '') : '';
  var devices = [];
  try {
    if (typeof host.pushList === 'function') devices = host.pushList(me.id) || [];
  } catch (err) { devices = []; }
  return { ok: true, configured: configured, publicKey: configured ? publicKey : '', devices: devices };
}

function doPushSubscribe(me, body) {
  var sub = body && body.subscription;
  if (!sub && body && body.endpoint) {
    sub = { endpoint: body.endpoint, keys: { p256dh: body.p256dh, auth: body.auth } };
  }
  if (typeof host.pushSave !== 'function') throw new Error('Máy chủ chưa hỗ trợ thông báo đẩy.');
  var device = host.pushSave(me.id, sub, body && body.label);
  return { ok: true, device: device };
}

function doPushUnsubscribe(me, body) {
  if (typeof host.pushRemove !== 'function') return { ok: true, removed: 0 };
  var res = host.pushRemove(me.id, str(body && body.id), str(body && body.endpoint)) || { removed: 0 };
  return { ok: true, removed: Number(res.removed) || 0 };
}

function doPushDiag(me, body) {
  if (typeof host.pushLog === 'function') {
    var data = body && body.data !== undefined ? body.data : {};
    var text = '';
    try { text = typeof data === 'string' ? data : JSON.stringify(data); } catch (err) { text = String(data); }
    host.pushLog('diag', me.id, '', 0, text);
  }
  return { ok: true };
}

function doPushTest(me, body) {
  if (typeof host.pushConfigured === 'function' && !host.pushConfigured()) {
    throw new Error('Thông báo đẩy chưa được cấu hình trên máy chủ.');
  }
  var devices = typeof host.pushList === 'function' ? (host.pushList(me.id) || []) : [];
  if (!devices.length) throw new Error('Thiết bị này chưa bật thông báo. Hãy bật thông báo trước.');
  notifyPush([me.id], '🔔 Thông báo thử', 'Thông báo đẩy đang hoạt động trên thiết bị này.', 'push-test-' + Date.now(), '#overview');
  return { ok: true, devices: devices.length };
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* ============================ LIST ============================ */

/* Cache từng phần của payload list theo rev của tab nguồn (Durable Object
 * tăng rev sau mỗi lần flush). Phần nào tab nguồn không đổi thì dùng lại
 * snapshot đã dựng, không map/parse lại toàn bộ dữ liệu mỗi lần đồng bộ. */
var SECTION_CACHE = {};

function sectionSig(deps) {
  var revs = hostRevs();
  var sig = '';
  for (var i = 0; i < deps.length; i++) sig += deps[i] + ':' + (revs[deps[i]] || 0) + '|';
  return sig;
}

// Bỏ trường ''/null ngay lúc dựng phần (cùng ngữ nghĩa với stripEmpty ở
// tầng Worker): phần đã cache là đã sạch, các lần dùng lại không phải quét.
function stripEmptyValues(v) {
  if (Array.isArray(v)) {
    for (var i = 0; i < v.length; i++) stripEmptyValues(v[i]);
    return;
  }
  if (v && typeof v === 'object') {
    Object.keys(v).forEach(function (k) {
      var val = v[k];
      if (val === '' || val === null || val === undefined) delete v[k];
      else if (val && typeof val === 'object') stripEmptyValues(val);
    });
  }
}

function clearSections() { SECTION_CACHE = {}; }

function cachedSection(name, deps, builder) {
  var sig = sectionSig(deps);
  var hit = SECTION_CACHE[name];
  if (hit && hit.sig === sig) return hit.value;
  var value = builder();
  stripEmptyValues(value);
  SECTION_CACHE[name] = { sig: sig, value: value };
  return value;
}

function buildMembers() {
  return memberRows()
    .sort(function (a, b) { return num(a.order) - num(b.order); })
    .map(publicMember);
}

// Số dòng tối đa dựng trong một request list. Client tải tiếp bằng
// action 'pageList' rồi mới áp dụng, nên phép tính tiền phía client vẫn
// chạy trên đủ dữ liệu và server không bao giờ dựng cả bảng lớn một lúc.
var PAGE_SIZE = 250;

function rawPage(name, cursor) {
  if (host.rawPageAfter) return host.rawPageAfter(name, cursor || 0, PAGE_SIZE);
  var rows = readRowsRaw(name);
  var start = Math.max(0, Number(cursor) || 0);
  return {
    rows: rows.slice(start, start + PAGE_SIZE),
    total: rows.length,
    nextCursor: Math.min(start + PAGE_SIZE, rows.length)
  };
}

function buildIncomes(rows) {
  return (rows || readRowsRaw('incomes')).map(function (r) {
    return {
      id: str(r.id),
      amount: num(r.amount),
      date: dayValue(r.date),
      member: str(r.member),
      note: str(r.note),
      category: str(r.category) || 'other_income',
      loanId: str(r.loanId),
      assetId: str(r.assetId),
      childId: str(r.childId),
      childRequestId: str(r.childRequestId),
      createdBy: str(r.createdBy),
      createdAt: isoValue(r.createdAt)
    };
  });
}

function buildExpenses(rows) {
  return (rows || readRowsRaw('expenses')).map(function (r) {
    return {
      id: str(r.id),
      title: str(r.title),
      amount: num(r.amount),
      category: str(r.category) || 'other',
      reason: str(r.reason),
      requester: str(r.requester),
      created: isoValue(r.created),
      status: str(r.status) || 'pending',
      agreed: parseAgreed(r.agreed),
      approvedAt: isoValue(r.approvedAt),
      purchasedAt: isoValue(r.purchasedAt),
      rejectedBy: str(r.rejectedBy),
      rejectedAt: isoValue(r.rejectedAt),
      rejectNote: str(r.rejectNote),
      cancelledBy: str(r.cancelledBy),
      cancelledAt: isoValue(r.cancelledAt),
      cancelReason: str(r.cancelReason),
      urgent: isOn(r.urgent),
      urgentAt: isoValue(r.urgentAt),
      urgentBy: str(r.urgentBy),
      urgentAck: str(r.urgentAck),
      urgentAckAt: isoValue(r.urgentAckAt),
      urgentAckNote: str(r.urgentAckNote),
      loanId: str(r.loanId),
      assetId: str(r.assetId),
      childId: str(r.childId),
      childRequestId: str(r.childRequestId),
      paymentMethod: str(r.paymentMethod) === 'credit' ? 'credit' : 'cash',
      cardId: str(r.cardId),
      cardPaidAt: isoValue(r.cardPaidAt),
      cardCycle: str(r.cardCycle),
      refundOf: str(r.refundOf),
      refundId: str(r.refundId),
      refundedAt: isoValue(r.refundedAt)
    };
  });
}

function buildLoans() {
  var interestsByLoan = {};
  readRows('loanInterests').forEach(function (r) {
    var entry = mapLoanInterest(r);
    if (!interestsByLoan[entry.loanId]) interestsByLoan[entry.loanId] = [];
    interestsByLoan[entry.loanId].push(entry);
  });
  return readRows('loans').map(function (r) {
    var loan = mapLoan(r);
    loan.interests = interestsByLoan[loan.id] || [];
    return loan;
  });
}

function buildLoanPayments(rows) {
  return (rows || readRowsRaw('loanPayments')).map(mapLoanPayment);
}

function buildBudgets() {
  return readRows('budgets').map(function (r) {
    return {
      category: str(r.category),
      amount: num(r.amount),
      updatedAt: isoValue(r.updatedAt),
      updatedBy: str(r.updatedBy)
    };
  });
}

function buildCreditCards() {
  return readRows('creditCards').map(function (r) {
    return {
      id: str(r.id), bank: str(r.bank), name: str(r.name), last4: str(r.last4),
      owner: str(r.owner), statementDay: num(r.statementDay), dueDay: num(r.dueDay),
      note: str(r.note), active: isOn(r.active), createdBy: str(r.createdBy)
    };
  });
}

function buildAssets(rows) {
  var source = rows ? rows.map(function (r) { return nfRow('assets', r); }) : nfAll('assets');
  return source.map(function (a) {
    var copy = Object.assign({}, a);
    copy.startDate = a.startDate ? dayValue(a.startDate) : '';
    copy.priceDate = a.priceDate ? dayValue(a.priceDate) : '';
    copy.priceHistory = (a.priceHistory || []).map(function (p) {
      return { date: dayValue(p && p.date), price: num(p && p.price) };
    });
    return copy;
  });
}

function buildAssetTrades(rows) {
  if (!rows) return nfAll('assetTrades');
  return rows.map(function (r) { return nfRow('assetTrades', r); });
}

function buildChildren() { return nfAll('children').map(nfPublicChild); }
function buildAllowances(rows) {
  return rows ? rows.map(function (r) { return nfRow('allowances', r); }) : nfAll('allowances');
}

function buildChildRequests(rows) {
  if (!rows) return nfAll('childRequests');
  return rows.map(function (r) { return nfRow('childRequests', r); });
}

function buildContributions(rows) {
  if (!rows) return nfAll('contributions');
  return rows.map(function (r) { return nfRow('contributions', r); });
}

var PAGE_BUILDERS = {
  incomes: buildIncomes,
  expenses: buildExpenses,
  loanPayments: buildLoanPayments,
  assetTrades: buildAssetTrades,
  childRequests: buildChildRequests,
  contributions: buildContributions,
  assets: buildAssets,
  allowances: buildAllowances
};

function doList(me, cursors) {
  if (me.child) return nfChildPayload(me.id);
  // Client mới gửi cursors (kể cả {} trống) -> phân trang keyset theo seq.
  // Client cũ (không gửi) nhận toàn bộ như trước, để không vỡ trong lúc
  // Service Worker bên trình duyệt chưa kịp cập nhật bản giao diện mới.
  var pagedMode = cursors !== null && cursors !== undefined && typeof cursors === 'object';
  var pages = {};
  var cursorOut = {};

  function paged(name, builder) {
    if (!pagedMode) {
      var full = builder(null);
      stripEmptyValues(full);
      return full;
    }
    var page = rawPage(name, Number(cursors[name]) || 0);
    pages[name] = page.total;
    cursorOut[name] = page.nextCursor;
    var value = builder(page.rows);
    stripEmptyValues(value);
    return value;
  }

  // Thành viên/vay/ngân sách/thẻ là dữ liệu nhỏ, luôn trả đủ trong mọi chế độ.
  return {
    ok: true,
    v: getVersion(),
    me: me,
    members: cachedSection('members', ['members'], buildMembers),
    incomes: paged('incomes', buildIncomes),
    expenses: pagedMode ? undefined : paged('expenses', buildExpenses),
    loans: cachedSection('loans', ['loans', 'loanInterests'], buildLoans),
    loanPayments: paged('loanPayments', buildLoanPayments),
    budgets: cachedSection('budgets', ['budgets'], buildBudgets),
    creditCards: cachedSection('creditCards', ['creditCards'], buildCreditCards),
    assets: paged('assets', buildAssets),
    assetTrades: paged('assetTrades', buildAssetTrades),
    children: cachedSection('children', ['children'], buildChildren),
    allowances: paged('allowances', buildAllowances),
    childRequests: paged('childRequests', buildChildRequests),
    contributions: paged('contributions', buildContributions),
    pages: pagedMode ? pages : undefined,
    cursors: pagedMode ? cursorOut : undefined,
    pageSize: PAGE_SIZE
  };
}

function nfPageList(me, body) {
  nfParent(me);
  var tab = str(body.tab);
  if (!Object.prototype.hasOwnProperty.call(PAGE_BUILDERS, tab)) {
    throw nfError('Trang dữ liệu không hợp lệ.');
  }
  // Ưu tiên cursor (keyset); offset chỉ là đường tương thích ngược.
  var cursor = body.after !== undefined ? (Number(body.after) || 0) : (Number(body.offset) || 0);
  var page = rawPage(tab, cursor);
  var rows = PAGE_BUILDERS[tab](page.rows);
  stripEmptyValues(rows);
  return {
    ok: true, tab: tab, offset: cursor, after: cursor, nextCursor: page.nextCursor,
    pageSize: PAGE_SIZE, total: page.total, rows: rows,
    rev: (hostRevs()[tab] || 0), v: getVersion()
  };
}

/* ========================== INCOMES =========================== */

function doAddIncome(me, body) {
  var member = str(body.member) || me.id;
  if (memberIds().indexOf(member) === -1) throw new Error('Người kiếm không hợp lệ.');

  var id = safeId(body.id);
  if (findIncome(id)) return { ok: true, duplicate: true };

  appendObject('incomes', {
    id: id,
    amount: cleanAmount(body.amount),
    date: dayValue(body.date) || dayValue(new Date()),
    member: member,
    note: safeText(body.note).slice(0, 120),
    createdBy: me.id,
    createdAt: nowIso(),
    category: manualIncomeCategory(body.category),
    loanId: ''
  });
  return { ok: true };
}

function doUpdateIncome(me, body) {
  var row = findIncome(body.id);
  if (!row) throw new Error('Khoản thu không còn tồn tại.');
  if (str(row.loanId)) throw new Error('Khoản này thuộc sổ vay, sửa trong tab Vay nợ.');
  if (isAutoIncomeCategory(row.category)) throw new Error('Khoản này thuộc sổ vay, sửa trong tab Vay nợ.');

  var member = str(body.member) || str(row.member);
  if (memberIds().indexOf(member) === -1) throw new Error('Người kiếm không hợp lệ.');

  updateById('incomes', body.id, {
    amount: cleanAmount(body.amount),
    date: dayValue(body.date) || dayValue(new Date()),
    member: member,
    note: safeText(body.note).slice(0, 120),
    category: manualIncomeCategory(body.category)
  });
  return { ok: true };
}

function doDeleteIncome(me, body) {
  var row = findIncome(body.id);
  if (!row) throw new Error('Khoản thu không còn tồn tại.');
  if (str(row.loanId)) throw new Error('Khoản này thuộc sổ vay, xoá trong tab Vay nợ.');
  if (str(row.assetId) || str(row.childId) || str(row.childRequestId)) {
    throw new Error('Khoản thu này gắn với tài sản hoặc hạn mức của con nên không xoá được.');
  }
  if (['collect', 'borrow', 'loan_interest', 'asset_sell', 'asset_withdraw', 'child_contribution', 'child_refund'].indexOf(str(row.category)) !== -1) {
    throw new Error('Khoản thu tự sinh từ vay/tài sản/con nên không xoá trực tiếp được.');
  }
  deleteById('incomes', body.id);
  return { ok: true };
}

function findIncome(id) { return findRow('incomes', id); }

/* ========================== EXPENSES ========================== */

function findExpense(id) { return findRow('expenses', id); }

function doAddExpense(me, body) {
  var title = safeText(str(body.title).trim());
  var reason = safeText(str(body.reason).trim());
  if (!title) throw new Error('Nhập tên món cần mua.');
  if (!reason) throw new Error('Nhập lý do mua.');

  var id = safeId(body.id);
  if (findExpense(id)) return { ok: true, duplicate: true };

  var agreed = {};
  memberIds().forEach(function (id) { agreed[id] = id === me.id ? true : null; });

  var amount = cleanAmount(body.amount);
  appendObject('expenses', {
    id: id,
    title: title.slice(0, 80),
    amount: amount,
    category: manualExpenseCategory(body.category),
    reason: reason.slice(0, 300),
    requester: me.id,
    created: nowIso(),
    status: 'pending',
    agreed: JSON.stringify(agreed)
  });
  notifyPush(otherMemberIds(me.id), '💸 Yêu cầu chi mới',
    pushName(me.id) + ' gửi: ' + title.slice(0, 60) + ' · ' + pushMoney(amount),
    'expense-' + id, '#expenses');
  return { ok: true };
}

function doUpdateExpense(me, body) {
  var row = findExpense(body.id);
  if (!row) throw new Error('Yêu cầu không còn tồn tại.');
  if (str(row.loanId)) throw new Error('Khoản này thuộc sổ vay, sửa trong tab Vay nợ.');
  if (num(row.amount) < 0 || str(row.category) === 'card_refund' || str(row.refundOf)) {
    throw new Error('Khoản hoàn tiền không sửa trực tiếp.');
  }
  if (str(row.refundedAt)) throw new Error('Khoản này đã được hoàn tiền nên không sửa được nữa.');
  if (isAutoExpenseCategory(row.category)) throw new Error('Khoản này thuộc sổ vay, sửa trong tab Vay nợ.');
  var status = str(row.status);
  if (['pending', 'approved', 'purchased'].indexOf(status) === -1) {
    throw new Error('Yêu cầu này không sửa được nữa.');
  }

  var isRequester = str(row.requester) === me.id;
  if (!isRequester) {
    if (status !== 'purchased' || (body.paymentMethod === undefined && body.purchasedAt === undefined)) {
      throw new Error('Chỉ người gửi mới sửa được yêu cầu.');
    }
    if (str(row.assetId) || str(row.childId) || str(row.childRequestId)) {
      throw new Error('Khoản này gắn với tài sản hoặc yêu cầu của con, không đổi cách thanh toán tại đây.');
    }
  }

  var patch = {};
  if (isRequester) {
    patch = {
      title: safeText(str(body.title).trim()).slice(0, 80),
      amount: cleanAmount(body.amount),
      category: manualExpenseCategory(body.category),
      reason: safeText(str(body.reason).trim()).slice(0, 300)
    };
    if (!patch.title) throw new Error('Nhập tên món cần mua.');
    if (!patch.reason) throw new Error('Nhập lý do mua.');
    if (status === 'purchased' && str(row.cardPaidAt) && Math.abs(patch.amount - num(row.amount)) > 0.5) {
      throw new Error('Khoản này đã trả sao kê ngày ' + str(row.cardPaidAt) + ' nên không sửa được số tiền nữa.');
    }
  }

  if (status === 'approved' && isRequester) {
    var agreed = {};
    memberIds().forEach(function (id) { agreed[id] = id === me.id ? true : null; });
    patch.status = 'pending';
    patch.agreed = JSON.stringify(agreed);
    patch.approvedAt = '';
  }

  if (status === 'purchased' && body.paymentMethod !== undefined) {
    if (str(row.assetId) || str(row.childId) || str(row.childRequestId)) {
      throw new Error('Khoản này gắn với tài sản hoặc yêu cầu của con, không đổi cách thanh toán tại đây.');
    }
    var method = str(body.paymentMethod) === 'credit' ? 'credit' : 'cash';
    if (method === 'credit') {
      var card = body.cardId ? nfFind('creditCards', str(body.cardId)) : null;
      if (!card) throw new Error('Chọn thẻ tín dụng đã lưu.');
      if (!isOn(card.active) && str(row.cardId) !== str(card.id)) throw new Error('Thẻ này đã ngừng dùng. Chọn thẻ khác.');
      patch.paymentMethod = 'credit';
      patch.cardId = str(card.id);
      // Đổi sang thẻ khác thì khoản này coi như chưa trả sao kê trên thẻ mới.
      if (str(row.cardId) !== str(card.id)) { patch.cardPaidAt = ''; patch.cardCycle = ''; }
    } else {
      patch.paymentMethod = 'cash';
      patch.cardId = '';
      patch.cardPaidAt = '';
      patch.cardCycle = '';
    }
  }

  if (status === 'purchased' && body.purchasedAt !== undefined) {
    if (str(row.assetId) || str(row.childId) || str(row.childRequestId)) {
      throw new Error('Khoản này gắn với tài sản hoặc yêu cầu của con, không sửa ngày mua tại đây.');
    }
    patch.purchasedAt = loanDay(body.purchasedAt, 'mua');
  }

  if (body.cardCycle !== undefined && (str(row.paymentMethod) === 'credit' || str(body.paymentMethod) === 'credit')) {
    var cycleOver = str(body.cardCycle).trim();
    if (cycleOver && !nfValidYmd(cycleOver)) throw new Error('Kỳ sao kê không hợp lệ.');
    patch.cardCycle = cycleOver;
  }

  if (isRequester && isOn(row.urgent) && str(row.urgentAck)) {
    patch.urgentAck = '';
    patch.urgentAckAt = '';
    patch.urgentAckNote = '';
  }

  updateById('expenses', body.id, patch);
  return { ok: true };
}

function doApprove(me, body) {
  var row = findExpense(body.id);
  if (!row) throw new Error('Yêu cầu không còn tồn tại.');
  if (str(row.status) !== 'pending') throw new Error('Yêu cầu đã được xử lý.');

  var agreed = parseAgreed(row.agreed);
  agreed[me.id] = true;

  var ids = memberIds();
  var all = ids.length >= 2 && ids.every(function (id) { return agreed[id] === true; });

  var patch = { agreed: JSON.stringify(agreed) };
  if (all) {
    patch.status = 'approved';
    patch.approvedAt = nowIso();
  }
  updateById('expenses', body.id, patch);
  if (all && str(row.requester) !== me.id) {
    notifyPush([str(row.requester)], '✅ Yêu cầu chi đã được duyệt',
      pushName(me.id) + ' đã duyệt: ' + str(row.title) + ' · ' + pushMoney(row.amount),
      'expense-' + body.id + '-approved', '#expenses');
  }
  return { ok: true, approved: all, approvedAt: patch.approvedAt || '' };
}

/* Duyệt gộp: một lần gọi xử lý lần lượt nhiều yêu cầu, tránh mỗi yêu cầu một vòng mạng. */
var APPROVE_MANY_ACTIONS = {
  approve: 1,
  approveChildRequest: 1,
  urgentChildRequest: 1,
  ackChildUrgent: 1,
  completeChildRequest: 1,
  confirmChildRefund: 1,
  confirmContribution: 1,
  approveAssetTrade: 1,
  completeAssetTrade: 1,
  ackAssetUrgent: 1
};

var APPROVE_MANY_LIMIT = 20;

function approveManySkipped(message) {
  return /đã được xử lý|không còn tồn tại|Không tìm thấy|không còn chờ xác nhận|đã được mua/i.test(str(message));
}

function doApproveMany(me, body) {
  var items = body.items;
  if (!items || !items.length) throw new Error('Không có yêu cầu nào để duyệt.');
  if (items.length > APPROVE_MANY_LIMIT) throw new Error('Mỗi lần chỉ duyệt tối đa ' + APPROVE_MANY_LIMIT + ' yêu cầu.');

  var results = [];
  for (var i = 0; i < items.length; i++) {
    var act = str(items[i] && items[i].act);
    var id = str(items[i] && items[i].id);
    if (APPROVE_MANY_ACTIONS[act] !== 1) {
      results.push({ act: act, id: id, ok: false, error: 'Thao tác không được hỗ trợ để duyệt gộp.' });
      continue;
    }
    try {
      var res = dispatch(act, me, { id: id, ok: true, note: '' });
      results.push({ act: act, id: id, ok: true, data: res || { ok: true } });
    } catch (err) {
      var msg = str((err && err.message) || err);
      if (approveManySkipped(msg)) {
        results.push({ act: act, id: id, ok: true, skipped: true, message: msg });
      } else {
        results.push({ act: act, id: id, ok: false, error: msg });
      }
    }
  }
  return { ok: true, results: results };
}

function doReject(me, body) {
  var row = findExpense(body.id);
  if (!row) throw new Error('Yêu cầu không còn tồn tại.');
  if (str(row.status) !== 'pending') throw new Error('Yêu cầu đã được xử lý.');

  var agreed = parseAgreed(row.agreed);
  agreed[me.id] = false;

  var note = safeText(str(body.reason).trim()).slice(0, 200);
  var rejectedAt = nowIso();
  updateById('expenses', body.id, {
    status: 'rejected',
    agreed: JSON.stringify(agreed),
    rejectedBy: me.id,
    rejectedAt: rejectedAt,
    rejectNote: note
  });
  if (str(row.requester) !== me.id) {
    notifyPush([str(row.requester)], '❌ Yêu cầu chi bị từ chối',
      pushName(me.id) + ' từ chối: ' + str(row.title) + ' · ' + pushMoney(row.amount) + (note ? ' — ' + note : ''),
      'expense-' + body.id + '-rejected', '#expenses');
  }
  return { ok: true, rejectedAt: rejectedAt, rejectNote: note };
}

function doCancel(me, body) {
  var row = findExpense(body.id);
  if (!row) throw new Error('Yêu cầu không còn tồn tại.');

  var status = str(row.status);
  if (status === 'pending') {
    if (str(row.requester) !== me.id) throw new Error('Chỉ người gửi mới huỷ được yêu cầu đang chờ.');
  } else if (status === 'approved') {
    // Sau khi cả hai duyệt, ai cũng huỷ được nếu không cần nữa.
  } else {
    throw new Error('Yêu cầu này không huỷ được nữa.');
  }

  var reason = safeText(str(body.reason).trim()).slice(0, 200);
  if (status === 'approved' && !reason) throw new Error('Nhập lý do huỷ.');

  var cancelledAt = nowIso();
  updateById('expenses', body.id, {
    status: 'cancelled',
    cancelledBy: me.id,
    cancelledAt: cancelledAt,
    cancelReason: reason
  });
  notifyPush(otherMemberIds(me.id), '🚫 Yêu cầu chi đã huỷ',
    pushName(me.id) + ' đã huỷ: ' + str(row.title) + ' · ' + pushMoney(row.amount) + (reason ? ' — ' + reason : ''),
    'expense-' + body.id + '-cancelled', '#expenses');
  return { ok: true, cancelledAt: cancelledAt, cancelReason: reason };
}

function nfPaymentPatch(body) {
  var method = str(body.paymentMethod);
  if (method !== 'cash' && method !== 'credit') throw new Error('Chọn phương thức thanh toán.');
  if (method !== 'credit') return { paymentMethod: 'cash', cardId: '', cardPaidAt: '', cardCycle: '' };
  var cardId = str(body.cardId);
  var card = cardId ? nfFind('creditCards', cardId) : null;
  if (!card) throw new Error('Chọn thẻ tín dụng đã lưu.');
  if (!isOn(card.active)) throw new Error('Thẻ này đã ngừng dùng. Chọn thẻ khác.');
  return { paymentMethod: 'credit', cardId: str(card.id), cardPaidAt: '', cardCycle: '' };
}

function nfPurchaseMoment(row, pay, body) {
  // 'request': tính chi tiêu vào ngày tạo yêu cầu; 'purchase': ngày bấm xác nhận mua.
  // Mặc định tiền mặt = ngày mua, thẻ tín dụng = ngày yêu cầu; UI vẫn cho đổi.
  var dateType = str(body.dateType);
  if (dateType && dateType !== 'purchase' && dateType !== 'request') {
    throw new Error('Cách tính ngày không hợp lệ.');
  }
  if (!dateType) dateType = pay.paymentMethod === 'credit' ? 'request' : 'purchase';
  if (dateType === 'request') {
    var created = isoValue(row.created);
    if (created) return { purchasedAt: created, dateType: 'request' };
    return { purchasedAt: nowIso(), dateType: 'purchase' };
  }
  return { purchasedAt: nowIso(), dateType: 'purchase' };
}

function doPurchase(me, body) {
  var row = findExpense(body.id);
  if (!row) throw new Error('Yêu cầu không còn tồn tại.');
  if (str(row.status) !== 'approved') throw new Error('Chỉ ghi nhận đã mua khi yêu cầu đã được duyệt.');

  var pay = nfPaymentPatch(body);
  var moment = nfPurchaseMoment(row, pay, body);
  updateById('expenses', body.id, {
    status: 'purchased',
    purchasedAt: moment.purchasedAt,
    paymentMethod: pay.paymentMethod,
    cardId: pay.cardId,
    cardPaidAt: pay.cardPaidAt,
    cardCycle: pay.cardCycle
  });
  return { ok: true, purchasedAt: moment.purchasedAt, dateType: moment.dateType, paymentMethod: pay.paymentMethod, cardId: pay.cardId, cardPaidAt: pay.cardPaidAt };
}

function doUnpurchaseExpense(me, body) {
  nfParent(me);
  var row = findExpense(body.id);
  if (!row) throw new Error('Yêu cầu không còn tồn tại.');
  if (str(row.status) !== 'purchased') throw new Error('Chỉ sửa được khoản đã mua thành chưa mua.');
  if (num(row.amount) < 0 || str(row.category) === 'card_refund' || str(row.refundOf)) {
    throw new Error('Khoản hoàn tiền không sửa thành chưa mua được.');
  }
  if (str(row.refundedAt)) throw new Error('Khoản này đã được hoàn tiền nên không sửa thành chưa mua được nữa.');
  if (str(row.loanId) || str(row.assetId) || str(row.childId) || str(row.childRequestId)) {
    throw new Error('Khoản này gắn với sổ vay, tài sản hoặc yêu cầu của con nên không sửa trạng thái tại đây.');
  }
  if (str(row.cardPaidAt)) throw new Error('Thẻ đã trả sao kê cho khoản này nên không sửa thành chưa mua được nữa.');

  var urgent = isOn(row.urgent);
  var patch = {
    status: urgent ? 'pending' : 'approved',
    purchasedAt: '',
    paymentMethod: 'cash',
    cardId: '',
    cardPaidAt: '',
    cardCycle: ''
  };
  if (urgent) {
    var agreed = {};
    agreed[str(row.requester) || me.id] = true;
    patch.urgent = '';
    patch.urgentAt = '';
    patch.urgentBy = '';
    patch.urgentAck = '';
    patch.urgentAckAt = '';
    patch.urgentAckNote = '';
    patch.agreed = JSON.stringify(agreed);
  }
  updateById('expenses', body.id, patch);
  return { ok: true, status: patch.status };
}

function doUrgentPurchase(me, body) {
  var row = findExpense(body.id);
  if (!row) throw new Error('Yêu cầu không còn tồn tại.');

  var status = str(row.status);
  if (status === 'purchased' && isOn(row.urgent)) {
    return {
      ok: true,
      duplicate: true,
      purchasedAt: isoValue(row.purchasedAt),
      urgentAt: isoValue(row.urgentAt),
      paymentMethod: str(row.paymentMethod) === 'credit' ? 'credit' : 'cash',
      cardId: str(row.cardId),
      cardPaidAt: isoValue(row.cardPaidAt)
    };
  }
  if (status !== 'pending') throw new Error('Chỉ chi gấp được yêu cầu đang chờ duyệt.');

  var agreed = parseAgreed(row.agreed);
  agreed[me.id] = true;

  var urgentAt = nowIso();
  var pay = nfPaymentPatch(body);
  var moment = nfPurchaseMoment(row, pay, body);
  updateById('expenses', body.id, {
    status: 'purchased',
    purchasedAt: moment.purchasedAt,
    urgent: '1',
    urgentAt: urgentAt,
    urgentBy: me.id,
    urgentAck: '',
    urgentAckAt: '',
    urgentAckNote: '',
    paymentMethod: pay.paymentMethod,
    cardId: pay.cardId,
    cardPaidAt: pay.cardPaidAt,
    cardCycle: pay.cardCycle,
    agreed: JSON.stringify(agreed)
  });
  notifyPush(otherMemberIds(me.id), '🚨 Chi gấp cần xác nhận',
    pushName(me.id) + ' đã chi gấp: ' + str(row.title) + ' · ' + pushMoney(row.amount),
    'expense-' + body.id + '-urgent', '#expenses');
  return { ok: true, purchasedAt: moment.purchasedAt, urgentAt: urgentAt, dateType: moment.dateType, paymentMethod: pay.paymentMethod, cardId: pay.cardId, cardPaidAt: pay.cardPaidAt };
}

function doUrgentAck(me, body) {
  var row = findExpense(body.id);
  if (!row) throw new Error('Yêu cầu không còn tồn tại.');
  if (!isOn(row.urgent) || str(row.status) !== 'purchased') {
    throw new Error('Khoản này không phải khoản chi gấp.');
  }
  if (str(row.urgentBy) === me.id) throw new Error('Người chi gấp không tự xác nhận.');

  var ok = body.ok === true || body.ok === 'true' || body.ok === 1 || body.ok === '1';
  var note = safeText(str(body.note).trim()).slice(0, 200);
  if (!ok && !note) throw new Error('Nhập lý do phản đối.');

  var ackAt = nowIso();
  var agreed = parseAgreed(row.agreed);
  agreed[me.id] = ok;

  updateById('expenses', body.id, {
    urgentAck: ok ? 'ok' : 'no',
    urgentAckAt: ackAt,
    urgentAckNote: note,
    agreed: JSON.stringify(agreed)
  });
  var ackTarget = str(row.urgentBy) || str(row.requester);
  if (ackTarget && ackTarget !== me.id) {
    notifyPush([ackTarget], ok ? '✅ Đã xác nhận chi gấp' : '⚠️ Có phản hồi về chi gấp',
      pushName(me.id) + (ok ? ' đã xác nhận: ' : ' phản đối: ') + str(row.title) + ' · ' + pushMoney(row.amount) + (note ? ' — ' + note : ''),
      'expense-' + body.id + '-ack', '#expenses');
  }
  return {
    ok: true,
    urgentAck: ok ? 'ok' : 'no',
    urgentAckAt: ackAt,
    urgentAckNote: note
  };
}

function doDeleteExpense(me, body) {
  var row = findExpense(body.id);
  if (!row) throw new Error('Yêu cầu không còn tồn tại.');
  if (str(row.loanId)) throw new Error('Khoản này thuộc sổ vay, xoá trong tab Vay nợ.');
  if (str(row.refundOf)) throw new Error('Khoản hoàn tiền tự sinh không xoá trực tiếp được.');
  if (str(row.refundedAt)) throw new Error('Khoản này đã được hoàn tiền nên không xoá được.');
  if (str(row.assetId) || str(row.childId) || str(row.childRequestId)) {
    throw new Error('Khoản này gắn với tài sản hoặc hạn mức của con nên không xoá được. Hãy hoàn tác giao dịch liên quan trong mục Tài sản/Con.');
  }
  deleteById('expenses', body.id);
  return { ok: true };
}

function doSaveCreditCard(me, body) {
  nfParent(me);
  var bank = str(body.bank).trim().slice(0, 40);
  var name = str(body.name).trim().slice(0, 40);
  var last4 = str(body.last4).replace(/[^\d]/g, '').slice(-4);
  if (!bank) throw new Error('Nhập ngân hàng.');
  if (last4.length !== 4) throw new Error('Nhập đúng 4 số cuối của thẻ. Không nhập đủ số thẻ hay CVV.');
  var owner = str(body.owner);
  if (owner && memberIds().indexOf(owner) === -1) owner = me.id;
  var statementDay = Math.min(28, Math.max(0, Math.floor(num(body.statementDay)) || 0));
  var dueDay = Math.min(28, Math.max(0, Math.floor(num(body.dueDay)) || 0));
  var note = str(body.note).trim().slice(0, 120);
  if (body.id) {
    var existing = nfFind('creditCards', body.id);
    if (!existing) throw new Error('Thẻ không còn tồn tại.');
    var active = body.active === undefined ? existing.active : (body.active ? '1' : '');
    var patch = { bank: bank, name: name, last4: last4, owner: owner || me.id, statementDay: statementDay, dueDay: dueDay, note: note, active: active };
    nfPatch('creditCards', existing.id, patch);
    return { ok: true, card: Object.assign({}, existing, patch) };
  }
  var row = {
    id: nfUuid('card'), bank: bank, name: name, last4: last4, owner: owner || me.id,
    statementDay: statementDay, dueDay: dueDay, note: note, active: '1',
    createdAt: nfNow(), createdBy: me.id
  };
  nfInsert('creditCards', row);
  return { ok: true, card: row };
}

function doDeleteCreditCard(me, body) {
  nfParent(me);
  var card = nfFind('creditCards', body.cardId || body.id);
  if (!card) throw new Error('Thẻ không còn tồn tại.');
  var used = host.queryRows
    ? host.queryRows('expenses', { cardId: str(card.id) }).length > 0
    : readRows('expenses').some(function (r) { return str(r.cardId) === str(card.id); });
  if (used) throw new Error('Thẻ đã có khoản chi gắn vào nên không xoá được. Hãy sửa thẻ hoặc đặt trạng thái Ngừng dùng.');
  deleteById('creditCards', card.id);
  return { ok: true };
}

function nfCardStatementDay(card) {
  var d = Math.floor(num(card && card.statementDay));
  if (!(d >= 1)) d = 1;
  return Math.min(28, d);
}

function nfDayParts(value) {
  var s = dayValue(value);
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
  if (!m) return null;
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

function nfYmdFromUtc(dateObj) {
  return dateObj.getUTCFullYear() + '-' + String(dateObj.getUTCMonth() + 1).padStart(2, '0') + '-' + String(dateObj.getUTCDate()).padStart(2, '0');
}

// Kỳ sao kê kết thúc vào ngày statementDay hằng tháng: gồm từ ngày
// statementDay tháng trước tới hết ngày liền trước statementDay tháng này.
function nfCardCycle(card, value) {
  var p = nfDayParts(value) || nfDayParts(new Date());
  if (!p) p = nfDayParts('2026-01-01');
  var s = nfCardStatementDay(card);
  var closeY = p.y, closeM = p.m;
  if (p.d >= s) {
    closeM += 1;
    if (closeM > 12) { closeM = 1; closeY += 1; }
  }
  var startY = closeY, startM = closeM - 1;
  if (startM < 1) { startM = 12; startY -= 1; }
  var close = new Date(Date.UTC(closeY, closeM - 1, s));
  var start = new Date(Date.UTC(startY, startM - 1, s));
  var end = new Date(close.getTime() - 86400000);
  return { key: nfYmdFromUtc(close), start: nfYmdFromUtc(start), end: nfYmdFromUtc(end), statementDay: s };
}

function nfValidYmd(value) {
  var s = str(value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  var d = new Date(s + 'T00:00:00.000Z');
  return !isNaN(d.getTime()) && nfYmdFromUtc(d) === s;
}

function nfCycleFromKey(key) {
  var p = nfDayParts(key);
  if (!p) return null;
  var startM = p.m - 1, startY = p.y;
  if (startM < 1) { startM = 12; startY -= 1; }
  var close = new Date(Date.UTC(p.y, p.m - 1, p.d));
  var start = new Date(Date.UTC(startY, startM - 1, p.d));
  var end = new Date(close.getTime() - 86400000);
  return { key: nfYmdFromUtc(close), start: nfYmdFromUtc(start), end: nfYmdFromUtc(end), statementDay: p.d };
}

// Kỳ sao kê của một khoản thẻ: có thể gán đè kỳ (cardCycle) khi giao dịch
// ngày thường nhưng ngân hàng hạch toán sang sao kê kế tiếp.
function nfExpenseCycle(card, row) {
  var override = str(row && row.cardCycle);
  if (override && nfValidYmd(override)) return nfCycleFromKey(override) || nfCardCycle(card, override);
  return nfCardCycle(card, (row && (row.purchasedAt || row.created)) || '');
}

function doAddCardCredit(me, body) {
  nfParent(me);
  var card = nfFind('creditCards', body.cardId || body.id);
  if (!card) throw new Error('Thẻ không còn tồn tại.');
  var amount = cleanAmount(body.amount);
  var title = safeText(str(body.title).trim()).slice(0, 80);
  if (!title) throw new Error('Nhập nội dung hoàn tiền.');
  var date = dayValue(body.date);
  if (!validDay(date)) date = dayValue(new Date());
  var id = safeId(body.id);
  if (findExpense(id)) return { ok: true, duplicate: true, id: id };
  var agreed = {};
  memberIds().forEach(function (mid) { agreed[mid] = true; });
  var cycle = nfCardCycle(card, date);
  var row = {
    id: id,
    title: title,
    amount: -amount,
    category: 'card_refund',
    reason: 'Hoàn tiền giao dịch thẻ',
    requester: me.id,
    created: nowIso(),
    status: 'purchased',
    approvedAt: nowIso(),
    purchasedAt: date,
    agreed: JSON.stringify(agreed),
    paymentMethod: 'credit',
    cardId: str(card.id),
    cardPaidAt: ''
  };
  appendObject('expenses', row);
  return { ok: true, id: id, amount: row.amount, purchasedAt: date, cardId: row.cardId, cycle: cycle.key };
}

function doPayCreditCardStatement(me, body) {
  nfParent(me);
  // Client gửi 'cardId', bản cũ đọc 'id' — nhận cả hai để không vỡ luồng trả sao kê.
  var card = nfFind('creditCards', body.cardId || body.id);
  if (!card) throw new Error('Thẻ không còn tồn tại.');
  var paidAt = nfDay(body.date);
  var cycleArg = str(body.cycle || body.cycleKey || body.statementCycle);
  if (cycleArg && !nfValidYmd(cycleArg)) {
    throw new Error('Kỳ sao kê không hợp lệ.');
  }
  if (cycleArg && cycleArg > dayValue(new Date())) {
    throw new Error('Kỳ sao kê chưa chốt, chưa thể ghi đã trả.');
  }
  var count = 0;
  var amount = 0;
  var cardRows = host.queryRows
    ? host.queryRows('expenses', { cardId: str(card.id), status: 'purchased', paymentMethod: 'credit' })
    : readRows('expenses').filter(function (r) { return str(r.cardId) === str(card.id); });
  cardRows.forEach(function (r) {
    if (str(r.cardId) === str(card.id) && str(r.status) === 'purchased' &&
        str(r.paymentMethod) === 'credit' && !str(r.cardPaidAt)) {
      if (cycleArg && nfExpenseCycle(card, r).key !== cycleArg) return;
      updateById('expenses', r.id, { cardPaidAt: paidAt });
      count++;
      amount += num(r.amount);
    }
  });
  return { ok: true, count: count, amount: amount, cardPaidAt: paidAt, cycle: cycleArg };
}

function doRefundExpense(me, body) {
  nfParent(me);
  var row = findExpense(body.id);
  if (!row) throw new Error('Khoản chi không còn tồn tại.');
  if (str(row.status) !== 'purchased') throw new Error('Chỉ hoàn tiền khoản đã mua.');
  var amount = num(row.amount);
  if (!(amount > 0) || str(row.category) === 'card_refund' || str(row.refundOf)) {
    throw new Error('Khoản này không thể hoàn tiền.');
  }
  if (str(row.refundedAt) || str(row.refundId)) throw new Error('Khoản này đã được hoàn tiền.');
  if (str(row.loanId) || str(row.assetId) || str(row.childId) || str(row.childRequestId)) {
    throw new Error('Khoản này gắn với sổ vay, tài sản hoặc yêu cầu của con nên hoàn tiền tại mục tương ứng.');
  }
  if (isAutoExpenseCategory(row.category)) throw new Error('Khoản này thuộc sổ vay, không hoàn tiền tại đây.');

  var refundId = nfUuid('refund');
  var now = nowIso();
  var today = dayValue(new Date());
  var isCredit = str(row.paymentMethod) === 'credit';
  var cycle = '';
  var refundRow;

  if (isCredit) {
    var cardId = str(row.cardId);
    var card = cardId ? nfFind('creditCards', cardId) : null;
    if (!card) throw new Error('Thẻ của khoản chi không còn tồn tại.');
    if (!str(row.cardPaidAt)) {
      // Chưa trả sao kê: hoàn tiền vào đúng kỳ đang còn nợ của khoản chi để giảm dư nợ hiện tại.
      cycle = nfExpenseCycle(card, row).key;
    } else {
      // Đã trả sao kê: không đụng kỳ cũ, đưa hoàn tiền vào kỳ sao kê kế tiếp.
      cycle = nfCardCycle(card, today).key;
    }
    refundRow = {
      id: refundId,
      title: ('Hoàn tiền thẻ: ' + str(row.title)).slice(0, 80),
      amount: -amount,
      category: 'card_refund',
      reason: 'Hoàn tiền khoản chi thẻ',
      requester: str(row.requester) || me.id,
      created: now,
      status: 'purchased',
      approvedAt: now,
      purchasedAt: today,
      agreed: allAgreed(),
      paymentMethod: 'credit',
      cardId: cardId,
      cardPaidAt: '',
      cardCycle: cycle,
      refundOf: str(row.id)
    };
  } else {
    var category = EXPENSE_MANUAL_CATEGORIES.indexOf(str(row.category)) !== -1 ? str(row.category) : 'other';
    refundRow = {
      id: refundId,
      title: ('Hoàn tiền: ' + str(row.title)).slice(0, 80),
      amount: -amount,
      category: category,
      reason: ('Hoàn tiền khoản chi: ' + str(row.title)).slice(0, 300),
      requester: str(row.requester) || me.id,
      created: now,
      status: 'purchased',
      approvedAt: now,
      purchasedAt: today,
      agreed: allAgreed(),
      paymentMethod: 'cash',
      cardId: '',
      cardPaidAt: '',
      cardCycle: '',
      refundOf: str(row.id)
    };
  }

  appendObject('expenses', refundRow);
  updateById('expenses', row.id, { refundedAt: now, refundId: refundId });
  notifyPush(otherMemberIds(me.id), '↩️ Đã hoàn tiền khoản chi',
    pushName(me.id) + ' hoàn tiền: ' + str(row.title) + ' · ' + pushMoney(amount),
    'expense-' + row.id + '-refund', '#expenses');
  return {
    ok: true,
    refundId: refundId,
    refundedAt: now,
    amount: refundRow.amount,
    paymentMethod: refundRow.paymentMethod,
    cardId: refundRow.cardId,
    cardCycle: cycle,
    refund: buildExpenses([refundRow])[0]
  };
}

/* =========================== LOANS ============================ */

function mapLoan(r) {
  return {
    id: str(r.id),
    type: str(r.type) || 'lend',
    person: str(r.person),
    amount: num(r.amount),
    date: dayValue(r.date),
    dueDate: dayValue(r.dueDate),
    note: str(r.note),
    createdBy: str(r.createdBy),
    createdAt: isoValue(r.createdAt),
    updatedAt: isoValue(r.updatedAt),
    cashId: str(r.cashId)
  };
}

function mapLoanPayment(r) {
  return {
    id: str(r.id),
    loanId: str(r.loanId),
    amount: num(r.amount),
    date: dayValue(r.date),
    note: str(r.note),
    createdBy: str(r.createdBy),
    createdAt: isoValue(r.createdAt),
    cashId: str(r.cashId)
  };
}

function mapLoanInterest(r) {
  return {
    id: str(r.id),
    loanId: str(r.loanId),
    amount: num(r.amount),
    date: dayValue(r.date),
    note: str(r.note),
    mode: str(r.mode) === 'capitalize' ? 'capitalize' : 'pay',
    createdBy: str(r.createdBy),
    createdAt: isoValue(r.createdAt),
    cashId: str(r.cashId)
  };
}

function findLoan(id) { return findRow('loans', id); }

function findLoanPayment(id) { return findRow('loanPayments', id); }

function loanPayments(loanId) {
  if (host.queryRows) return host.queryRows('loanPayments', { loanId: String(loanId) });
  return readRows('loanPayments').filter(function (r) {
    return str(r.loanId) === String(loanId);
  });
}

function loanPaid(loanId) {
  return loanPayments(loanId).reduce(function (s, p) { return s + num(p.amount); }, 0);
}

function findLoanInterest(id) { return findRow('loanInterests', id); }

function loanInterests(loanId) {
  if (host.queryRows) return host.queryRows('loanInterests', { loanId: String(loanId) });
  return readRows('loanInterests').filter(function (r) {
    return str(r.loanId) === String(loanId);
  });
}

function loanInterestTotal(loanId, mode) {
  return loanInterests(loanId)
    .filter(function (r) { return str(r.mode) === mode; })
    .reduce(function (s, r) { return s + num(r.amount); }, 0);
}

function loanPrincipal(loanId) {
  var row = findLoan(loanId);
  if (!row) return 0;
  return num(row.amount) + loanInterestTotal(loanId, 'capitalize');
}

function loanType(value) {
  var type = str(value);
  if (type !== 'lend' && type !== 'borrow') throw new Error('Loại khoản vay không hợp lệ.');
  return type;
}

function loanPerson(value) {
  var person = safeText(str(value).trim()).slice(0, 60);
  if (!person) throw new Error('Nhập tên người vay / cho vay.');
  return person;
}

function loanNote(value) {
  return safeText(str(value).trim()).slice(0, 200);
}

function loanDay(value, label) {
  var day = dayValue(value);
  if (!validDay(day)) throw new Error('Ngày ' + label + ' không hợp lệ.');
  return day;
}

function buildLoanCash(loan, me) {
  var cashId = Utilities.getUuid();
  var now = nowIso();
  if (loan.type === 'lend') {
    appendObject('expenses', {
      id: cashId,
      title: 'Cho ' + loan.person + ' vay',
      amount: loan.amount,
      category: 'lend',
      reason: loan.note || 'Khoản cho vay',
      requester: me.id,
      created: now,
      status: 'purchased',
      agreed: allAgreed(),
      purchasedAt: loan.date,
      loanId: loan.id
    });
  } else {
    appendObject('incomes', {
      id: cashId,
      amount: loan.amount,
      date: loan.date,
      member: me.id,
      note: 'Vay ' + loan.person + (loan.note ? ' · ' + loan.note : ''),
      createdBy: me.id,
      createdAt: now,
      category: 'borrow',
      loanId: loan.id
    });
  }
  return cashId;
}

function doAddLoan(me, body) {
  var id = safeId(body.id);
  if (findLoan(id)) return { ok: true, duplicate: true };

  var loan = {
    id: id,
    type: loanType(body.type),
    person: loanPerson(body.person),
    amount: cleanAmount(body.amount),
    date: loanDay(body.date || new Date(), 'vay'),
    dueDate: body.dueDate ? loanDay(body.dueDate, 'hạn trả') : '',
    note: loanNote(body.note),
    createdBy: me.id,
    createdAt: nowIso(),
    updatedAt: nowIso(),
    cashId: ''
  };

  var cashId = buildLoanCash(loan, me);
  loan.cashId = cashId;
  try {
    appendObject('loans', loan);
  } catch (err) {
    try { deleteIfExists(loan.type === 'lend' ? 'expenses' : 'incomes', cashId); } catch (e) { /* ignore */ }
    throw err;
  }
  return { ok: true, loan: mapLoanWithInterests(id) };
}

function doUpdateLoan(me, body) {
  var row = findLoan(body.id);
  if (!row) throw new Error('Khoản vay không còn tồn tại.');

  var type = str(row.type) || 'lend';
  var person = loanPerson(body.person === undefined ? row.person : body.person);
  var dueDate = body.dueDate ? loanDay(body.dueDate, 'hạn trả') : '';
  var note = loanNote(body.note === undefined ? row.note : body.note);
  var amount = num(row.amount);
  var date = dayValue(row.date);

  if (!validDay(date)) date = dayValue(new Date());

  var payments = loanPayments(row.id);
  var newAmount = body.amount === undefined ? amount : cleanAmount(body.amount);
  var newDate = body.date === undefined ? date : loanDay(body.date, 'vay');

  if ((newAmount !== amount || newDate !== date) && payments.length) {
    throw new Error('Đã có lần trả/thu, không sửa được số tiền hoặc ngày vay. Xoá khoản vay rồi tạo lại.');
  }

  var cashId = str(row.cashId);
  var cash = cashId
    ? (type === 'lend' ? findExpense(cashId) : findIncome(cashId))
    : null;
  if (cashId && !cash) throw new Error('Không tìm thấy khoản tiền liên kết.');

  if (cashId) {
    if (type === 'lend') {
      updateById('expenses', cashId, {
        title: 'Cho ' + person + ' vay',
        reason: note || 'Khoản cho vay',
        amount: newAmount,
        purchasedAt: newDate
      });
    } else {
      updateById('incomes', cashId, {
        amount: newAmount,
        date: newDate,
        note: 'Vay ' + person + (note ? ' · ' + note : '')
      });
    }
  }

  updateById('loans', row.id, {
    person: person,
    amount: newAmount,
    date: newDate,
    dueDate: dueDate,
    note: note,
    updatedAt: nowIso()
  });
  return { ok: true, loan: mapLoanWithInterests(row.id) };
}

function doDeleteLoan(me, body) {
  var row = findLoan(body.id);
  if (!row) throw new Error('Khoản vay không còn tồn tại.');

  var type = str(row.type) || 'lend';
  var payments = loanPayments(row.id);
  payments.forEach(function (p) {
    deleteIfExists(type === 'lend' ? 'incomes' : 'expenses', str(p.cashId));
    deleteIfExists('loanPayments', str(p.id));
  });
  loanInterests(row.id).forEach(function (entry) {
    deleteIfExists(type === 'lend' ? 'incomes' : 'expenses', str(entry.cashId));
    deleteIfExists('loanInterests', str(entry.id));
  });
  deleteIfExists(type === 'lend' ? 'expenses' : 'incomes', str(row.cashId));
  deleteIfExists('loans', row.id);
  return { ok: true };
}

function doAddLoanPayment(me, body) {
  var id = safeId(body.id);
  if (findLoanPayment(id)) return { ok: true, duplicate: true };

  var row = findLoan(body.loanId);
  if (!row) throw new Error('Khoản vay không còn tồn tại.');

  var type = str(row.type) || 'lend';
  var person = str(row.person);
  var principal = num(row.amount) + loanInterestTotal(row.id, 'capitalize');
  var paid = loanPaid(row.id);
  var remaining = principal - paid;
  if (remaining <= 0) throw new Error('Khoản vay này đã tất toán.');

  var amount = cleanAmount(body.amount);
  if (amount > remaining) {
    throw new Error('Số tiền vượt quá số còn lại (' + formatVnd(remaining) + ' ₫).');
  }

  var date = loanDay(body.date || new Date(), 'trả');
  var note = loanNote(body.note);
  var cashId = Utilities.getUuid();
  var now = nowIso();

  if (type === 'lend') {
    appendObject('incomes', {
      id: cashId,
      amount: amount,
      date: date,
      member: me.id,
      note: 'Thu nợ ' + person + (note ? ' · ' + note : ''),
      createdBy: me.id,
      createdAt: now,
      category: 'collect',
      loanId: row.id
    });
  } else {
    appendObject('expenses', {
      id: cashId,
      title: 'Trả nợ ' + person,
      amount: amount,
      category: 'repay',
      reason: note || 'Trả nợ',
      requester: me.id,
      created: now,
      status: 'purchased',
      agreed: allAgreed(),
      purchasedAt: date,
      loanId: row.id
    });
  }

  var payment = {
    id: id,
    loanId: row.id,
    amount: amount,
    date: date,
    note: note,
    createdBy: me.id,
    createdAt: now,
    cashId: cashId
  };
  try {
    appendObject('loanPayments', payment);
  } catch (err) {
    try { deleteIfExists(type === 'lend' ? 'incomes' : 'expenses', cashId); } catch (e) { /* ignore */ }
    throw err;
  }

  return {
    ok: true,
    payment: mapLoanPayment(findLoanPayment(id)),
    remaining: remaining - amount
  };
}

function doDeleteLoanPayment(me, body) {
  var payment = findLoanPayment(body.id);
  if (!payment) throw new Error('Lần trả không còn tồn tại.');

  var row = findLoan(payment.loanId);
  if (!row) throw new Error('Khoản vay không còn tồn tại.');

  var type = str(row.type) || 'lend';
  deleteIfExists(type === 'lend' ? 'incomes' : 'expenses', str(payment.cashId));
  deleteIfExists('loanPayments', str(payment.id));

  var remaining = loanPrincipal(row.id) - loanPaid(row.id);
  return { ok: true, remaining: Math.max(0, remaining) };
}

function mapLoanWithInterests(id) {
  var row = findLoan(id);
  if (!row) return null;
  var loan = mapLoan(row);
  loan.interests = loanInterests(id).map(mapLoanInterest);
  return loan;
}

function syncLoanInterestCash(loan, entry, me) {
  var cashId = str(entry.cashId);
  if (entry.mode === 'capitalize') {
    if (cashId) {
      deleteIfExists(loan.type === 'lend' ? 'incomes' : 'expenses', cashId);
    }
    return '';
  }

  var owner = str(loan.createdBy) || me.id;
  var now = str(entry.createdAt) || nowIso();
  var newCashId = cashId || Utilities.getUuid();

  if (loan.type === 'lend') {
    var note = 'Lãi cho vay ' + str(loan.person) + (entry.note ? ' · ' + entry.note : '');
    if (cashId && findIncome(cashId)) {
      updateById('incomes', cashId, {
        amount: entry.amount,
        date: entry.date,
        member: owner,
        note: note,
        category: 'loan_interest',
        loanId: loan.id
      });
    } else {
      appendObject('incomes', {
        id: newCashId,
        amount: entry.amount,
        date: entry.date,
        member: owner,
        note: note,
        createdBy: me.id,
        createdAt: now,
        category: 'loan_interest',
        loanId: loan.id
      });
    }
    return newCashId;
  }

  var reason = entry.note || 'Lãi đi vay';
  if (cashId && findExpense(cashId)) {
    updateById('expenses', cashId, {
      title: 'Lãi đi vay ' + str(loan.person),
      amount: entry.amount,
      category: 'loan_interest',
      reason: reason,
      requester: owner,
      purchasedAt: entry.date,
      loanId: loan.id
    });
  } else {
    appendObject('expenses', {
      id: newCashId,
      title: 'Lãi đi vay ' + str(loan.person),
      amount: entry.amount,
      category: 'loan_interest',
      reason: reason,
      requester: owner,
      created: now,
      status: 'purchased',
      agreed: allAgreed(),
      approvedAt: entry.date,
      purchasedAt: entry.date,
      loanId: loan.id
    });
  }
  return newCashId;
}

function doSaveLoanInterest(me, body) {
  var loan = findLoan(body.loanId);
  if (!loan) throw new Error('Khoản vay không còn tồn tại.');

  var existing = body.id ? findLoanInterest(safeId(body.id)) : null;
  if (existing && str(existing.loanId) !== str(loan.id)) {
    throw new Error('Lần lãi không thuộc khoản vay này.');
  }

  var record = {
    id: existing ? str(existing.id) : Utilities.getUuid(),
    loanId: str(loan.id),
    amount: cleanAmount(body.amount),
    date: loanDay(body.date || new Date(), 'lãi'),
    note: loanNote(body.note),
    mode: body.mode === undefined && existing
      ? (str(existing.mode) === 'capitalize' ? 'capitalize' : 'pay')
      : (str(body.mode) === 'capitalize' ? 'capitalize' : 'pay'),
    createdBy: existing ? str(existing.createdBy) : me.id,
    createdAt: existing ? str(existing.createdAt) : nowIso(),
    cashId: existing ? str(existing.cashId) : ''
  };

  var cashId = syncLoanInterestCash(loan, record, me);
  record.cashId = cashId;

  try {
    if (existing) {
      updateById('loanInterests', record.id, record);
    } else {
      appendObject('loanInterests', record);
    }
  } catch (err) {
    if (!existing && cashId) {
      try { deleteIfExists(loan.type === 'lend' ? 'incomes' : 'expenses', cashId); } catch (e) { /* ignore */ }
    }
    throw err;
  }

  return {
    ok: true,
    interest: mapLoanInterest(findLoanInterest(record.id)),
    loan: mapLoanWithInterests(loan.id)
  };
}

function doDeleteLoanInterest(me, body) {
  var entry = findLoanInterest(body.id);
  if (!entry) throw new Error('Lần lãi không còn tồn tại.');

  var loan = findLoan(entry.loanId);
  if (!loan) throw new Error('Khoản vay không còn tồn tại.');
  if (body.loanId && str(body.loanId) !== str(loan.id)) {
    throw new Error('Lần lãi không thuộc khoản vay này.');
  }

  var type = str(loan.type) || 'lend';
  deleteIfExists(type === 'lend' ? 'incomes' : 'expenses', str(entry.cashId));
  deleteIfExists('loanInterests', str(entry.id));

  var remaining = loanPrincipal(loan.id) - loanPaid(loan.id);
  return { ok: true, remaining: Math.max(0, remaining) };
}

/* =========================== BUDGETS ========================== */

function doSaveBudgets(me, body) {
  var list = body.budgets;
  if (!Array.isArray(list)) throw new Error('Dữ liệu ngân sách không hợp lệ.');

  var now = nowIso();
  var budgetMap = {};
  list.forEach(function (item) {
    if (!item) return;
    var category = str(item.category);
    if (CONSUMPTION_CATEGORIES.indexOf(category) === -1) return;
    var amount = Math.round(num(item.amount));
    if (!(amount > 0)) return;
    budgetMap[category] = amount;
  });

  var rows = [];
  Object.keys(budgetMap).forEach(function (category) {
    rows.push({ category: category, amount: budgetMap[category], updatedAt: now, updatedBy: me.id });
  });
  replaceRows('budgets', rows);

  return {
    ok: true,
    budgets: Object.keys(budgetMap).map(function (category) {
      return { category: category, amount: budgetMap[category], updatedAt: now, updatedBy: me.id };
    })
  };
}

/* ========================== MEMBERS =========================== */

function doSaveMember(me, body) {
  var name = str(body.name).trim();
  if (!name) throw new Error('Nhập tên hiển thị.');
  var patch = {
    name: safeText(name).slice(0, 40),
    role: safeText(str(body.role).trim()).slice(0, 20)
  };
  // Ảnh đại diện: chỉ nhận mã file an toàn (slug không dấu); bỏ trống = quay lại chữ cái đầu.
  if (body.avatar !== undefined) {
    var av = str(body.avatar).trim();
    if (av && !/^[a-z0-9-]{1,80}$/.test(av)) throw new Error('Ảnh đại diện không hợp lệ.');
    patch.avatar = av;
  }
  updateById('members', me.id, patch);
  return { ok: true, member: publicMember(memberById(me.id)) };
}


/* =====================================================================
 * TÍNH NĂNG MỚI: TÀI SẢN, CON & HẠN MỨC, THỊ TRƯỜNG
 * ===================================================================== */

var NF_CACHE = {};
var NF_CACHE_REV = {};
var NF_NUM = {
  assets: ['quantity', 'cost', 'price', 'realized', 'termMonths', 'interestRate'],
  assetTrades: ['quantity', 'price', 'fee', 'qtyDelta', 'costDelta', 'realizedDelta', 'realized'],
  allowances: ['amount', 'used'],
  childRequests: ['amount'],
  contributions: ['amount'],
  creditCards: ['statementDay', 'dueDay']
};
var NF_BOOL = {
  assetTrades: ['urgent', 'undone'],
  children: ['active'],
  childRequests: ['urgent', 'overLimit'],
  creditCards: ['active']
};
// Trường lồng nhau kiểu cũ. Trong Durable Object các trường này KHÔNG nằm
// trong bảng chính: family.js tách thành bảng con (asset_price_history,
// child_request_allocations/deductions) hoặc bảng approvals. Khai báo này chỉ
// còn dùng cho đường Apps Script legacy và để suy ra COLUMN_TYPES.
var NF_JSON = {
  assets: ['priceHistory'],
  assetTrades: ['agreed'],
  childRequests: ['agreed', 'allocations', 'deductions', 'refundAgreed'],
  contributions: ['agreed']
};

function nfError(message, code) {
  var err = new Error(message);
  if (code) err.code = code;
  return err;
}

function nfUuid(prefix) {
  return (prefix || 'nf') + '-' + Utilities.getUuid().replace(/-/g, '').slice(0, 12);
}

function nfNow() { return new Date().toISOString(); }

function nfDay(value) {
  if (!value) return dayValue(new Date());
  var s = dayValue(value);
  return validDay(s) ? s : dayValue(new Date());
}

function nfToday() { return dayValue(new Date()); }

function nfRow(name, r) {
  var obj = {};
  (TABS[name] || []).forEach(function (h) {
    var v = r[h];
    if ((NF_NUM[name] || []).indexOf(h) !== -1) obj[h] = num(v);
    else if ((NF_BOOL[name] || []).indexOf(h) !== -1) obj[h] = isOn(v);
    else if ((NF_JSON[name] || []).indexOf(h) !== -1) {
      if (v && typeof v === 'object') obj[h] = v;
      else {
        try { obj[h] = v ? JSON.parse(String(v)) : null; } catch (e) { obj[h] = null; }
      }
    } else obj[h] = str(v);
  });
  return obj;
}

function nfObj(name, o) {
  var out = {};
  (TABS[name] || []).forEach(function (h) {
    var v = o[h];
    if (v === undefined || v === null) v = '';
    if ((NF_JSON[name] || []).indexOf(h) !== -1) v = v === '' ? '' : JSON.stringify(v);
    else if ((NF_BOOL[name] || []).indexOf(h) !== -1) v = v ? 'TRUE' : 'FALSE';
    out[h] = v;
  });
  return out;
}

// Chỉ xoá cache chuyển đổi của request; CHỈ MỤC id và cache từng phần được
// giữ lại qua các request (chúng tự cập nhật / tự đổi chữ ký khi dữ liệu đổi).
// Sau khi flush thành công, dữ liệu trong cache đã khớp DB: gắn rev mới để
// request kế tiếp dùng lại, không dựng lại bảng.
function syncCacheRevs() {
  var revs = hostRevs();
  Object.keys(NF_CACHE).forEach(function (name) {
    if (NF_CACHE[name]) NF_CACHE_REV[name] = Number(revs[name] || 0);
  });
}

function nfResetCache() {
  NF_CACHE = {};
  NF_CACHE_REV = {};
}

function nfAll(name) {
  var rev = Number(hostRevs()[name] || 0);
  if (Object.prototype.hasOwnProperty.call(NF_CACHE, name) && NF_CACHE[name] &&
      NF_CACHE_REV[name] === rev) {
    return NF_CACHE[name];
  }
  var list = readRowsRaw(name).map(function (r) { return nfRow(name, r); });
  NF_CACHE[name] = list;
  NF_CACHE_REV[name] = rev;
  return list;
}

function nfFind(name, id) {
  if (!id) return null;
  var list = nfAll(name);
  for (var i = 0; i < list.length; i++) if (str(list[i].id) === String(id)) return list[i];
  return null;
}

function nfInsert(name, obj) {
  appendRaw(name, nfObj(name, obj));
  if (NF_CACHE[name]) {
    NF_CACHE[name].push(obj);
    NF_CACHE_REV[name] = Number(hostRevs()[name] || 0) + 1;
  }
  return obj;
}

function nfPatch(name, id, obj) {
  // Chỉ cập nhật các trường có trong patch; không đưa các cột vắng mặt
  // thành rỗng (nfObj sẽ xoá id/createdAt...) và không đổi khoá chính.
  var patch = {};
  var source = obj || {};
  Object.keys(source).forEach(function (k) {
    if (k !== 'id') patch[k] = source[k];
  });
  updateById(name, id, patch);
  return obj;
}

function nfRemove(name, id) {
  deleteRaw(name, id, false);
  if (NF_CACHE[name]) {
    NF_CACHE[name] = NF_CACHE[name].filter(function (r) { return str(r.id) !== String(id); });
    NF_CACHE_REV[name] = Number(hostRevs()[name] || 0) + 1;
  }
}

/* ------------------------- children & auth ------------------------- */

function nfPublicChild(row) {
  if (!row) return null;
  return {
    id: str(row.id), name: str(row.name), role: str(row.role),
    email: str(row.email), username: str(row.username),
    active: row.active !== false
  };
}

function nfChildById(id) {
  if (!id) return null;
  if (host.findById) {
    var byId = host.findById('children', id);
    if (byId) return byId;
  }
  var list = nfAll('children');
  for (var i = 0; i < list.length; i++) if (str(list[i].id) === String(id)) return list[i];
  return null;
}

function nfFindChildByLogin(login) {
  var target = str(login).trim().toLowerCase();
  if (!target) return null;
  var list = nfAll('children');
  for (var i = 0; i < list.length; i++) {
    var c = list[i];
    if (str(c.username).toLowerCase() === target || str(c.email).toLowerCase() === target) return c;
  }
  return null;
}

function nfAdults() {
  return memberRows().sort(function (a, b) { return num(a.order) - num(b.order); })
    .map(function (m) { return { id: str(m.id), name: str(m.name) }; });
}

function nfAllAdultsAgreed(map) {
  var adults = memberRows();
  if (!adults.length) return false;
  for (var i = 0; i < adults.length; i++) {
    if (!map || map[str(adults[i].id)] !== true) return false;
  }
  return true;
}

function nfAllAdultsAgreedMap() {
  var out = {};
  memberRows().forEach(function (m) { out[str(m.id)] = true; });
  return out;
}

function nfParent(me) {
  if (!me || me.child) throw nfError('Chỉ bố mẹ mới được làm việc này.', 'auth');
  return me;
}

/* --------------------------- allowances ---------------------------- */

function nfAllowanceActive(a) {
  if (!a.expiresAt) return true;
  // dayValue chấp nhận cả 'yyyy-MM-dd' và ISO datetime (dữ liệu Excel cũ).
  var d = new Date(dayValue(a.expiresAt) + 'T00:00:00');
  var today = new Date(); today.setHours(0, 0, 0, 0);
  return !isNaN(d.getTime()) && d.getTime() >= today.getTime();
}

function nfSortAllowances(list) {
  return list.sort(function (a, b) {
    var ae = str(a.expiresAt), be = str(b.expiresAt);
    if (!ae && be) return 1;
    if (ae && !be) return -1;
    if (ae && be && ae !== be) return ae < be ? -1 : 1;
    return str(a.createdAt).localeCompare(str(b.createdAt));
  });
}

function nfChildSummary(childId, allowances, requests) {
  var all = allowances.filter(function (a) { return str(a.childId) === String(childId); });
  var active = nfSortAllowances(all.filter(nfAllowanceActive));
  var expired = all.filter(function (a) { return !nfAllowanceActive(a); });
  var total = active.reduce(function (s, a) { return s + num(a.amount); }, 0);
  var used = all.reduce(function (s, a) { return s + num(a.used); }, 0);
  var activeUsed = active.reduce(function (s, a) { return s + num(a.used); }, 0);
  var expiredUsed = expired.reduce(function (s, a) { return s + num(a.used); }, 0);
  var reserved = requests.filter(function (r) {
    return str(r.childId) === String(childId) && (r.status === 'pending' || r.status === 'approved');
  }).reduce(function (s, r) {
    return s + (r.allocations || []).reduce(function (x, d) { return x + num(d.amount); }, 0);
  }, 0);
  return {
    all: all, active: active, expiredList: expired, total: total, used: used,
    activeUsed: activeUsed, expiredUsed: expiredUsed,
    expired: expired.reduce(function (s, a) { return s + Math.max(0, num(a.amount) - num(a.used)); }, 0),
    reserved: reserved, available: Math.max(0, total - activeUsed - reserved)
  };
}

function nfAllocate(childId, amount, excludeId) {
  var allowances = host.queryRows('allowances', { childId: childId }).map(function (r) { return nfRow('allowances', r); });
  var requests = host.queryRows('childRequests', { childId: childId }).map(function (r) { return nfRow('childRequests', r); });
  var summary = nfChildSummary(childId, allowances, requests);
  var usedByOthers = host.allocationSums(childId, excludeId);
  var remaining = Math.max(0, num(amount));
  var allocations = [];
  summary.active.forEach(function (a) {
    if (remaining <= 0) return;
    var free = Math.max(0, num(a.amount) - num(a.used) - (usedByOthers[a.id] || 0));
    var take = Math.min(free, remaining);
    if (take > 0) {
      allocations.push({ allowanceId: a.id, amount: take });
      remaining -= take;
    }
  });
  return { allocations: allocations, unallocated: remaining };
}

function nfEnsurePeriodic() {
  var allowances = host.queryRows('allowances', { period: { in: ['weekly', 'monthly', 'yearly'] } });
  var latest = {};
  allowances.forEach(function (a) {
    if (['weekly', 'monthly', 'yearly'].indexOf(str(a.period)) === -1) return;
    var key = str(a.childId) + '|' + str(a.period) + '|' + str(a.label);
    if (!latest[key] || str(a.createdAt) > str(latest[key].createdAt)) latest[key] = a;
  });
  Object.keys(latest).forEach(function (key) {
    var base = latest[key];
    if (!base.expiresAt || nfAllowanceActive(base)) return;
    if (allowances.some(function (a) { return str(a.generatedFrom) === str(base.id); })) return;
    var d = new Date(dayValue(base.expiresAt) + 'T00:00:00');
    if (isNaN(d.getTime())) return;
    var today = new Date(); today.setHours(0, 0, 0, 0);
    var guard = 0;
    do {
      if (base.period === 'weekly') d.setDate(d.getDate() + 7);
      if (base.period === 'monthly') d.setMonth(d.getMonth() + 1);
      if (base.period === 'yearly') d.setFullYear(d.getFullYear() + 1);
      guard += 1;
    } while (d.getTime() < today.getTime() && guard < 120);
    nfInsert('allowances', {
      id: nfUuid('allowance'), childId: base.childId, label: base.label || 'Hạn mức định kỳ',
      amount: num(base.amount), used: 0, expiresAt: dayValue(d),
      period: base.period, seriesId: base.seriesId || base.id, generatedFrom: base.id,
      createdAt: nfNow(), createdBy: base.createdBy || 'system'
    });
  });
}

/* ------------------------- child payloads -------------------------- */

function nfFakeBalance(childId) {
  var seeded = { 'be-an': 12480000, 'be-bao': 7350000 };
  if (seeded[childId]) return seeded[childId];
  var sum = 0, s = String(childId);
  for (var i = 0; i < s.length; i++) sum += s.charCodeAt(i);
  return 5000000 + (sum % 120) * 50000;
}

function nfChildPayload(childId) {
  nfEnsurePeriodic();
  var child = nfChildById(childId);
  if (!child) throw nfError('Tài khoản con không còn tồn tại.', 'auth');
  var allowances = host.queryRows('allowances', { childId: childId }).map(function (r) { return nfRow('allowances', r); });
  var requests = host.queryRows('childRequests', { childId: childId }).map(function (r) { return nfRow('childRequests', r); });
  var contributions = host.queryRows('contributions', { childId: childId }).map(function (r) { return nfRow('contributions', r); });
  var pub = nfPublicChild(child);
  return {
    ok: true, v: getVersion(), me: pub, childMode: true, child: pub,
    adults: nfAdults(), members: [], incomes: [], expenses: [], loans: [],
    loanPayments: [], budgets: [], assets: [], assetTrades: [], children: [],
    allowances: allowances, childRequests: requests, contributions: contributions,
    fakeBalance: nfFakeBalance(childId),
    fakeBalanceNote: 'Đây là thông tin giả để kiểm tra hệ thống, không phải số thật.',
    decoyNote: 'Số liệu số dư là dữ liệu giả để thử nghiệm hệ thống.',
    audit: []
  };
}

function nfSummary(me, body) {
  var month = str(body.month || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) month = dayValue(new Date()).slice(0, 7);
  if (!host.summary) throw nfError('Máy chủ chưa hỗ trợ tổng hợp số liệu.');
  var data = host.summary(month, me.id, me.child ? me.id : null);
  if (data && Array.isArray(data.recentExpenses)) {
    data.recentExpenses = buildExpenses(data.recentExpenses);
  }
  return Object.assign({ ok: true, v: getVersion(), month: month }, data);
}

function nfNormText(value) {
  return String(value == null ? '' : value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .toLowerCase();
}

function nfBuildSearchText(row, namesById) {
  var names = namesById || {};
  var hay = [row.title, row.reason, row.note, row.rejectNote, row.cancelReason, row.urgentAckNote,
    names[row.requester] || '', EXPENSE_CATEGORY_LABELS[row.category || 'other'] || ''].join(' ');
  return nfNormText(hay);
}

var EXPENSE_CATEGORY_LABELS = {
  home: 'Nhà ở', utilities: 'Hóa đơn & tiện ích', food: 'Ăn uống', transport: 'Đi lại',
  shopping: 'Mua sắm', pets: 'Thú cưng', health: 'Sức khỏe', education: 'Giáo dục',
  gifts: 'Quà tặng & hiếu hỉ', entertainment: 'Giải trí', travel: 'Du lịch', other: 'Khác',
  card_refund: 'Hoàn tiền thẻ',
  lend: 'Cho vay', repay: 'Trả nợ', loan_interest: 'Lãi đi vay', asset_buy: 'Mua tài sản', child_spend: 'Chi cho con'
};

function nfQueryList(me, body) {
  nfParent(me);
  var tab = str(body.tab);
  if (tab !== 'expenses') throw nfError('Loại dữ liệu không được hỗ trợ trong truy vấn này.');
  var filters = body.filters || {};
  var v = getVersion();

  if (body.todo || (filters && filters.todo)) {
    var todo = buildExpenses(host.todoExpenses(me.id));
    return { ok: true, tab: tab, rows: todo, total: todo.length, nextCursor: null, v: v };
  }

  var person = filters.person && filters.person !== 'all' ? str(filters.person) : '';
  var category = filters.category && filters.category !== 'all' ? str(filters.category) : '';
  var fromIso = filters.from ? String(filters.from) + 'T00:00:00+07:00' : '';
  var toIso = filters.to ? String(filters.to) + 'T23:59:59.999+07:00' : '';

  if (filters.q) {
    var needle = nfNormText(filters.q);
    if (needle && host.searchReady && host.searchReady()) {
      var spSpec = {
        requester: person, category: category, fromIso: fromIso, toIso: toIso,
        statusTab: str(filters.statusTab || 'all'),
        after: body.after || null, limit: PAGE_SIZE
      };
      if (needle.length >= 3 && host.ftsOk && host.ftsOk()) spSpec.match = needle;
      else spSpec.needle = needle;
      var sp = host.expensesPage(spSpec);
      return {
        ok: true, tab: tab, rows: buildExpenses(sp.rows), total: sp.total,
        counts: sp.counts, nextCursor: sp.nextCursor, v: v
      };
    }
    var eq = {};
    if (person) eq.requester = person;
    if (category && category !== 'other') eq.category = category;
    var names = {};
    memberRows().forEach(function (m) { names[str(m.id)] = str(m.name); });
    var needle = nfNormText(filters.q);
    var fromMs = fromIso ? Date.parse(fromIso) : null;
    var toMs = toIso ? Date.parse(toIso) : null;
    var mapped = host.queryRows('expenses', eq).map(function (r) { return buildExpenses([r])[0]; });
    var baseRows = mapped.filter(function (e) {
      var t = Date.parse(e.created || '');
      if (isNaN(t)) return false;
      if (fromMs !== null && t < fromMs) return false;
      if (toMs !== null && t > toMs) return false;
      if (category && (e.category || 'other') !== category) return false;
      var hay = [e.title, e.reason, e.note, e.rejectNote, e.cancelReason, e.urgentAckNote,
        names[e.requester] || '', EXPENSE_CATEGORY_LABELS[e.category || 'other'] || ''].join(' ');
      return nfNormText(hay).indexOf(needle) !== -1;
    });
    var counts = { all: baseRows.length, pending: 0, approved: 0, purchased: 0, urgent: 0, other: 0 };
    baseRows.forEach(function (e) {
      if (e.status === 'pending') counts.pending += 1;
      else if (e.status === 'approved') counts.approved += 1;
      else if (e.status === 'purchased') counts.purchased += 1;
      else if (e.status === 'rejected' || e.status === 'cancelled') counts.other += 1;
      if (e.urgent) counts.urgent += 1;
    });
    var tabName = str(filters.statusTab || 'all');
    var filtered = baseRows.filter(function (e) {
      if (tabName === 'urgent') return !!e.urgent;
      if (tabName === 'other') return e.status === 'rejected' || e.status === 'cancelled';
      if (tabName === 'all') return true;
      return e.status === tabName;
    });
    var order = { pending: 0, approved: 1, purchased: 2, rejected: 3, cancelled: 4 };
    filtered.sort(function (a, b) {
      var ao = order[a.status] === undefined ? 4 : order[a.status];
      var bo = order[b.status] === undefined ? 4 : order[b.status];
      if (ao !== bo) return ao - bo;
      var dc = Date.parse(b.created || '') - Date.parse(a.created || '');
      if (dc) return dc;
      return String(b.id) < String(a.id) ? -1 : 1;
    });
    var skip = body.after && typeof body.after === 'object' ? (Number(body.after.skip) || 0) : 0;
    var pageRows = filtered.slice(skip, skip + PAGE_SIZE);
    return {
      ok: true, tab: tab, rows: pageRows, total: filtered.length, counts: counts,
      nextCursor: { skip: skip + pageRows.length }, v: v
    };
  }

  var page = host.expensesPage({
    requester: person, category: category, fromIso: fromIso, toIso: toIso,
    statusTab: str(filters.statusTab || 'all'),
    after: body.after || null, limit: PAGE_SIZE
  });
  return {
    ok: true, tab: tab, rows: buildExpenses(page.rows), total: page.total,
    counts: page.counts, nextCursor: page.nextCursor, v: v
  };
}

function nfLoadChild(me, body) {
  nfParent(me);
  var childId = str(body.childId || body.id);
  if (!nfChildById(childId)) throw nfError('Tài khoản con không còn tồn tại.');
  return nfChildPayload(childId);
}

/* ------------------------------ assets ----------------------------- */

function nfAssetById(id) { return nfFind('assets', id); }

function isTermAssetType(type) {
  return type === 'saving' || type === 'depositCert';
}

function tradesForAsset(assetId) {
  return host.queryRows('assetTrades', { assetId: String(assetId) }).map(function (r) { return nfRow('assetTrades', r); });
}

function nfReserved(assetId, excludeId) {
  return tradesForAsset(assetId).filter(function (t) {
    return str(t.assetId) === String(assetId) && str(t.id) !== String(excludeId) &&
      t.kind === 'sell' && (t.status === 'pending' || t.status === 'approved');
  }).reduce(function (s, t) { return s + num(t.quantity); }, 0);
}

function nfAssetValue(asset) {
  return Math.max(0, num(asset && asset.quantity) * num(asset && asset.price));
}

function nfReservedSavings(assetId, excludeId) {
  var asset = nfAssetById(assetId);
  var pending = tradesForAsset(assetId).filter(function (t) {
    return str(t.assetId) === String(assetId) && str(t.id) !== String(excludeId) &&
      (t.kind === 'withdraw' || t.kind === 'settle') &&
      (t.status === 'pending' || t.status === 'approved');
  });
  if (pending.some(function (t) { return t.kind === 'settle'; })) return nfAssetValue(asset);
  return pending.reduce(function (sum, t) { return sum + num(t.quantity); }, 0);
}

function nfIntegerQty(type, unit) {
  if (type === 'vehicle' || type === 'depositCert') return true;
  if (type === 'realestate' && unit === 'căn') return true;
  return false;
}

function nfCashExpense(o) {
  appendObject('expenses', {
    id: o.id, title: o.title, amount: o.amount, category: o.category, reason: o.reason,
    requester: o.requester, created: o.created || nfNow(), status: 'purchased',
    agreed: JSON.stringify(nfAllAdultsAgreedMap()), approvedAt: o.date, purchasedAt: o.date,
    assetId: o.assetId || '', childId: o.childId || '', childRequestId: o.childRequestId || ''
  });
}

function nfCashIncome(o) {
  appendObject('incomes', {
    id: o.id, amount: o.amount, date: o.date, member: o.member, note: o.note,
    createdBy: o.member, createdAt: nfNow(), category: o.category,
    assetId: o.assetId || '', childId: o.childId || '', childRequestId: o.childRequestId || ''
  });
}

function nfDeleteCash(id) {
  if (!id) return;
  deleteIfExists('incomes', id);
  deleteIfExists('expenses', id);
}

function nfApplyUndo(me, trade) {
  var orig = nfFind('assetTrades', trade.undoOf);
  if (!orig || orig.kind === 'undo' || orig.status !== 'done' || orig.undone) {
    throw nfError('Giao dịch gốc không còn có thể hoàn tác.');
  }
  var asset = nfAssetById(orig.assetId);
  if (!asset) throw nfError('Tài sản không còn tồn tại.');
  asset.quantity = Math.max(0, num(asset.quantity) - num(orig.qtyDelta));
  asset.cost = Math.max(0, num(asset.cost) - num(orig.costDelta));
  asset.realized = num(asset.realized) - num(orig.realizedDelta);
  if (asset.type === 'saving' && (orig.kind === 'withdraw' || orig.kind === 'settle')) {
    asset.price = num(orig.price);
  }
  asset.status = asset.quantity > 0 ? 'holding' : 'closed';
  nfPatch('assets', asset.id, asset);
  nfDeleteCash(orig.cashId);
  orig.undone = true;
  orig.undoneAt = nfNow();
  orig.undoTradeId = trade.id;
  orig.cashId = '';
  nfPatch('assetTrades', orig.id, orig);
  trade.status = 'done';
  trade.completedAt = nfNow();
  trade.cashId = '';
  nfPatch('assetTrades', trade.id, trade);
}

function nfApplyTrade(me, trade) {
  if (trade.kind === 'undo') { nfApplyUndo(me, trade); return; }
  var asset = nfAssetById(trade.assetId);
  if (!asset) throw nfError('Tài sản không còn tồn tại.');
  var qty = Math.max(0, num(trade.quantity));
  var gross = qty * num(trade.price);
  var fee = num(trade.fee);
  var cashId = trade.cashId || nfUuid('cash');
  if (asset.type === 'saving' && (trade.kind === 'withdraw' || trade.kind === 'settle')) {
    var balanceBefore = nfAssetValue(asset);
    if (num(asset.quantity) <= 0 || balanceBefore <= 0) throw nfError('Sổ tiết kiệm đã tất toán.');
    if (qty <= 0) throw nfError('Nhập số tiền rút lớn hơn 0.');
    if (trade.kind === 'withdraw' && qty > balanceBefore + 0.5) throw nfError('Số tiền rút vượt quá số dư sổ.');
    var quantityBefore = num(asset.quantity);
    var costBefore = num(asset.cost);
    var fullSettlement = trade.kind === 'settle' || qty >= balanceBefore - 0.5;
    var costOut = fullSettlement ? costBefore : Math.min(costBefore, qty);
    trade.price = num(asset.price);
    asset.quantity = fullSettlement ? 0 : 1;
    asset.price = fullSettlement ? 0 : Math.max(0, balanceBefore - qty);
    asset.cost = Math.max(0, costBefore - costOut);
    trade.qtyDelta = asset.quantity - quantityBefore;
    trade.costDelta = -costOut;
    trade.realizedDelta = qty - fee - costOut;
    trade.realized = trade.realizedDelta;
    asset.realized = num(asset.realized) + trade.realizedDelta;
    if (trade.source === 'fund') {
      var actionLabel = trade.kind === 'settle' || fullSettlement ? 'Tất toán ' : 'Rút từ ';
      nfCashIncome({
        id: cashId, amount: Math.max(0, qty - fee), date: trade.date, member: trade.person || me.id,
        note: actionLabel + asset.name + (trade.note ? ' · ' + trade.note : ''),
        category: 'asset_withdraw', assetId: asset.id
      });
      trade.cashId = cashId;
    }
    trade.status = 'done';
    trade.completedAt = nfNow();
    asset.status = asset.quantity > 0 ? 'holding' : 'closed';
    nfPatch('assets', asset.id, asset);
    nfPatch('assetTrades', trade.id, trade);
    return;
  }
  if (trade.kind === 'buy' || trade.kind === 'gift_in') {
    // Hàng được tặng: không bỏ tiền ra nên vốn bằng 0 dù có ghi giá gốc/phí.
    // Giá gốc người tặng vẫn nằm ở price/fee của giao dịch để tham khảo,
    // không cộng vào vốn nên không bao giờ sinh lãi/lỗ giả.
    var costAdded = trade.kind === 'gift_in' ? 0 : gross + fee;
    asset.quantity = num(asset.quantity) + qty;
    asset.cost = num(asset.cost) + costAdded;
    trade.qtyDelta = qty;
    trade.costDelta = costAdded;
    trade.realizedDelta = 0;
    if (trade.source === 'fund') {
      nfCashExpense({
        id: cashId, title: 'Mua ' + asset.name, amount: gross + fee, category: 'asset_buy',
        reason: trade.note || 'Mua tài sản', requester: trade.person || me.id,
        created: trade.createdAt || nfNow(), date: trade.date, assetId: asset.id
      });
      trade.cashId = cashId;
    }
  } else {
    var costOut = num(asset.quantity) > 0 ? num(asset.cost) * (qty / num(asset.quantity)) : 0;
    asset.quantity = Math.max(0, num(asset.quantity) - qty);
    asset.cost = Math.max(0, num(asset.cost) - costOut);
    trade.qtyDelta = -qty;
    trade.costDelta = -costOut;
    if (trade.kind === 'sell') {
      var net = gross - fee;
      asset.realized = num(asset.realized) + net - costOut;
      trade.realizedDelta = net - costOut;
      trade.realized = net - costOut;
      if (trade.source === 'fund') {
        nfCashIncome({
          id: cashId, amount: net, date: trade.date, member: trade.person || me.id,
          note: 'Bán ' + asset.name + (trade.note ? ' · ' + trade.note : ''),
          category: 'asset_sell', assetId: asset.id
        });
        trade.cashId = cashId;
      }
    } else {
      asset.realized = num(asset.realized) - costOut;
      trade.realizedDelta = -costOut;
      trade.realized = -costOut;
    }
  }
  trade.status = 'done';
  trade.completedAt = nfNow();
  asset.status = asset.quantity > 0 ? 'holding' : 'closed';
  nfPatch('assets', asset.id, asset);
  nfPatch('assetTrades', trade.id, trade);
}

function nfSaveAsset(me, body) {
  nfParent(me);
  var name = str(body.name).trim();
  var type = str(body.type);
  if (!name || !type) throw nfError('Nhập tên và loại tài sản.');
  if (body.id) {
    var asset = nfAssetById(body.id);
    if (!asset) throw nfError('Tài sản không còn tồn tại.');
    ['name', 'symbol', 'owner', 'place', 'note'].forEach(function (k) {
      if (body[k] !== undefined) asset[k] = str(body[k]);
    });
    // Loại không đổi sau khi tạo; đơn vị chỉ đổi khi chưa có số lượng (tránh lệch vốn).\n    if (body.unit !== undefined && !(num(asset.quantity) > 0)) asset.unit = str(body.unit);
    if (body.price !== undefined && num(body.price) >= 0) {
      asset.price = num(body.price);
      asset.priceDate = nfDay(body.date || asset.priceDate);
    }
    if (isTermAssetType(asset.type) && body.termMonths !== undefined) {
      var term = Math.max(0, Math.min(120, Math.round(num(body.termMonths))));
      var start = str(body.startDate);
      if (start && !validDay(start)) throw nfError('Ngày gửi không hợp lệ.');
      var rate = num(body.interestRate);
      if (!(rate >= 0) || rate > 30) throw nfError('Lãi suất phải từ 0 đến 30 %/năm.');
      asset.termMonths = term;
      asset.startDate = start ? nfDay(start) : '';
      asset.interestRate = rate;
    }
    nfPatch('assets', asset.id, asset);
    return { ok: true, asset: asset };
  }
  var now = nfNow();
  var row = {
    id: nfUuid('asset'), name: name, type: type, symbol: str(body.symbol),
    owner: str(body.owner) || 'Cả hai', unit: str(body.unit) || 'đơn vị',
    quantity: 0, cost: 0, price: num(body.price), priceDate: nfDay(body.date),
    place: str(body.place), note: str(body.note),
    status: body.source === 'fund' ? 'pending' : 'holding', realized: 0,
    priceHistory: [{ date: nfDay(body.date), price: num(body.price) }],
    termMonths: 0, startDate: '', interestRate: 0,
    createdAt: now, createdBy: me.id
  };
  if (isTermAssetType(type)) {
    var newTerm = Math.max(0, Math.min(120, Math.round(num(body.termMonths))));
    var newStart = str(body.startDate);
    if (newStart && !validDay(newStart)) throw nfError('Ngày gửi không hợp lệ.');
    var newRate = num(body.interestRate);
    if (!(newRate >= 0) || newRate > 30) throw nfError('Lãi suất phải từ 0 đến 30 %/năm.');
    row.termMonths = newTerm;
    row.startDate = newStart ? nfDay(newStart) : '';
    row.interestRate = newRate;
  }
  var qty = Math.max(0, num(body.quantity));
  if (nfIntegerQty(type, str(body.unit)) && Math.abs(qty - Math.round(qty)) > 1e-9) throw nfError('Số lượng phải là số nguyên.');
  if (body.source === 'fund' && !(qty > 0)) throw nfError('Mua bằng quỹ chung cần nhập số lượng lớn hơn 0.');
  nfInsert('assets', row);
  if (qty > 0) {
    var initialInvestment = Math.max(0, num(body.initialInvestment));
    var tradePrice = body.source === 'outside' && initialInvestment > 0
      ? initialInvestment / qty : num(body.price);
    var trade = {
      id: nfUuid('trade'), assetId: row.id, kind: body.source === 'gift' ? 'gift_in' : 'buy',
      quantity: qty, price: tradePrice, fee: body.source === 'gift' ? 0 : num(body.fee), date: nfDay(body.date),
      source: str(body.source) || 'outside', person: str(body.person) || me.id,
      note: str(body.note), status: 'pending',
      agreed: {}, createdBy: me.id, createdAt: now, cashId: ''
    };
    trade.agreed[me.id] = true;
    nfInsert('assetTrades', trade);
    if (body.source === 'outside' || body.source === 'gift' || (str(body.source) === 'fund' && isTermAssetType(type))) {
      trade.agreed = nfAllAdultsAgreedMap();
      trade.status = 'approved';
      trade.approvedAt = now;
      nfPatch('assetTrades', trade.id, trade);
      nfApplyTrade(me, trade);
    }
  }
  return { ok: true, asset: row };
}

function nfDeleteAsset(me, body) {
  nfParent(me);
  var asset = nfAssetById(body.id);
  if (!asset) throw nfError('Tài sản không còn tồn tại.');
  var assetTrades = host.queryRows('assetTrades', { assetId: str(body.id) });
  var hasCash = host.queryRows('incomes', { assetId: str(body.id) }).length > 0 ||
    host.queryRows('expenses', { assetId: str(body.id) }).length > 0;
  var hasTrade = assetTrades.some(function (t) {
    return str(t.assetId) === str(body.id) && t.status === 'done' && !t.undone && str(t.cashId);
  });
  if (hasCash || hasTrade) {
    throw nfError('Tài sản đã có giao dịch tiền. Hãy hoàn tác các giao dịch liên quan trước khi xoá.');
  }
  nfRemove('assets', body.id);
  assetTrades.forEach(function (t) { nfRemove('assetTrades', t.id); });
  return { ok: true };
}

// Vỏ tài sản được tạo ngay khi gửi lệnh mua bằng quỹ chung. Nếu lệnh mua đầu
// tiên bị huỷ/từ chối mà tài sản vẫn pending, số lượng 0 và chưa có tiền thì
// dọn cả vỏ lẫn các lệnh rác để không sót thẻ "Chờ mua" trong danh sách.
function nfDiscardEmptyPendingAsset(assetId) {
  var asset = nfAssetById(assetId);
  if (!asset || str(asset.status) !== 'pending' || num(asset.quantity) > 0) return false;
  var trades = tradesForAsset(assetId);
  var hasActiveTrade = trades.some(function (t) {
    return str(t.status) === 'pending' || str(t.status) === 'approved' || (str(t.status) === 'done' && !t.undone);
  });
  if (hasActiveTrade) return false;
  var hasCash = host.queryRows('incomes', { assetId: str(assetId) }).length > 0 ||
    host.queryRows('expenses', { assetId: str(assetId) }).length > 0;
  if (hasCash) return false;
  trades.forEach(function (t) { nfRemove('assetTrades', t.id); });
  nfRemove('assets', asset.id);
  return true;
}

function nfRequestAssetUndo(me, body) {
  nfParent(me);
  var orig = nfFind('assetTrades', body.id);
  if (!orig || orig.status !== 'done') throw nfError('Chỉ hoàn tác giao dịch đã hoàn tất.');
  if (orig.kind === 'undo') throw nfError('Không thể hoàn tác một giao dịch hoàn tác.');
  if (orig.undone) throw nfError('Giao dịch này đã được hoàn tác.');
  var trades = host.queryRows('assetTrades', { assetId: str(orig.assetId) });
  var dup = trades.some(function (t) {
    return t.kind === 'undo' && str(t.undoOf) === str(orig.id) && (t.status === 'pending' || t.status === 'approved');
  });
  if (dup) throw nfError('Giao dịch này đang có yêu cầu hoàn tác chờ duyệt.');
  var latest = trades.filter(function (t) {
    return str(t.assetId) === str(orig.assetId) && t.kind !== 'undo' && t.status === 'done' && !t.undone;
  }).sort(function (a, b) {
    return new Date(a.completedAt || a.date).getTime() - new Date(b.completedAt || b.date).getTime();
  }).pop();
  if (latest && str(latest.id) !== str(orig.id)) throw nfError('Chỉ hoàn tác giao dịch hoàn tất gần nhất của tài sản này.');
  if (orig.kind === 'buy' || orig.kind === 'gift_in') {
    var asset = nfAssetById(orig.assetId);
    if (num(asset.quantity) - num(orig.quantity) < nfReserved(orig.assetId)) {
      throw nfError('Không thể hoàn tác vì đang có lệnh bán giữ chỗ cho số lượng này.');
    }
  }
  var row = {
    id: nfUuid('trade'), assetId: orig.assetId, kind: 'undo', undoOf: orig.id,
    quantity: num(orig.quantity), price: num(orig.price), fee: 0, date: nfToday(),
    source: '', person: me.id, note: 'Hoàn tác: ' + (orig.note || ''),
    status: 'pending', agreed: {}, createdBy: me.id, createdAt: nfNow(),
    urgent: false, cashId: ''
  };
  row.agreed[me.id] = true;
  nfInsert('assetTrades', row);
  return { ok: true, trade: row };
}

function nfAdjustAssetQuantity(me, body) {
  nfParent(me);
  var asset = nfAssetById(body.assetId);
  if (!asset) throw nfError('Tài sản không còn tồn tại.');
  if (asset.type === 'saving') throw nfError('Sổ tiết kiệm được điều chỉnh bằng số dư, không điều chỉnh số lượng.');
  var target = Number(body.quantity);
  if (!isFinite(target) || target < 0) throw nfError('Số lượng điều chỉnh không hợp lệ.');
  if (nfIntegerQty(asset.type, asset.unit) && Math.abs(target - Math.round(target)) > 1e-9) throw nfError('Số lượng ' + asset.unit + ' phải là số nguyên.');
  var current = num(asset.quantity);
  if (target === current) throw nfError('Số lượng chưa thay đổi.');
  if (target < nfReserved(asset.id)) throw nfError('Số lượng không thể nhỏ hơn phần đang giữ chỗ để bán.');
  var avgCost = current > 0 ? num(asset.cost) / current : 0;
  var delta = target - current;
  var now = nfNow();
  asset.quantity = target;
  asset.cost = Math.max(0, num(asset.cost) + delta * avgCost);
  asset.status = target > 0 ? 'holding' : 'closed';
  nfPatch('assets', asset.id, asset);
  var trade = {
    id: nfUuid('trade'), assetId: asset.id, kind: 'adjust', quantity: Math.abs(delta),
    price: avgCost, fee: 0, date: nfDay(body.date), source: '', person: me.id,
    note: body.note || 'Điều chỉnh số lượng', status: 'done',
    agreed: nfAllAdultsAgreedMap(), createdBy: me.id, createdAt: now,
    completedAt: now, cashId: '', qtyDelta: delta, costDelta: delta * avgCost,
    realizedDelta: 0
  };
  nfInsert('assetTrades', trade);
  return { ok: true, asset: asset, trade: trade };
}

function nfUpdateAssetPrice(me, body) {
  nfParent(me);
  var asset = nfAssetById(body.assetId);
  if (!asset) throw nfError('Tài sản không còn tồn tại.');
  var price = num(body.price);
  if (price <= 0) throw nfError('Nhập giá lớn hơn 0.');
  asset.price = price;
  asset.priceDate = nfDay(body.date);
  asset.priceHistory = (asset.priceHistory || []).concat([{ date: asset.priceDate, price: price }]).slice(-24);
  nfPatch('assets', asset.id, asset);
  return { ok: true, asset: asset };
}

function nfSaveAssetTrade(me, body) {
  nfParent(me);
  var asset = nfAssetById(body.assetId);
  if (!asset) throw nfError('Tài sản không còn tồn tại.');
  var kind = ['buy', 'sell', 'gift_out', 'loss', 'withdraw', 'settle'].indexOf(str(body.kind)) !== -1 ? str(body.kind) : 'buy';
  if ((kind === 'withdraw' || kind === 'settle') && asset.type !== 'saving') throw nfError('Chỉ sổ tiết kiệm mới hỗ trợ rút hoặc tất toán.');
  if (asset.type === 'saving' && kind !== 'withdraw' && kind !== 'settle') throw nfError('Sổ tiết kiệm cần dùng chức năng rút hoặc tất toán.');
  var qty = num(body.quantity);
  if (qty <= 0) throw nfError('Nhập số lượng lớn hơn 0.');
  if (nfIntegerQty(asset.type, asset.unit) && Math.abs(qty - Math.round(qty)) > 1e-9) throw nfError('Số lượng ' + asset.unit + ' phải là số nguyên.');
  if ((kind === 'buy' || kind === 'sell') && num(body.price) <= 0) throw nfError('Nhập đơn giá lớn hơn 0.');
  if (asset.type === 'saving') {
    var balance = nfAssetValue(asset);
    var reserved = nfReservedSavings(asset.id);
    if (kind === 'withdraw' && qty > balance - reserved + 0.5) throw nfError('Số tiền rút vượt quá số dư còn lại có thể rút.');
    if (kind === 'settle' && reserved > 0.5) throw nfError('Sổ đang có yêu cầu rút tiền chờ xử lý.');
  } else if (kind === 'sell' || kind === 'gift_out' || kind === 'loss') {
    var available = num(asset.quantity) - nfReserved(asset.id);
    if (qty > available) throw nfError('Chỉ còn ' + available + ' ' + asset.unit + ' có thể dùng.');
  }
  var now = nfNow();
  var trade = {
    id: nfUuid('trade'), assetId: asset.id, kind: kind, quantity: qty,
    price: asset.type === 'saving' ? num(asset.price) : num(body.price), fee: num(body.fee), date: nfDay(body.date),
    source: str(body.source) || 'fund', person: str(body.person) || me.id,
    note: str(body.note), status: 'pending', agreed: {}, createdBy: me.id,
    createdAt: now, urgent: !!body.urgent, cashId: ''
  };
  trade.agreed[me.id] = true;
  nfInsert('assetTrades', trade);
  var autoDone = kind === 'sell' || kind === 'withdraw' || kind === 'settle';
  if (autoDone) {
    trade.urgent = false;
    trade.auto = true;
    trade.agreed = nfAllAdultsAgreedMap();
    trade.status = 'approved';
    trade.approvedAt = now;
    nfPatch('assetTrades', trade.id, trade);
    nfApplyTrade(me, trade);
    return { ok: true, trade: trade };
  }
  if (body.urgent && kind === 'buy') {
    trade.status = 'approved';
    trade.approvedAt = now;
    trade.urgentBy = me.id;
    trade.urgentAt = now;
    trade.urgentAck = '';
    nfPatch('assetTrades', trade.id, trade);
  }
  if (kind === 'gift_out' || kind === 'loss' || (kind === 'buy' && body.source === 'outside') || (kind === 'buy' && str(body.source) === 'fund' && isTermAssetType(asset.type))) {
    trade.auto = true;
    trade.agreed = nfAllAdultsAgreedMap();
    trade.status = 'approved';
    trade.approvedAt = now;
    trade.urgent = false;
    trade.urgentBy = '';
    trade.urgentAt = '';
    trade.urgentAck = '';
    nfPatch('assetTrades', trade.id, trade);
    nfApplyTrade(me, trade);
  }
  return { ok: true, trade: trade };
}

function nfUpdateAssetTrade(me, body) {
  nfParent(me);
  var trade = nfFind('assetTrades', body.id);
  if (!trade) throw nfError('Giao dịch không còn tồn tại.');
  if (trade.kind === 'undo') throw nfError('Không thể sửa yêu cầu hoàn tác. Hãy huỷ và tạo lại.');
  if (trade.status !== 'pending' && trade.status !== 'approved') throw nfError('Chỉ sửa giao dịch đang chờ hoặc đã duyệt.');
  var asset = nfAssetById(trade.assetId);
  if (!asset) throw nfError('Tài sản không còn tồn tại.');
  var qty = num(body.quantity);
  if (qty <= 0) throw nfError('Nhập số lượng lớn hơn 0.');
  if (nfIntegerQty(asset.type, asset.unit) && Math.abs(qty - Math.round(qty)) > 1e-9) throw nfError('Số lượng ' + asset.unit + ' phải là số nguyên.');
  if ((trade.kind === 'buy' || trade.kind === 'sell') && num(body.price) <= 0) throw nfError('Nhập đơn giá lớn hơn 0.');
  if ((trade.kind === 'withdraw' || trade.kind === 'settle') && asset.type !== 'saving') throw nfError('Chỉ sổ tiết kiệm mới hỗ trợ rút hoặc tất toán.');
  if (asset.type === 'saving' && trade.kind !== 'withdraw' && trade.kind !== 'settle') throw nfError('Sổ tiết kiệm cần dùng chức năng rút hoặc tất toán.');
  if (asset.type === 'saving') {
    var balance = nfAssetValue(asset);
    var reserved = nfReservedSavings(asset.id, trade.id);
    if (trade.kind === 'withdraw' && qty > balance - reserved + 0.5) throw nfError('Số tiền rút vượt quá số dư còn lại có thể rút.');
    if (trade.kind === 'settle' && reserved > 0.5) throw nfError('Sổ đang có yêu cầu rút tiền chờ xử lý.');
  } else if (trade.kind === 'sell' || trade.kind === 'gift_out' || trade.kind === 'loss') {
    var available = num(asset.quantity) - nfReserved(asset.id, trade.id);
    if (qty > available) throw nfError('Chỉ còn ' + available + ' ' + asset.unit + ' có thể dùng.');
  }
  trade.quantity = qty;
  trade.price = asset.type === 'saving' ? num(asset.price) : num(body.price);
  trade.fee = num(body.fee);
  trade.date = nfDay(body.date || trade.date);
  trade.source = str(body.source || trade.source);
  trade.person = str(body.person || trade.person);
  trade.note = str(body.note);
  trade.updatedAt = nfNow();
  if (trade.status === 'approved') {
    trade.status = 'pending';
    trade.approvedAt = '';
    trade.agreed = {};
    trade.urgent = false; trade.urgentBy = ''; trade.urgentAt = '';
    trade.urgentAck = ''; trade.urgentAckBy = ''; trade.urgentAckAt = '';
  }
  trade.agreed[me.id] = true;
  nfPatch('assetTrades', trade.id, trade);
  return { ok: true, trade: trade };
}

function nfApproveAssetTrade(me, body) {
  nfParent(me);
  var trade = nfFind('assetTrades', body.id);
  if (!trade) throw nfError('Giao dịch không còn tồn tại.');
  if (trade.status !== 'pending') return { ok: true, trade: trade };
  trade.agreed[me.id] = true;
  if (nfAllAdultsAgreed(trade.agreed)) {
    trade.status = 'approved';
    trade.approvedAt = nfNow();
  }
  nfPatch('assetTrades', trade.id, trade);
  return { ok: true, trade: trade };
}

function nfCompleteAssetTrade(me, body) {
  nfParent(me);
  var trade = nfFind('assetTrades', body.id);
  if (!trade) throw nfError('Giao dịch không còn tồn tại.');
  if (trade.status !== 'approved') throw nfError('Giao dịch chưa đủ duyệt.');
  if (trade.urgent && trade.urgentAck !== 'ok') {
    throw nfError('Cần người còn lại xác nhận giao dịch gấp trước khi chuyển tiền.');
  }
  nfApplyTrade(me, trade);
  return { ok: true, trade: trade };
}

function nfAckAssetUrgent(me, body) {
  nfParent(me);
  var trade = nfFind('assetTrades', body.id);
  if (!trade) throw nfError('Giao dịch không còn tồn tại.');
  if (!trade.urgent) throw nfError('Giao dịch này không phải giao dịch gấp.');
  if (trade.status === 'done') throw nfError('Giao dịch đã hoàn tất, không thể phản đối. Hãy dùng hoàn tác.');
  if (trade.status !== 'approved') throw nfError('Giao dịch chưa được duyệt gấp.');
  if (str(trade.urgentBy) === str(me.id)) throw nfError('Người còn lại phải xác nhận giao dịch gấp.');
  var now = nfNow();
  trade.urgentAck = body.ok ? 'ok' : 'no';
  trade.urgentAckBy = me.id;
  trade.urgentAckAt = now;
  if (body.ok) trade.agreed[me.id] = true;
  else {
    trade.status = 'rejected';
    trade.rejectedBy = me.id;
    trade.rejectedAt = now;
    trade.rejectNote = 'Phản đối giao dịch gấp';
  }
  nfPatch('assetTrades', trade.id, trade);
  var discardedUrgentAsset = !body.ok ? nfDiscardEmptyPendingAsset(trade.assetId) : false;
  return { ok: true, trade: trade, discardedAsset: discardedUrgentAsset };
}

function nfRejectAssetTrade(me, body) {
  nfParent(me);
  var trade = nfFind('assetTrades', body.id);
  if (!trade) throw nfError('Giao dịch không còn tồn tại.');
  if (trade.status === 'done') throw nfError('Giao dịch đã hoàn tất, không thể từ chối.');
  if (trade.status !== 'pending' && trade.status !== 'approved') throw nfError('Giao dịch không còn chờ duyệt.');
  trade.status = 'rejected';
  trade.rejectedBy = me.id;
  trade.rejectedAt = nfNow();
  trade.rejectNote = str(body.reason);
  nfPatch('assetTrades', trade.id, trade);
  var discardedRejectedAsset = nfDiscardEmptyPendingAsset(trade.assetId);
  return { ok: true, trade: trade, discardedAsset: discardedRejectedAsset };
}

function nfCancelAssetTrade(me, body) {
  nfParent(me);
  var trade = nfFind('assetTrades', body.id);
  if (!trade) throw nfError('Giao dịch không còn tồn tại.');
  if (trade.createdBy !== me.id) throw nfError('Chỉ người tạo lệnh mới được huỷ.');
  if (trade.status !== 'pending' && trade.status !== 'approved') throw nfError('Giao dịch không còn chờ duyệt.');
  trade.status = 'cancelled';
  trade.cancelledBy = me.id;
  trade.cancelledAt = nfNow();
  trade.cancelReason = str(body.reason);
  nfPatch('assetTrades', trade.id, trade);
  var discardedCancelledAsset = nfDiscardEmptyPendingAsset(trade.assetId);
  return { ok: true, trade: trade, discardedAsset: discardedCancelledAsset };
}

/* ------------------------- child requests -------------------------- */

function nfSaveAllowance(me, body) {
  nfParent(me);
  var childId = str(body.childId);
  if (!nfChildById(childId)) throw nfError('Tài khoản con không còn tồn tại.');
  var amount = num(body.amount);
  if (amount <= 0) throw nfError('Nhập hạn mức lớn hơn 0.');
  var row = {
    id: nfUuid('allowance'), childId: childId, label: str(body.label) || 'Cấp thêm',
    amount: amount, used: 0, expiresAt: str(body.expiresAt || ''),
    period: str(body.period) || 'extra', seriesId: '', generatedFrom: '',
    createdAt: nfNow(), createdBy: me.id
  };
  nfInsert('allowances', row);
  return { ok: true, allowance: row };
}

function nfFindRequest(id) { return nfFind('childRequests', id); }

function nfAddChildRequest(me, body) {
  var childId = me.child ? str(me.id) : str(body.childId);
  if (me.child && childId !== str(me.id)) throw nfError('Con chỉ gửi yêu cầu cho chính mình.', 'auth');
  if (!nfChildById(childId)) throw nfError('Tài khoản con không còn tồn tại.');
  var amount = num(body.amount);
  if (amount <= 0) throw nfError('Nhập số tiền lớn hơn 0.');
  var title = str(body.title).trim();
  if (!title) throw nfError('Nhập tên món cần mua.');
  var alloc = nfAllocate(childId, amount);
  var row = {
    id: nfUuid('cr'), childId: childId, title: title, amount: amount,
    category: str(body.category) || 'other', reason: str(body.reason), date: nfDay(body.date),
    status: 'pending', agreed: {}, urgent: false, overLimit: alloc.unallocated > 0,
    allocations: alloc.allocations, deductions: [],
    createdBy: me.id, createdAt: nfNow()
  };
  if (!me.child) row.agreed[me.id] = true;
  nfInsert('childRequests', row);
  var childForPush = nfChildById(childId);
  notifyPush(otherMemberIds(me.id), '🧒 Yêu cầu mua cho con',
    (me.child ? (str(me.name) || 'Con') : pushName(row.createdBy)) + ': ' + title + ' · ' + pushMoney(amount) +
      (childForPush ? ' (' + str(childForPush.name) + ')' : ''),
    'childreq-' + row.id, '#children');
  return { ok: true, request: row };
}

function nfApproveChildRequest(me, body) {
  nfParent(me);
  var row = nfFindRequest(body.id);
  if (!row) throw nfError('Yêu cầu không còn tồn tại.');
  if (row.status !== 'pending') return { ok: true, request: row };
  var alloc = nfAllocate(row.childId, row.amount, row.id);
  if (alloc.unallocated > 0) throw nfError('Hạn mức không đủ để duyệt yêu cầu này. Hãy cấp thêm hạn mức.');
  row.allocations = alloc.allocations;
  row.overLimit = false;
  row.agreed[me.id] = true;
  if (nfAllAdultsAgreed(row.agreed)) {
    row.status = 'approved';
    row.approvedAt = nfNow();
  }
  nfPatch('childRequests', row.id, row);
  return { ok: true, request: row };
}

function nfUrgentChildRequest(me, body) {
  nfParent(me);
  var row = nfFindRequest(body.id);
  if (!row) throw nfError('Yêu cầu không còn tồn tại.');
  if (row.status !== 'pending' && row.status !== 'approved') throw nfError('Yêu cầu không còn chờ duyệt.');
  var alloc = nfAllocate(row.childId, row.amount, row.id);
  if (alloc.unallocated > 0) throw nfError('Hạn mức không đủ để duyệt gấp. Hãy cấp thêm hạn mức.');
  row.agreed[me.id] = true;
  row.allocations = alloc.allocations;
  row.overLimit = false;
  row.status = 'approved';
  row.approvedAt = row.approvedAt || nfNow();
  row.urgent = true;
  row.urgentBy = me.id;
  row.urgentAt = nfNow();
  row.urgentAck = nfAllAdultsAgreed(row.agreed) ? 'ok' : '';
  row.urgentAckAt = row.urgentAck ? nfNow() : '';
  nfPatch('childRequests', row.id, row);
  return { ok: true, request: row };
}

function nfAckChildUrgent(me, body) {
  nfParent(me);
  var row = nfFindRequest(body.id);
  if (!row || !row.urgent) throw nfError('Yêu cầu gấp không còn tồn tại.');
  if (row.status === 'purchased' || row.status === 'refund_pending' || row.status === 'refunded') {
    if (!body.ok) throw nfError('Khoản này đã được mua. Hãy dùng yêu cầu hoàn tiền.');
    return { ok: true, request: row };
  }
  if (row.status !== 'approved') throw nfError('Yêu cầu không còn chờ xác nhận.');
  if (str(row.urgentBy) === str(me.id)) throw nfError('Người còn lại phải xác nhận yêu cầu gấp.');
  if (row.agreed[me.id] === true) {
    row.urgentAck = 'ok'; row.urgentAckAt = nfNow(); row.urgentAckNote = str(body.note);
    nfPatch('childRequests', row.id, row);
    return { ok: true, request: row };
  }
  row.urgentAck = body.ok ? 'ok' : 'no';
  row.urgentAckAt = nfNow();
  row.urgentAckNote = str(body.note);
  if (!body.ok) {
    row.status = 'rejected';
    row.rejectedBy = me.id;
    row.rejectedAt = nfNow();
    row.rejectNote = str(body.note) || 'Phản đối duyệt gấp';
  }
  nfPatch('childRequests', row.id, row);
  return { ok: true, request: row };
}

function nfCompleteChildRequest(me, body) {
  var row = nfFindRequest(body.id);
  if (!row) throw nfError('Yêu cầu không còn tồn tại.');
  if (me.child && str(row.childId) !== str(me.id)) throw nfError('Con chỉ xác nhận yêu cầu của mình.', 'auth');
  if (row.status !== 'approved') throw nfError('Yêu cầu chưa đủ duyệt.');
  if (row.urgent && !row.urgentAck) {
    if (!nfAllAdultsAgreed(row.agreed)) throw nfError('Cần người còn lại xác nhận khoản gấp trước khi mua.');
    row.urgentAck = 'ok'; row.urgentAckAt = nfNow(); row.urgentAckNote = '';
  }
  if (row.urgentAck === 'no') throw nfError('Khoản gấp đã bị phản đối.');
  var alloc = nfAllocate(row.childId, row.amount, row.id);
  if (alloc.unallocated > 0) throw nfError('Hạn mức không đủ để xác nhận mua. Hãy cấp thêm hạn mức trước.');
  var deductions = [];
  alloc.allocations.forEach(function (d) {
    var a = nfFind('allowances', d.allowanceId);
    if (!a) return;
    a.used = num(a.used) + num(d.amount);
    nfPatch('allowances', a.id, a);
    deductions.push({ allowanceId: a.id, amount: num(d.amount) });
  });
  row.allocations = alloc.allocations;
  row.deductions = deductions;
  row.status = 'purchased';
  row.purchasedAt = nfNow();
  row.purchasedBy = me.id;
  nfPatch('childRequests', row.id, row);
  var child = nfChildById(row.childId);
  nfCashExpense({
    id: nfUuid('child-cash'), title: 'Cho ' + (child ? child.name : 'Con') + ': ' + row.title,
    amount: num(row.amount), category: 'child_spend', reason: row.reason || 'Chi tiêu của con',
    requester: (child && child.parentId) || me.id, created: nfNow(), date: nfToday(),
    childId: row.childId, childRequestId: row.id
  });
  return { ok: true, request: row };
}

function nfRejectChildRequest(me, body) {
  nfParent(me);
  var row = nfFindRequest(body.id);
  if (!row) throw nfError('Yêu cầu không còn tồn tại.');
  if (row.status !== 'pending') throw nfError('Yêu cầu không còn chờ duyệt.');
  row.status = 'rejected';
  row.rejectedBy = me.id;
  row.rejectedAt = nfNow();
  row.rejectNote = str(body.reason);
  nfPatch('childRequests', row.id, row);
  return { ok: true, request: row };
}

function nfCancelChildRequest(me, body) {
  var row = nfFindRequest(body.id);
  if (!row) throw nfError('Yêu cầu không còn tồn tại.');
  if (me.child && str(row.childId) !== str(me.id)) throw nfError('Con chỉ huỷ yêu cầu của mình.', 'auth');
  if (row.status !== 'pending' && row.status !== 'approved') throw nfError('Không thể huỷ yêu cầu ở trạng thái này.');
  row.status = 'cancelled';
  row.cancelledBy = me.id;
  row.cancelledAt = nfNow();
  row.cancelReason = str(body.reason);
  nfPatch('childRequests', row.id, row);
  return { ok: true, request: row };
}

function nfRequestChildRefund(me, body) {
  var row = nfFindRequest(body.id);
  if (!row) throw nfError('Yêu cầu không còn tồn tại.');
  if (me.child && str(row.childId) !== str(me.id)) throw nfError('Con chỉ yêu cầu hoàn tiền khoản của mình.', 'auth');
  if (row.status !== 'purchased') throw nfError('Chỉ hoàn tiền khoản đã mua.');
  row.status = 'refund_pending';
  row.refundRequestedAt = nfNow();
  row.refundAgreed = {};
  nfPatch('childRequests', row.id, row);
  return { ok: true, request: row };
}

function nfConfirmChildRefund(me, body) {
  nfParent(me);
  var row = nfFindRequest(body.id);
  if (!row || row.status !== 'refund_pending') throw nfError('Không có yêu cầu hoàn tiền.');
  row.refundAgreed = row.refundAgreed || {};
  row.refundAgreed[me.id] = true;
  if (nfAllAdultsAgreed(row.refundAgreed)) {
    row.status = 'refunded';
    row.refundedAt = nfNow();
    (row.deductions || []).forEach(function (d) {
      var a = nfFind('allowances', d.allowanceId);
      if (a) { a.used = Math.max(0, num(a.used) - num(d.amount)); nfPatch('allowances', a.id, a); }
    });
    nfCashIncome({
      id: nfUuid('child-refund'), amount: num(row.amount), date: nfToday(), member: me.id,
      note: 'Hoàn tiền cho con', category: 'child_refund',
      childId: row.childId, childRequestId: row.id
    });
  }
  nfPatch('childRequests', row.id, row);
  return { ok: true, request: row };
}

/* -------------------------- contributions -------------------------- */

function nfAddContribution(me, body) {
  var childId = me.child ? str(me.id) : str(body.childId);
  if (!nfChildById(childId)) throw nfError('Tài khoản con không còn tồn tại.');
  var amount = num(body.amount);
  if (amount <= 0) throw nfError('Nhập số tiền đóng góp lớn hơn 0.');
  var row = {
    id: nfUuid('ct'), childId: childId, amount: amount, date: nfDay(body.date),
    note: str(body.note), status: 'pending', agreed: {}, createdAt: nfNow()
  };
  row.agreed[me.id] = true;
  nfInsert('contributions', row);
  return { ok: true, contribution: row };
}

function nfConfirmContribution(me, body) {
  nfParent(me);
  var row = nfFind('contributions', body.id);
  if (!row) throw nfError('Khoản đóng góp không còn tồn tại.');
  row.agreed = row.agreed || {};
  row.agreed[me.id] = true;
  if (nfAllAdultsAgreed(row.agreed)) {
    row.status = 'received';
    row.receivedAt = nfNow();
    row.receivedBy = me.id;
    var child = nfChildById(row.childId);
    nfCashIncome({
      id: nfUuid('child-contribution'), amount: num(row.amount), date: row.date, member: me.id,
      note: (child ? child.name : 'Con') + ' đóng góp', category: 'child_contribution',
      childId: row.childId, childRequestId: ''
    });
  }
  nfPatch('contributions', row.id, row);
  return { ok: true, contribution: row };
}

/* ---------------------------- children ----------------------------- */

function nfSaveChild(me, body) {
  nfParent(me);
  var name = str(body.name).trim();
  if (!name) throw nfError('Nhập tên của con.');
  var username = str(body.username).trim().toLowerCase();
  var password = str(body.password);
  if (!username) throw nfError('Nhập tên đăng nhập cho con.');
  if (password.length < 6) throw nfError('Mật khẩu cần ít nhất 6 ký tự.');
  if (isRevokedPassword(password)) throw nfError('Mật khẩu này đã bị vô hiệu hoá. Hãy chọn mật khẩu khác.');
  var list = nfAll('children');
  if (list.some(function (c) { return str(c.username).toLowerCase() === username; })) {
    throw nfError('Tên đăng nhập này đã được dùng.');
  }
  if (memberRows().some(function (m) { return str(m.login).trim().toLowerCase() === username; })) {
    throw nfError('Tên đăng nhập này trùng tài khoản bố mẹ.');
  }
  var email = str(body.email).trim().toLowerCase();
  if (email && list.some(function (c) { return str(c.email).toLowerCase() === email; })) {
    throw nfError('Email này đã được dùng cho một tài khoản con.');
  }
  var row = {
    id: nfUuid('child'), name: name, role: str(body.role) || 'Con', email: email,
    username: username, password: createPasswordHash(password), active: true,
    parentId: me.id, createdAt: nfNow()
  };
  nfInsert('children', row);
  return { ok: true, child: nfPublicChild(row) };
}

function nfSetChildActive(me, body) {
  nfParent(me);
  var child = nfChildById(body.id);
  if (!child) throw nfError('Tài khoản con không còn tồn tại.');
  child.active = !!body.active;
  nfPatch('children', child.id, child);
  return { ok: true, child: nfPublicChild(child) };
}

function nfChangeChildPassword(me, body) {
  if (!me.child) throw nfError('Chỉ tài khoản con mới tự đổi mật khẩu.', 'auth');
  var child = nfChildById(me.id);
  if (!child) throw nfError('Tài khoản con không còn tồn tại.', 'auth');
  if (!verifyPassword(child.password, str(body.current))) throw nfError('Mật khẩu hiện tại không đúng.');
  var pass = str(body.password);
  if (pass.length < 6) throw nfError('Mật khẩu mới cần ít nhất 6 ký tự.');
  if (isRevokedPassword(pass)) throw nfError('Mật khẩu này đã bị vô hiệu hoá. Hãy chọn mật khẩu khác.');
  child.password = createPasswordHash(pass);
  nfPatch('children', child.id, child);
  return { ok: true };
}

function nfSetChildPassword(me, body) {
  nfParent(me);
  var child = nfChildById(body.childId || body.id);
  if (!child) throw nfError('Tài khoản con không còn tồn tại.');
  var pass = str(body.password || body.newPassword);
  if (pass.length < 6) throw nfError('Mật khẩu mới cần ít nhất 6 ký tự.');
  if (isRevokedPassword(pass)) throw nfError('Mật khẩu này đã bị vô hiệu hoá. Hãy chọn mật khẩu khác.');
  child.password = createPasswordHash(pass);
  nfPatch('children', child.id, child);
  return { ok: true };
}

  return {
    COLUMN_TYPES: (function () {
      var all = {};
      Object.keys(TABS).forEach(function (tab) {
        var types = {};
        TABS[tab].forEach(function (col) {
          types[col] = (NF_NUM[tab] || []).indexOf(col) !== -1 ? 'num'
            : (NF_BOOL[tab] || []).indexOf(col) !== -1 ? 'bool'
            : (NF_JSON[tab] || []).indexOf(col) !== -1 ? 'json' : 'text';
        });
        all[tab] = types;
      });
      return all;
    }()),
    handle: handle,
    TABS: TABS,
    ensureSchema: ensureSchema,
    setupSchema: setupSchema,
    createPasswordHash: createPasswordHash,
    verifyPassword: verifyPassword,
    hashPassword: hashPassword,
    getVersion: getVersion,
    bumpVersion: bumpVersion,
    nfEnsurePeriodic: nfEnsurePeriodic,
    readRows: readRows,
    appendObject: appendObject,
    updateById: updateById,
    deleteById: deleteById,
    deleteIfExists: deleteIfExists,
    replaceRows: replaceRows,
    signToken: signToken,
    verifyToken: verifyToken,
    nfRow: nfRow,
    nfAll: nfAll,
    nfInsert: nfInsert,
    nfPatch: nfPatch,
    nfResetCache: nfResetCache,
    syncCacheRevs: syncCacheRevs,
    resetRowIndex: resetRowIndex,
    clearSections: clearSections,
    buildSearchText: nfBuildSearchText,
    creditCycle: nfCardCycle,
    expenseCycle: nfExpenseCycle
  };
}
