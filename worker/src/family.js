import { createBackend } from './backend.js';
import { sha256Bytes, hmacSha256, utf8, toBase64Url, fromBase64Url, toBytes } from './crypto.js';
import { pushConfigured, validPushSubscription, sendWebPush } from './push.js';

const APP_REV = 'w3';

// Dữ liệu lồng nhau tách thành bảng con quan hệ, KHÔNG lưu JSON trong bảng chính:
// - MẢNG: bảng con có seq riêng (lịch sử giá, phân bổ/hầu giữ hạn mức).
// - MAP duyệt: bảng approvals (owner, kind, member) -> state 1/0.
const LIST_CHILDREN = {
  assets: { priceHistory: { table: 'asset_price_history', key: 'asset_id', cols: ['date', 'price'] } },
  childRequests: {
    allocations: { table: 'child_request_allocations', key: 'request_id', cols: ['allowanceId', 'amount'] },
    deductions: { table: 'child_request_deductions', key: 'request_id', cols: ['allowanceId', 'amount'] }
  }
};
const MAP_CHILDREN = {
  expenses: { agreed: { owner: 'expense', kind: 'main' } },
  assetTrades: { agreed: { owner: 'assetTrade', kind: 'main' } },
  childRequests: {
    agreed: { owner: 'childRequest', kind: 'main' },
    refundAgreed: { owner: 'childRequest', kind: 'refund' }
  },
  contributions: { agreed: { owner: 'contribution', kind: 'main' } }
};
// Một số cột boolean backend chưa khai trong NF_BOOL (expenses.urgent) —
// vẫn lưu INTEGER 0/1 từ nay; truy vấn chấp nhận cả dạng text cũ ('TRUE').
const BOOL_EXTRA = { expenses: ['urgent'] };
function colTypeOf(types, tab, col) {
  if ((BOOL_EXTRA[tab] || []).indexOf(col) !== -1) return 'bool';
  return (types[tab] || {})[col] || 'text';
}

function childFieldsOf(tab) {
  const all = {};
  const lists = LIST_CHILDREN[tab] || {};
  const maps = MAP_CHILDREN[tab] || {};
  for (const f of Object.keys(lists)) all[f] = 'list';
  for (const f of Object.keys(maps)) all[f] = 'map';
  return all;
}

// Chỉ mục phụ cho các truy vấn lọc/tìm thường gặp. Khoá chính là seq (thứ tự
// chèn) và UNIQUE trên id/category để tìm theo id là tra cứu O(1) trong SQL.
const INDEXES = {
  expenses: ['status', 'created', 'requester', 'category', 'cardId', 'assetId'],
  incomes: ['date', 'member', 'assetId'],
  loanInterests: ['loanId'],
  contributions: ['childId'],
  assetTrades: ['assetId', 'status'],
  childRequests: ['childId', 'status'],
  allowances: ['childId', 'expiresAt'],
  loanPayments: ['loanId'],
  assets: ['type', 'status']
};

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT)',
  'CREATE TABLE IF NOT EXISTS cache (k TEXT PRIMARY KEY, v TEXT, exp INTEGER NOT NULL DEFAULT 0)',
  'CREATE TABLE IF NOT EXISTS outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, payload TEXT NOT NULL, created INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0)',
  // Đăng ký Web Push theo thành viên/thiết bị (bảng riêng, không nằm trong export 14 tab).
  'CREATE TABLE IF NOT EXISTS push_subs (id TEXT PRIMARY KEY, member_id TEXT NOT NULL, endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL, label TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS idx_push_subs_member ON push_subs (member_id)',
  'CREATE TABLE IF NOT EXISTS push_outbox (id INTEGER PRIMARY KEY AUTOINCREMENT, payload TEXT NOT NULL, created INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0)',
  // Đánh dấu đã gửi nhắc hạn để alarm hằng ngày không gửi trùng (bảng nội bộ, không export).
  'CREATE TABLE IF NOT EXISTS push_marks (k TEXT PRIMARY KEY, created INTEGER NOT NULL)',
  // Nhật ký chẩn đoán thông báo đẩy (nội bộ, không export): đăng ký/gửi lỗi + trạng thái máy.
  'CREATE TABLE IF NOT EXISTS push_log (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, kind TEXT, member_id TEXT, sub_id TEXT, status INTEGER, message TEXT)',
  // Revs của từng tab là dữ liệu có thể truy vấn -> bảng SQL, không lưu JSON.
  'CREATE TABLE IF NOT EXISTS tab_revs (tab TEXT PRIMARY KEY, rev INTEGER NOT NULL DEFAULT 0)'
];

// Mỗi khoá trong payload list phụ thuộc vào những tab nào.
// Tab không đổi thì không gửi lại -> client giữ nguyên dữ liệu cũ.
const LIST_DEPS = {
  members: ['members'],
  incomes: ['incomes'],
  expenses: ['expenses'],
  loans: ['loans', 'loanInterests'],
  loanPayments: ['loanPayments'],
  budgets: ['budgets'],
  creditCards: ['creditCards'],
  assets: ['assets'],
  assetTrades: ['assetTrades'],
  children: ['children'],
  allowances: ['allowances'],
  childRequests: ['childRequests'],
  contributions: ['contributions'],
  adults: ['members'],
  child: ['children'],
  fakeBalance: ['children'],
  restricted: [],
  decoyNote: [],
  fakeBalanceNote: [],
};

function cleanRow(row) {
  const out = {};
  for (const key of Object.keys(row)) {
    let value = row[key];
    if (value instanceof Date) value = isNaN(value.getTime()) ? '' : value.toISOString();
    // Bỏ giá trị rỗng: khi đọc, mọi helper đã coi "thiếu" = ''.
    if (value === undefined || value === null || value === '') continue;
    out[key] = value;
  }
  return out;
}

function jsonHeaders(extra) {
  const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
  if (extra) for (const key of Object.keys(extra)) headers[key] = extra[key];
  return headers;
}

function jsonResponse(value, status) {
  return new Response(JSON.stringify(value), { status: status || 200, headers: jsonHeaders() });
}

function nextPeriodicTime() {
  const now = Date.now();
  const bkk = new Date(now + 7 * 3600 * 1000);
  let target = Date.UTC(bkk.getUTCFullYear(), bkk.getUTCMonth(), bkk.getUTCDate(), 0, 5, 0) - 7 * 3600 * 1000;
  if (target <= now) target += 86400000;
  return target;
}

function bangkokDay(date) {
  const d = new Date(date.getTime() + 7 * 3600 * 1000);
  const p = function (n) { return String(n).padStart(2, '0'); };
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
}

// Ngày YYYY-MM-DD cộng/trừ số ngày (dương: tiến, âm: lùi).
function shiftYmd(ymd, days) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  if (!m) return '';
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + Number(days || 0)));
  const p = function (n) { return String(n).padStart(2, '0'); };
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate());
}

function daysBetweenYmd(fromYmd, toYmd) {
  const a = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(fromYmd || ''));
  const b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(toYmd || ''));
  if (!a || !b) return null;
  const from = Date.UTC(Number(a[1]), Number(a[2]) - 1, Number(a[3]));
  const to = Date.UTC(Number(b[1]), Number(b[2]) - 1, Number(b[3]));
  return Math.round((to - from) / 86400000);
}

function formatPushMoney(value) {
  const n = Math.round(Number(value) || 0);
  const s = String(Math.abs(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (n < 0 ? '-' : '') + s + 'đ';
}

function formatPushDay(ymd) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  return m ? m[3] + '/' + m[2] + '/' + m[1] : String(ymd || '');
}

// Tháng trước của một ngày YYYY-MM-DD, dạng YYYY-MM.
function previousMonthKey(ymd) {
  const m = /^(\d{4})-(\d{2})-/.exec(String(ymd || ''));
  if (!m) return '';
  let y = Number(m[1]);
  let mo = Number(m[2]) - 1;
  if (mo < 1) { mo = 12; y -= 1; }
  return y + '-' + String(mo).padStart(2, '0');
}

const utilities = {
  getUuid: function () { return crypto.randomUUID(); },
  computeHmacSha256Signature: function (value, key) {
    return Array.from(hmacSha256(toBytes(key), toBytes(value)));
  },
  computeDigest: function (algorithm, value) {
    return Array.from(sha256Bytes(toBytes(value)));
  },
  DigestAlgorithm: { SHA_256: 'SHA_256' },
  base64EncodeWebSafe: function (value) { return toBase64Url(toBytes(value)); },
  base64DecodeWebSafe: function (value) { return Array.from(fromBase64Url(value)); },
  newBlob: function (bytes) {
    return { getDataAsString: function () { return new TextDecoder().decode(toBytes(bytes)); } };
  },
  formatDate: function (date, tz, pattern) {
    if (!(date instanceof Date) || isNaN(date.getTime())) return '';
    if (pattern === 'yyyy-MM-dd') return bangkokDay(date);
    return date.toISOString();
  }
};

export class FamilyDB {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    for (const ddl of SCHEMA) this.sql.exec(ddl);
    this._tabs = new Map();
    this._props = new Map();
    this._cache = new Map();
    this._revs = null;
    this._dirty = new Set();
    this._mailQueued = false;
    this._pushQueued = false;
    this._stats = { rowsRead: 0, rowsWritten: 0, sqlQueries: 0, charsOut: 0, responses: 0, cacheHits: 0 };
    this._lastMaintain = 0;
    this._dirtyTabs = new Set();
    this._sideEffects = [];
    this._replaying = false;
    this._listCache = new Map();
    this._textCache = new Map();
    const self = this;

    this.backend = createBackend({
      utilities: utilities,
      props: function () {
        return {
          getProperty: function (key) { return self.getProp(key); },
          setProperty: function (key, value) { self.setProp(key, value); }
        };
      },
      cache: function () {
        return {
          get: function (key) { return self.cacheGet(key); },
          put: function (key, value, seconds) { self.cachePut(key, value, seconds); },
          remove: function (key) { self.cacheRemove(key); }
        };
      },
      mail: function (message) { self.queueMail(message); },
      push: function (message) { self.queuePush(message); },
      pushConfigured: function () { return pushConfigured(self.env); },
      pushPublicKey: function () { return String((self.env && self.env.VAPID_PUBLIC_KEY) || ''); },
      pushSave: function (memberId, sub, label) { return self.pushSave(memberId, sub, label); },
      pushRemove: function (memberId, id, endpoint) { return self.pushRemove(memberId, id, endpoint); },
      pushList: function (memberId) { return self.pushList(memberId); },
      pushLog: function (kind, memberId, subId, status, message) { self.pushLog(kind, memberId, subId, status, message); },
      mailQuota: function () { return 100; },
      mailConfigured: function () { return self.mailConfigured(); },
      log: function (message) { console.log(String(message)); },
      readRows: function (name) { return self.readRows(name); },
      rawRows: function (name) { return self.rawRows(name); },
      findById: function (name, id) { return self.findById(name, id); },
      rawPage: function (name, offset, limit) { return self.rawPage(name, offset, limit); },
      rawPageAfter: function (name, afterSeq, limit) { return self.rawPageAfter(name, afterSeq, limit); },
      queryRows: function (name, conditions) { return self.queryRows(name, conditions); },
      allocationSums: function (childId, excludeId) { return self.allocationSums(childId, excludeId); },
      expensesPage: function (spec) { return self.expensesPage(spec); },
      todoExpenses: function (meId) { return self.todoExpenses(meId); },
      searchReady: function () { return self.searchReady(); },
      ftsOk: function () { return !!self._ftsOk; },
      summary: function (month, userId, childId) { return self.computeSummary(month, userId, childId); },
      creditCycle: function (card, date) { return self.backend.creditCycle(card, date); },
      expenseCycle: function (card, row) { return self.backend.expenseCycle(card, row); },
      append: function (name, obj) { return self.append(name, obj); },
      update: function (name, id, patch, headers) { return self.update(name, id, patch, headers); },
      del: function (name, id, required) { self.del(name, id, required); },
      replace: function (name, rows) { self.replace(name, rows); },
      revs: function () { return self.revs(); }
    });

    this.createTables();
    this.migrateRevs();

    // Tự trả lời ping/pong ngay cả khi DO đang hibernation (không tốn lượt đánh thức).
    try {
      if (typeof ctx.setWebSocketAutoResponse === 'function' && typeof WebSocketRequestResponsePair !== 'undefined') {
        ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
      }
    } catch (err) { /* runtime không hỗ trợ: webSocketMessage vẫn xử lý */ }

    // Hạn mức định kỳ theo lịch nền (alarm) thay vì chỉ kiểm tra trên đường đọc.
    try {
      if (ctx.storage && typeof ctx.storage.getAlarm === 'function') {
        ctx.blockConcurrencyWhile(async function () {
          const current = await ctx.storage.getAlarm();
          if (!current) await ctx.storage.setAlarm(nextPeriodicTime());
        });
      }
    } catch (err) { /* maintain() khi đọc vẫn là lưới dự phòng */ }
  }

  /* ------------------------------ dữ liệu (SQL) ------------------------------ */

  createTables() {
    const tabs = this.backend.TABS || {};
    const types = this.backend.COLUMN_TYPES || {};
    for (const tab of Object.keys(tabs)) {
      const childFields = childFieldsOf(tab);
      const cols = tabs[tab].filter(function (c) { return !childFields[c]; });
      const typeMap = types[tab] || {};
      const defs = ['"seq" INTEGER PRIMARY KEY'];
      for (const col of cols) {
        let sqlType = 'TEXT';
        const ct = colTypeOf(types, tab, col);
        if (ct === 'num') sqlType = 'REAL';
        else if (ct === 'bool') sqlType = 'INTEGER';
        let def = '"' + col + '" ' + sqlType;
        if (col === 'id' || (tab === 'budgets' && col === 'category')) def += ' UNIQUE';
        defs.push(def);
      }
      this.sql.exec('CREATE TABLE IF NOT EXISTS "' + tab + '" (' + defs.join(', ') + ')');
      for (const col of INDEXES[tab] || []) {
        if (cols.indexOf(col) !== -1) {
          this.sql.exec('CREATE INDEX IF NOT EXISTS "idx_' + tab + '_' + col + '" ON "' + tab + '" ("' + col + '")');
        }
      }
    }
    // Bảng con cho dữ liệu lồng nhau (lịch sử giá, phân bổ hạn mức).
    this.sql.exec('CREATE TABLE IF NOT EXISTS asset_price_history (seq INTEGER PRIMARY KEY, asset_id TEXT NOT NULL, date TEXT, price REAL)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS idx_pricehist_asset ON asset_price_history (asset_id, seq)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS child_request_allocations (seq INTEGER PRIMARY KEY, request_id TEXT NOT NULL, "allowanceId" TEXT, amount REAL)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS idx_alloc_req ON child_request_allocations (request_id)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS child_request_deductions (seq INTEGER PRIMARY KEY, request_id TEXT NOT NULL, "allowanceId" TEXT, amount REAL)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS idx_ded_req ON child_request_deductions (request_id)');
    // Index biểu thức cho các truy vấn tổng hợp theo tháng/ngày (summary):
    // substr(...) không dùng được index cột thường nên trước đây mỗi lần
    // summary phải quét toàn bộ bảng chi tiêu.
    try { this.sql.exec("CREATE INDEX IF NOT EXISTS idx_inc_day ON incomes (substr(date, 1, 10))"); } catch (e) {}
    // Index theo đúng thứ tự trang (nhóm trạng thái, thời gian tạo, seq) để
    // trang đầu không phải sắp xếp toàn bộ bảng; index bao phủ cho summary.
    try { this.sql.exec("CREATE INDEX IF NOT EXISTS idx_exp_page ON expenses ((CASE status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 WHEN 'purchased' THEN 2 WHEN 'rejected' THEN 3 ELSE 4 END), created DESC, seq DESC)"); } catch (e) {}
    try { this.sql.exec("CREATE INDEX IF NOT EXISTS idx_exp_month_cat ON expenses (substr(purchasedAt, 1, 7), category, childRequestId, amount) WHERE status = 'purchased'"); this._hasMonthCatIdx = true; } catch (e) {}
    try { this.sql.exec("CREATE INDEX IF NOT EXISTS idx_inc_month_cat ON incomes (substr(date, 1, 7), category, member, amount)"); this._hasIncMonthCatIdx = true; } catch (e) {}
    try { this.sql.exec("CREATE INDEX IF NOT EXISTS idx_exp_cov ON expenses (status, paymentMethod, cardPaidAt, amount, purchasedAt)"); this._hasCovIdx = true; } catch (e) {}
    try { this.sql.exec("CREATE INDEX IF NOT EXISTS idx_exp_urgent_page ON expenses ((CASE status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 WHEN 'purchased' THEN 2 WHEN 'rejected' THEN 3 ELSE 4 END), created DESC, seq DESC) WHERE (CAST(urgent AS REAL) = 1 OR lower(CAST(urgent AS TEXT)) = 'true')"); } catch (e) {}
    try { this.sql.exec("CREATE INDEX IF NOT EXISTS idx_exp_urgent_created ON expenses (created DESC, seq DESC) WHERE status = 'purchased' AND (CAST(urgent AS REAL) = 1 OR lower(CAST(urgent AS TEXT)) = 'true') AND COALESCE(urgentAck, '') = ''"); } catch (e) {}
    try { this.sql.exec("CREATE INDEX IF NOT EXISTS idx_exp_todo ON expenses (status, created DESC, seq DESC)"); } catch (e) {}
    try { this.sql.exec("CREATE INDEX IF NOT EXISTS idx_exp_urgent_cov ON expenses (status, urgent, urgentAck, urgentBy)"); } catch (e) {}
    // Cột searchText (tìm kiếm không dấu bằng SQL): thêm vào bảng cũ nếu thiếu
    // và điền sẵn cho các dòng có từ trước (nhỏ thì điền ngay, lớn thì alarm điền dần).
    try {
      // Index thừa đã bỏ khỏi schema (planner không bao giờ chọn vì đã có
    // index bao phủ tốt hơn): gỡ khỏi DB cũ để khỏi tốn chi phí ghi.
    for (const deadIdx of ['idx_exp_pur_month', 'idx_exp_eff_day', 'idx_exp_eff_day2', 'idx_inc_month', 'idx_exp_status_urgent', 'idx_exp_created_jd']) {
      try { this.sql.exec('DROP INDEX IF EXISTS "' + deadIdx + '"'); } catch (e) {}
    }
    try { this.sql.exec('DROP TABLE IF EXISTS appState'); } catch (e) {}
    const colsNow = this.sql.exec("SELECT name FROM pragma_table_info('expenses')").toArray().map(function (r) { return r.name; });
      if (colsNow.indexOf('searchText') === -1) {
        this.sql.exec('ALTER TABLE expenses ADD COLUMN "searchText" TEXT');
      }
      if (colsNow.indexOf('cardCycle') === -1) {
        this.sql.exec('ALTER TABLE expenses ADD COLUMN "cardCycle" TEXT');
      }
      for (const refundCol of ['refundOf', 'refundId', 'refundedAt']) {
        if (colsNow.indexOf(refundCol) === -1) {
          this.sql.exec('ALTER TABLE expenses ADD COLUMN "' + refundCol + '" TEXT');
        }
      }
      if (!this.getProp('SEARCHTEXT_READY')) {
        const nullCount = Number((this.sql.exec('SELECT COUNT(*) AS n FROM expenses WHERE searchText IS NULL').toArray()[0] || {}).n) || 0;
        if (nullCount === 0) this.setProp('SEARCHTEXT_READY', '1');
        else if (nullCount <= 50000) this.backfillSearchText(nullCount);
      }
      // Cột ảnh đại diện cho members (bản cũ tự thêm cột, giữ nguyên dữ liệu).
      const memberCols = this.sql.exec("SELECT name FROM pragma_table_info('members')").toArray().map(function (r) { return r.name; });
      if (memberCols.indexOf('avatar') === -1) {
        this.sql.exec('ALTER TABLE members ADD COLUMN "avatar" TEXT');
      }
    } catch (e) { /* bỏ qua: searchReady() sẽ kiểm tra lại khi dùng */ }
    // Bảng FTS5 trigram cho tìm kiếm từ khóa: chỉ bật khi runtime hỗ trợ,
    // không hỗ trợ thì tự rơi về LIKE trên searchText.
    try {
      const hadFts = this.sql.exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'exp_fts'").toArray().length > 0;
      if (!hadFts) {
        this.sql.exec("CREATE VIRTUAL TABLE exp_fts USING fts5(txt, tokenize='trigram')");
        this.sql.exec("INSERT INTO exp_fts(rowid, txt) SELECT seq, searchText FROM expenses WHERE searchText IS NOT NULL");
      }
      this._ftsOk = true;
    } catch (e) { this._ftsOk = false; }
    this.sql.exec('CREATE TABLE IF NOT EXISTS approvals (owner_type TEXT NOT NULL, owner_id TEXT NOT NULL, kind TEXT NOT NULL, member_id TEXT NOT NULL, state INTEGER NOT NULL, PRIMARY KEY (owner_type, owner_id, kind, member_id))');
    // agreed của chi tiêu chuyển từ cột JSON sang bảng approvals (quan hệ):
    // điền một lần cho dữ liệu có từ trước; dữ liệu mới ghi thẳng xuống approvals.
    try {
      if (!this.getProp('AGREED_MIGRATED_V1')) {
        const withAgreed = Number((this.sql.exec("SELECT COUNT(*) AS n FROM expenses WHERE agreed IS NOT NULL AND agreed <> ''").toArray()[0] || {}).n) || 0;
        if (withAgreed > 0) {
          const rows = this.sql.exec("SELECT id, agreed FROM expenses WHERE agreed IS NOT NULL AND agreed <> ''").toArray();
          for (const r of rows) {
            if (r.id === null || r.id === undefined) continue;
            this.writeMapChildren('expenses', r.id, 'agreed', r.agreed);
          }
        }
        this.setProp('AGREED_MIGRATED_V1', '1');
      }
    } catch (e) { /* bỏ qua */ }
  }

  tabCols(tab) {
    return (this.backend.TABS && this.backend.TABS[tab]) || [];
  }

  keyColumn(tab) {
    const cols = this.tabCols(tab);
    if (cols.indexOf('id') !== -1) return 'id';
    return cols[0] || 'id';
  }

  toDbValue(tab, col, value) {
    if (value === undefined || value === null || value === '') return null;
    const type = colTypeOf(this.backend.COLUMN_TYPES || {}, tab, col);
    if (type === 'bool') {
      const s = String(value).trim().toLowerCase();
      return (value === true || value === 1 || s === '1' || s === 'true' || s === 'yes') ? 1 : 0;
    }
    if (type === 'num') {
      const n = Number(value);
      return isFinite(n) ? n : null;
    }
    if (type === 'json') {
      return typeof value === 'string' ? value : JSON.stringify(value);
    }
    if (value instanceof Date) return isNaN(value.getTime()) ? null : value.toISOString();
    return String(value);
  }

  fromDbRow(tab, row) {
    const out = {};
    if (!row) return out;
    const childFields = childFieldsOf(tab);
    for (const col of this.tabCols(tab)) {
      if (childFields[col]) continue;
      if (tab === 'expenses' && col === 'searchText') continue; // chỉ dùng cho SQL, không trả ra payload
      const v = row[col];
      if (v === null || v === undefined) continue;
      // Chuẩn hoá boolean về 0/1 bất kể dạng lưu cũ ('TRUE', '1.0', 1...).
      if (colTypeOf(this.backend.COLUMN_TYPES || {}, tab, col) === 'bool') {
        const s = String(v).trim().toLowerCase();
        out[col] = (v === true || v === 1 || s === '1' || s === '1.0' || s === 'true' || s === 'yes') ? 1 : 0;
        continue;
      }
      out[col] = v;
    }
    return out;
  }

  // Gắn dữ liệu bảng con (mảng + approvals) vào các dòng chính.
  attachChildren(tab, rows) {
    if (!rows.length) return rows;
    const lists = LIST_CHILDREN[tab] || {};
    const maps = MAP_CHILDREN[tab] || {};
    const ids = rows.map(function (r) { return String(r.id); });
    const byId = new Map();
    for (const r of rows) byId.set(String(r.id), r);
    // Mặc định rỗng để backend luôn nhận [] / {} như bản JSON cũ.
    for (const f of Object.keys(lists)) for (const r of rows) r[f] = [];
    for (const f of Object.keys(maps)) for (const r of rows) r[f] = {};
    const self = this;
    function chunkIds(list, size) {
      // Durable Object SQLite giới hạn số biến bind mỗi câu, nên chia lô id nhỏ
      // (50 + các tham số cố định) để export/list dữ liệu lớn không lỗi.
      const out = [];
      for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
      return out;
    }
    for (const field of Object.keys(lists)) {
      const spec = lists[field];
      for (const chunk of chunkIds(ids, 50)) {
        const marks = chunk.map(function () { return '?'; }).join(', ');
        const fetched = this.sql.exec(
          'SELECT * FROM "' + spec.table + '" WHERE "' + spec.key + '" IN (' + marks + ') ORDER BY "' + spec.key + '", seq',
          ...chunk).toArray();
        this._stats.sqlQueries += 1;
        this._stats.rowsRead += fetched.length;
        for (const cr of fetched) {
          const target = byId.get(String(cr[spec.key]));
          if (!target) continue;
          const entry = {};
          for (const c of spec.cols) {
            const v = cr[c];
            entry[c] = (v === null || v === undefined) ? (c === 'price' || c === 'amount' ? 0 : '') : v;
          }
          target[field].push(entry);
        }
      }
    }
    for (const field of Object.keys(maps)) {
      const spec = maps[field];
      for (const chunk of chunkIds(ids, 50)) {
        const marks = chunk.map(function () { return '?'; }).join(', ');
        const fetched = this.sql.exec(
          'SELECT owner_id, member_id, state FROM approvals WHERE owner_type = ? AND kind = ? AND owner_id IN (' + marks + ')',
          spec.owner, spec.kind, ...chunk).toArray();
        this._stats.sqlQueries += 1;
        this._stats.rowsRead += fetched.length;
        for (const ar of fetched) {
          const target = byId.get(String(ar.owner_id));
          if (target) target[field][ar.member_id] = Number(ar.state) === 1;
        }
      }
    }
    return rows;
  }

  // Chuẩn hoá giá trị con từ object/mảng hoặc chuỗi JSON (dữ liệu import).
  childValue(value, isList) {
    if (value === undefined || value === null || value === '') return isList ? [] : {};
    if (typeof value === 'string') {
      try { const p = JSON.parse(value); return p && typeof p === 'object' ? p : (isList ? [] : {}); }
      catch (err) { return isList ? [] : {}; }
    }
    return value;
  }

  writeListChildren(tab, keyValue, field, value) {
    const spec = LIST_CHILDREN[tab][field];
    this.sql.exec('DELETE FROM "' + spec.table + '" WHERE "' + spec.key + '" = ?', String(keyValue));
    const arr = this.childValue(value, true);
    if (!Array.isArray(arr)) return;
    const names = ['"' + spec.key + '"'].concat(spec.cols.map(function (c) { return '"' + c + '"'; })).join(', ');
    const marks = spec.cols.map(function () { return '?'; });
    for (const entry of arr) {
      if (!entry || typeof entry !== 'object') continue;
      const vals = spec.cols.map((c) => this.toDbValue(tab, c, entry[c]));
      this.sql.exec('INSERT INTO "' + spec.table + '" (' + names + ') VALUES (?' + (marks.length ? ', ' + marks.join(', ') : '') + ')',
        String(keyValue), ...vals);
      this._stats.rowsWritten += 1;
    }
  }

  writeMapChildren(tab, keyValue, field, value) {
    const spec = MAP_CHILDREN[tab][field];
    this.sql.exec('DELETE FROM approvals WHERE owner_type = ? AND owner_id = ? AND kind = ?',
      spec.owner, String(keyValue), spec.kind);
    const map = this.childValue(value, false);
    if (!map || typeof map !== 'object') return;
    for (const member of Object.keys(map)) {
      const raw = map[member];
      const s = String(raw).trim().toLowerCase();
      const state = (raw === true || raw === 1 || s === '1' || s === 'true' || s === 'yes') ? 1
        : (raw === false || raw === 0 || s === '0' || s === 'false' || s === 'no') ? 0 : -1;
      if (state < 0) continue;
      this.sql.exec('INSERT OR REPLACE INTO approvals (owner_type, owner_id, kind, member_id, state) VALUES (?, ?, ?, ?, ?)',
        spec.owner, String(keyValue), spec.kind, String(member), state);
      this._stats.rowsWritten += 1;
    }
  }

  writeChildrenFor(tab, keyValue, source, onlyPresent) {
    const lists = LIST_CHILDREN[tab] || {};
    const maps = MAP_CHILDREN[tab] || {};
    for (const f of Object.keys(lists)) {
      if (onlyPresent && !Object.prototype.hasOwnProperty.call(source, f)) continue;
      this.writeListChildren(tab, keyValue, f, source[f]);
    }
    for (const f of Object.keys(maps)) {
      if (onlyPresent && !Object.prototype.hasOwnProperty.call(source, f)) continue;
      this.writeMapChildren(tab, keyValue, f, source[f]);
    }
  }

  deleteChildrenFor(tab, keyValue) {
    const lists = LIST_CHILDREN[tab] || {};
    const maps = MAP_CHILDREN[tab] || {};
    for (const f of Object.keys(lists)) {
      const spec = lists[f];
      this.sql.exec('DELETE FROM "' + spec.table + '" WHERE "' + spec.key + '" = ?', String(keyValue));
    }
    for (const f of Object.keys(maps)) {
      const spec = maps[f];
      this.sql.exec('DELETE FROM approvals WHERE owner_type = ? AND owner_id = ? AND kind = ?',
        spec.owner, String(keyValue), spec.kind);
    }
  }

  recordSideEffect(op) {
    if (!this._replaying) this._sideEffects.push(op);
  }

  readRows(name) {
    const rows = this.sql.exec('SELECT * FROM "' + name + '" ORDER BY seq').toArray();
    this._stats.sqlQueries += 1;
    this._stats.rowsRead += rows.length;
    const self = this;
    const mapped = rows.map(function (r) { return self.fromDbRow(name, r); });
    return this.attachChildren(name, mapped);
  }

  rawRows(name) {
    return this.readRows(name);
  }

  rawPage(name, offset, limit) {
    const totalRow = this.sql.exec('SELECT COUNT(*) AS n FROM "' + name + '"').toArray()[0];
    const total = totalRow ? Number(totalRow.n) : 0;
    const rows = this.sql.exec(
      'SELECT * FROM "' + name + '" ORDER BY seq LIMIT ? OFFSET ?', limit, offset).toArray();
    this._stats.sqlQueries += 2;
    this._stats.rowsRead += rows.length;
    const self = this;
    const mapped = rows.map(function (r) { return self.fromDbRow(name, r); });
    return { rows: this.attachChildren(name, mapped), total: total };
  }

  // Phân trang keyset: WHERE seq > cursor — ổn định khi chèn/xoá giữa lúc tải
  // và không quét bỏ qua như OFFSET ở trang sâu.
  rawPageAfter(name, afterSeq, limit) {
    const after = Number(afterSeq) || 0;
    const totalRow = this.sql.exec('SELECT COUNT(*) AS n FROM "' + name + '"').toArray()[0];
    const total = totalRow ? Number(totalRow.n) : 0;
    const rows = this.sql.exec(
      'SELECT * FROM "' + name + '" WHERE seq > ? ORDER BY seq LIMIT ?', after, limit).toArray();
    this._stats.sqlQueries += 2;
    this._stats.rowsRead += rows.length;
    const self = this;
    const mapped = rows.map(function (r) { return self.fromDbRow(name, r); });
    return {
      rows: this.attachChildren(name, mapped),
      total: total,
      nextCursor: rows.length ? Number(rows[rows.length - 1].seq) : after
    };
  }

  findById(name, id) {
    const key = this.keyColumn(name);
    const rows = this.sql.exec(
      'SELECT * FROM "' + name + '" WHERE "' + key + '" = ? LIMIT 1', String(id)).toArray();
    this._stats.sqlQueries += 1;
    this._stats.rowsRead += rows.length;
    if (!rows.length) return null;
    const mapped = [this.fromDbRow(name, rows[0])];
    return this.attachChildren(name, mapped)[0];
  }

  queryRows(name, conditions) {
    const cols = this.tabCols(name);
    const where = [];
    const vals = [];
    for (const col of Object.keys(conditions || {})) {
      if (cols.indexOf(col) === -1) continue;
      const v = conditions[col];
      if (v && typeof v === 'object' && Array.isArray(v.in)) {
        if (!v.in.length) { where.push('1 = 0'); continue; }
        where.push('"' + col + '" IN (' + v.in.map(function () { return '?'; }).join(', ') + ')');
        for (const x of v.in) vals.push(this.toDbValue(name, col, x));
      } else {
        where.push('"' + col + '" = ?');
        vals.push(this.toDbValue(name, col, v));
      }
    }
    const sql = 'SELECT * FROM "' + name + '"' + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ' ORDER BY seq';
    const rows = this.sql.exec(sql, ...vals).toArray();
    this._stats.sqlQueries += 1;
    this._stats.rowsRead += rows.length;
    const self = this;
    const mapped = rows.map(function (r) { return self.fromDbRow(name, r); });
    return this.attachChildren(name, mapped);
  }

  allocationSums(childId, excludeId) {
    const rows = this.sql.exec(
      'SELECT a."allowanceId" AS allowanceId, SUM(a.amount) AS total FROM child_request_allocations a ' +
      'JOIN "childRequests" r ON r.id = a.request_id ' +
      'WHERE r."childId" = ? AND r.status IN (\'pending\', \'approved\') AND a.request_id <> ? ' +
      'GROUP BY a."allowanceId"',
      String(childId), String(excludeId || '')).toArray();
    this._stats.sqlQueries += 1;
    this._stats.rowsRead += rows.length;
    const out = {};
    for (const r of rows) out[r.allowanceId] = Number(r.total) || 0;
    return out;
  }

  mainCols(tab) {
    const childFields = childFieldsOf(tab);
    return this.tabCols(tab).filter(function (c) { return !childFields[c]; });
  }

  append(name, obj) {
    const cols = this.mainCols(name);
    const clean = cleanRow(obj || {});
    if (name === 'expenses') {
      const st = this._computeSearchText(name, clean);
      if (st !== null) clean.searchText = st;
    }
    const names = [];
    const marks = [];
    const values = [];
    for (const col of cols) {
      names.push('"' + col + '"');
      marks.push('?');
      values.push(this.toDbValue(name, col, clean[col]));
    }
    this.sql.exec('INSERT INTO "' + name + '" (' + names.join(', ') + ') VALUES (' + marks.join(', ') + ')', ...values);
    if (name === 'expenses') {
      const seqRow = this.sql.exec('SELECT last_insert_rowid() AS v').toArray()[0];
      this._ftsPut(seqRow && seqRow.v, clean.searchText);
    }
    this._stats.sqlQueries += 1;
    this._stats.rowsWritten += 1;
    this._dirtyTabs.add(name);
    const keyCol = this.keyColumn(name);
    if (clean[keyCol] !== undefined && clean[keyCol] !== null) {
      this.writeChildrenFor(name, clean[keyCol], clean, false);
    }
    const stored = {};
    for (const col of cols) {
      if (clean[col] !== undefined && clean[col] !== null && clean[col] !== '') stored[col] = clean[col];
    }
    return this.attachChildren(name, [stored])[0];
  }

  update(name, id, patch, headers) {
    const keyCol = this.keyColumn(name);
    const existing = this.sql.exec(
      'SELECT * FROM "' + name + '" WHERE "' + keyCol + '" = ? LIMIT 1', String(id)).toArray()[0];
    this._stats.sqlQueries += 1;
    if (!existing) throw new Error('Không tìm thấy dữ liệu cần sửa.');
    if (name === 'expenses') {
      const merged = Object.assign({}, this.fromDbRow(name, existing), patch || {});
      const st = this._computeSearchText(name, merged);
      if (st !== null) patch = Object.assign({}, patch || {}, { searchText: st });
    }
    const cols = this.mainCols(name);
    const sets = [];
    const values = [];
    for (const col of Object.keys(patch || {})) {
      if (cols.indexOf(col) === -1) continue;
      if (headers && headers.indexOf(col) === -1) continue;
      sets.push('"' + col + '" = ?');
      values.push(this.toDbValue(name, col, patch[col]));
    }
    if (sets.length) {
      this.sql.exec('UPDATE "' + name + '" SET ' + sets.join(', ') + ' WHERE "' + keyCol + '" = ?', ...values, String(id));
      this._stats.sqlQueries += 1;
      this._stats.rowsWritten += 1;
      this._dirtyTabs.add(name);
    }
    if (name === 'expenses' && patch && patch.searchText !== undefined) this._ftsPut(existing.seq, patch.searchText);
    if (name === 'members' && patch && patch.name !== undefined) {
      this._memberNames = null;
      try { this.refreshSearchTextForRequester(id); } catch (e) { /* bỏ qua */ }
    }
    const childFields = childFieldsOf(name);
    const hasChildPatch = Object.keys(patch || {}).some(function (c) { return !!childFields[c]; });
    if (hasChildPatch) {
      this.writeChildrenFor(name, id, patch || {}, true);
      this._dirtyTabs.add(name);
    }
    const fresh = this.sql.exec(
      'SELECT * FROM "' + name + '" WHERE "' + keyCol + '" = ? LIMIT 1', String(id)).toArray()[0];
    if (!fresh) return null;
    const mapped = [this.fromDbRow(name, fresh)];
    return this.attachChildren(name, mapped)[0];
  }

  del(name, id, required) {
    const keyCol = this.keyColumn(name);
    const existing = this.sql.exec(
      'SELECT seq FROM "' + name + '" WHERE "' + keyCol + '" = ? LIMIT 1', String(id)).toArray()[0];
    this._stats.sqlQueries += 1;
    if (!existing) {
      if (required) throw new Error('Không tìm thấy dữ liệu cần xoá.');
      return false;
    }
    this.deleteChildrenFor(name, id);
    this.sql.exec('DELETE FROM "' + name + '" WHERE "' + keyCol + '" = ?', String(id));
    if (name === 'expenses') this._ftsDel(existing.seq);
    this._stats.rowsWritten += 1;
    this._dirtyTabs.add(name);
    return true;
  }

  replace(name, rows) {
    const cols = this.mainCols(name);
    this.sql.exec('DELETE FROM "' + name + '"');
    if (name === 'expenses' && this._ftsOk) { try { this.sql.exec('DELETE FROM exp_fts'); } catch (e) { this._ftsOk = false; } }
    const lists = LIST_CHILDREN[name] || {};
    for (const f of Object.keys(lists)) {
      this.sql.exec('DELETE FROM "' + lists[f].table + '"');
    }
    const maps = MAP_CHILDREN[name] || {};
    const ownersDone = {};
    for (const f of Object.keys(maps)) {
      const owner = maps[f].owner;
      if (ownersDone[owner]) continue;
      ownersDone[owner] = true;
      this.sql.exec('DELETE FROM approvals WHERE owner_type = ?', owner);
    }
    const names = cols.map(function (c) { return '"' + c + '"'; }).join(', ');
    const marks = cols.map(function () { return '?'; }).join(', ');
    const keyCol = this.keyColumn(name);
    const self = this;
    for (const row of rows || []) {
      const clean = cleanRow(row || {});
      if (name === 'expenses') {
        const st = this._computeSearchText(name, clean);
        if (st !== null) clean.searchText = st;
      }
      const values = cols.map(function (col) { return self.toDbValue(name, col, clean[col]); });
      this.sql.exec('INSERT INTO "' + name + '" (' + names + ') VALUES (' + marks + ')', ...values);
      if (name === 'expenses') { const seqRow = this.sql.exec('SELECT last_insert_rowid() AS v').toArray()[0]; this._ftsPut(seqRow && seqRow.v, clean.searchText); }
      this._stats.rowsWritten += 1;
      if (clean[keyCol] !== undefined && clean[keyCol] !== null) {
        this.writeChildrenFor(name, clean[keyCol], clean, false);
      }
    }
    this._stats.sqlQueries += 1;
    this._dirtyTabs.add(name);
  }

  // Nạp nối (chỉ dùng qua /__import với mode append, cần setup key):
  // chèn thêm bản ghi mà không xoá tab — dùng để nạp dữ liệu lớn theo từng
  // khối nhỏ thay vì một JSON khổng lồ. Id đã tồn tại thì thay thế cùng id.
  appendRows(name, rows) {
    const cols = this.mainCols(name);
    const names = cols.map(function (c) { return '"' + c + '"'; }).join(', ');
    const marks = cols.map(function () { return '?'; }).join(', ');
    const keyCol = this.keyColumn(name);
    const self = this;
    for (const row of rows || []) {
      const clean = cleanRow(row || {});
      if (name === 'expenses') {
        const st = this._computeSearchText(name, clean);
        if (st !== null) clean.searchText = st;
      }
      const keyValue = clean[keyCol];
      if (keyValue !== undefined && keyValue !== null && keyValue !== '') {
        this.deleteChildrenFor(name, keyValue);
      }
      const values = cols.map(function (col) { return self.toDbValue(name, col, clean[col]); });
      if (name === 'expenses' && clean[keyCol] !== undefined && clean[keyCol] !== null && clean[keyCol] !== '') {
        const prev = this.sql.exec('SELECT seq FROM expenses WHERE id = ? LIMIT 1', String(clean[keyCol])).toArray()[0];
        if (prev) this._ftsDel(prev.seq);
      }
      this.sql.exec('INSERT OR REPLACE INTO "' + name + '" (' + names + ') VALUES (' + marks + ')', ...values);
      if (name === 'expenses') {
        const seqRow = this.sql.exec('SELECT last_insert_rowid() AS v').toArray()[0];
        this._ftsPut(seqRow && seqRow.v, clean.searchText);
      }
      this._stats.rowsWritten += 1;
      if (keyValue !== undefined && keyValue !== null && keyValue !== '') {
        this.writeChildrenFor(name, keyValue, clean, false);
      }
    }
    this._stats.sqlQueries += 1;
    this._dirtyTabs.add(name);
  }

  // Tăng rev cho các tab vừa ghi (gọi trong transaction).
  bumpRevsForDirty() {
    if (this._dirtyTabs.has('members')) this._memberNames = null;
    if (!this._dirtyTabs.size) return false;
    const revs = Object.assign({}, this.revs());
    const stmt = 'INSERT INTO tab_revs (tab, rev) VALUES (?, ?) ON CONFLICT(tab) DO UPDATE SET rev = excluded.rev';
    for (const name of this._dirtyTabs) {
      revs[name] = Number(revs[name] || 0) + 1;
      this.sql.exec(stmt, name, revs[name]);
      this._stats.rowsWritten += 1;
    }
    this._revs = revs;
    this._dirtyTabs.clear();
    return true;
  }

  // Phát lại tác dụng phụ (cache/mail) sau khi transaction chính rollback.
  replaySideEffects(ops) {
    if (!ops.length) return;
    this._replaying = true;
    try {
      this.ctx.storage.transactionSync(() => {
        for (const op of ops) {
          if (op.type === 'cachePut') this.cachePut(op.key, op.value, op.seconds);
          else if (op.type === 'cacheRemove') this.cacheRemove(op.key);
          else if (op.type === 'mail') this.queueMail(op.message);
        }
      });
    } catch (err) {
      console.log('[side-effects] ' + String(err && err.message || err));
    }
    this._replaying = false;
  }

  // Bỏ toàn bộ thay đổi chưa ghi xuống SQLite, đọc lại từ DB ở lần tới.
  rollbackMemory() {
    this._props.clear();
    this._memberNames = null;
    this._revs = null;
    this._dirtyTabs.clear();
    this._sideEffects = [];
    try {
      if (this.backend.nfResetCache) this.backend.nfResetCache();
      if (this.backend.resetRowIndex) this.backend.resetRowIndex();
      if (this.backend.clearSections) this.backend.clearSections();
    } catch (err) { /* bỏ qua */ }
  }

  /* ---------------------------- properties

  /* ---------------------------- properties ---------------------------- */

  getProp(key) {
    if (key === 'TOKEN_SECRET' && this.env.TOKEN_SECRET) return this.env.TOKEN_SECRET;
    if (this._props.has(key)) return this._props.get(key);
    const row = this.sql.exec('SELECT v FROM kv WHERE k = ?', key).toArray()[0];
    this._stats.sqlQueries += 1;
    this._stats.rowsRead += row ? 1 : 0;
    const value = row ? row.v : null;
    this._props.set(key, value);
    return value;
  }

  setProp(key, value) {
    if (key === 'TOKEN_SECRET' && this.env.TOKEN_SECRET) return;
    this.sql.exec('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v',
      key, String(value));
    this._stats.rowsWritten += 1;
    this._props.set(key, String(value));
  }

  revs() {
    if (this._revs) return this._revs;
    const clean = {};
    for (const name of this.tabOrder()) clean[name] = 0;
    const rows = this.sql.exec('SELECT tab, rev FROM tab_revs').toArray();
    this._stats.sqlQueries += 1;
    this._stats.rowsRead += rows.length;
    for (const row of rows) {
      if (Object.prototype.hasOwnProperty.call(clean, row.tab)) clean[row.tab] = Number(row.rev) || 0;
    }
    this._revs = clean;
    return clean;
  }

  // Chuyển revs cũ (JSON trong kv) sang bảng tab_revs; chạy một lần.
  migrateRevs() {
    try {
      const n = Number((this.sql.exec('SELECT COUNT(*) AS n FROM tab_revs').toArray()[0] || {}).n) || 0;
      if (n > 0) return;
      let legacy = {};
      try { legacy = JSON.parse(this.getProp('TAB_REVS') || '{}') || {}; } catch (err) { legacy = {}; }
      const stmt = 'INSERT INTO tab_revs (tab, rev) VALUES (?, ?) ON CONFLICT(tab) DO UPDATE SET rev = excluded.rev';
      for (const name of this.tabOrder()) this.sql.exec(stmt, name, Number(legacy[name]) || 0);
      this.sql.exec("DELETE FROM kv WHERE k = 'TAB_REVS'");
      this._props.delete('TAB_REVS');
    } catch (err) {
      console.log('[migrateRevs] ' + String(err && err.message || err));
    }
  }

  tabOrder() {
    if (!this._tabOrder) this._tabOrder = Object.keys(this.backend.TABS);
    return this._tabOrder;
  }

  // revs gửi cho client dạng mảng số theo tabOrder(): ngắn hơn nhiều so với
  // object {"expenses":17,...}. Client chỉ giữ và gửi lại nguyên vẹn.
  encodeRevs(obj) {
    const revs = obj || {};
    return this.tabOrder().map(function (name) { return Number(revs[name] || 0); });
  }

  decodeRevs(value) {
    if (Array.isArray(value)) {
      const out = Object.create(null);
      const order = this.tabOrder();
      for (let i = 0; i < value.length && i < order.length; i++) {
        out[order[i]] = Number(value[i]) || 0;
      }
      return out;
    }
    if (value && typeof value === 'object') return value;
    return null;
  }

  revsEqual(a, b) {
    if (!a || typeof a !== 'object' || !b || typeof b !== 'object') return false;
    const keys = new Set(Object.keys(a).concat(Object.keys(b)));
    for (const key of keys) {
      const av = Object.prototype.hasOwnProperty.call(a, key) ? Number(a[key]) || 0 : 0;
      const bv = Object.prototype.hasOwnProperty.call(b, key) ? Number(b[key]) || 0 : 0;
      if (av !== bv) return false;
    }
    return true;
  }

  /* ------------------------------ cache ------------------------------- */

  cacheGet(key) {
    const now = Date.now();
    const cached = this._cache.get(key);
    if (cached && cached.exp > now) return cached.value;
    if (cached) this._cache.delete(key);
    const row = this.sql.exec('SELECT v, exp FROM cache WHERE k = ?', key).toArray()[0];
    this._stats.sqlQueries += 1;
    this._stats.rowsRead += row ? 1 : 0;
    if (!row) return null;
    if (Number(row.exp) && Number(row.exp) <= now) {
      this.sql.exec('DELETE FROM cache WHERE k = ?', key);
      return null;
    }
    this._cache.set(key, { value: row.v, exp: Number(row.exp) || 0 });
    return row.v;
  }

  cachePut(key, value, seconds) {
    this.recordSideEffect({ type: 'cachePut', key: key, value: String(value), seconds: seconds });
    const ttl = Number(seconds) || 0;
    const exp = ttl ? Date.now() + ttl * 1000 : 0;
    this.sql.exec('INSERT INTO cache (k, v, exp) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, exp = excluded.exp',
      key, String(value), exp);
    this._stats.rowsWritten += 1;
    this._cache.set(key, { value: String(value), exp: exp });
    if (this._cache.size > 1000) this._cache.clear();
  }

  cacheRemove(key) {
    this.recordSideEffect({ type: 'cacheRemove', key: key });
    this.sql.exec('DELETE FROM cache WHERE k = ?', key);
    this._cache.delete(key);
  }

  /* ------------------------------- mail ------------------------------- */

  mailConfigured() {
    if (this.env.MAIL_RELAY_URL) return true;
    return !!(((this.env.RESEND_API_KEY || this.env.BREVO_API_KEY) && this.env.MAIL_FROM));
  }

  queueMail(message) {
    this.recordSideEffect({ type: 'mail', message: message });
    this.sql.exec('INSERT INTO outbox (payload, created) VALUES (?, ?)', JSON.stringify(message), Date.now());
    this._mailQueued = true;
  }

  async sendOne(message) {
    const from = this.env.MAIL_FROM || '';
    const html = message.htmlBody || '';
    // Relay Google Apps Script: chỉ phần GỬI MAIL đi qua Google; dữ liệu
    // (token, mật khẩu) vẫn nằm hoàn toàn trong Durable Object của Cloudflare.
    if (this.env.MAIL_RELAY_URL) {
      const res = await fetch(this.env.MAIL_RELAY_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          key: this.env.MAIL_RELAY_KEY || '',
          to: message.to,
          subject: message.subject,
          text: message.body || '',
          html: html ? String(html) : '',
          from: from
        })
      });
      return res.ok;
    }
    if (this.env.RESEND_API_KEY && from) {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + this.env.RESEND_API_KEY, 'content-type': 'application/json' },
        body: JSON.stringify({ from: from, to: [message.to], subject: message.subject, text: message.body, html: html })
      });
      return res.ok;
    }
    if (this.env.BREVO_API_KEY && from) {
      const match = /<([^>]+)>/.exec(from);
      const email = match ? match[1] : from;
      const name = match ? from.replace(/<[^>]+>/, '').trim().replace(/^"|"$/g, '') : 'Sổ Chi Tiêu';
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': this.env.BREVO_API_KEY, 'content-type': 'application/json' },
        body: JSON.stringify({
          sender: { email: email, name: name },
          to: [{ email: message.to }],
          subject: message.subject,
          textContent: message.body,
          htmlContent: html
        })
      });
      return res.ok;
    }
    console.log('[mail] chưa cấu hình nhà gửi email, bỏ qua: ' + message.subject + ' -> ' + message.to);
    return false;
  }

  async flushOutbox() {
    const pending = this.sql.exec('SELECT id, payload, tries FROM outbox WHERE tries < 20 ORDER BY id LIMIT 5').toArray();
    for (const entry of pending) {
      let ok = false;
      try {
        ok = await this.sendOne(JSON.parse(entry.payload));
      } catch (err) {
        console.log('[mail] lỗi gửi: ' + String(err && err.message || err));
      }
      if (ok) {
        this.sql.exec('DELETE FROM outbox WHERE id = ?', entry.id);
      } else {
        // Không chặn các email khác: tăng số lần thử rồi đi tiếp; quá 20 lần
        // thì alarm sẽ dọn.
        this.sql.exec('UPDATE outbox SET tries = tries + 1 WHERE id = ?', entry.id);
      }
    }
  }

  /* ------------------------------ web push ----------------------------- */

  pushLog(kind, memberId, subId, status, message) {
    try {
      this.sql.exec('INSERT INTO push_log (at, kind, member_id, sub_id, status, message) VALUES (?, ?, ?, ?, ?, ?)',
        Date.now(), String(kind || ''), String(memberId || ''), String(subId || ''), Number(status) || 0, String(message || '').slice(0, 1200));
      this.sql.exec('DELETE FROM push_log WHERE id < (SELECT MAX(id) - 300 FROM push_log)');
    } catch (err) { /* nhật ký chẩn đoán không được làm hỏng luồng chính */ }
  }

  pushSave(memberId, sub, label) {
    if (!pushConfigured(this.env)) {
      this.pushLog('save-error', memberId, '', 0, 'not-configured');
      throw new Error('Thông báo đẩy chưa được cấu hình trên máy chủ.');
    }
    if (!validPushSubscription(sub)) {
      this.pushLog('save-error', memberId, '', 0, JSON.stringify(sub || null).slice(0, 600));
      throw new Error('Thông tin đăng ký thông báo không hợp lệ.');
    }
    const endpoint = String(sub.endpoint);
    const p256dh = String(sub.keys.p256dh);
    const auth = String(sub.keys.auth);
    const safeLabel = String(label || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 80);
    const now = Date.now();
    const existing = this.sql.exec('SELECT id FROM push_subs WHERE endpoint = ?', endpoint).toArray()[0];
    let id;
    if (existing) {
      id = String(existing.id);
      this.sql.exec('UPDATE push_subs SET member_id = ?, p256dh = ?, auth = ?, label = ?, updated_at = ? WHERE id = ?',
        String(memberId), p256dh, auth, safeLabel, now, id);
    } else {
      id = 'push-' + toBase64Url(sha256Bytes(utf8(endpoint))).slice(0, 22);
      this.sql.exec('INSERT INTO push_subs (id, member_id, endpoint, p256dh, auth, label, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        id, String(memberId), endpoint, p256dh, auth, safeLabel, now, now);
    }
    const row = this.sql.exec('SELECT id, label, created_at, updated_at FROM push_subs WHERE id = ?', id).toArray()[0] || {};
    this.pushLog('save', memberId, id, 0, safeLabel + ' | ' + String(sub.endpoint || '').slice(0, 80));
    return {
      id: String(row.id || id),
      label: String(row.label || ''),
      createdAt: Number(row.created_at) || now,
      updatedAt: Number(row.updated_at) || now
    };
  }

  pushRemove(memberId, id, endpoint) {
    let where = '';
    let params = [];
    if (id) { where = 'member_id = ? AND id = ?'; params = [String(memberId), String(id)]; }
    else if (endpoint) { where = 'member_id = ? AND endpoint = ?'; params = [String(memberId), String(endpoint)]; }
    else return { removed: 0 };
    const had = this.sql.exec('SELECT COUNT(*) AS n FROM push_subs WHERE ' + where, ...params).toArray()[0] || {};
    this.sql.exec('DELETE FROM push_subs WHERE ' + where, ...params);
    this.pushLog('remove', memberId, id || '', 0, endpoint ? 'by-endpoint' : 'by-id');
    return { removed: Number(had.n) || 0 };
  }

  pushList(memberId) {
    return this.sql.exec('SELECT id, label, created_at, updated_at FROM push_subs WHERE member_id = ? ORDER BY updated_at DESC', String(memberId)).toArray()
      .map(function (r) {
        return {
          id: String(r.id),
          label: String(r.label || ''),
          createdAt: Number(r.created_at) || 0,
          updatedAt: Number(r.updated_at) || 0
        };
      });
  }

  queuePush(message) {
    if (!message || !pushConfigured(this.env)) return;
    const targets = (message.to || []).map(String).filter(Boolean);
    if (!targets.length) return;
    const placeholders = targets.map(function () { return '?'; }).join(',');
    const have = this.sql.exec('SELECT COUNT(*) AS n FROM push_subs WHERE member_id IN (' + placeholders + ')', ...targets).toArray()[0] || {};
    if (!(Number(have.n) > 0)) return;
    const payload = JSON.stringify({
      to: targets,
      title: String(message.title || '💸 Sổ Chi Tiêu Gia Đình').replace(/\s+/g, ' ').trim().slice(0, 90),
      body: String(message.body || '').replace(/\s+/g, ' ').trim().slice(0, 240),
      tag: String(message.tag || '').slice(0, 80),
      url: String(message.url || '#overview').slice(0, 120)
    });
    this.sql.exec('INSERT INTO push_outbox (payload, created) VALUES (?, ?)', payload, Date.now());
    this._pushQueued = true;
  }

  async flushPush() {
    if (!pushConfigured(this.env)) return;
    const pending = this.sql.exec('SELECT id, payload, tries FROM push_outbox WHERE tries < 5 ORDER BY id LIMIT 10').toArray();
    for (const entry of pending) {
      let msg = null;
      try { msg = JSON.parse(entry.payload); } catch (err) { msg = null; }
      if (!msg) {
        this.sql.exec('DELETE FROM push_outbox WHERE id = ?', entry.id);
        continue;
      }
      const targets = Array.isArray(msg.to) ? msg.to.map(String).filter(Boolean) : [];
      let subs = [];
      if (targets.length) {
        const placeholders = targets.map(function () { return '?'; }).join(',');
        subs = this.sql.exec('SELECT id, member_id, endpoint, p256dh, auth FROM push_subs WHERE member_id IN (' + placeholders + ')', ...targets).toArray();
      }
      if (!subs.length) {
        this.sql.exec('DELETE FROM push_outbox WHERE id = ?', entry.id);
        continue;
      }
      let anyOk = false;
      let retryable = false;
      for (const sub of subs) {
        try {
          const res = await sendWebPush(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            { title: msg.title || 'Sổ Chi Tiêu Gia Đình', body: msg.body || '', tag: msg.tag || '', url: msg.url || '#overview' },
            this.env
          );
          if (res.ok) {
            anyOk = true;
            this.pushLog('sent', String(sub.member_id || ''), String(sub.id || ''), res.status, msg.title || '');
          } else if (res.gone) {
            this.sql.exec('DELETE FROM push_subs WHERE id = ?', sub.id);
            this.pushLog('gone', String(sub.member_id || ''), String(sub.id || ''), res.status, msg.title || '');
            console.log('[push] đã gỡ đăng ký hết hạn: ' + sub.id);
          } else {
            retryable = true;
            this.pushLog('send-error', String(sub.member_id || ''), String(sub.id || ''), res.status, msg.title || '');
            console.log('[push] gửi lỗi HTTP ' + res.status + ' tới ' + sub.id);
          }
        } catch (err) {
          retryable = true;
          this.pushLog('send-error', String(sub.member_id || ''), String(sub.id || ''), 0, String(err && err.message || err));
          console.log('[push] lỗi gửi: ' + String(err && err.message || err));
        }
      }
      if (anyOk || !retryable) {
        this.sql.exec('DELETE FROM push_outbox WHERE id = ?', entry.id);
      } else {
        this.sql.exec('UPDATE push_outbox SET tries = tries + 1 WHERE id = ?', entry.id);
      }
    }
  }

  // Nhắc hạn tự động chạy từ alarm (00:05 giờ Bangkok mỗi ngày):
  //  - khoản vay sắp đến hạn (trước 3 ngày / ngày mai / hôm nay / quá hạn lần đầu)
  //  - thẻ tín dụng: ngày chốt sao kê, ngày mai đến hạn, hôm nay đến hạn
  //  - tổng kết tháng trước vào ngày 1 mỗi tháng
  // Ghi push_outbox + push_marks trong cùng transaction với alarm để không gửi trùng.
  // Trả về số thông báo đã xếp hàng (dùng cho test/admin).
  pushDailyReminders(dayInput) {
    if (!pushConfigured(this.env)) return 0;
    const targets = this.sql.exec('SELECT DISTINCT member_id FROM push_subs').toArray()
      .map(function (r) { return String(r.member_id || ''); })
      .filter(Boolean);
    if (!targets.length) return 0;
    const today = /^\d{4}-\d{2}-\d{2}$/.test(String(dayInput || ''))
      ? String(dayInput)
      : bangkokDay(new Date());
    const now = Date.now();
    // Dọn dấu cũ (> 300 ngày) để bảng nhỏ.
    this.sql.exec('DELETE FROM push_marks WHERE created < ?', now - 300 * 86400000);
    const mark = (key) => {
      const hit = this.sql.exec('SELECT k FROM push_marks WHERE k = ?', key).toArray()[0];
      if (hit) return false;
      this.sql.exec('INSERT INTO push_marks (k, created) VALUES (?, ?)', key, now);
      return true;
    };
    let queued = 0;
    const send = (title, body, tag, url) => {
      this.queuePush({ to: targets, title: title, body: body, tag: tag, url: url });
      queued += 1;
    };

    // 1) Khoản vay đến hạn / quá hạn (số còn lại = gốc + lãi vốn hoá - đã trả).
    const loans = this.sql.exec(
      "SELECT l.id, l.type, l.person, l.dueDate, COALESCE(l.amount, 0) AS amount," +
      " COALESCE((SELECT SUM(i.amount) FROM loanInterests i WHERE i.loanId = l.id AND i.mode = 'capitalize'), 0) AS capInt," +
      " COALESCE((SELECT SUM(p.amount) FROM loanPayments p WHERE p.loanId = l.id), 0) AS paid" +
      " FROM loans l WHERE l.dueDate IS NOT NULL AND l.dueDate <> ''"
    ).toArray();
    for (const l of loans) {
      const rem = (Number(l.amount) || 0) + (Number(l.capInt) || 0) - (Number(l.paid) || 0);
      if (!(rem > 0.5)) continue;
      const due = String(l.dueDate || '').slice(0, 10);
      const diff = daysBetweenYmd(today, due);
      if (diff === null) continue;
      let stage = '';
      let title = '';
      if (diff === 3) { stage = 't3'; title = '📅 Khoản vay sắp đến hạn'; }
      else if (diff === 1) { stage = 't1'; title = '📅 Khoản vay đến hạn ngày mai'; }
      else if (diff === 0) { stage = 'due'; title = '⏰ Hôm nay đến hạn khoản vay'; }
      else if (diff < 0) { stage = 'overdue'; title = '⚠️ Khoản vay quá hạn'; }
      else continue;
      const markKey = 'loan|' + String(l.id) + '|' + due + '|' + stage;
      if (!mark(markKey)) continue;
      const kind = String(l.type) === 'borrow' ? 'Đi vay' : 'Cho vay';
      const who = String(l.person || '').trim();
      let tail = 'hạn ' + formatPushDay(due);
      if (diff === 3) tail += ' (còn 3 ngày)';
      else if (diff === 1) tail += ' (ngày mai)';
      else if (diff === 0) tail += ' (hôm nay)';
      else tail += ' (quá ' + Math.abs(diff) + ' ngày)';
      send(title, kind + (who ? ' ' + who : '') + ': còn ' + formatPushMoney(rem) + ' · ' + tail,
        'loan-' + String(l.id) + '-' + due + '-' + stage, '#loans');
    }

    // 2) Thẻ tín dụng: số chưa trả đã lên sao kê + phát sinh kỳ chốt hôm nay.
    const allCards = this.sql.exec(
      'SELECT id, bank, name, last4, statementDay, dueDay, active FROM creditCards'
    ).toArray();
    const cards = allCards.filter(function (c) {
      const s = String(c.active == null ? '' : c.active).trim().toLowerCase();
      return !(s === '0' || s === '0.0' || s === 'false' || s === 'no');
    });
    if (cards.length) {
      const cardMap = {};
      for (const c of cards) {
        const sd = Math.min(28, Math.max(1, Math.floor(Number(c.statementDay) || 0) || 1));
        const dd = Math.min(28, Math.max(0, Math.floor(Number(c.dueDay) || 0) || 0));
        cardMap[String(c.id)] = {
          id: String(c.id),
          statementDay: sd,
          dueDay: dd,
          label: [String(c.bank || '').trim(),
            String(c.last4 || '').trim() ? '•••• ' + String(c.last4).trim() : String(c.name || '').trim()]
            .filter(Boolean).join(' ') || 'Thẻ tín dụng',
          billed: 0,
          closedNow: 0
        };
      }
      const expRows = this.sql.exec(
        "SELECT cardId, amount, purchasedAt, created, cardPaidAt, cardCycle FROM expenses" +
        " WHERE status = 'purchased' AND paymentMethod = 'credit' AND cardId IS NOT NULL AND cardId <> ''"
      ).toArray();
      for (const r of expRows) {
        const c = cardMap[String(r.cardId)];
        if (!c || r.cardPaidAt) continue;
        const cyc = this.backend.expenseCycle
          ? this.backend.expenseCycle({ id: c.id, statementDay: c.statementDay }, r)
          : { key: String(r.purchasedAt || r.created || '').slice(0, 10) };
        if (!cyc || !cyc.key || cyc.key > today) continue;
        const amt = Number(r.amount) || 0;
        c.billed += amt;
        if (cyc.key === today) c.closedNow += amt;
      }
      const todayDay = Number(today.slice(8, 10));
      const tomorrow = shiftYmd(today, 1);
      const tomorrowDay = Number(tomorrow.slice(8, 10));
      for (const c of cards) {
        const info = cardMap[String(c.id)];
        if (!info) continue;
        if (todayDay === info.statementDay && (info.closedNow > 0.5 || info.billed > 0.5)) {
          const key = 'cardclose|' + info.id + '|' + today;
          if (mark(key)) {
            let body = info.label + ':';
            if (info.closedNow > 0.5) body += ' phát sinh kỳ này ' + formatPushMoney(info.closedNow);
            if (info.billed > 0.5) body += (info.closedNow > 0.5 ? ' · ' : ' ') + 'tổng chưa trả ' + formatPushMoney(info.billed);
            send('💳 Sao kê thẻ đã chốt', body, 'card-close-' + info.id + '-' + today, '#cards');
          }
        }
        if (info.dueDay > 0 && info.billed > 0.5) {
          if (todayDay === info.dueDay) {
            const key = 'carddue|' + info.id + '|' + today.slice(0, 7) + '|due';
            if (mark(key)) {
              send('⏰ Hôm nay đến hạn trả thẻ',
                info.label + ': còn ' + formatPushMoney(info.billed) + ' · hạn ' + formatPushDay(today),
                'card-due-' + info.id + '-' + today.slice(0, 7), '#cards');
            }
          } else if (tomorrowDay === info.dueDay) {
            const dueYmd = tomorrow;
            const key = 'carddue|' + info.id + '|' + dueYmd.slice(0, 7) + '|t1';
            if (mark(key)) {
              send('📅 Ngày mai đến hạn trả thẻ',
                info.label + ': còn ' + formatPushMoney(info.billed) + ' · hạn ' + formatPushDay(dueYmd),
                'card-due-soon-' + info.id + '-' + dueYmd.slice(0, 7), '#cards');
            }
          }
        }
      }
    }

    // 3) Tổng kết tháng trước vào ngày 1 hằng tháng.
    if (today.slice(8, 10) === '01') {
      const prevMonth = previousMonthKey(today);
      const markKey = 'month|' + prevMonth;
      if (prevMonth) {
        let rep = null;
        try {
          const sum = this.computeSummary(prevMonth, targets[0]);
          rep = sum && sum.report;
        } catch (err) {
          rep = null;
          console.log('[push-reminders] summary: ' + String(err && err.message || err));
        }
        if (rep && mark(markKey)) {
          const realIn = Number(rep.realIn) || 0;
          const spend = Number(rep.spend) || 0;
          const parts = prevMonth.split('-');
          send('📊 Tổng kết tháng ' + parts[1] + '/' + parts[0],
            'Thu ' + formatPushMoney(realIn) + ' · Chi ' + formatPushMoney(spend) +
              ' · Chênh lệch ' + formatPushMoney(realIn - spend),
            'month-summary-' + prevMonth, '#report');
        }
      }
    }
    return queued;
  }

  /* ------------------------------ realtime ---------------------------- */

  broadcast(version) {
    const payload = JSON.stringify({ type: 'version', v: String(version) });
    for (const socket of this.ctx.getWebSockets()) {
      try { socket.send(payload); } catch (err) { /* socket đã đóng */ }
    }
  }

  /* ---------------------------- nén phản hồi -------------------------- */

  async send(value, request, status) {
    return this.sendText(JSON.stringify(value), request, status);
  }

  // Gửi chuỗi JSON đã dựng. Không tự nén bằng tay: workerd/Cloudflare tự gzip
  // theo accept-encoding của client (nén tay sẽ bị nén 2 lần khi qua Worker+DO).
  sendText(text, request, status) {
    this._stats.responses += 1;
    this._stats.charsOut += text.length;
    return new Response(text, { status: status || 200, headers: jsonHeaders({ vary: 'accept-encoding' }) });
  }

  // ---- Cache chuỗi JSON của các action chỉ đọc ----
  // Khoá gồm version + token + tham số. Dữ liệu đổi -> version đổi -> bản cũ
  // tự hết hiệu lực (không cần xoá tay), nên không sợ trả dữ liệu cũ.
  // Khoa cache summary ben vung trong bang cache (SQL): song duoc qua
  // hibernation cua DO, khac voi _textCache chi nam tren RAM.
  summarySqlKey(body, version) {
    try {
      const payload = this.backend.verifyToken(body && body.token);
      if (!payload || !payload.id) return '';
      return 'sum|' + payload.id + '|' + String(version) + '|' + String((body && body.month) || '') + '|' + bangkokDay(new Date());
    } catch (e) { return ''; }
  }

  readCacheKey(action, body, version) {
    if (action !== 'summary' && action !== 'pageList' && action !== 'queryList') return '';
    if (!body || !body.token) return '';
    const rest = action === 'summary'
      ? [String(body.month || '')]
      : [String(body.tab || ''), body.after === undefined ? null : body.after,
         body.offset === undefined ? null : body.offset, body.todo ? 1 : 0, body.filters || null];
    return 'r|' + action + '|' + String(version) + '|' + String(body.token) + '|' + JSON.stringify(rest);
  }

  rememberReadText(key, text, version) {
    if (!key || typeof text !== 'string' || text.length > 131072) return;
    this._textCache.delete(key);
    this._textCache.set(key, text);
    while (this._textCache.size > 24) {
      const oldest = this._textCache.keys().next().value;
      this._textCache.delete(oldest);
    }
    // Bản của version cũ không bao giờ được dùng lại (khoá có version), nhưng
    // giữ chúng chỉ tốn RAM; dọn khi version đã biết.
    if (version !== undefined && version !== null) {
      const stamp = '|' + String(version) + '|';
      for (const k of this._textCache.keys()) {
        if (k.indexOf(stamp) === -1) this._textCache.delete(k);
      }
    }
  }

  // Cache chuỗi JSON của payload list đầy đủ theo (người dùng, version, revs).
  // Nhiều máy mở cùng lúc ở cùng version thì không phải stringify lại.
  // Chỉ cache payload nhỏ (<= 2 MB) để không tốn bộ nhớ Durable Object.
  cacheKeyForList(result) {
    if (!result || !result.me) return '';
    return String(result.me.id) + '|' + String(result.v) + '|' +
      this.encodeRevs(this.revs()).join(',') + '|' + (result.childMode ? 'c' : 'p') + '|' +
      (result.pages ? 'g' : 'f');
  }

  rememberListText(key, text) {
    if (!key || text.length > 2000000) return text;
    if (this._listCache.has(key)) this._listCache.delete(key);
    this._listCache.set(key, text);
    if (this._listCache.size > 4) {
      const oldest = this._listCache.keys().next().value;
      this._listCache.delete(oldest);
    }
    return text;
  }

  /* ------------------------------ delta ------------------------------- */

  sliceDelta(result, clientRevs, clientApp) {
    const decoded = this.decodeRevs(clientRevs);
    if (!decoded || clientApp !== APP_REV) {
      // Lượt đầu (hoặc client dùng bản cũ): trả toàn bộ nhưng gắn kèm app+revs
      // để client nhớ lại, từ lượt sau server chỉ gửi phần đã đổi.
      result.app = APP_REV;
      result.revs = this.encodeRevs(this.revs());
      return result;
    }
    clientRevs = decoded;
    const revs = this.revs();
    const out = {
      ok: result.ok,
      v: result.v,
      me: result.me,
      app: APP_REV,
      revs: this.encodeRevs(revs),
      notModified: false
    };
    for (const key of Object.keys(result)) {
      if (key === 'ok' || key === 'v' || key === 'me') continue;
      const deps = LIST_DEPS[key];
      if (!deps) { out[key] = result[key]; continue; }
      // So sánh KHÁC NHAU, không phải "lớn hơn": nếu dữ liệu server được
      // dựng lại (revs thấp hơn client) thì client vẫn phải nhận lại tab đó.
      if (deps.length === 0 || deps.some(function (tab) {
        return Number(revs[tab] || 0) !== Number(clientRevs[tab] || 0);
      })) {
        out[key] = result[key];
      }
    }
    // Chỉ giữ 'pages' cho tab thực sự có trong phản hồi này; tab không đổi
    // thì client đã có đủ dữ liệu, không cần tải lại.
    if (out.pages) {
      const kept = {};
      const keptCursors = {};
      let any = false;
      for (const key of Object.keys(out.pages)) {
        const deps = LIST_DEPS[key] || [];
        const changed = deps.length === 0 || deps.some(function (tab) {
          return Number(revs[tab] || 0) !== Number(clientRevs[tab] || 0);
        });
        // Tab đã đổi thì giữ mục trong pages kể cả khi payload không kèm dòng
        // (chi tiêu ở chế độ phân trang): client dựa vào đó để tải lại bằng
        // queryList thay vì giữ dữ liệu cũ.
        if (out[key] !== undefined || changed) {
          kept[key] = out.pages[key];
          if (out.cursors && out.cursors[key] !== undefined) keptCursors[key] = out.cursors[key];
          any = true;
        }
      }
      if (any) { out.pages = kept; out.cursors = keptCursors; }
      else { delete out.pages; delete out.cursors; }
    }
    return out;
  }

  // Bỏ các trường rỗng ('', null) khỏi payload list: giảm ~40% dung lượng
  // JSON thô, server stringify nhẹ hơn, client parse nhẹ hơn. false/0 giữ nguyên.
  stripEmpty(value) {
    if (Array.isArray(value)) {
      for (const item of value) this.stripEmpty(item);
      return;
    }
    if (value && typeof value === 'object') {
      for (const key of Object.keys(value)) {
        const val = value[key];
        if (val === '' || val === null || val === undefined) delete value[key];
        else if (val && typeof val === 'object') this.stripEmpty(val);
      }
    }
  }

  // Trang chi tiêu có lọc ngay trong SQL: điều kiện theo người/nhóm/khoảng
  // ngày/trạng thái, sắp xếp theo thứ tự trạng thái rồi mới nhất, phân trang
  // keyset theo (thứ tự trạng thái, created, seq). Đếm theo từng tab trạng
  // thái (trước khi lọc trạng thái) trả kèm để client vẽ chip đếm.
  _memberNameMap() {
    if (this._memberNames) return this._memberNames;
    const map = {};
    try {
      const rows = this.sql.exec('SELECT id, name FROM members').toArray();
      for (const r of rows) map[String(r.id)] = String(r.name || '');
    } catch (e) { /* bỏ qua */ }
    this._memberNames = map;
    return map;
  }

  _computeSearchText(tab, row) {
    if (tab !== 'expenses' || !this.backend || typeof this.backend.buildSearchText !== 'function') return null;
    try { return this.backend.buildSearchText(row || {}, this._memberNameMap()); } catch (e) { return null; }
  }

  // Điền searchText cho các dòng có từ trước khi cột này ra đời; dữ liệu mới
  // đã được tính ngay lúc ghi (append/appendRows/replace/update).
  backfillSearchText(limit) {
    const rows = this.sql.exec('SELECT * FROM expenses WHERE searchText IS NULL LIMIT ?', limit || 50000).toArray();
    if (!rows.length) { this.setProp('SEARCHTEXT_READY', '1'); return 0; }
    const names = this._memberNameMap();
    const self = this;
    let done = 0;
    for (const r of rows) {
      if (!self.backend || typeof self.backend.buildSearchText !== 'function') break;
      let text = null;
      try { text = self.backend.buildSearchText(self.fromDbRow('expenses', r), names); } catch (e) { text = null; }
      if (text === null) continue;
      this.sql.exec('UPDATE expenses SET "searchText" = ? WHERE seq = ?', text, r.seq);
      this._ftsPut(r.seq, text);
      this._stats.rowsWritten += 1;
      done += 1;
    }
    const left = Number((this.sql.exec('SELECT COUNT(*) AS n FROM expenses WHERE searchText IS NULL').toArray()[0] || {}).n) || 0;
    if (!left) this.setProp('SEARCHTEXT_READY', '1');
    return done;
  }

  _ftsPut(seq, text) {
    if (!this._ftsOk || seq === null || seq === undefined) return;
    try {
      this.sql.exec('DELETE FROM exp_fts WHERE rowid = ?', seq);
      if (text) this.sql.exec('INSERT INTO exp_fts(rowid, txt) VALUES(?, ?)', seq, text);
    } catch (e) { this._ftsOk = false; }
  }

  _ftsDel(seq) {
    if (!this._ftsOk || seq === null || seq === undefined) return;
    try { this.sql.exec('DELETE FROM exp_fts WHERE rowid = ?', seq); } catch (e) { this._ftsOk = false; }
  }

  // Tên thành viên nằm trong searchText của chi tiêu; khi đổi tên thì tính lại
  // cho đúng các khoản của người đó (không quét toàn bảng).
  refreshSearchTextForRequester(memberId) {
    if (!this.backend || typeof this.backend.buildSearchText !== 'function') return 0;
    const rows = this.sql.exec('SELECT * FROM expenses WHERE requester = ?', String(memberId)).toArray();
    this._stats.sqlQueries += 1;
    this._stats.rowsRead += rows.length;
    const names = this._memberNameMap();
    let done = 0;
    for (const r of rows) {
      let text = null;
      try { text = this.backend.buildSearchText(this.fromDbRow('expenses', r), names); } catch (e) { text = null; }
      if (text === null) continue;
      this.sql.exec('UPDATE expenses SET "searchText" = ? WHERE seq = ?', text, r.seq);
      this._ftsPut(r.seq, text);
      done += 1;
    }
    return done;
  }

  searchReady() {
    try {
      if (this.getProp('SEARCHTEXT_READY')) return true;
      const n = Number((this.sql.exec('SELECT COUNT(*) AS n FROM expenses WHERE searchText IS NULL').toArray()[0] || {}).n) || 0;
      if (!n) { this.setProp('SEARCHTEXT_READY', '1'); return true; }
      this.backfillSearchText(5000);
    } catch (e) { /* bỏ qua */ }
    return false;
  }

  // Các khoản cần chính tôi xử lý (badge Cần xử lý): lọc hoàn toàn bằng SQL
  // thay vì kéo toàn bộ chi tiêu về JS như trước.
  todoExpenses(meId) {
    const me = String(meId || '');
    const URGENT_TRUE = "(CAST(urgent AS REAL) = 1 OR lower(CAST(urgent AS TEXT)) = 'true')";
    const sql =
      "SELECT * FROM expenses WHERE status = 'pending' AND COALESCE(requester, '') <> ? AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.owner_type = 'expense' AND a.kind = 'main' AND a.owner_id = expenses.id AND a.member_id = ? AND a.state = 1)" +
      " UNION ALL SELECT * FROM expenses WHERE status = 'approved'" +
      " UNION ALL SELECT * FROM expenses WHERE status = 'purchased' AND " + URGENT_TRUE + " AND COALESCE(urgentAck, '') = '' AND COALESCE(urgentBy, '') <> '' AND COALESCE(urgentBy, '') <> ?" +
      " ORDER BY created DESC, seq DESC";
    const rows = this.sql.exec(sql, me, me, me).toArray();
    this._stats.sqlQueries += 1;
    this._stats.rowsRead += rows.length;
    const self = this;
    const mapped = rows.map(function (r) { return self.fromDbRow('expenses', r); });
    return this.attachChildren('expenses', mapped);
  }
  expensesPage(spec) {
    const self = this;
    const URGENT_TRUE = "(CAST(urgent AS REAL) = 1 OR lower(CAST(urgent AS TEXT)) = 'true')";
    const SO_EXPR = "CASE status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 WHEN 'purchased' THEN 2 WHEN 'rejected' THEN 3 ELSE 4 END";
    const base = [];
    const baseParams = [];
    if (spec.requester) { base.push('requester = ?'); baseParams.push(spec.requester); }
    if (spec.category) {
      if (spec.category === 'other') base.push("(category = 'other' OR category IS NULL OR category = '')");
      else { base.push('category = ?'); baseParams.push(spec.category); }
    }
    if (spec.fromIso) { base.push('julianday(created) >= julianday(?)'); baseParams.push(spec.fromIso); }
    if (spec.toIso) { base.push('julianday(created) <= julianday(?)'); baseParams.push(spec.toIso); }
    if (spec.needle) {
      base.push("searchText LIKE ? ESCAPE '\\'");
      baseParams.push('%' + String(spec.needle).replace(/[%_\\]/g, '\\$&') + '%');
    }
    let fromClause = 'expenses';
    if (spec.match && this._ftsOk) {
      fromClause = 'expenses e JOIN exp_fts fts ON fts.rowid = e.seq';
      base.push('fts.txt MATCH ?');
      baseParams.push('"' + String(spec.match).replace(/"/g, '""') + '"');
    } else if (!base.length) {
      fromClause = 'expenses INDEXED BY idx_exp_page';
    }
    const countsFrom = (spec.match && this._ftsOk) ? fromClause : 'expenses';
    const baseWhere = base.length ? ' WHERE ' + base.join(' AND ') : '';

    const countRows = this.sql.exec(
      'SELECT status, COUNT(*) AS n, SUM(CASE WHEN ' + URGENT_TRUE + ' THEN 1 ELSE 0 END) AS u FROM ' + countsFrom + baseWhere + ' GROUP BY status', ...baseParams).toArray();
    this._stats.sqlQueries += 1;
    this._stats.rowsRead += countRows.length;
    const counts = { all: 0, pending: 0, approved: 0, purchased: 0, urgent: 0, other: 0 };
    for (const r of countRows) {
      const n = Number(r.n) || 0;
      counts.all += n;
      counts.urgent += Number(r.u) || 0;
      if (r.status === 'pending') counts.pending = n;
      else if (r.status === 'approved') counts.approved = n;
      else if (r.status === 'purchased') counts.purchased = n;
      else if (r.status === 'rejected' || r.status === 'cancelled') counts.other += n;
    }

    let statusCond = '';
    const statusParams = [];
    const tab = spec.statusTab || 'all';
    const single = (tab === 'pending' || tab === 'approved' || tab === 'purchased');
    let pageFrom = fromClause;
    let orderSql = SO_EXPR + ' ASC, created DESC, seq DESC';
    if (single) {
      // Một trạng thái: seek thẳng vào index (status, created DESC, seq DESC)
      // và đi theo thứ tự đó tới LIMIT, không phải sắp xếp lại toàn bộ nhóm.
      statusCond = 'status = ?';
      statusParams.push(tab);
      orderSql = 'created DESC, seq DESC';
      if (!spec.match) pageFrom = base.length ? 'expenses' : 'expenses INDEXED BY idx_exp_todo';
    } else if (tab === 'urgent') {
      statusCond = URGENT_TRUE;
      if (!spec.match) pageFrom = 'expenses';
    } else if (tab === 'other') {
      statusCond = "status IN ('rejected', 'cancelled') AND (" + SO_EXPR + ") >= 3";
      if (!spec.match) pageFrom = base.length ? 'expenses' : 'expenses INDEXED BY idx_exp_page';
    }
    const whereParts = [];
    const params = [];
    for (const part of base) { whereParts.push(part); }
    for (const p of baseParams) params.push(p);
    if (statusCond) { whereParts.push(statusCond); for (const p of statusParams) params.push(p); }

    const total = tab === 'all' ? counts.all
      : tab === 'urgent' ? counts.urgent
      : tab === 'other' ? counts.other
      : (counts[tab] || 0);

    const after = spec.after && typeof spec.after === 'object' ? spec.after : null;
    let keyset = '';
    const keyParams = [];
    if (after && (after.seq !== undefined || after.created !== undefined)) {
      const created = String(after.created || '');
      const seq = Number(after.seq) || 0;
      if (single) {
        keyset = ' AND (created < ? OR (created = ? AND seq < ?))';
        keyParams.push(created, created, seq);
      } else {
        keyset = ' AND ((' + SO_EXPR + ' > ?) OR ((' + SO_EXPR + ' = ?) AND (created < ? OR (created = ? AND seq < ?))))';
        const so = Number(after.so) || 0;
        keyParams.push(so, so, created, created, seq);
      }
    }
    const limit = Math.max(1, Math.min(1000, Number(spec.limit) || 250));
    const rows = this.sql.exec(
      'SELECT * FROM ' + pageFrom +
      (whereParts.length || keyset ? ' WHERE ' + whereParts.concat(keyset ? [keyset.slice(5)] : []).join(' AND ') : '') +
      ' ORDER BY ' + orderSql + ' LIMIT ?',
      ...params, ...keyParams, limit).toArray();
    this._stats.sqlQueries += 1;
    this._stats.rowsRead += rows.length;

    let nextCursor = null;
    if (rows.length) {
      const last = rows[rows.length - 1];
      const order = { pending: 0, approved: 1, purchased: 2, rejected: 3, cancelled: 4 };
      nextCursor = {
        so: order[last.status] !== undefined ? order[last.status] : 4,
        created: last.created || '',
        seq: Number(last.seq) || 0
      };
    }
    const mappedRows = rows.map(function (r) { return self.fromDbRow('expenses', r); });
    return { rows: this.attachChildren('expenses', mappedRows), total: total, counts: counts, nextCursor: nextCursor };
  }

  // Tổng hợp số liệu bằng SQL: client chỉ nhận các con số đã tính, không
  // phải tải toàn bộ dữ liệu rồi tự cộng. Mọi phân loại nhóm tiền theo đúng
  // bảng phân loại của giao diện (chi tiêu/nợ/vào thật/vào khác/tài sản).
  computeSummary(monthKey, userId, childId) {
    const today = bangkokDay(new Date());
    const currentMonth = today.slice(0, 7);
    const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey || '') ? monthKey : currentMonth;
    const me = String(userId || '');
    const scopeChild = childId ? String(childId) : null;
    const q = (sql, ...p) => { this._stats.sqlQueries += 1; return this.sql.exec(sql, ...p).toArray(); };
    const one = (sql, ...p) => q(sql, ...p)[0] || {};
    const n0 = (v) => Number(v) || 0;
    const EXP_CAT = "COALESCE(NULLIF(e.category,''),'other')";
    const HINT_EXP_MC = this._hasMonthCatIdx ? ' INDEXED BY idx_exp_month_cat' : '';
    const INC_CAT = "COALESCE(NULLIF(category,''),'other_income')";
    // Phan loai nhom tien tinh thang trong SQL, JS chi lap rap ket qua nhom.
    const INC_GROUP = "CASE WHEN " + INC_CAT + " IN ('refund','collect','borrow','child_contribution','child_refund') THEN 'other' WHEN " + INC_CAT + " IN ('asset_sell','asset_withdraw') THEN 'invest' ELSE 'income' END";
    const EXP_GROUP = "CASE WHEN " + EXP_CAT + " IN ('lend','repay','loan_interest') THEN 'debt' WHEN " + EXP_CAT + " = 'asset_buy' THEN 'invest' ELSE 'spend' END";

    const out = {
      month: month, currentMonth: currentMonth,
      balance: null, report: null, budgetsSpend: {},
      children: {}, loans: null, assets: null, cards: {}, cardsPaid: {}, cardsBilled: {}, cardsPending: {}, cardCycles: {},
      counts: { todo: 0, loansDue: 0, childPending: 0 },
      perPerson: {}, trend: []
    };

    // ---- Hạn mức của con (SQL thuần, kể cả khi chỉ xem của chính con) ----
    {
      const scope = scopeChild ? ' WHERE childId = ?' : '';
      const p1 = scopeChild ? [scopeChild] : [];
      const allowRows = q(
        'SELECT childId,' +
        ' COALESCE(SUM(CASE WHEN expiresAt IS NULL OR expiresAt = \'\' OR substr(expiresAt,1,10) >= ? THEN amount ELSE 0 END),0) AS totalActive,' +
        ' COALESCE(SUM(used),0) AS usedAll,' +
        ' COALESCE(SUM(CASE WHEN expiresAt IS NULL OR expiresAt = \'\' OR substr(expiresAt,1,10) >= ? THEN used ELSE 0 END),0) AS activeUsed,' +
        ' COALESCE(SUM(CASE WHEN expiresAt IS NOT NULL AND expiresAt <> \'\' AND substr(expiresAt,1,10) < ? THEN used ELSE 0 END),0) AS expiredUsed,' +
        ' COALESCE(SUM(CASE WHEN expiresAt IS NOT NULL AND expiresAt <> \'\' AND substr(expiresAt,1,10) < ? THEN MAX(amount-used,0) ELSE 0 END),0) AS expiredAmt' +
        ' FROM allowances' + scope + ' GROUP BY childId',
        today, today, today, today, ...p1);
      const locked = scopeChild ? ' AND r."childId" = ?' : '';
      const reservedRows = q(
        'SELECT r."childId" AS cid, COALESCE(SUM(a.amount),0) AS s FROM child_request_allocations a ' +
        'JOIN childRequests r ON r.id = a.request_id WHERE r.status IN (\'pending\', \'approved\')' + locked + ' GROUP BY r."childId"',
        ...(scopeChild ? [scopeChild] : []));
      const contribRows = q(
        'SELECT childId, COALESCE(SUM(amount),0) AS s FROM contributions WHERE status = \'received\'' +
        (scopeChild ? ' AND childId = ?' : '') + ' GROUP BY childId',
        ...(scopeChild ? [scopeChild] : []));
      const reservedMap = {};
      for (const r of reservedRows) reservedMap[r.cid] = n0(r.s);
      const contribMap = {};
      for (const r of contribRows) contribMap[r.childId] = n0(r.s);
      for (const r of allowRows) {
        const reserved = reservedMap[r.childId] || 0;
        out.children[r.childId] = {
          total: n0(r.totalActive),
          used: n0(r.usedAll),
          activeUsed: n0(r.activeUsed),
          expiredUsed: n0(r.expiredUsed),
          expired: n0(r.expiredAmt),
          reserved: reserved,
          available: Math.max(0, n0(r.totalActive) - n0(r.activeUsed) - reserved),
          contributed: contribMap[r.childId] || 0
        };
      }
      const cp = scopeChild ? ' AND childId = ?' : '';
      out.counts.childPending = n0(one(
        'SELECT COUNT(*) AS n FROM childRequests WHERE status IN (\'pending\', \'approved\')' + cp,
        ...(scopeChild ? [scopeChild] : [])).n);
    }

    if (scopeChild) return out;

    // ---- Số dư và các tổng chính ----
    const inRow = one('SELECT COALESCE(SUM(amount),0) AS s,' +
      ' COALESCE(SUM(CASE WHEN date IS NOT NULL AND date <> \'\' AND substr(date,1,10) <= ? THEN amount ELSE 0 END),0) AS st FROM incomes', today);
    const totalIn = n0(inRow.s);
    const totalInToday = n0(inRow.st);
    // COALESCE bắt buộc: paymentMethod có thể NULL (dữ liệu cũ để trống), và
    // NOT (NULL AND ...) = NULL khiến cả dòng bị loại khỏi tổng.
    const NOT_CREDIT_UNPAID = "NOT (COALESCE(paymentMethod, '') = 'credit' AND COALESCE(cardPaidAt, '') = '')";
    const outRow = one('SELECT COALESCE(SUM(amount),0) AS s,' +
      ' COALESCE(SUM(CASE WHEN substr(CASE WHEN paymentMethod = \'credit\' THEN cardPaidAt ELSE purchasedAt END,1,10) <= ? THEN amount ELSE 0 END),0) AS st' +
      ' FROM expenses WHERE status = \'purchased\' AND ' + NOT_CREDIT_UNPAID, today);
    const totalOut = n0(outRow.s);
    const totalOutToday = n0(outRow.st);
    const creditGroups = q('SELECT COALESCE(NULLIF(cardId,\'\'),\'\') AS cid, COALESCE(SUM(amount),0) AS s, COALESCE(SUM(CASE WHEN amount > 0 THEN 1 ELSE 0 END),0) AS n FROM expenses WHERE status = \'purchased\' AND paymentMethod = \'credit\' AND (cardPaidAt IS NULL OR cardPaidAt = \'\') GROUP BY cid');
    let creditUnpaidSum = 0, creditUnpaidCount = 0;
    for (const r of creditGroups) { creditUnpaidSum += n0(r.s); creditUnpaidCount += n0(r.n); }
    const statusRows = q(
      'SELECT status, COALESCE(SUM(amount),0) AS s, COUNT(*) AS n FROM expenses WHERE status IN (\'pending\', \'approved\') GROUP BY status');
    let pendingSum = 0, approvedSum = 0, approvedCount = 0;
    for (const r of statusRows) {
      if (r.status === 'pending') pendingSum = n0(r.s);
      if (r.status === 'approved') { approvedSum = n0(r.s); approvedCount = n0(r.n); }
    }

    function monthIncomesGrouped(m) {
      return q('SELECT ' + INC_CAT + ' AS cat, ' + INC_GROUP + ' AS g, COALESCE(SUM(amount),0) AS s, COUNT(*) AS n FROM incomes  ' +
        'WHERE substr(date,1,7) = ? GROUP BY cat', m);
    }
    function monthExpensesGrouped(m) {
      return q('SELECT ' + EXP_CAT + ' AS cat, ' + EXP_GROUP + ' AS g,' +
        ' COALESCE(SUM(e.amount),0) AS total,' +
        ' COALESCE(SUM(CASE WHEN r.status = \'refunded\' THEN e.amount ELSE 0 END),0) AS refAmt,' +
        ' COUNT(*) AS n, COALESCE(SUM(CASE WHEN r.status = \'refunded\' THEN 1 ELSE 0 END),0) AS refN,' +
        ' COALESCE(SUM(CASE WHEN e.amount < 0 THEN 1 ELSE 0 END),0) AS negN' +
        ' FROM expenses e' + HINT_EXP_MC + ' LEFT JOIN childRequests r ON r.id = e.childRequestId' +
        ' WHERE e.status = \'purchased\' AND substr(e.purchasedAt,1,7) = ? GROUP BY cat', m);
    }
    function classifyIncomes(rows) {
      const by = {}; const flows = { collect: 0, borrow: 0, refund: 0, lend: 0, repay: 0, interestIn: 0, interestOut: 0 };
      let real = 0, other = 0, realCount = 0;
      for (const r of rows) {
        const cat = r.cat || 'other_income';
        const amt = n0(r.s);
        if (cat === 'loan_interest') flows.interestIn += amt;
        else if (cat === 'child_refund') flows.refund += amt;
        else if (cat === 'collect' || cat === 'borrow') flows[cat] += amt;
        const g = r.g;
        if (g === 'income') { real += amt; realCount += n0(r.n); by[cat] = (by[cat] || 0) + amt; }
        else if (g === 'other') other += amt;
      }
      return { real, other, realCount, by, flows };
    }
    function classifyExpenses(rows) {
      const by = {}; const flows = { collect: 0, borrow: 0, refund: 0, lend: 0, repay: 0, interestIn: 0, interestOut: 0 };
      let spend = 0, debt = 0, spendCount = 0, debtCount = 0;
      for (const r of rows) {
        const cat = r.cat || 'other';
        const total = n0(r.total);
        const net = total - n0(r.refAmt);
        const g = r.g;
        if (cat === 'loan_interest') flows.interestOut += total;
        else if (cat === 'lend' || cat === 'repay') flows[cat] += total;
        if (g === 'spend') {
          spend += net;
          spendCount += (cat === 'card_refund' ? 0 : n0(r.n) - n0(r.refN) - n0(r.negN));
          if (net !== 0) by[cat] = net;
        } else if (g === 'debt') {
          debt += total;
          debtCount += n0(r.n);
        }
      }
      return { spend, debt, spendCount, debtCount, by, flows };
    }

    const curInc = classifyIncomes(monthIncomesGrouped(currentMonth));
    const curExp = classifyExpenses(monthExpensesGrouped(currentMonth));
    const URGENT_TRUE = "(CAST(urgent AS REAL) = 1 OR lower(CAST(urgent AS TEXT)) = 'true')";
    const urgRow = one('SELECT COALESCE(SUM(CASE WHEN (urgentAck IS NULL OR urgentAck = \'\') AND urgentBy <> ? THEN 1 ELSE 0 END),0) AS needAck,' +
      ' COALESCE(SUM(CASE WHEN urgentAck = \'no\' AND urgentBy = ? THEN 1 ELSE 0 END),0) AS disputed' +
      ' FROM expenses WHERE status = \'purchased\' AND ' + URGENT_TRUE + ' AND urgentBy IS NOT NULL AND urgentBy <> \'\'', me, me);
    const urgentNeedAck = n0(urgRow.needAck);
    const urgentDisputed = n0(urgRow.disputed);

    out.balance = {
      totalIn: totalIn, totalOut: totalOut,
      balance: totalInToday - totalOutToday,
      pending: pendingSum, approved: approvedSum,
      monthIn: curInc.real, monthOtherIn: curInc.other,
      monthOut: curExp.spend, monthDebt: curExp.debt,
      monthInCount: curInc.realCount, monthOutCount: curExp.spendCount, monthDebtCount: curExp.debtCount,
      urgentNeedAck: urgentNeedAck, urgentDisputed: urgentDisputed,
      creditUnpaid: creditUnpaidSum, creditUnpaidCount: creditUnpaidCount
    };

    // Báo cáo theo tháng yêu cầu
    const repInc = month === currentMonth ? curInc : classifyIncomes(monthIncomesGrouped(month));
    const repExp = month === currentMonth ? curExp : classifyExpenses(monthExpensesGrouped(month));
    const flows = {
      collect: repInc.flows.collect + repExp.flows.collect,
      borrow: repInc.flows.borrow + repExp.flows.borrow,
      refund: repInc.flows.refund + repExp.flows.refund,
      lend: repInc.flows.lend + repExp.flows.lend,
      repay: repInc.flows.repay + repExp.flows.repay,
      interestIn: repInc.flows.interestIn,
      interestOut: repExp.flows.interestOut
    };
    out.report = {
      key: month,
      realIn: repInc.real, otherIn: repInc.other,
      spend: repExp.spend, debt: repExp.debt,
      countIn: repInc.realCount, countOut: repExp.spendCount,
      incomeBy: repInc.by, spendBy: repExp.by, flows: flows
    };
    out.budgetsSpend = repExp.by;

    // Theo người (tháng yêu cầu)
    {
      const inRows = q('SELECT COALESCE(NULLIF(member,\'\'),\'\') AS member, ' + INC_CAT + ' AS cat, ' + INC_GROUP + ' AS g, COALESCE(SUM(amount),0) AS s FROM incomes  WHERE substr(date,1,7) = ? GROUP BY member, cat', month);
      for (const r of inRows) {
        if (r.g !== 'income') continue;
        const key = r.member || '';
        if (!out.perPerson[key]) out.perPerson[key] = { income: 0, spent: 0 };
        out.perPerson[key].income += n0(r.s);
      }
      const exRows = q('SELECT COALESCE(NULLIF(e.requester,\'\'),\'\') AS req, ' + EXP_CAT + ' AS cat, ' + EXP_GROUP + ' AS g,' +
        ' COALESCE(SUM(e.amount),0) AS total, COALESCE(SUM(CASE WHEN r.status = \'refunded\' THEN e.amount ELSE 0 END),0) AS refAmt' +
        ' FROM expenses e LEFT JOIN childRequests r ON r.id = e.childRequestId' +
        ' WHERE e.status = \'purchased\' AND substr(e.purchasedAt,1,7) = ? GROUP BY req, cat', month);
      for (const r of exRows) {
        if (r.g !== 'spend') continue;
        const key = r.req || '';
        if (!out.perPerson[key]) out.perPerson[key] = { income: 0, spent: 0 };
        out.perPerson[key].spent += n0(r.total) - n0(r.refAmt);
      }
    }

    // Xu hướng 6 tháng kết thúc ở tháng yêu cầu
    {
      const parts = month.split('-');
      const baseDate = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, 1));
      const keys = [];
      for (let i = 5; i >= 0; i--) {
        const d = new Date(Date.UTC(baseDate.getUTCFullYear(), baseDate.getUTCMonth() - i, 1));
        keys.push(d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0'));
      }
      const startKey = keys[0];
      const inRows = q('SELECT substr(date,1,7) AS m, ' + INC_CAT + ' AS cat, ' + INC_GROUP + ' AS g, COALESCE(SUM(amount),0) AS s FROM incomes  WHERE substr(date,1,7) >= ? GROUP BY m, cat', startKey);
      const exRows = q('SELECT substr(e.purchasedAt,1,7) AS m, ' + EXP_CAT + ' AS cat, ' + EXP_GROUP + ' AS g, COALESCE(SUM(e.amount),0) AS total,' +
        ' COALESCE(SUM(CASE WHEN r.status = \'refunded\' THEN e.amount ELSE 0 END),0) AS refAmt' +
        ' FROM expenses e LEFT JOIN childRequests r ON r.id = e.childRequestId WHERE e.status = \'purchased\' AND substr(e.purchasedAt,1,7) >= ? GROUP BY m, cat', startKey);
      const inMap = {};
      for (const r of inRows) {
        if (r.g !== 'income') continue;
        inMap[r.m] = (inMap[r.m] || 0) + n0(r.s);
      }
      const outMap = {};
      for (const r of exRows) {
        if (r.g !== 'spend') continue;
        outMap[r.m] = (outMap[r.m] || 0) + n0(r.total) - n0(r.refAmt);
      }
      out.trend = keys.map(function (k) { return { key: k, income: inMap[k] || 0, spend: outMap[k] || 0 }; });
    }

    // Khoản chờ xử lý của tôi (badge) — phần pending lọc bằng SQL theo status,
    // chỉ phân tích agreed (JSON trong cột text) trên tập nhỏ đó.
    {
      const pendingTodo = n0(one(
        "SELECT COUNT(*) AS n FROM expenses WHERE status = 'pending' AND COALESCE(requester, '') <> ? AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.owner_type = 'expense' AND a.kind = 'main' AND a.owner_id = expenses.id AND a.member_id = ? AND a.state = 1)", me, me).n);
      out.counts.todo = pendingTodo + approvedCount + urgentNeedAck;
    }

    // Vay nợ
    {
      const lt = one(
        'SELECT COUNT(*) AS count,' +
        ' COALESCE(SUM(CASE WHEN rem > 0 AND COALESCE(type, \'\') = \'borrow\' THEN rem ELSE 0 END),0) AS payable,' +
        ' COALESCE(SUM(CASE WHEN rem > 0 AND COALESCE(type, \'\') <> \'borrow\' THEN rem ELSE 0 END),0) AS receivable,' +
        ' COALESCE(SUM(CASE WHEN rem > 0 AND dueDate IS NOT NULL AND dueDate <> \'\' AND julianday(substr(dueDate,1,10)) < julianday(?) THEN 1 ELSE 0 END),0) AS overdue,' +
        ' COALESCE(SUM(CASE WHEN rem > 0 AND dueDate IS NOT NULL AND dueDate <> \'\' AND julianday(substr(dueDate,1,10)) BETWEEN julianday(?) AND julianday(?) + 7 THEN 1 ELSE 0 END),0) AS soon,' +
        ' COALESCE(SUM(CASE WHEN rem <= 0 THEN 1 ELSE 0 END),0) AS closed' +
        ' FROM (SELECT l.type AS type, l.dueDate AS dueDate,' +
        ' MAX(0, COALESCE(l.amount,0) + (SELECT COALESCE(SUM(amount),0) FROM loanInterests i WHERE i.loanId = l.id AND i.mode = \'capitalize\') - (SELECT COALESCE(SUM(amount),0) FROM loanPayments p WHERE p.loanId = l.id)) AS rem FROM loans l)',
        today, today, today);
      const totals = {
        count: n0(lt.count), receivable: n0(lt.receivable), payable: n0(lt.payable),
        soon: n0(lt.soon), overdue: n0(lt.overdue), closed: n0(lt.closed)
      };
      out.loans = totals;
      out.counts.loansDue = totals.overdue + totals.soon;
    }

    // Tài sản + mua/bán trong tháng
    {
      const a = one('SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN quantity > 0 THEN 1 ELSE 0 END),0) AS cnt,' +
        ' COALESCE(SUM(quantity*price),0) AS val, COALESCE(SUM(cost),0) AS cost, COALESCE(SUM(realized),0) AS realized FROM assets');
      const trades = q('SELECT kind, COALESCE(SUM(quantity*price + CASE WHEN kind = \'buy\' THEN COALESCE(fee,0) ELSE -COALESCE(fee,0) END),0) AS amt' +
        ' FROM assetTrades WHERE status = \'done\' AND source = \'fund\' AND (undone IS NULL OR undone = \'\' OR CAST(undone AS REAL) = 0) AND substr(date,1,7) = ? AND kind IN (\'buy\', \'sell\') GROUP BY kind', month);
      let bought = 0, sold = 0;
      for (const r of trades) {
        if (r.kind === 'buy') bought = n0(r.amt);
        if (r.kind === 'sell') sold = n0(r.amt);
      }
      out.assets = {
        count: n0(a.cnt), totalValue: n0(a.val), totalCost: n0(a.cost),
        unrealized: n0(a.val) - n0(a.cost), realized: n0(a.realized),
        boughtMonth: bought, soldMonth: sold
      };
    }

    // Thẻ: nợ sao kê chưa trả theo thẻ + theo kỳ sao kê (statementDay)
    {
      for (const r of creditGroups) { if (r.cid) out.cards[r.cid] = n0(r.s); }
      const paidRows = q('SELECT cardId, COALESCE(SUM(amount),0) AS s FROM expenses WHERE status = \'purchased\' AND paymentMethod = \'credit\' AND cardPaidAt IS NOT NULL AND cardPaidAt <> \'\' AND cardId IS NOT NULL AND cardId <> \'\' GROUP BY cardId');
      for (const r of paidRows) out.cardsPaid[r.cardId] = n0(r.s);
      const cycleMaps = {};
      const cycRows = q('SELECT e.cardId, e.amount, e.purchasedAt, e.created, e.cardPaidAt, e.cardCycle, c.statementDay AS sd FROM expenses e LEFT JOIN creditCards c ON c.id = e.cardId WHERE e.status = \'purchased\' AND e.paymentMethod = \'credit\' AND e.cardId IS NOT NULL AND e.cardId <> \'\'');
      for (const r of cycRows) {
        const cid = String(r.cardId);
        const cfg = { id: cid, statementDay: n0(r.sd) };
        const cyc = this.backend.expenseCycle
          ? this.backend.expenseCycle(cfg, r)
          : { key: String(r.purchasedAt || r.created || '').slice(0, 10), start: '', end: '' };
        if (!cycleMaps[cid]) cycleMaps[cid] = {};
        if (!cycleMaps[cid][cyc.key]) {
          cycleMaps[cid][cyc.key] = {
            key: cyc.key, start: cyc.start, end: cyc.end,
            unpaid: 0, unpaidCount: 0, pending: 0, pendingCount: 0,
            paid: 0, paidCount: 0, paidAt: ''
          };
        }
        const ent = cycleMaps[cid][cyc.key];
        const amt = n0(r.amount);
        if (r.cardPaidAt) {
          ent.paid += amt; ent.paidCount += 1;
          const pa = String(r.cardPaidAt);
          if (!ent.paidAt || pa > ent.paidAt) ent.paidAt = pa;
        } else if (cyc.key > today) {
          // Kỳ chưa chốt: khoản này chưa lên sao kê, tách khỏi nợ sao kê.
          ent.pending += amt; ent.pendingCount += 1;
          out.cardsPending[cid] = n0(out.cardsPending[cid]) + amt;
        } else {
          ent.unpaid += amt; ent.unpaidCount += 1;
          out.cardsBilled[cid] = n0(out.cardsBilled[cid]) + amt;
        }
      }
      for (const cid of Object.keys(cycleMaps)) {
        if (out.cardsBilled[cid] === undefined) out.cardsBilled[cid] = 0;
        if (out.cardsPending[cid] === undefined) out.cardsPending[cid] = 0;
        out.cardCycles[cid] = Object.keys(cycleMaps[cid]).sort().map(function (key) { return cycleMaps[cid][key]; });
      }
    }

    // Số dư cuối tháng yêu cầu (thu nhập tới cuối tháng trừ chi đã trừ tới cuối tháng).
    {
      const parts = month.split('-');
      const endDate = new Date(Date.UTC(Number(parts[0]), Number(parts[1]), 0)).toISOString().slice(0, 10);
      const ebIn = n0(one('SELECT COALESCE(SUM(amount),0) AS s FROM incomes WHERE date IS NOT NULL AND date <> \'\' AND substr(date,1,10) <= ?', endDate).s);
      const ebOut = n0(one('SELECT COALESCE(SUM(amount),0) AS s FROM expenses WHERE status = \'purchased\' AND ' + NOT_CREDIT_UNPAID +
        ' AND substr(CASE WHEN paymentMethod = \'credit\' THEN cardPaidAt ELSE purchasedAt END,1,10) <= ?', endDate).s);
      out.endBalance = ebIn - ebOut;
    }

    // 10 khoản chi mới nhất theo thời gian tạo (cho dòng hoạt động gần đây).
    {
      const rows = q('SELECT * FROM expenses ORDER BY created DESC, seq DESC LIMIT 10');
      const self = this;
      out.recentExpenses = this.attachChildren('expenses', rows.map(function (r) { return self.fromDbRow('expenses', r); }));
    }

    return out;
  }

  /* --------------------------- bảo trì định kỳ ------------------------ */

  // Hạn mức định kỳ: tạo trước khi so version để không bỏ sót.
  // Chạy trong transaction của request: sinh hạn mức định kỳ rồi tăng rev
  // ngay để các phần dựng sau đọc đúng rev mới. Tối đa 1 lần/5 phút.
  maintainInTxn() {
    const now = Date.now();
    if (this._lastMaintain && now - this._lastMaintain < 5 * 60 * 1000) return;
    try {
      this.backend.nfEnsurePeriodic();
      if (this._dirtyTabs.size) {
        this.bumpRevsForDirty();
        this.backend.bumpVersion();
      }
      this._lastMaintain = now;
    } catch (err) {
      console.log('[maintain] ' + String(err && err.message || err));
      this._lastMaintain = 0; // lỗi thì cho lần sau thử lại ngay
    }
  }

  /* -------------------------------- HTTP ------------------------------ */

  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === '/ws') return this.openSocket(request);
    if (url.pathname === '/__import') return this.importData(request);
    if (url.pathname === '/__explain') return this.explainData(request);
    if (url.pathname === '/__export') return this.exportData(request);
    if (url.pathname === '/__stats') {
      if (!this.authorizedAdmin(request)) return jsonResponse({ ok: false, error: 'forbidden' }, 403);
      return this.statsResponse(url);
    }
    if (url.pathname === '/__backup') {
      if (!this.authorizedAdmin(request)) return jsonResponse({ ok: false, error: 'forbidden' }, 403);
      try {
        const key = await this.backupToR2();
        return jsonResponse({ ok: !!key, key: key, bucket: !!(this.env && this.env.BACKUP_BUCKET) });
      } catch (err) {
        return jsonResponse({ ok: false, error: String(err && err.message || err) }, 500);
      }
    }
    if (url.pathname === '/__tabs') {
      if (!this.authorizedAdmin(request)) return jsonResponse({ ok: false, error: 'forbidden' }, 403);
      return jsonResponse({ ok: true, tabs: Object.keys(this.backend.TABS) });
    }
    if (url.pathname === '/__push') {
      if (!this.authorizedAdmin(request)) return jsonResponse({ ok: false, error: 'forbidden' }, 403);
      if (url.searchParams.get('clear') === '1') {
        this.sql.exec('DELETE FROM push_outbox');
        this.sql.exec('DELETE FROM push_marks');
        this.sql.exec('DELETE FROM push_log');
        return jsonResponse({ ok: true, cleared: true });
      }
      if (url.searchParams.get('reminders') === '1') {
        const day = String(url.searchParams.get('day') || '');
        let queued = 0;
        this.ctx.storage.transactionSync(() => {
          queued = this.pushDailyReminders(day);
        });
        return jsonResponse({ ok: true, queued: queued });
      }
      const subscriptions = this.sql.exec('SELECT id, member_id, label, created_at, updated_at, endpoint FROM push_subs ORDER BY updated_at DESC').toArray()
        .map(function (r) { return { id: String(r.id), memberId: String(r.member_id), label: String(r.label || ''), createdAt: Number(r.created_at) || 0, updatedAt: Number(r.updated_at) || 0, endpoint: String(r.endpoint) }; });
      const outbox = this.sql.exec('SELECT id, payload, created, tries FROM push_outbox ORDER BY id DESC LIMIT 50').toArray()
        .map(function (r) { return { id: Number(r.id), payload: JSON.parse(r.payload), created: Number(r.created) || 0, tries: Number(r.tries) || 0 }; });
      const log = this.sql.exec('SELECT id, at, kind, member_id, sub_id, status, message FROM push_log ORDER BY id DESC LIMIT 60').toArray()
        .map(function (r) { return { id: Number(r.id), at: Number(r.at) || 0, kind: String(r.kind || ''), memberId: String(r.member_id || ''), subId: String(r.sub_id || ''), status: Number(r.status) || 0, message: String(r.message || '') }; });
      return jsonResponse({ ok: true, configured: pushConfigured(this.env), publicKey: String((this.env && this.env.VAPID_PUBLIC_KEY) || ''), subscriptions: subscriptions, outbox: outbox, log: log });
    }

    let body;
    try {
      body = await request.json();
    } catch (err) {
      return this.send({ ok: false, error: 'Dữ liệu gửi lên không hợp lệ.' }, request);
    }

    const action = body && body.action;
    const isList = action === 'list';
    const needsFresh = isList || action === 'loadChild' || action === 'version';

    // Mọi ghi dữ liệu (kể cả version/revs trong kv) nằm trong MỘT transaction:
    // thành công thì commit tất cả, lỗi thì SQLite tự rollback toàn bộ.
    // Riêng cache/mail được phát lại sau rollback (đăng nhập sai vẫn phải
    // đếm số lần sai để khoá tạm, thư đã xếp hàng vẫn phải gửi).
    this._mailQueued = false;
    this._pushQueued = false;
    let result = null;
    let sideEffects = [];
    let cacheKey = '';
    let summarySqlKey = '';
    this._dirtyTabs = new Set();
    this._sideEffects = [];
    try {
      this.ctx.storage.transactionSync(() => {
        sideEffects = this._sideEffects;
        if (needsFresh) this.maintainInTxn();
        const version = this.backend.getVersion();
        cacheKey = this.readCacheKey(action, body, version);
        if (cacheKey) {
          const hit = this._textCache.get(cacheKey);
          if (hit !== undefined) {
            this._stats.cacheHits += 1;
            result = { __cachedText: hit, v: version };
            return;
          }
        }
        if (cacheKey && action === 'summary') {
          summarySqlKey = this.summarySqlKey(body, version);
          if (summarySqlKey) {
            const sqlHit = this.cacheGet(summarySqlKey);
            if (sqlHit !== null) {
              this._stats.cacheHits += 1;
              this.rememberReadText(cacheKey, sqlHit, version);
              result = { __cachedText: sqlHit, v: version };
              return;
            }
          }
        }
        if (isList && body.revs && (!body.app || body.app === APP_REV) &&
            this.revsEqual(this.decodeRevs(body.revs), this.revs())) {
          result = { __shortcutVersion: version };
          return;
        }
        result = this.backend.handle(body || {});
        const wrote = this.bumpRevsForDirty();
        if (wrote && result && result.ok !== false &&
            (result.v === undefined || needsFresh)) {
          result.v = this.backend.bumpVersion();
        }
      });
      if (this.backend.syncCacheRevs) this.backend.syncCacheRevs();
    } catch (err) {
      const ops = sideEffects.length ? sideEffects.slice() : this._sideEffects.slice();
      this.rollbackMemory();
      this.replaySideEffects(ops);
      const msg = String((err && err.message) || err);
      if (/SQLITE|constraint|no such table|UNIQUE/i.test(msg)) {
        console.log('[storage]', msg);
        return this.send({ ok: false, error: 'Lỗi lưu dữ liệu. Vui lòng thử lại.', code: 'storage' }, request);
      }
      result = { ok: false, error: msg, code: (err && err.code) || '' };
    }
    this._sideEffects = [];
    this._dirtyTabs = new Set();

    if (result && result.__cachedText !== undefined) {
      return this.sendText(result.__cachedText, request);
    }

    if (result && result.__shortcutVersion !== undefined) {
      return this.send({
        ok: true, v: result.__shortcutVersion, notModified: true,
        revs: this.encodeRevs(this.revs()), app: APP_REV
      }, request);
    }

    if (result && isList && result.ok !== false) {
      delete result.loanInterests;
      delete result.audit;
      result = this.sliceDelta(result, body.revs, body.app);
    }

    // Phần của bố mẹ đã được cắt trường rỗng ngay lúc dựng trong backend
    // (cachedSection) nên ở đây chỉ cắt phần còn lại: me, hoặc toàn bộ
    // payload của con (chưa qua cache từng phần).
    if (result && result.ok !== false) {
      if (action === 'loadChild' || result.childMode) this.stripEmpty(result);
      else if (result.me) this.stripEmpty(result.me);
    }

    // Action chỉ đọc: giữ nguyên chuỗi JSON để lần gọi y hệt sau đó (cùng
    // version, cùng người dùng, cùng tham số) không phải dựng lại gì cả.
    if (result && result.ok !== false && cacheKey) {
      // Không phát version ở đây: đọc không làm đổi dữ liệu, các máy khác
      // không cần đánh thức. Chỉ ghi mới phát (ở nhánh dưới).
      const text = JSON.stringify(result);
      this.rememberReadText(cacheKey, text, result.v);
      if (summarySqlKey) { try { this.cachePut(summarySqlKey, text, 604800); } catch (e) { /* bo qua */ } }
      return this.sendText(text, request);
    }

    let listText = null;
    if (result && isList && result.ok !== false && !body.revs) {
      const key = this.cacheKeyForList(result);
      listText = this._listCache.get(key) || null;
      if (listText) this._stats.cacheHits += 1;
      else listText = this.rememberListText(key, JSON.stringify(result));
    }

    if (result && result.v !== undefined) this.broadcast(result.v);

    if (this._mailQueued) {
      this._mailQueued = false;
      const job = this.flushOutbox();
      if (this.ctx.waitUntil) this.ctx.waitUntil(job);
    }
    if (this._pushQueued) {
      this._pushQueued = false;
      const pushJob = this.flushPush();
      if (this.ctx.waitUntil) this.ctx.waitUntil(pushJob);
    }

    return listText !== null ? this.sendText(listText, request) : this.send(result, request);
  }

  /* ------------------------------ socket ------------------------------ */

  openSocket(request) {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected websocket', { status: 426 });
    }
    const protoToken = (request.headers.get('sec-websocket-protocol') || '').split(',')[0].trim();
    const queryToken = new URL(request.url).searchParams.get('token') || '';
    const token = protoToken || queryToken;
    let payload = null;
    try { payload = this.backend.verifyToken(token); } catch (err) { payload = null; }
    if (!payload) return new Response('Unauthorized', { status: 401 });

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server);
    try { server.send(JSON.stringify({ type: 'ready', v: this.backend.getVersion() })); } catch (err) {}
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: protoToken ? { 'sec-websocket-protocol': protoToken } : undefined
    });
  }

  webSocketMessage(socket, message) {
    if (message === 'ping') {
      try { socket.send('pong'); } catch (err) {}
    }
  }

  webSocketClose(socket) {
    try { socket.close(); } catch (err) {}
  }

  webSocketError(socket) {
    try { socket.close(); } catch (err) {}
  }

  /* ------------------------------- admin ------------------------------ */

  authorizedAdmin(request) {
    const key = this.env.SETUP_KEY || '';
    return key && request.headers.get('x-setup-key') === key;
  }

  async statsResponse(url) {
    const reset = url.searchParams.get('reset');
    const snapshot = Object.assign({}, this._stats);
    if (reset) this._stats = { rowsRead: 0, rowsWritten: 0, sqlQueries: 0, charsOut: 0, responses: 0, cacheHits: 0 };
    let alarmAt = null;
    try { alarmAt = this.ctx.storage.getAlarm ? await this.ctx.storage.getAlarm() : null; } catch (err) { alarmAt = null; }
    return jsonResponse({ ok: true, stats: snapshot, alarm: alarmAt, fts: !!this._ftsOk });
  }

  // Sao lưu toàn bộ dữ liệu lên R2 nếu có binding BACKUP_BUCKET
  // (wrangler r2 bucket create sochitieu-backups rồi thêm binding vào
  // wrangler.jsonc). Không có binding thì bỏ qua — không ảnh hưởng vận hành.
  async backupToR2() {
    const bucket = this.env && this.env.BACKUP_BUCKET;
    if (!bucket || typeof bucket.put !== 'function') return null;
    const stamp = new Date().toISOString().slice(0, 10);
    const key = 'sochitieu-' + stamp + '.json';
    const names = Object.keys(this.backend.TABS);
    const version = this.backend.getVersion();
    const at = new Date().toISOString();
    const encoder = new TextEncoder();
    const self = this;
    function* partStrings() {
      yield '{"tabs":{';
      for (let idx = 0; idx < names.length; idx++) {
        if (idx) yield ',';
        yield JSON.stringify(names[idx]) + ':';
        yield JSON.stringify(self.readRows(names[idx]));
      }
      yield '},"v":' + JSON.stringify(version) + ',"at":' + JSON.stringify(at) + '}';
    }
    // R2 put() từ chối ReadableStream không biết trước độ dài ở một số
    // môi trường (kể cả bản giả lập khi dev): gom thành Blob khi đủ nhỏ,
    // chỉ fallback về stream khi dữ liệu thật sự lớn.
    const LIMIT = 64 * 1024 * 1024;
    const parts = [];
    let total = 0;
    let tooBig = false;
    for (const part of partStrings()) {
      const bytes = encoder.encode(part);
      total += bytes.length;
      if (total > LIMIT) { tooBig = true; break; }
      parts.push(bytes);
    }
    if (!tooBig) {
      await bucket.put(key, new Blob(parts), { httpMetadata: { contentType: 'application/json' } });
      return key;
    }
    const stream = new ReadableStream({
      start(controller) {
        for (const part of partStrings()) controller.enqueue(encoder.encode(part));
        controller.close();
      }
    });
    await bucket.put(key, stream, { httpMetadata: { contentType: 'application/json' } });
    return key;
  }

  async alarm() {
    let version = null;
    this._dirtyTabs = new Set();
    this._sideEffects = [];
    this._pushQueued = false;
    try {
      if (this.backend.nfResetCache) this.backend.nfResetCache();
      if (this.backend.clearSections) this.backend.clearSections();
      this.ctx.storage.transactionSync(() => {
        this.backend.nfEnsurePeriodic();
        try { this.pushDailyReminders(bangkokDay(new Date())); } catch (err) {
          console.log('[push-reminders] ' + String(err && err.message || err));
        }
        if (this.bumpRevsForDirty()) {
          version = this.backend.bumpVersion();
        }
        this.sql.exec('DELETE FROM cache WHERE exp > 0 AND exp < ?', Date.now());
        this.sql.exec('DELETE FROM outbox WHERE tries >= 20');
        this.sql.exec('DELETE FROM push_outbox WHERE tries >= 5');
        try { this.sql.exec('ANALYZE'); } catch (e) { /* thong ke planner, co cung tot khong co cung khong sao */ }
        if (this._ftsOk) { try { this.sql.exec("INSERT INTO exp_fts(exp_fts) VALUES('optimize')"); } catch (e) { /* bo qua */ } }
        if (!this.getProp('SEARCHTEXT_READY')) this.backfillSearchText(50000);
      });
      if (version !== null) {
        if (this.backend.syncCacheRevs) this.backend.syncCacheRevs();
        this.broadcast(version);
      }
    } catch (err) {
      console.log('[alarm] ' + String(err && err.message || err));
      this.rollbackMemory();
    }
    this._sideEffects = [];
    this._dirtyTabs = new Set();
    try { await this.flushOutbox(); } catch (err) { /* bỏ qua */ }
    try { await this.flushPush(); } catch (err) { /* bỏ qua */ }
    try { await this.backupToR2(); } catch (err) { console.log('[backup] ' + String(err && err.message || err)); }
    try { await this.ctx.storage.setAlarm(nextPeriodicTime()); } catch (err) { /* bỏ qua */ }
  }

  // Chẩn đoán hiệu năng (chỉ setup key, chỉ SELECT): trả EXPLAIN QUERY PLAN
  // kèm thời gian chạy thật để đối chiếu các truy vấn nóng.
  async explainData(request) {
    if (!this.authorizedAdmin(request)) return jsonResponse({ ok: false, error: 'forbidden' }, 403);
    let body;
    try { body = await request.json(); } catch (err) { return jsonResponse({ ok: false, error: 'bad json' }, 400); }
    const sql = String((body && body.sql) || '').trim();
    if (!/^select\b/i.test(sql)) return jsonResponse({ ok: false, error: 'only SELECT allowed' }, 400);
    if (/;/.test(sql.replace(/;+\s*$/, ''))) return jsonResponse({ ok: false, error: 'single statement only' }, 400);
    const params = Array.isArray(body && body.params) ? body.params : [];
    try {
      const t0 = Date.now();
      const plan = this.sql.exec('EXPLAIN QUERY PLAN ' + sql, ...params).toArray().map(function (r) { return r.detail; });
      const rows = this.sql.exec(sql, ...params).toArray();
      return jsonResponse({ ok: true, plan: plan, rows: rows.length, ms: Date.now() - t0 });
    } catch (err) {
      return jsonResponse({ ok: false, error: String(err && err.message || err) }, 400);
    }
  }

  async importData(request) {
    if (!this.authorizedAdmin(request)) return jsonResponse({ ok: false, error: 'forbidden' }, 403);
    let body;
    try { body = await request.json(); } catch (err) { return jsonResponse({ ok: false, error: 'bad json' }, 400); }
    const tabs = body && body.tabs;
    if (!tabs || typeof tabs !== 'object') return jsonResponse({ ok: false, error: 'missing tabs' }, 400);

    const counts = {};
    const appendMode = body.mode === 'append';
    let version = null;
    this._dirtyTabs = new Set();
    this._sideEffects = [];
    try {
      this.ctx.storage.transactionSync(() => {
        for (const name of Object.keys(tabs)) {
          if (!Object.prototype.hasOwnProperty.call(this.backend.TABS, name)) continue;
          const rows = Array.isArray(tabs[name]) ? tabs[name] : [];
          if (appendMode) this.appendRows(name, rows); else this.replace(name, rows);
          counts[name] = rows.length;
        }
        this.bumpRevsForDirty();
        version = Number(this.getProp('DATA_VERSION') || 1) + 1;
        this.setProp('DATA_VERSION', String(version));
      });
    } catch (err) {
      this.rollbackMemory();
      return jsonResponse({ ok: false, error: 'bad import: ' + String(err && err.message || err) }, 400);
    }
    if (!appendMode) { try { this.sql.exec('ANALYZE'); } catch (e) { /* bỏ qua */ } }
    this._sideEffects = [];
    this._dirtyTabs = new Set();
    try {
      if (this.backend.nfResetCache) this.backend.nfResetCache();
      if (this.backend.resetRowIndex) this.backend.resetRowIndex();
      if (this.backend.clearSections) this.backend.clearSections();
    } catch (err) { /* bỏ qua */ }
    this.broadcast(version);
    return jsonResponse({ ok: true, counts: counts, v: version });
  }

  // Export streaming: ghi từng tab ra luồng ngay khi đọc, không dựng toàn bộ
  // chuỗi JSON trong bộ nhớ (quan trọng khi dữ liệu lớn / tải backup).
  async exportData(request) {
    if (!this.authorizedAdmin(request)) return jsonResponse({ ok: false, error: 'forbidden' }, 403);
    const names = Object.keys(this.backend.TABS);
    const version = this.getProp('DATA_VERSION') || '1';
    const encoder = new TextEncoder();
    const self = this;
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('{"ok":true,"tabs":{'));
        names.forEach(function (name, idx) {
          if (idx) controller.enqueue(encoder.encode(','));
          controller.enqueue(encoder.encode(JSON.stringify(name) + ':'));
          controller.enqueue(encoder.encode(JSON.stringify(self.readRows(name))));
        });
        controller.enqueue(encoder.encode('},"v":' + JSON.stringify(version) + '}'));
        controller.close();
      }
    });
    return new Response(stream, { headers: jsonHeaders() });
  }
}
