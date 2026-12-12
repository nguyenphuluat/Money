/* Sổ Chi Tiêu Gia Đình — giao diện OpenDesign, dữ liệu qua máy chủ Cloudflare Worker */
import * as api from './api.js';

(function () {
  'use strict';

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var STATUS = {
    pending: { label: 'Chờ duyệt', cls: 'pending', icon: 'clock' },
    approved: { label: 'Đã duyệt', cls: 'approved', icon: 'check' },
    purchased: { label: 'Đã chi tiêu', cls: 'purchased', icon: 'cart' },
    rejected: { label: 'Từ chối', cls: 'rejected', icon: 'x' },
    cancelled: { label: 'Đã huỷ', cls: 'cancelled', icon: 'slash' }
  };

  var EXPENSE_CATEGORIES = [
    { id: 'home', label: 'Nhà ở', group: 'spend', color: 'var(--chart-1)' },
    { id: 'utilities', label: 'Hóa đơn & tiện ích', group: 'spend', color: 'var(--chart-9)' },
    { id: 'food', label: 'Ăn uống', group: 'spend', color: 'var(--chart-2)' },
    { id: 'transport', label: 'Đi lại', group: 'spend', color: 'var(--chart-3)' },
    { id: 'shopping', label: 'Mua sắm', group: 'spend', color: 'var(--chart-8)' },
    { id: 'pets', label: 'Thú cưng', group: 'spend', color: 'var(--chart-7)' },
    { id: 'health', label: 'Sức khỏe', group: 'spend', color: 'var(--chart-5)' },
    { id: 'education', label: 'Giáo dục', group: 'spend', color: 'var(--chart-4)' },
    { id: 'gifts', label: 'Quà tặng & hiếu hỉ', group: 'spend', color: 'var(--chart-10)' },
    { id: 'entertainment', label: 'Giải trí', group: 'spend', color: 'var(--chart-11)' },
    { id: 'travel', label: 'Du lịch', group: 'spend', color: 'var(--chart-12)' },
    { id: 'other', label: 'Khác', group: 'spend', color: 'var(--chart-6)' },
    { id: 'lend', label: 'Cho vay', group: 'debt', color: 'var(--chart-10)', auto: true },
    { id: 'repay', label: 'Trả nợ', group: 'debt', color: 'var(--chart-12)', auto: true },
    { id: 'loan_interest', label: 'Lãi đi vay', group: 'debt', color: 'var(--chart-5)', auto: true },
    { id: 'asset_buy', label: 'Mua tài sản', group: 'invest', color: 'var(--chart-4)', auto: true },
    { id: 'child_spend', label: 'Chi cho con', group: 'spend', color: 'var(--chart-9)', auto: true }
  ];

  var INCOME_CATEGORIES = [
    { id: 'salary', label: 'Lương', group: 'income', color: 'var(--chart-1)' },
    { id: 'bonus', label: 'Thưởng', group: 'income', color: 'var(--chart-2)' },
    { id: 'business', label: 'Kinh doanh / làm thêm', group: 'income', color: 'var(--chart-3)' },
    { id: 'interest', label: 'Lãi, đầu tư & cho thuê', group: 'income', color: 'var(--chart-4)' },
    { id: 'gift', label: 'Được tặng / biếu', group: 'income', color: 'var(--chart-5)' },
    { id: 'other_income', label: 'Thu nhập khác', group: 'income', color: 'var(--chart-6)' },
    { id: 'refund', label: 'Hoàn tiền', group: 'other', color: 'var(--chart-7)' },
    { id: 'collect', label: 'Thu nợ', group: 'other', color: 'var(--chart-8)', auto: true },
    { id: 'borrow', label: 'Đi vay', group: 'other', color: 'var(--chart-9)', auto: true },
    { id: 'loan_interest', label: 'Lãi cho vay', group: 'income', color: 'var(--chart-4)', auto: true },
    { id: 'asset_sell', label: 'Bán tài sản', group: 'invest', color: 'var(--chart-4)', auto: true },
    { id: 'asset_withdraw', label: 'Rút / tất toán tài sản', group: 'invest', color: 'var(--chart-4)', auto: true },
    { id: 'child_contribution', label: 'Con đóng góp', group: 'other', color: 'var(--chart-6)', auto: true },
    { id: 'child_refund', label: 'Hoàn tiền từ con', group: 'other', color: 'var(--chart-7)', auto: true }
  ];

  var CATEGORY_GROUP_LABELS = {
    spend: 'Chi tiêu',
    debt: 'Nợ & tài sản',
    income: 'Thu nhập',
    other: 'Tiền vào khác',
    invest: 'Tài sản'
  };

  function categoryList(kind) {
    return kind === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
  }

  function manualCategoryList(kind) {
    return categoryList(kind).filter(function (c) { return !c.auto; });
  }

  function categoryMeta(id, kind) {
    var list = categoryList(kind);
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i];
    }
    var fallback = kind === 'income' ? 'other_income' : 'other';
    for (var j = 0; j < list.length; j++) {
      if (list[j].id === fallback) return list[j];
    }
    return list[list.length - 1];
  }

  function categoryGroup(id, kind) {
    return categoryMeta(id, kind).group;
  }

  function categoryLabel(id, kind) {
    return categoryMeta(id, kind).label;
  }

  function isAutoCategory(id, kind) {
    return categoryMeta(id, kind).auto === true;
  }

  function isConsumptionExpense(e) {
    return categoryGroup(e.category || 'other', 'expenses') === 'spend';
  }

  function isRefundedChildSpend(e) {
    if (!e.childRequestId) return false;
    var req = state.data.childRequests.filter(function (r) { return r.id === e.childRequestId; })[0];
    return !!req && req.status === 'refunded';
  }

  function isDebtExpense(e) {
    return categoryGroup(e.category || 'other', 'expenses') === 'debt';
  }

  function isRealIncome(i) {
    return categoryGroup(i.category || 'other_income', 'income') === 'income';
  }

  function isOtherIncome(i) {
    return categoryGroup(i.category || 'other_income', 'income') === 'other';
  }

  function normText(value) {
    return String(value == null ? '' : value)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd').replace(/Đ/g, 'D')
      .toLowerCase();
  }

  var ICONS = {
    overview: '<path d="M3 10.4 12 3l9 7.4"/><path d="M5.5 9.6V20a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V9.6"/>',
    income: '<path d="M3 17.5 9.4 11l3.4 3.4L21 6"/><path d="M15 6h6v6"/>',
    expenses: '<path d="M6 3.5h12v17l-3-1.8-3 1.8-3-1.8-3 1.8z"/><path d="M9.5 8.5h5M9.5 12.5h5"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    check: '<path d="m5 12.6 4.4 4.4L19 7.5"/>',
    clock: '<circle cx="12" cy="12" r="8.4"/><path d="M12 7.6V12l3 1.9"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    slash: '<circle cx="12" cy="12" r="8.4"/><path d="m6.8 6.8 10.4 10.4"/>',
    cart: '<path d="M5 8h14l-1.1 12H6.1L5 8Z"/><path d="M8.5 8V6.5a3.5 3.5 0 0 1 7 0V8"/>',
    trash: '<path d="M4 7h16"/><path d="M9.2 7V4.4h5.6V7"/><path d="M6.4 7l.8 13h9.6l.8-13"/><path d="M10 11v5M14 11v5"/>',
    pencil: '<path d="M4 20h4L19.2 8.8a2.8 2.8 0 0 0-4-4L4 16v4Z"/><path d="m13.6 6.4 4 4"/>',
    more: '<circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none"/>',
    alert: '<path d="M12 4 3.2 20h17.6L12 4Z"/><path d="M12 10.4v4.6"/><path d="M12 17.9v.1"/>',
    user: '<circle cx="12" cy="8" r="3.5"/><path d="M5.2 20c.8-3.5 3.5-5.4 6.8-5.4s6 1.9 6.8 5.4"/>',
    logout: '<path d="M14 5H6.5a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1H14"/><path d="M17 8.4 20.6 12 17 15.6"/><path d="M10.2 12h10.2"/>',
    info: '<circle cx="12" cy="12" r="8.4"/><path d="M12 11v5"/><path d="M12 8.1v.1"/>',
    coin: '<rect x="3.4" y="6.6" width="17.2" height="10.8" rx="2.4"/><circle cx="12" cy="12" r="2.6"/>',
    arrowRight: '<path d="M9 6l6 6-6 6"/>',
    arrowLeft: '<path d="M15 6l-6 6 6 6"/>',
    search: '<circle cx="10.8" cy="10.8" r="6.4"/><path d="m15.6 15.6 4.4 4.4"/>',
    bolt: '<path d="M13 2.5 4.5 14H11l-1 7.5L19.5 10H13z"/>',
    loan: '<path d="M4.6 9.2h12.4"/><path d="m13.6 5.8 3.4 3.4-3.4 3.4"/><path d="M19.4 14.8H7"/><path d="m10.4 11.4-3.4 3.4 3.4 3.4"/>',
    report: '<path d="M4 20V11M10 20V4M16 20v-6M22 20H2"/>',
    download: '<path d="M12 4v11"/><path d="m7.5 10.5 4.5 4.5 4.5-4.5"/><path d="M5 20h14"/>',
    eye: '<path d="M2.8 12S6.4 5.6 12 5.6 21.2 12 21.2 12 17.6 18.4 12 18.4 2.8 12 2.8 12Z"/><circle cx="12" cy="12" r="3.1"/>',
    eyeOff: '<path d="m3 3 18 18"/><path d="M10.6 10.6a3 3 0 0 0 4.2 4.2"/><path d="M9.9 6.5A10 10 0 0 1 12 6.2c5.6 0 9.2 5.8 9.2 5.8a17.5 17.5 0 0 1-3.4 4.1"/><path d="M6.6 6.6C3.9 8.4 2.8 12 2.8 12s3.6 6.4 9.2 6.4c1.8 0 3.2-.4 4.4-1.1"/>',
    lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2.2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
    assets: '<path d="M4 8.2 12 4l8 4.2v7.6L12 20l-8-4.2z"/><path d="M4 8.2 12 13l8-4.8"/><path d="M12 13v7"/>',
    child: '<circle cx="7.9" cy="7.8" r="2.4"/><path d="M4 19.4c.5-2.9 2-4.6 3.9-4.6s3.4 1.7 3.9 4.6"/><circle cx="17.3" cy="13.6" r="1.6"/><path d="M14.6 19.4c.4-1.9 1.4-3 2.7-3s2.3 1.1 2.7 3"/>',
    moreTabs: '<rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="14" y="4" width="6" height="6" rx="1.5"/><rect x="4" y="14" width="6" height="6" rx="1.5"/><rect x="14" y="14" width="6" height="6" rx="1.5"/>',
    gold: '<path d="M8.8 9.6 7.8 7.4h8.4l-1 2.2"/><path d="M6.6 16.8 8.8 9.6h6.4l2.2 7.2z"/>',
    realestate: '<path d="M4.6 20V7.6l5.4-2.4V20"/><path d="M10 20V10.8l9.4 3.2V20"/><path d="M3.2 20h17.6"/>',
    stock: '<path d="M8.4 5.4v13.2"/><rect x="6.4" y="8.6" width="4" height="6.4" rx="1"/><path d="M16.2 8.4v11"/><rect x="14.2" y="11.2" width="4" height="5.6" rx="1"/>',
    fund: '<circle cx="12" cy="12" r="8.2"/><path d="M12 3.8V12"/><path d="M12 12h8.2"/><path d="M12 12 5.7 16.7"/>',
    saving: '<path d="m3.8 9.2 8.2-5 8.2 5"/><path d="M5.5 10v8M9.8 10v8M14.2 10v8M18.5 10v8"/><path d="M3.5 20h17"/>',
    crypto: '<circle cx="12" cy="12" r="8.4"/><path d="M8.7 7.8h4.2a2.4 2.4 0 0 1 0 4.8H8.7"/><path d="M8.7 12.6h4.8a2.4 2.4 0 0 1 0 4.8H8.7"/><path d="M10.2 6v2M12.2 17.4v2"/>',
    vehicle: '<path d="m4 10 1.6-4h12.8L20 10"/><path d="M3.5 10h17v6.2h-17z"/><circle cx="7.2" cy="16.8" r="1.6"/><circle cx="16.8" cy="16.8" r="1.6"/><path d="M7.2 16.8h9.6"/>',
    gift: '<path d="M4 10h16v10H4z"/><path d="M3 6.5h18V10H3z"/><path d="M12 6.5V20"/><path d="M12 6.5C9.8 6.5 8 5.4 8 4s1.2-2 2.4-1.2C11.4 3.4 12 6.5 12 6.5ZM12 6.5c2.2 0 4-1.1 4-2.5s-1.2-2-2.4-1.2C12.6 3.4 12 6.5 12 6.5Z"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.7-4L3 9"/><path d="M3 4v5h5"/><path d="M4 13a8 8 0 0 0 14.7 4L21 15"/><path d="M21 20v-5h-5"/>',
    chevron: '<path d="m9 6 6 6-6 6"/>'
  };

  // Dịch chuyển để mực icon (kể cả nét vẽ) cân tâm trong viewBox 24x24:
  // giá trị đo bằng getBBox({stroke:true}) trên từng glyph, chỉ gồm các glyph
  // có bbox lệch tâm thật; glyph đã cân thì không có trong bảng để padding
  // tới 4 cạnh của ô nền đều nhau tuyệt đối.
  var ICON_NUDGE = {
    income: [0, 0.25], check: [0, -0.25], cart: [0, 0.5], trash: [0, -0.2],
    user: [0, -0.25], logout: [-1.05, 0], search: [-0.2, -0.2], lock: [0, -0.25],
    child: [0, -0.4], gold: [0, -0.1], realestate: [0, -0.6], stock: [-0.3, -0.4],
    saving: [0, -0.1], vehicle: [0, -0.2], gift: [0, 0.78]
  };
  function icon(name, size) {
    var s = size || 18;
    // Bù độ dày nét khi thu nhỏ: giữ nét vẽ ~1,1px trên màn hình ở cỡ nhỏ
    // để viền glyph không bị răng cưa/lệch thị giác khi nằm trong ô nền.
    var sw = Math.min(2.4, Math.max(1.5, 26 / s));
    var body = ICONS[name] || '';
    var n = ICON_NUDGE[name];
    if (n) body = '<g transform="translate(' + n[0] + ' ' + n[1] + ')">' + body + '</g>';
    return '<svg class="od-icon" style="--od-icon-size:' + s + 'px" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' + sw.toFixed(2) + '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + body + '</svg>';
  }

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function money(n) {
    return Math.round(Math.abs(Number(n) || 0)).toLocaleString('vi-VN') + ' ₫';
  }
  function signedMoney(n, plus) {
    if (n < 0) return '−' + money(n);
    return (plus ? '+' : '') + money(n);
  }
  var pad2 = function (n) { return String(n).padStart(2, '0'); };
  function toDate(value) {
    if (!value) return null;
    if (typeof value.toDate === 'function') return value.toDate();
    if (value instanceof Date) return value;
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      var p = value.split('-');
      return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
    }
    var d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
  }
  function atTime(value) {
    var d = toDate(value);
    return d ? d.getTime() : 0;
  }
  function fmtDate(iso) {
    var d = toDate(iso);
    if (!d) return '—';
    return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear();
  }
  function dateInputValue(iso) {
    if (typeof iso === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
    var d = toDate(iso) || new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function relTime(iso) {
    var d = toDate(iso);
    if (!d) return '';
    var diff = Date.now() - d.getTime();
    var mins = Math.floor(diff / 60000);
    if (mins < 1) return 'Vừa xong';
    if (mins < 60) return mins + ' phút trước';
    var hours = Math.floor(mins / 60);
    if (hours < 24) return hours + ' giờ trước';
    var days = Math.floor(hours / 24);
    if (days === 1) return 'Hôm qua';
    if (days < 30) return days + ' ngày trước';
    return fmtDate(iso);
  }
  function monthKey(iso) {
    var d = toDate(iso);
    if (!d) return '';
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1);
  }
  function monthLabel(key) {
    var parts = key.split('-');
    return 'Tháng ' + Number(parts[1]) + '/' + parts[0];
  }
  function memberIds() {
    return state.members.map(function (m) { return m.id; });
  }
  function findMember(id) {
    for (var i = 0; i < state.members.length; i++) {
      if (state.members[i].id === id) return state.members[i];
    }
    return null;
  }
  function nameOf(id) {
    var m = findMember(id);
    if (m) return m.name || 'Thành viên';
    if (state.profile && state.profile.id === id) return state.profile.name || 'Thành viên';
    return '';
  }
  function roleOf(id) {
    var m = findMember(id);
    return m && m.role ? m.role : 'Thành viên';
  }
  function otherOf(id) {
    for (var i = 0; i < state.members.length; i++) {
      if (state.members[i].id !== id) return state.members[i].id;
    }
    return null;
  }
  function initials(name) {
    var parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
    return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
  }
  function colorIndexOf(id) {
    for (var i = 0; i < state.members.length; i++) {
      if (state.members[i].id === id) return i % 6;
    }
    return 0;
  }
  function avatar(id, extra) {
    return '<span class="avatar avatar--c' + colorIndexOf(id) + (extra ? ' ' + extra : '') + '" aria-hidden="true"><span class="avatar-ic">' + esc(initials(nameOf(id))) + '</span></span>';
  }
  // Padding trai cua pill co icon: chon sao cho muc icon cach mep trai dung bang
  // cach mep tren. Gia tri do tu bbox muc that cua tung glyph o tung co icon.
  var PILL_PAD_L = {
    'clock@12': 6, 'clock@13': 5.5, 'check@12': 7.12, 'check@13': 6.72,
    'cart@13': 4.69, 'bolt@12': 5, 'bolt@13': 4.42, 'coin@12': 7.6, 'coin@13': 7.23,
    'x@12': 6, 'x@13': 5.5, 'slash@12': 6, 'slash@13': 5.5, 'alert@12': 6.4, 'info@12': 6
  };
  function pillPadStyle(iconName, size) {
    var v = PILL_PAD_L[iconName + '@' + size];
    return v === undefined ? '' : ' style="padding-left:' + v + 'px"';
  }

  function pill(status, size) {
    var s = STATUS[status];
    return '<span class="pill pill--' + s.cls + '"' + pillPadStyle(s.icon, size || 13) + '>' + icon(s.icon, size || 13) + s.label + '</span>';
  }

  function storedAmountsVisible() {
    try {
      var saved = localStorage.getItem('sochitieu.amountsVisible');
      return saved === null ? true : saved === '1';
    } catch (err) { return true; }
  }

  var initialAmountsVisible = storedAmountsVisible();

  var state = {
    user: null,
    profile: null,
    members: [],
    adults: [],
    data: {
      incomes: [], expenses: [], loans: [], loanPayments: [], budgets: [],
      assets: [], assetTrades: [], children: [], allowances: [], childRequests: [],
      creditCards: [], contributions: [], fakeBalance: 0, fakeBalanceNote: ''
    },
    view: 'overview',
    childMode: false,
    restricted: false,
    decoyNote: '',
    childId: null,
    childPreview: false,
    childReturnView: null,
    assetFilter: 'all',
    assetOwnerFilter: 'all',
    assetSearch: '',
    assetSort: 'newest',
    maturityMonth: null,
    editingAssetTrade: null,
    amountsVisible: initialAmountsVisible,
    assetsVisible: initialAmountsVisible,
    featureType: null,
    featureId: null,
    featureChildId: null,
    featureTradeKind: null,
    filter: 'all',
    filters: {
      income: { person: 'all', preset: 'all', from: '', to: '', category: 'all', q: '' },
      expenses: { person: 'all', preset: 'all', from: '', to: '', category: 'all', q: '' }
    },
    filterDraft: null,
    summary: null,
    loading: true,
    loggedIn: false,
    busy: false,
    editingIncome: null,
    editingExpense: null,
    incomeMember: null,
    editingLoan: null,
    payingLoan: null,
    interestLoan: null,
    interestEntry: null,
    interestMode: 'pay',
    loanType: 'lend',
    loanTerm: 'open',
    loanFilter: 'all',
    reportMonth: monthKey(new Date().toISOString()),
    searchTimer: null,
    balanceVisible: initialAmountsVisible,
    pollTimer: null,
    refreshing: false,
    lastSync: 0,
    version: null,
    checking: false
  };


  function maskedMoney() {
    return '<span class="money-mask" aria-hidden="true">••••••</span>' +
      '<span class="sr-only">Đang ẩn</span>';
  }

  function balanceValueHtml(value, format) {
    if (!state.amountsVisible) return maskedMoney();
    return format === 'signed' ? signedMoney(value) : money(value);
  }
  function balanceEyeButton(modifier) {
    var cls = 'balance-eye' + (modifier ? ' ' + modifier : '');
    var label = state.amountsVisible ? 'Ẩn số dư' : 'Hiện số dư';
    return '<button class="' + cls + '" type="button" data-act="toggle-balance" ' +
      'aria-pressed="' + (state.amountsVisible ? 'true' : 'false') + '" ' +
      'aria-label="' + label + '" title="' + label + '">' +
      icon(state.amountsVisible ? 'eyeOff' : 'eye', modifier ? 16 : 18) + '</button>';
  }
  function paintBalanceDom() {
    $$('[data-balance-amount]').forEach(function (el) {
      var value = Number(el.getAttribute('data-value') || 0);
      var format = el.getAttribute('data-format') || 'plain';
      el.innerHTML = balanceValueHtml(value, format);
      el.classList.toggle('is-masked', !state.amountsVisible);
    });
    $$('[data-balance-warning]').forEach(function (el) {
      el.hidden = !state.amountsVisible;
    });
    $$('[data-act="toggle-balance"]').forEach(function (btn) {
      var label = state.amountsVisible ? 'Ẩn số dư' : 'Hiện số dư';
      btn.setAttribute('aria-pressed', state.amountsVisible ? 'true' : 'false');
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
      btn.innerHTML = icon(state.amountsVisible ? 'eyeOff' : 'eye',
        btn.classList.contains('balance-eye--stat') ? 16 : 18);
    });
  }
  function assetValueHtml(value, format) {
    if (!state.amountsVisible) return maskedMoney();
    return format === 'signed' ? signedMoney(value) : money(value);
  }
  function assetEyeButton(modifier) {
    var cls = 'balance-eye' + (modifier ? ' ' + modifier : '');
    var label = state.amountsVisible ? 'Ẩn giá trị tài sản' : 'Hiện giá trị tài sản';
    return '<button class="' + cls + '" type="button" data-act="toggle-assets" ' +
      'aria-pressed="' + (state.amountsVisible ? 'true' : 'false') + '" ' +
      'aria-label="' + label + '" title="' + label + '">' +
      icon(state.amountsVisible ? 'eyeOff' : 'eye', modifier ? 16 : 18) + '</button>';
  }
  function paintAssetDom() {
    $$('[data-asset-short]').forEach(function (el) {
      var shortValue = Number(el.getAttribute('data-asset-short') || 0);
      el.textContent = shortValue ? maskableShortMoney(shortValue) : '—';
    });
    $$('[data-asset-amount]').forEach(function (el) {
      var value = Number(el.getAttribute('data-value') || 0);
      var format = el.getAttribute('data-format') || 'plain';
      el.innerHTML = assetValueHtml(value, format);
      el.classList.toggle('is-masked', !state.amountsVisible);
    });
    $$('[data-act="toggle-assets"]').forEach(function (btn) {
      var label = state.amountsVisible ? 'Ẩn giá trị tài sản' : 'Hiện giá trị tài sản';
      btn.setAttribute('aria-pressed', state.amountsVisible ? 'true' : 'false');
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
      btn.innerHTML = icon(state.amountsVisible ? 'eyeOff' : 'eye', btn.classList.contains('asset-eye--stat') ? 16 : 18);
    });
  }

  function setAmountsVisible(visible) {
    state.amountsVisible = !!visible;
    state.assetsVisible = state.amountsVisible;
    state.balanceVisible = state.amountsVisible;
    try { localStorage.setItem('sochitieu.amountsVisible', state.amountsVisible ? '1' : '0'); } catch (err) { /* ignore */ }
    paintBalanceDom();
    paintAssetDom();
  }

  function toggleAmounts() { setAmountsVisible(!state.amountsVisible); }
  function setAssetsVisible(visible) { setAmountsVisible(visible); }
  function setBalanceVisible(visible) { setAmountsVisible(visible); }
  function toggleBalance() { setAmountsVisible(!state.amountsVisible); }

  function computeLocal() {
    var data = state.data;
    var purchased = data.expenses.filter(function (e) { return e.status === 'purchased'; });
    var spend = purchased.filter(isConsumptionExpense);
    var debt = purchased.filter(isDebtExpense);
    var totalIn = data.incomes.reduce(function (s, i) { return s + i.amount; }, 0);
    var deducted = purchased.filter(function (e) { return !(e.paymentMethod === 'credit' && !e.cardPaidAt); });
    var creditUnpaid = purchased.filter(function (e) { return e.paymentMethod === 'credit' && !e.cardPaidAt; }).reduce(function (s, e) { return s + e.amount; }, 0);
    var creditUnpaidCount = purchased.filter(function (e) { return e.paymentMethod === 'credit' && !e.cardPaidAt; }).length;
    var totalOut = deducted.reduce(function (s, e) { return s + e.amount; }, 0);
    var todayEnd = new Date(); todayEnd.setHours(23, 59, 59, 999);
    var byToday = function (value) { var d = toDate(value); return !!d && d <= todayEnd; };
    var totalInToday = data.incomes.reduce(function (s, i) { return byToday(i.date) ? s + i.amount : s; }, 0);
    var totalOutToday = deducted.reduce(function (s, e) {
      var deductDay = e.paymentMethod === 'credit' ? e.cardPaidAt : e.purchasedAt;
      return byToday(deductDay) ? s + e.amount : s;
    }, 0);
    var pending = data.expenses.filter(function (e) { return e.status === 'pending'; }).reduce(function (s, e) { return s + e.amount; }, 0);
    var approved = data.expenses.filter(function (e) { return e.status === 'approved'; }).reduce(function (s, e) { return s + e.amount; }, 0);
    var now = new Date();
    var sameMonth = function (value) {
      var d = toDate(value);
      return !!d && d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
    };
    var monthIncome = data.incomes.filter(function (i) { return sameMonth(i.date); });
    var monthExpenses = purchased.filter(function (e) { return sameMonth(e.purchasedAt); });
    var monthIn = monthIncome.filter(isRealIncome).reduce(function (s, i) { return s + i.amount; }, 0);
    var monthOtherIn = monthIncome.filter(isOtherIncome).reduce(function (s, i) { return s + i.amount; }, 0);
    var monthOut = monthExpenses.filter(function (e) {
      return isConsumptionExpense(e) && !isRefundedChildSpend(e);
    }).reduce(function (s, e) { return s + e.amount; }, 0);
    var monthDebt = monthExpenses.filter(isDebtExpense).reduce(function (s, e) { return s + e.amount; }, 0);
    var me = state.user;
    var urgentNeedAck = purchased.filter(function (e) {
      return e.urgent && !e.urgentAck && e.urgentBy && e.urgentBy !== me;
    }).length;
    var urgentDisputed = purchased.filter(function (e) {
      return e.urgent && e.urgentAck === 'no' && e.urgentBy === me;
    }).length;
    return {
      totalIn: totalIn, totalOut: totalOut, balance: totalInToday - totalOutToday,
      pending: pending, approved: approved,
      monthIn: monthIn, monthOtherIn: monthOtherIn, monthOut: monthOut, monthDebt: monthDebt,
      monthInCount: monthIncome.filter(isRealIncome).length,
      monthOutCount: monthExpenses.filter(function (e) { return isConsumptionExpense(e) && !isRefundedChildSpend(e); }).length,
      monthDebtCount: monthExpenses.filter(isDebtExpense).length,
      urgentNeedAck: urgentNeedAck, urgentDisputed: urgentDisputed,
      creditUnpaid: creditUnpaid, creditUnpaidCount: creditUnpaidCount
    };
  }

  function summaryOk() {
    return !!(state.summary && String(state.summary.v) === String(state.version));
  }

  // Số liệu tiêu đề lấy từ tổng hợp SQL phía server khi version khớp;
  // chưa có (hoặc lệch version) thì tự tính tại máy như trước.
  function compute() {
    var local = computeLocal();
    if (!summaryOk() || !state.summary.balance) return local;
    var b = state.summary.balance;
    return {
      totalIn: b.totalIn, totalOut: b.totalOut, balance: b.balance,
      pending: b.pending, approved: b.approved,
      monthIn: b.monthIn, monthOtherIn: b.monthOtherIn, monthOut: b.monthOut, monthDebt: b.monthDebt,
      monthInCount: b.monthInCount, monthOutCount: b.monthOutCount, monthDebtCount: b.monthDebtCount,
      urgentNeedAck: b.urgentNeedAck, urgentDisputed: b.urgentDisputed,
      creditUnpaid: b.creditUnpaid, creditUnpaidCount: b.creditUnpaidCount
    };
  }

  var ASSET_TYPES = {
    gold: { label: 'Vàng', icon: 'gold', color: 'var(--chart-3)' },
    realestate: { label: 'Bất động sản', icon: 'realestate', color: 'var(--chart-1)' },
    stock: { label: 'Chứng khoán', icon: 'stock', color: 'var(--chart-4)' },
    fund: { label: 'Chứng chỉ quỹ', icon: 'fund', color: 'var(--chart-2)' },
    saving: { label: 'Tiết kiệm', icon: 'saving', color: 'var(--chart-9)' },
    depositCert: { label: 'Chứng chỉ tiền gửi', icon: 'saving', color: 'var(--chart-8)' },
    crypto: { label: 'Crypto', icon: 'crypto', color: 'var(--chart-5)' },
    vehicle: { label: 'Xe / tài sản lớn', icon: 'vehicle', color: 'var(--chart-6)' },
    other: { label: 'Khác', icon: 'assets', color: 'var(--chart-7)' }
  };

  function assetTypeMeta(type) {
    return ASSET_TYPES[type] || ASSET_TYPES.other;
  }

  function findAsset(id) {
    return state.data.assets.filter(function (a) { return a.id === id; })[0];
  }

  function findAssetTrade(id) {
    return state.data.assetTrades.filter(function (t) { return t.id === id; })[0];
  }

  function findChild(id) {
    return state.data.children.filter(function (c) { return c.id === id; })[0];
  }

  function findCard(id) {
    return (state.data.creditCards || []).filter(function (c) { return c.id === id; })[0];
  }

  function cardLabel(card) {
    if (!card) return 'Thẻ tín dụng';
    return (card.bank || 'Thẻ') + (card.last4 ? ' ••••' + card.last4 : '');
  }

  function creditCardUnpaid(cardId) {
    if (summaryOk() && state.summary.cards && state.summary.cards[cardId] !== undefined) return state.summary.cards[cardId];
    return state.data.expenses.filter(function (e) {
      return e.status === 'purchased' && e.paymentMethod === 'credit' && e.cardId === cardId && !e.cardPaidAt;
    }).reduce(function (s, e) { return s + (Number(e.amount) || 0); }, 0);
  }

  function creditCardPaidTotal(cardId) {
    if (summaryOk() && state.summary.cardsPaid && state.summary.cardsPaid[cardId] !== undefined) return state.summary.cardsPaid[cardId];
    return state.data.expenses.filter(function (e) {
      return e.status === 'purchased' && e.paymentMethod === 'credit' && e.cardId === cardId && e.cardPaidAt;
    }).reduce(function (s, e) { return s + (Number(e.amount) || 0); }, 0);
  }

  function fmtQty(value) {
    var n = Number(value) || 0;
    return n.toLocaleString('vi-VN', { maximumFractionDigits: 4 });
  }

  function assetValue(asset) {
    return (Number(asset.quantity) || 0) * (Number(asset.price) || 0);
  }

  function assetUnrealized(asset) {
    return assetValue(asset) - (Number(asset.cost) || 0);
  }

  var TERM_OPTIONS = [0, 1, 3, 6, 9, 12, 18, 24, 36];

  function isTermAssetType(type) {
    return type === 'saving' || type === 'depositCert';
  }

  function termOptions(selected) {
    var val = Math.round(Number(selected) || 0);
    var values = TERM_OPTIONS.slice();
    if (values.indexOf(val) === -1) values.push(val);
    return values.map(function (m) {
      return '<option value="' + m + '"' + (m === val ? ' selected' : '') + '>' + (m > 0 ? m + ' tháng' : 'Không kỳ hạn') + '</option>';
    }).join('');
  }

  function termLabel(months) {
    var m = Math.round(Number(months) || 0);
    return m > 0 ? m + ' tháng' : 'Không kỳ hạn';
  }

  function termSegHtml(selected) {
    var val = Math.round(Number(selected) || 0);
    var values = TERM_OPTIONS.slice();
    if (values.indexOf(val) === -1) values.push(val);
    return '<div class="seg term-grid" data-seg-for="fAssetTerm" role="group" aria-label="Kỳ hạn">' +
      values.map(function (m) {
        return '<button type="button" class="seg-btn is-mini" data-set-select="fAssetTerm" data-value="' + m + '" aria-pressed="' + (m === val ? 'true' : 'false') + '">' +
          (m > 0 ? m + ' tháng' : 'Không kỳ hạn') + '</button>';
      }).join('') + '</div>';
  }

  function syncSegFor(id) {
    var sel = document.getElementById(id);
    if (!sel) return;
    var group = document.querySelector('[data-seg-for="' + id + '"]');
    if (!group) return;
    Array.prototype.forEach.call(group.querySelectorAll('[data-set-select]'), function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-value') === sel.value ? 'true' : 'false');
    });
  }

  function addMonthsDay(day, months) {
    var d = toDate(day);
    var m = Math.round(Number(months) || 0);
    if (!d || m <= 0) return '';
    var target = new Date(d.getFullYear(), d.getMonth() + m, 1);
    var last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
    target.setDate(Math.min(d.getDate(), last));
    return target.getFullYear() + '-' + pad2(target.getMonth() + 1) + '-' + pad2(target.getDate());
  }

  function assetMaturity(asset) {
    if (!asset || !isTermAssetType(asset.type)) return '';
    var months = Math.round(Number(asset.termMonths) || 0);
    if (months <= 0 || !asset.startDate) return '';
    return addMonthsDay(asset.startDate, months);
  }

  function daysFromToday(day) {
    var d = toDate(day);
    if (!d) return null;
    var now = new Date();
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((d.getTime() - today.getTime()) / 86400000);
  }

  function maturityText(day) {
    var n = daysFromToday(day);
    if (n === null) return '';
    if (n > 0) return 'còn ' + n + ' ngày';
    if (n === 0) return 'đáo hạn hôm nay';
    return 'đã đáo hạn ' + Math.abs(n) + ' ngày';
  }

  function assetExpectedInterest(asset) {
    if (!asset || !isTermAssetType(asset.type)) return 0;
    if (!(Number(asset.quantity) > 0)) return 0;
    var months = Math.round(Number(asset.termMonths) || 0);
    var rate = Number(asset.interestRate) || 0;
    if (months <= 0 || rate <= 0) return 0;
    var base = Number(asset.cost) > 0 ? Number(asset.cost) : assetValue(asset);
    if (base <= 0) return 0;
    var maturity = assetMaturity(asset);
    if (!maturity) return base * rate / 100 * months / 12;
    var start = toDate(asset.startDate);
    var end = toDate(maturity);
    if (!start || !end) return base * rate / 100 * months / 12;
    var termDays = Math.round((end.getTime() - start.getTime()) / 86400000);
    if (!(termDays > 0)) return base * rate / 100 * months / 12;
    return base * rate / 100 * termDays / 365;
  }

  function rateInputText(rate) {
    var n = Number(rate);
    if (!n) return '';
    return String(n).replace('.', ',');
  }

  function assetSignedText(value) {
    return state.amountsVisible ? (value >= 0 ? '+' + money(value) : '−' + money(value)) : maskedMoney();
  }

  function assetReserved(asset) {
    return state.data.assetTrades.filter(function (t) {
      return t.assetId === asset.id && t.kind === 'sell' && (t.status === 'pending' || t.status === 'approved');
    }).reduce(function (sum, t) { return sum + (Number(t.quantity) || 0); }, 0);
  }

  function assetNeedsIntegerQty(asset) {
    if (!asset) return false;
    if (asset.type === 'vehicle' || asset.type === 'depositCert') return true;
    if (asset.type === 'realestate' && asset.unit === 'căn') return true;
    return false;
  }

  function assetReservedSavings(asset, excludeTradeId) {
    var pending = state.data.assetTrades.filter(function (t) {
      return t.assetId === asset.id && (t.kind === 'withdraw' || t.kind === 'settle') &&
        t.id !== excludeTradeId && (t.status === 'pending' || t.status === 'approved');
    });
    if (pending.some(function (t) { return t.kind === 'settle'; })) return assetValue(asset);
    return pending.reduce(function (sum, t) { return sum + (Number(t.quantity) || 0); }, 0);
  }

  function assetMetrics() {
    var list = state.data.assets || [];
    var totalValue = 0, totalCost = 0, realized = 0;
    list.forEach(function (a) {
      totalValue += assetValue(a);
      totalCost += Number(a.cost) || 0;
      realized += Number(a.realized) || 0;
    });
    if (summaryOk() && state.summary.assets) {
      totalValue = state.summary.assets.totalValue;
      totalCost = state.summary.assets.totalCost;
      realized = state.summary.assets.realized;
    }
    var computed = compute();
    var cash = computed.balance;
    var loans = loanTotals();
    return {
      count: summaryOk() && state.summary.assets ? state.summary.assets.count : list.filter(function (a) { return a.quantity > 0; }).length,
      totalValue: totalValue,
      totalCost: totalCost,
      unrealized: totalValue - totalCost,
      realized: realized,
      cash: cash,
      creditUnpaid: computed.creditUnpaid || 0,
      receivable: loans.receivable || 0,
      payable: loans.payable || 0,
      netWorth: cash + totalValue + (loans.receivable || 0) - (loans.payable || 0) - (computed.creditUnpaid || 0)
    };
  }

  function childMetrics(childId) {
    var list = state.data.allowances.filter(function (a) { return a.childId === childId; });
    var today = new Date(); today.setHours(0, 0, 0, 0);
    var active = list.filter(function (a) {
      if (!a.expiresAt) return true;
      var d = toDate(a.expiresAt);
      return d && d.getTime() >= today.getTime();
    }).sort(function (a, b) {
      var aExp = a.expiresAt || '';
      var bExp = b.expiresAt || '';
      if (!aExp && bExp) return 1;
      if (aExp && !bExp) return -1;
      return String(aExp).localeCompare(String(bExp)) || String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
    });
    var expired = list.filter(function (a) {
      if (!a.expiresAt) return false;
      var d = toDate(a.expiresAt);
      return d && d.getTime() < today.getTime();
    });
    var total = active.reduce(function (s, a) { return s + (Number(a.amount) || 0); }, 0);
    var used = list.reduce(function (s, a) { return s + (Number(a.used) || 0); }, 0);
    var activeUsed = active.reduce(function (s, a) { return s + (Number(a.used) || 0); }, 0);
    var expiredUsed = expired.reduce(function (s, a) { return s + (Number(a.used) || 0); }, 0);
    var reserved = state.data.childRequests.filter(function (r) {
      return r.childId === childId && (r.status === 'pending' || r.status === 'approved');
    }).reduce(function (s, r) {
      return s + (r.allocations || []).reduce(function (sum, d) { return sum + (Number(d.amount) || 0); }, 0);
    }, 0);
    var contributed = state.data.contributions.filter(function (c) {
      return c.childId === childId && c.status === 'received';
    }).reduce(function (s, c) { return s + (Number(c.amount) || 0); }, 0);
    var merged = {
      total: total, used: used, activeUsed: activeUsed, expiredUsed: expiredUsed,
      reserved: reserved, available: Math.max(0, total - activeUsed - reserved),
      expired: expired.reduce(function (s, a) { return s + Math.max(0, (Number(a.amount) || 0) - (Number(a.used) || 0)); }, 0),
      contributed: contributed, active: active, expiredList: expired
    };
    var sc = summaryOk() && state.summary.children ? state.summary.children[childId] : null;
    if (sc) {
      merged.total = sc.total; merged.used = sc.used;
      merged.activeUsed = sc.activeUsed; merged.expiredUsed = sc.expiredUsed;
      merged.expired = sc.expired; merged.reserved = sc.reserved;
      merged.available = sc.available; merged.contributed = sc.contributed;
    }
    return merged;
  }

  function assetFlowCategory(kind) {
    return kind === 'buy' ? 'asset_buy' : 'asset_sell';
  }

  function todoList() {
    var me = state.user;
    return state.data.expenses.filter(function (e) {
      if (e.status === 'pending') return e.requester !== me && e.agreed[me] !== true;
      if (e.status === 'approved') return true;
      if (e.status === 'purchased' && e.urgent && !e.urgentAck && e.urgentBy && e.urgentBy !== me) return true;
      return false;
    }).sort(function (a, b) { return atTime(b.created) - atTime(a.created); });
  }
  var toastTimer = null;
  var toastHideTimer = null;
  function toast(message, isError) {
    var el = $('#toast');
    if (!el) return;
    clearTimeout(toastTimer);
    clearTimeout(toastHideTimer);
    el.innerHTML = icon(isError ? 'alert' : 'check', 16) + '<span>' + esc(message) + '</span>';
    el.classList.toggle('is-error', Boolean(isError));
    el.hidden = false;
    if (el.showPopover) {
      try { if (!el.matches(':popover-open')) el.showPopover(); } catch (e) {}
    }
    requestAnimationFrame(function () { el.classList.add('is-visible'); });
    toastTimer = setTimeout(function () {
      el.classList.remove('is-visible');
      toastHideTimer = setTimeout(function () {
        if (el.hidePopover) { try { el.hidePopover(); } catch (e) {} }
        el.hidden = true;
      }, 220);
    }, 3200);
  }

  function activeSheet() {
    var list = document.querySelectorAll('dialog.sheet[open]');
    return list.length ? list[list.length - 1] : null;
  }

  function showFormError(message) {
    var dlg = activeSheet();
    if (!dlg) return false;
    var body = dlg.querySelector('.sheet-body') || dlg;
    var box = body.querySelector('.form-error-banner');
    if (!box) {
      box = document.createElement('div');
      box.className = 'form-error-banner';
      box.setAttribute('role', 'alert');
      body.insertBefore(box, body.firstChild);
    }
    box.innerHTML = icon('alert', 18) + '<span>' + esc(message) + '</span>';
    box.hidden = false;
    try { box.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) {}
    return true;
  }

  function markFieldError(el, message) {
    if (!el) return;
    el.setAttribute('aria-invalid', 'true');
    var box = el.closest('.field') || el.closest('.amount-field');
    if (box) box.classList.add('is-error');
    var host = el.closest('.field') || (box ? box.parentElement : el.parentElement);
    if (!host) return;
    var err = null;
    var described = el.getAttribute('aria-describedby');
    if (described) {
      var cand = document.getElementById(described.split(/\s+/)[0]);
      if (cand && cand.classList.contains('field-error')) err = cand;
    }
    if (!err) err = host.querySelector('.field-error');
    if (!err) {
      err = document.createElement('span');
      err.className = 'field-error js-field-error';
      err.setAttribute('data-error-for', el.id || 'field');
      host.appendChild(err);
    }
    err.textContent = message;
    err.hidden = false;
  }

  function clearFieldError(el) {
    if (!el) return;
    el.removeAttribute('aria-invalid');
    var box = el.closest('.field') || el.closest('.amount-field');
    if (box) box.classList.remove('is-error');
    var host = el.closest('.field') || (box ? box.parentElement : null);
    if (!host) return;
    var err = host.querySelector('.field-error');
    if (err) { err.textContent = ''; err.hidden = true; }
  }

  function clearFormErrors(root) {
    var scope = root || document;
    scope.querySelectorAll('[aria-invalid="true"]').forEach(function (el) { el.removeAttribute('aria-invalid'); });
    scope.querySelectorAll('.field.is-error, .amount-field.is-error').forEach(function (el) { el.classList.remove('is-error'); });
    scope.querySelectorAll('.field-error').forEach(function (el) { el.textContent = ''; el.hidden = true; });
    scope.querySelectorAll('.form-error-banner').forEach(function (el) { el.remove(); });
  }

  function validateFields(checks) {
    checks = checks || [];
    var scope = checks.length && checks[0].el ? (checks[0].el.closest('dialog') || document) : document;
    clearFormErrors(scope);
    var first = null;
    checks.forEach(function (c) {
      if (c.ok) return;
      markFieldError(c.el, c.message);
      if (!first) first = c.el;
    });
    if (first) {
      var box = first.closest('.field') || first.closest('.amount-field') || first;
      try { box.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
      try { first.focus({ preventScroll: true }); } catch (e) { try { first.focus(); } catch (e2) {} }
      return false;
    }
    return true;
  }

  function fail(err) {
    console.error(err);
    var msg = (err && err.message) || 'Không lưu được. Kiểm tra kết nối mạng rồi thử lại.';
    if (!showFormError(msg)) toast(msg, true);
  }

  function navItems(mode) {
    if (state.restricted) {
      return [{ id: 'restricted', label: 'Chế độ xem', icon: 'lock' }];
    }
    if (state.childMode) {
      return [
        { id: 'child-home', label: 'Của con', icon: 'child' },
        { id: 'child-contribute', label: 'Đóng góp', icon: 'gift' }
      ];
    }
    var all = [
      { id: 'overview', label: 'Tổng quan', icon: 'overview' },
      { id: 'income', label: 'Thu nhập', icon: 'income' },
      { id: 'expenses', label: 'Chi tiêu', icon: 'expenses', badge: summaryOk() && state.summary.counts ? state.summary.counts.todo : todoList().length },
      { id: 'loans', label: 'Vay nợ', icon: 'loan', badge: loanDueCount() },
      { id: 'assets', label: 'Tài sản', icon: 'assets' },
      { id: 'children', label: 'Con', icon: 'child', badge: summaryOk() && state.summary.counts ? state.summary.counts.childPending : state.data.childRequests.filter(function (r) { return r.status === 'pending' || r.status === 'approved'; }).length },
      { id: 'report', label: 'Báo cáo', icon: 'report' }
    ];
    if (mode === 'tab') {
      return all.filter(function (item) { return ['overview', 'income', 'expenses', 'assets'].indexOf(item.id) !== -1; })
        .concat([{ id: 'more', label: 'Thêm', icon: 'moreTabs', more: true }]);
    }
    return all;
  }

  function navMarkup(mode) {
    var items = navItems(mode);
    return items.map(function (item) {
      var active = item.more
        ? ['loans', 'report', 'children'].indexOf(state.view) !== -1
        : state.view === item.id;
      if (mode === 'side') {
        return '<button class="side-link" type="button" data-act="nav" data-view="' + item.id + '"' +
          (active ? ' aria-current="page"' : '') + '>' +
          icon(item.icon, 19) + '<span>' + item.label + '</span>' +
          (item.badge ? '<span class="nav-badge">' + item.badge + '</span>' : '') +
          '</button>';
      }
      return '<button class="tab" type="button" ' +
        (item.more ? 'data-act="open-more"' : 'data-act="nav" data-view="' + item.id + '"') +
        (active ? ' aria-current="page"' : '') + '>' +
        icon(item.icon, 22) + '<span>' + item.label + '</span>' +
        (item.badge ? '<span class="nav-badge">' + item.badge + '</span>' : '') +
        '</button>';
    }).join('');
  }

  function renderNav() {
    var side = $('#sideNav');
    var tab = $('#tabbar');
    document.body.classList.toggle('is-child-mode', state.childMode);
    if (side) side.innerHTML = navMarkup('side');
    if (tab) tab.innerHTML = navMarkup('tab');
    var sideUser = $('#sideUser');
    if (sideUser) {
      sideUser.innerHTML = avatar(state.user) + '<span class="side-user-text">' +
        '<span class="side-user-name">' + esc(nameOf(state.user)) + '</span>' +
        '<span class="side-user-mail">' + esc(state.profile ? state.profile.email : '') + '</span></span>';
    }
    var topAvatar = $('#topAvatar');
    if (topAvatar) topAvatar.innerHTML = avatar(state.user);
  }

  function pageHead(title, sub, actions) {
    return '<div class="page-head"><div><h1 class="page-title" id="pageTitle" tabindex="-1">' + esc(title) + '</h1>' +
      (sub ? '<p class="page-sub">' + sub + '</p>' : '') + '</div>' +
      (actions ? '<div class="page-head-actions">' + actions + '</div>' : '') + '</div>';
  }

  function emptyState(opts) {
    return '<div class="empty"><div class="empty-art">' + icon(opts.icon || 'coin', 30) + '</div>' +
      '<p class="empty-title">' + esc(opts.title) + '</p>' +
      '<p class="empty-text">' + esc(opts.text) + '</p>' +
      (opts.actions ? '<div class="empty-actions">' + opts.actions + '</div>' : '') + '</div>';
  }

  function approverChip(e, id) {
    var ok = e.agreed[id] === true;
    var no = e.agreed[id] === false;
    var cls = ok ? 'is-ok' : (no ? 'is-no' : 'is-wait');
    var ic = ok ? 'check' : (no ? 'x' : 'clock');
    var padR = ic === 'check' ? 10.05 : 8.83;
    return '<span class="approver ' + cls + '" style="padding-right:' + padR + 'px">' + avatar(id, 'avatar--xs') + '<span class="approver-name">' + esc(nameOf(id)) + '</span>' + icon(ic, 13) + '</span>';
  }

  function urgentPill(e) {
    if (!e.urgent) return '';
    return '<span class="pill pill--urgent"' + pillPadStyle('bolt', 12) + '>' + icon('bolt', 12) + 'Chi gấp</span>';
  }

  function paymentPill(e) {
    if (!e || e.paymentMethod !== 'credit' || e.status !== 'purchased') return '';
    return '<span class="pill ' + (e.cardPaidAt ? 'pill--purchased' : 'pill--pending') + '"' + pillPadStyle('coin', 12) + '>' + icon('coin', 12) + esc(cardLabel(findCard(e.cardId))) + (e.cardPaidAt ? ' · Đã trả sao kê' : ' · Chờ sao kê') + '</span>';
  }

  function urgentStateText(e) {
    if (!e.urgent) return '';
    var acker = e.urgentBy ? otherOf(e.urgentBy) : null;
    var isBuyer = e.urgentBy === state.user;
    var who = acker ? nameOf(acker) : 'người còn lại';
    if (!e.urgentAck) return isBuyer ? 'Chờ ' + who + ' xác nhận' : 'Bạn cần xác nhận khoản gấp';
    if (e.urgentAck === 'ok') return isBuyer ? who + ' đã xác nhận' : 'Bạn đã xác nhận khoản gấp';
    return isBuyer ? who + ' phản đối' : 'Bạn đã phản đối khoản gấp';
  }

  function actionButtons(e) {
    var me = state.user;
    var out = [];
    var delBtn = (e.assetId || e.childId || e.childRequestId) ? '' : '<button class="btn-icon btn-icon--danger" type="button" data-act="delete-req" data-id="' + e.id + '" aria-label="Xoá yêu cầu ' + esc(e.title) + '">' + icon('trash', 20) + '</button>';
    var canPayOnly = e.status === 'purchased' && !e.assetId && !e.childId && !e.childRequestId;
    var canEdit = (e.requester === me || canPayOnly) && ['pending', 'approved', 'purchased'].indexOf(e.status) !== -1 && !e.loanId;
    var editBtn = canEdit ? '<button class="btn btn--ghost btn--sm" type="button" data-act="edit-expense" data-id="' + e.id + '" aria-label="Sửa yêu cầu ' + esc(e.title) + '">Sửa</button>' : '';
    var urgentBtn = '<button class="btn btn--urgent btn--sm" type="button" data-act="urgent" data-id="' + e.id + '" aria-label="Chi gấp ' + esc(e.title) + '">' + icon('bolt', 15) + 'Chi gấp</button>';

    if (e.loanId) {
      out.push('<span class="req-stamp">Khoản tự sinh từ sổ vay</span>');
      out.push('<button class="btn btn--ghost btn--sm" type="button" data-act="open-loan" data-id="' + e.loanId + '">Mở sổ vay</button>');
      return out.join('');
    }

    if (e.status === 'pending') {
      if (e.requester !== me && e.agreed[me] !== true) {
        out.push('<button class="btn btn--accept" type="button" data-act="approve" data-id="' + e.id + '">Đồng ý</button>');
        out.push('<button class="btn btn--reject" type="button" data-act="reject" data-id="' + e.id + '">Từ chối</button>');
        out.push(urgentBtn);
      } else if (e.requester === me) {
        var waitingId = otherOf(me);
        var waitingName = waitingId ? nameOf(waitingId) : 'người còn lại';
        var joined = state.members.length >= 2;
        out.push('<span class="req-stamp">Bạn đã đồng ý · ' + (joined ? 'chờ ' + esc(waitingName) : 'chờ ' + esc(waitingName) + ' tham gia') + '</span>');
        out.push(urgentBtn);
        out.push(editBtn);
        out.push('<button class="btn btn--danger btn--sm" type="button" data-act="cancel" data-id="' + e.id + '">Huỷ</button>');
      }
    } else if (e.status === 'approved') {
      out.push('<button class="btn btn--buy" type="button" data-act="ask-buy" data-id="' + e.id + '">Đã mua</button>');
      if (canEdit) out.push(editBtn);
      out.push('<button class="btn btn--danger btn--sm" type="button" data-act="cancel" data-id="' + e.id + '">Huỷ</button>');
    } else if (e.status === 'purchased') {
      if (e.urgent) {
        if (e.urgentBy !== me) {
          if (!e.urgentAck) {
            out.push('<button class="btn btn--accept" type="button" data-act="urgent-ack-yes" data-id="' + e.id + '">Xác nhận</button>');
            out.push('<button class="btn btn--reject" type="button" data-act="urgent-ack-no" data-id="' + e.id + '">Có vấn đề</button>');
          } else if (e.urgentAck === 'ok') {
            out.push('<button class="btn btn--ghost btn--sm" type="button" data-act="urgent-ack-no" data-id="' + e.id + '">Phản đối</button>');
          } else {
            out.push('<button class="btn btn--ghost btn--sm" type="button" data-act="urgent-ack-yes" data-id="' + e.id + '">Xác nhận lại</button>');
          }
        }
      } else {
        out.push('<span class="req-stamp">Đã mua ' + fmtDate(e.purchasedAt) + '</span>');
      }
      if (canEdit) out.push(editBtn);
      out.push(delBtn);
    } else if (e.status === 'rejected') {
      out.push('<span class="req-stamp">' + esc(nameOf(e.rejectedBy)) + ' từ chối · ' + relTime(e.rejectedAt) + '</span>');
      out.push(delBtn);
    } else {
      out.push('<span class="req-stamp">' + esc(nameOf(e.cancelledBy || e.requester)) + ' đã huỷ · ' + relTime(e.cancelledAt || e.created) + '</span>');
      out.push(delBtn);
    }
    return out.join('');
  }

  function requestCard(e) {
    var closed = e.status === 'rejected' || e.status === 'cancelled';
    var meta = categoryMeta(e.category || 'other', 'expenses');
    var html = '<article class="req-card' + (closed ? ' is-closed' : '') + (e.urgent ? ' is-urgent' : '') + '" data-open="' + e.id + '">';
    html += '<div class="req-head"><div class="req-title-wrap">' +
      '<button class="req-title req-open" type="button" data-act="open-request" data-id="' + e.id + '">' + esc(e.title) + '</button>' +
      pill(e.status) + urgentPill(e) + paymentPill(e) + (isRefundedChildSpend(e) ? statusChip('Đã hoàn tiền', 'ok') : '') + '</div>' +
      '<span class="req-amount">' + money(e.amount) + '</span></div>';
    html += '<p class="req-reason od-clamp-2">' + esc(e.reason) + '</p>';
    html += '<div class="req-meta"><span>' + esc(nameOf(e.requester)) + ' gửi · ' + relTime(e.created) + '</span>' +
      '<span class="req-cat"><span class="cat-dot" style="background:' + meta.color + '" aria-hidden="true"></span>' + esc(meta.label) + '</span></div>';

    if (e.status === 'pending') {
      var ids = memberIds();
      var waiting = ids.filter(function (id) { return e.agreed[id] !== true; });
      var agreedNames = ids.filter(function (id) { return e.agreed[id] === true; }).map(nameOf);
      var note = waiting.length && agreedNames.length
        ? '<span class="approver-note">' + esc(agreedNames.join(' và ')) + ' đã đồng ý · chờ ' + esc(nameOf(waiting[0])) + ' duyệt</span>'
        : '';
      html += '<div class="req-approvers">' + ids.map(function (id) { return approverChip(e, id); }).join('') + note + '</div>';
    } else if (e.status === 'approved') {
      html += '<p class="req-note">Cả hai đã đồng ý · chờ mua</p>';
    } else if (e.status === 'purchased' && e.urgent) {
      html += '<p class="req-note is-urgent">' + icon('bolt', 14) + esc(urgentStateText(e)) +
        (e.urgentAckNote ? ' · ' + esc(e.urgentAckNote) : '') + '</p>';
    }
    if (e.status === 'rejected' && e.rejectNote) {
      html += '<p class="req-note is-bad">' + icon('x', 14) + 'Lý do: ' + esc(e.rejectNote) + '</p>';
    }
    if (e.status === 'cancelled' && e.cancelReason) {
      html += '<p class="req-note">' + icon('slash', 14) + 'Lý do huỷ: ' + esc(e.cancelReason) + '</p>';
    }
    html += '<div class="req-actions">' + actionButtons(e) + '</div>';
    html += '</article>';
    return html;
  }

  function activityItems() {
    var items = [];
    state.data.incomes.forEach(function (i) {
      items.push({ at: i.date, tone: 'income', text: '<b>' + esc(nameOf(i.member)) + '</b> đã thêm thu nhập', amount: i.amount });
    });
    var recentExp = summaryOk() && state.summary.recentExpenses ? state.summary.recentExpenses : state.data.expenses;
    recentExp.forEach(function (e) {
      items.push({ at: e.created, tone: '', text: '<b>' + esc(nameOf(e.requester)) + '</b> gửi yêu cầu “' + esc(e.title) + '”', amount: e.amount });
      if (e.status === 'purchased' && e.urgent) {
        items.push({
          at: e.urgentAt || e.purchasedAt, tone: 'expense',
          text: '<b>' + esc(nameOf(e.urgentBy)) + '</b> đã chi gấp “' + esc(e.title) + '”',
          amount: e.amount
        });
        if (e.urgentAck) {
          items.push({
            at: e.urgentAckAt, tone: '',
            text: '<b>' + esc(nameOf(otherOf(e.urgentBy))) + '</b> ' +
              (e.urgentAck === 'ok' ? 'đã xác nhận' : 'phản đối') + ' khoản chi gấp “' + esc(e.title) + '”' +
              (e.urgentAckNote ? ': ' + esc(e.urgentAckNote) : ''),
            amount: null
          });
        }
      } else if (e.loanId) {
        if (e.status === 'purchased') {
          items.push({ at: e.purchasedAt, tone: 'expense', text: 'Đã ghi nhận khoản vay “' + esc(e.title) + '”', amount: e.amount });
        }
      } else {
        if (e.status === 'approved' || e.status === 'purchased') {
          items.push({ at: e.approvedAt || e.purchasedAt, tone: '', text: 'Hai người đã duyệt “' + esc(e.title) + '”', amount: null });
        }
        if (e.status === 'purchased') {
          items.push({ at: e.purchasedAt, tone: 'expense', text: 'Đã ghi nhận chi tiêu “' + esc(e.title) + '”', amount: e.amount });
        }
      }
      if (e.status === 'rejected') {
        items.push({
          at: e.rejectedAt, tone: '',
          text: '<b>' + esc(nameOf(e.rejectedBy)) + '</b> từ chối “' + esc(e.title) + '”' +
            (e.rejectNote ? ': ' + esc(e.rejectNote) : ''),
          amount: e.amount
        });
      }
      if (e.status === 'cancelled') {
        items.push({
          at: e.cancelledAt, tone: '',
          text: '<b>' + esc(nameOf(e.cancelledBy || e.requester)) + '</b> đã huỷ “' + esc(e.title) + '”' +
            (e.cancelReason ? ': ' + esc(e.cancelReason) : ''),
          amount: null
        });
      }
    });
    return items.sort(function (a, b) { return atTime(b.at) - atTime(a.at); }).slice(0, 6);
  }

  function activityHtml() {
    return '<div class="activity">' + activityItems().map(function (item) {
      var tone = item.tone ? ' is-' + item.tone : '';
      var amount = '';
      if (item.amount != null) {
        var sign = item.tone === 'income' ? '+' : (item.tone === 'expense' ? '−' : '');
        amount = '<span class="activity-amount' + tone + '">' + sign + money(item.amount) + '</span>';
      }
      return '<div class="activity-item"><span class="activity-dot' + tone + '" aria-hidden="true"></span>' +
        '<div class="activity-text"><span class="activity-line">' + item.text + '</span>' +
        '<span class="activity-time">' + relTime(item.at) + '</span></div>' + amount + '</div>';
    }).join('') + '</div>';
  }

  function monthIncomeBy(member) {
    if (summaryOk() && state.summary.month === currentMonthKey() && state.summary.perPerson && state.summary.perPerson[member]) {
      return state.summary.perPerson[member].income;
    }
    var now = new Date();
    return state.data.incomes.filter(function (i) {
      var d = toDate(i.date);
      return i.member === member && isRealIncome(i) &&
        d && d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
    }).reduce(function (s, i) { return s + i.amount; }, 0);
  }

  function inThisMonth(value) {
    var d = toDate(value), now = new Date();
    return !!d && d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  }

  function chartData() {
    var totals = {};
    if (summaryOk() && state.summary.report && state.summary.month === currentMonthKey()) {
      totals = Object.assign({}, state.summary.report.spendBy || {});
    } else {
    state.data.expenses.forEach(function (e) {
      if (e.status !== 'purchased' || !e.purchasedAt || !inThisMonth(e.purchasedAt)) return;
      if (!isConsumptionExpense(e) || isRefundedChildSpend(e)) return;
      var id = e.category || 'other';
      totals[id] = (totals[id] || 0) + e.amount;
    });
    }
    var rows = Object.keys(totals).map(function (id) {
      var meta = categoryMeta(id);
      return { id: id, label: meta.label, color: meta.color, value: totals[id] };
    }).sort(function (a, b) { return b.value - a.value; });
    if (!rows.length) return null;

    if (rows.length > 5) {
      var head = rows.slice(0, 4);
      var restSum = rows.slice(4).reduce(function (s, r) { return s + r.value; }, 0);
      var existing = null;
      head.forEach(function (r) { if (r.id === 'other') existing = r; });
      if (existing) existing.value += restSum;
      else head.push({ id: 'other', label: 'Khác', color: categoryMeta('other').color, value: restSum });
      rows = head.sort(function (a, b) { return b.value - a.value; });
    }

    return { rows: rows, total: rows.reduce(function (s, r) { return s + r.value; }, 0) };
  }

  function chartHtml() {
    var data = chartData();
    if (!data) return '';

    var parts = [];
    var segments = '';
    data.rows.forEach(function (row) {
      var pct = Math.round(row.value / data.total * 100);
      parts.push(row.label + ' ' + pct + '%');
      segments += '<span class="chart-seg" style="flex-grow:' + row.value + ';background:' + row.color + '" aria-hidden="true"></span>';
    });

    var legend = data.rows.map(function (row) {
      return '<li class="chart-item">' +
        '<span class="chart-key" style="background:' + row.color + '" aria-hidden="true"></span>' +
        '<span class="chart-name">' + esc(row.label) + '</span>' +
        '<span class="chart-amount">' + money(row.value) + '</span>' +
        '<span class="chart-pct">' + Math.round(row.value / data.total * 100) + '%</span></li>';
    }).join('');

    var c = compute();
    var income = '';
    if (c.monthIn > 0) {
      var used = Math.round(c.monthOut / c.monthIn * 100);
      var over = used > 100;
      income = '<div class="chart-income' + (over ? ' is-over' : '') + '">' +
        '<span class="chart-income-label">' + (over ? 'Chi vượt thu nhập' : 'So với thu nhập') + '</span>' +
        '<span class="chart-income-value">' + used + '%</span></div>';
    }

    var month = monthLabel(monthKey(new Date().toISOString()));
    return '<div class="section chart-section"><div class="section-head"><h2 class="section-title">Chi tiêu theo nhóm</h2>' +
      '<span class="chart-period">' + esc(month) + '</span></div>' +
      '<div class="card chart-card">' +
      '<div class="chart-summary"><div class="chart-total-block"><span class="chart-total-label">Tổng chi tháng này</span>' +
      '<span class="chart-total">' + money(data.total) + '</span></div>' + income + '</div>' +
      '<div class="chart-stack" role="img" aria-label="Chi tiêu tháng này theo nhóm: ' + esc(parts.join(', ')) + '">' + segments + '</div>' +
      '<ul class="chart-legend">' + legend + '</ul></div></div>';
  }

  var urgentCache = { v: null, rows: [], loading: false };

  function ensureUrgentQuery() {
    if (urgentCache.loading) return;
    if (String(urgentCache.v) === String(state.version)) return;
    urgentCache.loading = true;
    var version = state.version;
    var rows = [];
    var cursor = null;
    function next() {
      return api.queryList('expenses', { statusTab: 'urgent' }, cursor).then(function (res) {
        if (!res || res.ok !== true || String(res.v) !== String(version)) return;
        rows = rows.concat(res.rows || []);
        if (res.nextCursor && rows.length < res.total) {
          cursor = res.nextCursor;
          return next();
        }
        urgentCache.rows = rows;
        urgentCache.v = version;
        mergeFetchedRows('expenses', rows);
        render();
      });
    }
    next().catch(function () { /* giữ bản dự phòng trong state.data */ }).finally(function () { urgentCache.loading = false; });
  }

  function urgentBannerHtml() {
    var me = state.user;
    var urgentValid = String(urgentCache.v) === String(state.version);
    if (!urgentValid) ensureUrgentQuery();
    var urgentSource = urgentValid ? urgentCache.rows : state.data.expenses;
    var need = urgentSource.filter(function (e) {
      return e.status === 'purchased' && e.urgent && !e.urgentAck && e.urgentBy && e.urgentBy !== me;
    });
    var disputed = urgentSource.filter(function (e) {
      return e.status === 'purchased' && e.urgent && e.urgentAck === 'no' && e.urgentBy === me;
    });
    var out = '';
    if (need.length) {
      var first = need[0];
      out += '<div class="banner banner--urgent"><span class="banner-icon">' + icon('bolt', 16) + '</span>' +
        '<div class="banner-copy"><p class="banner-title">' + esc(nameOf(first.urgentBy)) + ' vừa chi gấp ' + money(first.amount) + '</p>' +
        '<p class="banner-text">' + esc(first.title) +
        (need.length > 1 ? ' · và ' + (need.length - 1) + ' khoản khác' : '') +
        ' · chờ bạn xác nhận.</p></div>' +
        '<button class="btn btn--secondary btn--sm" type="button" data-act="view-urgent">Xem</button></div>';
    }
    if (disputed.length) {
      var second = disputed[0];
      out += '<div class="banner banner--danger"><span class="banner-icon">' + icon('alert', 16) + '</span>' +
        '<div class="banner-copy"><p class="banner-title">' + esc(nameOf(otherOf(second.urgentBy))) + ' phản đối khoản chi gấp</p>' +
        '<p class="banner-text">' + esc(second.title) + ' · ' + money(second.amount) +
        (second.urgentAckNote ? ' · ' + esc(second.urgentAckNote) : '') +
        (disputed.length > 1 ? ' · và ' + (disputed.length - 1) + ' khoản khác' : '') + '</p></div>' +
        '<button class="btn btn--secondary btn--sm" type="button" data-act="view-urgent">Xem</button></div>';
    }
    return out;
  }

  function loanOverviewCard() {
    var totals = loanTotals();
    if (!totals.count) return '';
    var due = totals.overdue ? totals.overdue + ' quá hạn' : (totals.soon ? totals.soon + ' sắp đến hạn' : '');
    return '<div class="section"><div class="section-head"><div class="section-title-row">' +
      '<h2 class="section-title">Vay &amp; nợ</h2>' +
      (due ? '<span class="pill pill--urgent"' + pillPadStyle('clock', 12) + '>' + icon('clock', 12) + due + '</span>' : '') +
      '</div><button class="section-link" type="button" data-act="nav" data-view="loans">Mở sổ vay</button></div>' +
      '<div class="card card-pad loan-summary-card">' +
      '<div class="loan-summary-row"><span>Cho vay còn thu</span><b>' + money(totals.receivable) + '</b></div>' +
      '<div class="loan-summary-row"><span>Đi vay còn trả</span><b>' + money(totals.payable) + '</b></div>' +
      '</div></div>';
  }

  function budgetOverviewCard() {
    var budgets = state.data.budgets.filter(function (b) { return b.amount > 0; });
    if (!budgets.length) return '';
    var spent = budgetSpent(currentMonthKey());
    var rows = budgets.map(function (b) {
      var used = spent[b.category] || 0;
      return { category: b.category, limit: b.amount, used: used, ratio: b.amount ? used / b.amount : 0 };
    }).sort(function (a, b) { return b.ratio - a.ratio; }).slice(0, 3);
    var html = '<div class="section"><div class="section-head"><h2 class="section-title">Ngân sách tháng này</h2>' +
      '<button class="section-link" type="button" data-act="nav" data-view="report">Xem báo cáo</button></div>' +
      '<div class="card card-pad budget-mini">';
    rows.forEach(function (r) {
      var meta = categoryMeta(r.category, 'expenses');
      var pct = Math.round(r.ratio * 100);
      var cls = pct >= 100 ? ' is-over' : (pct >= 80 ? ' is-warn' : '');
      html += '<div class="budget-mini-row"><div class="budget-mini-head"><span class="budget-mini-name">' +
        '<span class="cat-dot" style="background:' + meta.color + '"></span>' + esc(meta.label) + '</span>' +
        '<span class="budget-mini-value' + cls + '">' + money(r.used) + ' / ' + money(r.limit) + '</span></div>' +
        '<div class="budget-bar"><span class="budget-fill' + cls + '" style="width:' + Math.min(100, pct) + '%"></span></div></div>';
    });
    html += '</div></div>';
    return html;
  }

  function renderOverview() {
    var c = compute();
    var isNeg = c.balance < 0;
    var emptyAll = state.data.incomes.length === 0 && state.data.expenses.length === 0;
    var dateLine = new Date().toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
    var html = pageHead('Tổng quan', esc(dateLine));

    if (emptyAll) {
      html += emptyState({
        icon: 'coin',
        title: 'Sổ còn trống',
        text: 'Bắt đầu bằng khoản thu nhập đầu tiên, rồi tạo yêu cầu chi để cả hai cùng duyệt.',
        actions: '<button class="btn btn--primary" type="button" data-act="open-income">' + icon('plus', 18) + 'Thêm thu nhập</button>' +
          '<button class="btn btn--secondary" type="button" data-act="open-expense">Tạo yêu cầu chi</button>'
      });
      return html;
    }

    if (state.members.length < 2) {
      html += '<div class="banner"><span class="banner-icon">' + icon('user', 17) + '</span><div>' +
        '<p class="banner-title">Mời người còn lại đăng nhập</p>' +
        '<p class="banner-text">Khi cả hai cùng vào sổ, yêu cầu chi mới có người duyệt và số dư mới được kiểm soát chung.</p>' +
        '</div></div>';
    }

    html += urgentBannerHtml();

    html += '<div class="stat-row" style="margin-top:16px">';
    html += '<section class="balance-card' + (isNeg ? ' is-negative' : '') + '" aria-labelledby="balLabel">' +
      '<div class="balance-head"><span class="balance-label" id="balLabel">Số dư hiện tại</span>' +
      '<div class="balance-tools">' +
      (isNeg ? '<span class="pill pill--loan">' + icon('alert', 13) + 'Chi vượt thu</span>' : '') +
      balanceEyeButton() +
      '</div></div>' +
      '<span class="balance-amount' + (state.amountsVisible ? '' : ' is-masked') + '" data-balance-amount data-value="' + c.balance + '" data-format="signed">' +
      balanceValueHtml(c.balance, 'signed') + '</span>' +
      (isNeg ? '<p class="balance-warn" data-balance-warning' + (state.amountsVisible ? '' : ' hidden') + '>' +
        icon('alert', 15) + 'Chi vượt thu <span data-balance-amount data-value="' + c.balance + '" data-format="plain">' +
        balanceValueHtml(c.balance, 'plain') + '</span></p>' : '') +
      ((c.pending + c.approved + (c.creditUnpaid || 0))
        ? ((c.pending + c.approved)
          ? '<div class="balance-split">' +
            '<div><span class="split-label">Chờ duyệt</span><span class="split-value">' + money(c.pending) + '</span></div>' +
            '<div><span class="split-label">Đã duyệt, chưa mua</span><span class="split-value">' + money(c.approved) + '</span></div>' +
            '</div>'
          : '') +
          '<p class="balance-foot">Tổng chưa trừ vào số dư: ' + money(c.pending + c.approved + (c.creditUnpaid || 0)) +
          (c.creditUnpaid ? '<br>Trong đó chờ trả sao kê thẻ: ' + money(c.creditUnpaid) + ' (' + (c.creditUnpaidCount || 0) + ' khoản)' : '') + '</p>'
        : '<p class="balance-foot">Không có khoản nào đang chờ duyệt.</p>') +
      '</section>';

    html += '<article class="stat-card"><span class="stat-label">Thu tháng này</span>' +
      '<span class="stat-value is-income">' + money(c.monthIn) + '</span>' +
      '<span class="stat-sub">' + c.monthInCount + ' khoản' +
      (c.monthOtherIn ? ' · vào khác ' + money(c.monthOtherIn) : '') + '</span></article>';
    html += '<article class="stat-card"><span class="stat-label">Chi tháng này</span>' +
      '<span class="stat-value is-expense">' + money(c.monthOut) + '</span>' +
      '<span class="stat-sub">' + c.monthOutCount + ' khoản đã mua' +
      (c.monthDebt ? ' · nợ ' + money(c.monthDebt) : '') + '</span></article>';
    html += '</div>';

    html += assetOverviewCard();
    html += loanOverviewCard();
    html += budgetOverviewCard();

    var todoValid = String(todoCache.v) === String(state.version);
    if (!todoValid) ensureTodoQuery();
    var todo = todoValid ? todoCache.rows : [];

    html += '<div class="overview-grid">';
    html += '<div class="overview-col">';
    html += '<div class="section todo-section"><div class="section-head"><div class="section-title-row"><h2 class="section-title">Cần xử lý</h2>' +
      (todo.length ? '<span class="count-pill">' + todo.length + '</span>' : '') + '</div>' +
      '<button class="section-link" type="button" data-act="nav" data-view="expenses">Xem tất cả</button></div>';

    if (!todoValid) {
      html += '<div class="card card-pad"><p class="section-empty">Đang tải mục cần xử lý…</p></div>';
    } else if (todo.length) {
      html += '<div class="req-list">' + todo.map(requestCard).join('') + '</div>';
    } else {
      html += '<div class="card card-pad" style="display:flex;gap:12px;align-items:center;padding:16px">' +
        '<span class="quiet-check">' + icon('check', 16) + '</span>' +
        '<div><p class="card-title">Không có gì chờ bạn</p><p class="card-sub">Yêu cầu cần duyệt sẽ xuất hiện ở đây.</p></div></div>';
    }
    html += '</div>';
    html += chartHtml();
    html += '</div>';

    html += '<div class="overview-col">';
    html += '<div class="section"><div class="section-head"><h2 class="section-title">Hoạt động gần đây</h2></div>' +
      '<div class="card card-pad">' + activityHtml() + '</div></div>';

    html += '<div class="section desk-only"><div class="section-head"><h2 class="section-title">Thu nhập tháng này</h2></div>' +
      '<div class="card card-pad">' + state.members.map(function (m) {
        return '<div class="person-row">' + avatar(m.id, 'avatar--sm') +
          '<div class="person-text"><p class="person-name">' + esc(m.name || 'Thành viên') + '</p><p class="person-role">' + esc(m.role || 'Thành viên') + '</p></div>' +
          '<span class="person-amount">' + money(monthIncomeBy(m.id)) + '</span></div>';
      }).join('') + '</div></div>';
    html += '</div>';
    html += '</div>';

    return html;
  }

  var FILTER_PRESETS = [
    { id: 'all', label: 'Tất cả' },
    { id: 'thisMonth', label: 'Tháng này' },
    { id: 'lastMonth', label: 'Tháng trước' },
    { id: 'last3', label: '3 tháng gần đây' }
  ];

  function presetRange(preset) {
    var now = new Date();
    var y = now.getFullYear();
    var m = now.getMonth();
    if (preset === 'thisMonth') return { from: dateInputValue(new Date(y, m, 1)), to: dateInputValue(now) };
    if (preset === 'lastMonth') return { from: dateInputValue(new Date(y, m - 1, 1)), to: dateInputValue(new Date(y, m, 0)) };
    if (preset === 'last3') return { from: dateInputValue(new Date(y, m - 2, 1)), to: dateInputValue(now) };
    return { from: '', to: '' };
  }

  function inDateRange(value, filter) {
    var d = toDate(value);
    if (!d) return false;
    var t = d.getTime();
    if (filter.from) {
      var start = new Date(filter.from + 'T00:00:00').getTime();
      if (!isNaN(start) && t < start) return false;
    }
    if (filter.to) {
      var end = new Date(filter.to + 'T23:59:59.999').getTime();
      if (!isNaN(end) && t > end) return false;
    }
    return true;
  }

  function passesFilter(item, filter, dateField, personField, kind) {
    if (filter.person !== 'all' && item[personField] !== filter.person) return false;
    if (filter.category && filter.category !== 'all') {
      var cat = item.category || (kind === 'income' ? 'other_income' : 'other');
      if (cat !== filter.category) return false;
    }
    if (filter.q) {
      var hay = [
        item.title, item.reason, item.note, item.rejectNote, item.cancelReason,
        item.urgentAckNote, nameOf(item[personField]),
        categoryLabel(item.category || (kind === 'income' ? 'other_income' : 'other'), kind)
      ].join(' ');
      if (normText(hay).indexOf(normText(filter.q)) === -1) return false;
    }
    return inDateRange(item[dateField], filter);
  }

  function filterPersonName(id) { return id === 'all' ? 'Tất cả' : nameOf(id); }

  function shortDate(value) {
    if (!value) return '';
    var parts = value.split('-');
    return parts.length === 3 ? parts[2] + '/' + parts[1] : value;
  }

  function filterTimeLabel(filter) {
    for (var i = 0; i < FILTER_PRESETS.length; i++) {
      var preset = FILTER_PRESETS[i];
      if (preset.id === 'all' || filter.preset !== preset.id) continue;
      var range = presetRange(preset.id);
      if (range.from === filter.from && range.to === filter.to) return preset.label;
    }
    if (filter.from && filter.to) return shortDate(filter.from) + ' – ' + shortDate(filter.to);
    if (filter.from) return 'Từ ' + shortDate(filter.from);
    if (filter.to) return 'Đến ' + shortDate(filter.to);
    return 'Tất cả thời gian';
  }

  function filterActive(filter) {
    return filter.person !== 'all' || filter.preset !== 'all' || !!filter.from || !!filter.to ||
      filter.category !== 'all' || !!filter.q;
  }

  function filterLabel(kind) { return kind === 'income' ? 'Người kiếm' : 'Người gửi'; }

  function filterCategoryLabel(kind, id) {
    return id === 'all' ? 'Tất cả' : categoryLabel(id, kind);
  }

  function searchBar(kind) {
    var q = state.filters[kind].q || '';
    return '<div class="search-field">' +
      '<span class="search-icon" aria-hidden="true">' + icon('search', 18) + '</span>' +
      '<input class="input search-input" id="searchInput" type="search" value="' + esc(q) + '" ' +
      'placeholder="' + (kind === 'income' ? 'Tìm khoản thu, ghi chú…' : 'Tìm món, lý do, người gửi…') + '" ' +
      'autocomplete="off" aria-label="Tìm kiếm">' +
      (q ? '<button class="search-clear" type="button" data-act="clear-search" aria-label="Xoá tìm kiếm">' + icon('x', 15) + '</button>' : '') +
      '</div>';
  }

  function renderFilterPersons() {
    var wrap = $('#filterPersons');
    if (!wrap) return;
    wrap.innerHTML = '<button class="seg-btn is-mini" type="button" data-act="filter-person" data-person="all">Tất cả</button>' +
      state.members.map(function (m) {
        return '<button class="seg-btn is-mini" type="button" data-act="filter-person" data-person="' + esc(m.id) + '">' + esc(m.name || 'Thành viên') + '</button>';
      }).join('');
  }

  function filterBar(kind) {
    var filter = state.filters[kind];
    var active = filterActive(filter);
    var person = filterPersonName(filter.person);
    var time = filterTimeLabel(filter);
    var cat = filterCategoryLabel(kind, filter.category);
    return '<div class="filter-bar' + (kind === 'expenses' ? ' filter-bar--expenses' : '') + '" role="group" aria-label="Bộ lọc">' +
      '<button class="filter-trigger' + (filter.person !== 'all' ? ' is-active' : '') + '" type="button" data-act="open-filter" aria-haspopup="dialog" aria-label="' + filterLabel(kind) + ': ' + esc(person) + '">' +
        '<span class="filter-trigger-label">' + filterLabel(kind) + '</span>' +
        '<span class="filter-trigger-value" title="' + esc(person) + '">' + esc(person) + '</span></button>' +
      '<button class="filter-trigger' + (filter.preset !== 'all' || filter.from || filter.to ? ' is-active' : '') + '" type="button" data-act="open-filter" aria-haspopup="dialog" aria-label="Thời gian: ' + esc(time) + '">' +
        '<span class="filter-trigger-label">Thời gian</span>' +
        '<span class="filter-trigger-value" title="' + esc(time) + '">' + esc(time) + '</span></button>' +
      '<button class="filter-trigger' + (filter.category !== 'all' ? ' is-active' : '') + '" type="button" data-act="open-filter" aria-haspopup="dialog" aria-label="Nhóm: ' + esc(cat) + '">' +
        '<span class="filter-trigger-label">Nhóm</span>' +
        '<span class="filter-trigger-value" title="' + esc(cat) + '">' + esc(cat) + '</span></button>' +
      (active ? '<button class="filter-clear" type="button" data-act="clear-filter" aria-label="Xoá bộ lọc">Xoá</button>' : '') +
      '</div>';
  }

  function clearFilter(kind, includeStatus) {
    if (kind !== 'income' && kind !== 'expenses') return;
    state.filters[kind] = { person: 'all', preset: 'all', from: '', to: '', category: 'all', q: '' };
    if (kind === 'expenses' && includeStatus) state.filter = 'all';
    keepScrollThroughRender();
    render();
  }

  function syncFilterSheet() {
    var draft = state.filterDraft;
    if (!draft) return;
    if (!draft.from && !draft.to) draft.preset = 'all';
    else if (draft.preset !== 'custom') {
      var draftRange = presetRange(draft.preset);
      if (draftRange.from !== draft.from || draftRange.to !== draft.to) draft.preset = 'custom';
    }
    var isIncome = draft.target === 'income';
    var title = $('#filterTitle');
    if (title) title.textContent = isIncome ? 'Lọc thu nhập' : 'Lọc chi tiêu';
    var sub = $('#filterSub');
    if (sub) sub.textContent = isIncome
      ? 'Theo người kiếm, ngày nhận và nhóm thu.'
      : 'Theo người gửi, ngày tạo và nhóm chi.';
    var personLabel = $('#filterPersonLabel');
    if (personLabel) personLabel.textContent = isIncome ? 'Người kiếm' : 'Người gửi';
    $$('#filterPersons [data-person]').forEach(function (button) {
      button.textContent = filterPersonName(button.getAttribute('data-person'));
      button.setAttribute('aria-pressed', button.getAttribute('data-person') === draft.person ? 'true' : 'false');
    });
    $$('#filterPresets [data-preset]').forEach(function (button) {
      button.setAttribute('aria-pressed', button.getAttribute('data-preset') === draft.preset ? 'true' : 'false');
    });
    var from = $('#filterFrom');
    var to = $('#filterTo');
    if (from) { from.value = draft.from || ''; from.setAttribute('aria-invalid', 'false'); }
    if (to) { to.value = draft.to || ''; to.setAttribute('aria-invalid', 'false'); }
    var hint = $('#filterHint');
    if (hint) hint.textContent = isIncome
      ? 'Lọc theo ngày nhận thu nhập; để trống nếu không giới hạn.'
      : 'Lọc theo ngày gửi yêu cầu; để trống nếu không giới hạn.';
    var error = $('#filterErr');
    if (error) { error.hidden = true; error.textContent = ''; }
    renderFilterCategories();
  }

  function renderFilterCategories() {
    var wrap = $('#filterCategories');
    var draft = state.filterDraft;
    if (!wrap || !draft) return;
    var kind = draft.target;
    var groups = kind === 'income' ? ['income', 'other'] : ['spend', 'debt'];
    var html = '<div class="cat-chips"><button class="seg-btn is-mini cat-chip" type="button" data-act="filter-category" data-category="all" aria-pressed="' +
      (draft.category === 'all' ? 'true' : 'false') + '">Tất cả</button></div>';

    groups.forEach(function (group) {
      var cats = categoryList(kind).filter(function (c) { return c.group === group; });
      if (!cats.length) return;
      html += '<p class="filter-group-label">' + esc(CATEGORY_GROUP_LABELS[group] || group) + '</p>' +
        '<div class="cat-chips">' + cats.map(function (c) {
          return '<button class="seg-btn is-mini cat-chip" type="button" data-act="filter-category" data-category="' + esc(c.id) + '" aria-pressed="' +
            (draft.category === c.id ? 'true' : 'false') + '">' +
            '<span class="cat-dot" style="background:' + c.color + '" aria-hidden="true"></span>' + esc(c.label) + '</button>';
        }).join('') + '</div>';
    });

    wrap.innerHTML = html;
  }

  function openFilterSheet() {
    if (state.view !== 'income' && state.view !== 'expenses') return;
    var filter = state.filters[state.view];
    state.filterDraft = {
      target: state.view, person: filter.person, preset: filter.preset,
      from: filter.from, to: filter.to, category: filter.category, q: filter.q
    };
    renderFilterPersons();
    syncFilterSheet();
    openDialog($('#filterSheet'), '#filterPersons [aria-pressed="true"]');
  }

  function resetFilterDraft() {
    if (!state.filterDraft) return;
    state.filterDraft.person = 'all';
    state.filterDraft.preset = 'all';
    state.filterDraft.from = '';
    state.filterDraft.to = '';
    state.filterDraft.category = 'all';
    state.filterDraft.q = '';
    syncFilterSheet();
  }

  function onFilterDateChange() {
    if (!state.filterDraft) return;
    var from = $('#filterFrom');
    var to = $('#filterTo');
    state.filterDraft.from = from ? from.value : '';
    state.filterDraft.to = to ? to.value : '';
    state.filterDraft.preset = (state.filterDraft.from || state.filterDraft.to) ? 'custom' : 'all';
    syncFilterSheet();
  }

  function applyFilterDraft() {
    var draft = state.filterDraft;
    if (!draft) return;
    var fromEl = $('#filterFrom');
    var toEl = $('#filterTo');
    var error = $('#filterErr');
    var from = fromEl ? fromEl.value : '';
    var to = toEl ? toEl.value : '';
    if (from && to && from > to) {
      if (error) {
        error.textContent = 'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.';
        error.hidden = false;
      }
      if (fromEl) fromEl.setAttribute('aria-invalid', 'true');
      if (toEl) toEl.setAttribute('aria-invalid', 'true');
      return;
    }
    var preset = draft.preset;
    if (!from && !to) preset = 'all';
    else if (preset === 'all') preset = 'custom';
    else if (preset !== 'custom') {
      var range = presetRange(preset);
      if (range.from !== from || range.to !== to) preset = 'custom';
    }
    state.filters[draft.target] = {
      person: draft.person, preset: preset, from: from, to: to,
      category: draft.category || 'all', q: draft.q || ''
    };
    state.filterDraft = null;
    closeDialog($('#filterSheet'));
    keepScrollThroughRender();
    render();
  }

  function renderIncome() {
    var all = state.data.incomes.slice().sort(function (a, b) { return atTime(b.date) - atTime(a.date); });
    var incomes = all.filter(function (i) { return passesFilter(i, state.filters.income, 'date', 'member', 'income'); });
    var total = incomes.reduce(function (s, i) { return s + i.amount; }, 0);
    var html = pageHead('Thu nhập', incomes.length + ' khoản · tổng tiền vào ' + money(total),
      '<button class="btn btn--primary" type="button" data-act="open-income">' + icon('plus', 18) + 'Thêm thu nhập</button>');

    html += searchBar('income');
    html += filterBar('income');

    if (!incomes.length) {
      if (all.length) {
        return html + emptyState({
          icon: 'income',
          title: 'Không có khoản thu phù hợp',
          text: 'Thử đổi người, thời gian, nhóm hoặc từ khoá tìm kiếm.',
          actions: '<button class="btn btn--secondary" type="button" data-act="clear-filter">Xoá bộ lọc</button>'
        });
      }
      return html + emptyState({
        icon: 'income',
        title: 'Chưa có khoản thu nào',
        text: 'Ghi lại lương hoặc khoản kiếm được để số dư của cả hai bắt đầu từ con số thật.',
        actions: '<button class="btn btn--primary" type="button" data-act="open-income">' + icon('plus', 18) + 'Thêm thu nhập</button>'
      });
    }

    var groups = {};
    incomes.forEach(function (i) {
      var key = monthKey(i.date);
      if (!groups[key]) groups[key] = [];
      groups[key].push(i);
    });

    Object.keys(groups).sort().reverse().forEach(function (key) {
      var list = groups[key];
      var sum = list.reduce(function (s, i) { return s + i.amount; }, 0);
      html += '<section class="income-group"><div class="group-head"><h2 class="group-title">' + esc(monthLabel(key)) + '</h2>' +
        '<span class="group-sum">+' + money(sum) + '</span></div>' +
        '<div class="card income-table">' +
        '<div class="income-head" aria-hidden="true"><span>Người kiếm</span><span>Ghi chú</span><span>Ngày</span><span style="text-align:right">Số tiền</span><span></span></div>';
      list.forEach(function (i) {
        var meta = categoryMeta(i.category || 'other_income', 'income');
        html += '<div class="income-row">' +
          '<div class="income-who">' + avatar(i.member, 'avatar--sm') + '<span class="income-name">' + esc(nameOf(i.member)) + '</span></div>' +
          '<div class="income-info"><span class="income-note">' + esc(i.note || 'Không ghi chú') + '</span>' +
          '<span class="income-cat"><span class="cat-dot" style="background:' + meta.color + '" aria-hidden="true"></span>' + esc(meta.label) +
          (i.loanId ? ' · <b>Khoản vay</b>' : '') + '</span></div>' +
          '<div class="income-date">' + fmtDate(i.date) + '</div>' +
          '<div class="income-amount">+' + money(i.amount) + '</div>' +
          '<button class="btn-icon income-more" type="button" data-act="income-menu" data-id="' + i.id + '" aria-label="Thao tác với khoản thu ' + esc(i.note || nameOf(i.member)) + '">' + icon('more', 20) + '</button>' +
          '</div>';
      });
      html += '</div></section>';
    });

    return html;
  }

  var FILTERS = [
    { id: 'all', label: 'Tất cả' },
    { id: 'pending', label: 'Chờ duyệt' },
    { id: 'approved', label: 'Đã duyệt' },
    { id: 'purchased', label: 'Đã chi tiêu' },
    { id: 'urgent', label: 'Chi gấp' },
    { id: 'other', label: 'Khác' }
  ];

  var listQueryCache = { expenses: { key: '', v: null, rows: [], total: 0, counts: null, cursor: null, done: false, loading: false } };
  var todoCache = { v: null, rows: [], loading: false };

  function mergeFetchedRows(tab, rows) {
    var arr = state.data[tab] || (state.data[tab] = []);
    (rows || []).forEach(function (r) {
      for (var i = 0; i < arr.length; i++) {
        if (arr[i].id === r.id) { arr[i] = r; return; }
      }
      arr.push(r);
    });
  }

  function expensesQueryKey() {
    return JSON.stringify({ f: state.filters.expenses, tab: state.filter, v: state.version });
  }

  function ensureExpensesQuery() {
    var c = listQueryCache.expenses;
    var key = expensesQueryKey();
    if (c.key === key && String(c.v) === String(state.version)) return;
    if (c.loading && c.key === key) return;
    c.key = key; c.v = state.version; c.rows = []; c.total = 0; c.counts = null; c.cursor = null; c.done = false;
    fetchExpensesPage(true);
  }

  async function fetchExpensesPage(reset) {
    var c = listQueryCache.expenses;
    if (c.loading && !reset) return;
    c.loading = true;
    var requestedVersion = state.version;
    try {
      var res = await api.queryList('expenses', {
        person: state.filters.expenses.person, category: state.filters.expenses.category,
        from: state.filters.expenses.from, to: state.filters.expenses.to,
        q: state.filters.expenses.q, statusTab: state.filter
      }, reset ? null : c.cursor);
      if (!res || res.ok !== true) throw new Error('load');
      if (String(res.v) !== String(requestedVersion)) { c.loading = false; return; }
      var seen = {};
      var merged = reset ? [] : c.rows.slice();
      merged.forEach(function (r) { seen[r.id] = 1; });
      (res.rows || []).forEach(function (r) {
        if (!seen[r.id]) { seen[r.id] = 1; merged.push(r); }
      });
      c.rows = merged;
      c.total = res.total;
      if (res.counts) c.counts = res.counts;
      c.cursor = res.nextCursor;
      c.done = merged.length >= res.total;
      c.v = res.v;
      mergeFetchedRows('expenses', res.rows || []);
    } catch (err) { /* giữ nguyên; lần render sau sẽ thử lại */ }
    c.loading = false;
    render();
  }

  function ensureTodoQuery() {
    if (todoCache.loading) return;
    if (String(todoCache.v) === String(state.version)) return;
    todoCache.loading = true;
    api.queryList('expenses', { todo: true }, null).then(function (res) {
      todoCache.loading = false;
      if (!res || res.ok !== true || String(res.v) !== String(state.version)) return;
      todoCache.rows = res.rows || [];
      todoCache.v = res.v;
      mergeFetchedRows('expenses', todoCache.rows);
      render();
    }).catch(function () { todoCache.loading = false; });
  }

  function renderExpenses() {
    ensureExpensesQuery();
    var c = listQueryCache.expenses;
    var cacheValid = c.key === expensesQueryKey() && String(c.v) === String(state.version);
    var counts = cacheValid ? c.counts : null;
    var openCount = counts ? (counts.pending || 0) + (counts.approved || 0) : 0;
    var html = pageHead('Chi tiêu', openCount ? openCount + ' khoản đang chờ xử lý' : 'Không có khoản nào đang chờ',
      '<button class="btn btn--primary" type="button" data-act="open-expense">' + icon('plus', 18) + 'Tạo yêu cầu chi</button>');

    html += searchBar('expenses');
    html += filterBar('expenses');
    html += '<div class="chip-rail" role="group" aria-label="Lọc yêu cầu theo trạng thái">' +
      FILTERS.map(function (f) {
        var count = counts ? (f.id === 'all' ? counts.all : (counts[f.id] || 0)) : 0;
        return '<button class="chip" type="button" data-act="filter" data-filter="' + f.id + '" aria-pressed="' + (state.filter === f.id ? 'true' : 'false') + '">' +
          f.label + (count ? '<b>' + count + '</b>' : '') + '</button>';
      }).join('') + '</div>';

    if (!cacheValid) {
      html += '<div class="card card-pad"><p class="section-empty">Đang tải danh sách…</p></div>';
      return html;
    }

    var list = c.rows;
    if (!list.length) {
      var filtersActive = filterActive(state.filters.expenses) || state.filter !== 'all';
      var isAllData = c.total === 0 && !filtersActive;
      var baseEmpty = !counts || counts.all === 0;
      html += emptyState({
        icon: 'expenses',
        title: isAllData ? 'Chưa có yêu cầu chi' : (baseEmpty ? 'Không có yêu cầu phù hợp' : 'Không có yêu cầu ở mục này'),
        text: isAllData
          ? 'Tạo yêu cầu đầu tiên để người còn lại nhận được và bấm duyệt.'
          : (baseEmpty
            ? 'Thử đổi người, thời gian, nhóm hoặc từ khoá tìm kiếm.'
            : 'Thử chọn “Tất cả” để xem những yêu cầu ở trạng thái khác.'),
        actions: isAllData
          ? '<button class="btn btn--primary" type="button" data-act="open-expense">' + icon('plus', 18) + 'Tạo yêu cầu chi</button>'
          : (baseEmpty
            ? '<button class="btn btn--secondary" type="button" data-act="clear-all-filters">Xoá bộ lọc</button>'
            : '<button class="btn btn--secondary" type="button" data-act="filter" data-filter="all">Xem tất cả</button>')
      });
      return html;
    }

    html += '<div class="req-list">' + list.map(requestCard).join('') + '</div>';
    if (!c.done) {
      html += '<button class="btn btn--secondary btn--block" type="button" data-act="expenses-more" ' + (c.loading ? 'disabled' : '') + '>' + (c.loading ? 'Đang tải…' : 'Xem thêm') + '</button>';
    }
    return html;
  }

  /* ========================= WEALTH: ASSETS ========================= */

  var ASSET_TRADE_LABELS = {
    pending: { label: 'Chờ duyệt', tone: 'wait' },
    approved: { label: 'Đã duyệt, chờ xác nhận', tone: 'info' },
    done: { label: 'Đã hoàn tất', tone: 'ok' },
    rejected: { label: 'Từ chối', tone: 'bad' },
    cancelled: { label: 'Đã huỷ', tone: 'muted' }
  };

  function statusChip(label, tone, iconName) {
    return '<span class="mini-status is-' + (tone || 'muted') + '"' + (iconName ? pillPadStyle(iconName, 12) : '') + '>' +
      (iconName ? icon(iconName, 12) : '') + esc(label) + '</span>';
  }

  function approvalPeople() {
    if (state.members && state.members.length) return state.members;
    return state.adults || [];
  }

  function approvalChipsHtml(agreedMap) {
    return approvalPeople().map(function (m) {
      if (!m || !m.id) return '';
      var ok = agreedMap && agreedMap[m.id] === true;
      return statusChip((m.name || m.id) + (ok ? ' đã duyệt' : ' chưa duyệt'), ok ? 'ok' : 'muted');
    }).join('');
  }

  function refundChipsHtml(map) {
    return approvalPeople().map(function (m) {
      if (!m || !m.id) return '';
      var ok = map && map[m.id] === true;
      return statusChip((m.name || m.id) + (ok ? ' đã nhận tiền' : ' chưa xác nhận'), ok ? 'ok' : 'muted');
    }).join('');
  }

  function assetTradeLabel(kind) {
    return kind === 'sell' ? 'Bán' : (kind === 'withdraw' ? 'Rút một phần' : (kind === 'settle' ? 'Tất toán sổ' : (kind === 'gift_out' ? 'Cho / tặng' : (kind === 'loss' ? 'Mất / hỏng' : (kind === 'undo' ? 'Hoàn tác' : (kind === 'adjust' ? 'Điều chỉnh' : 'Mua'))))));
  }

  function assetTradeForUser(trade) {
    return trade && trade.agreed && trade.agreed[state.user] === true;
  }

  function assetUndoPending(tradeId) {
    return state.data.assetTrades.some(function (t) {
      return t.kind === 'undo' && t.undoOf === tradeId && (t.status === 'pending' || t.status === 'approved');
    });
  }

  function assetUndoIsLatest(trade) {
    var done = state.data.assetTrades.filter(function (t) {
      return t.assetId === trade.assetId && t.kind !== 'undo' && t.status === 'done' && !t.undone;
    }).sort(function (a, b) {
      return atTime(a.completedAt || a.date) - atTime(b.completedAt || b.date);
    });
    var last = done[done.length - 1];
    return !!last && last.id === trade.id;
  }

  function assetTradeCard(trade) {
    var asset = findAsset(trade.assetId);
    if (!asset) return '';
    var st = trade.undone ? { label: 'Đã hoàn tác', tone: 'muted' } :
      (trade.status === 'done' && ['sell', 'withdraw', 'settle', 'gift_out', 'loss'].indexOf(trade.kind) !== -1
        ? { label: trade.kind === 'sell' ? 'Đã bán' : (trade.kind === 'settle' ? 'Đã tất toán' : (trade.kind === 'withdraw' ? 'Đã rút' : (trade.kind === 'gift_out' ? 'Đã cho / tặng' : 'Đã ghi nhận'))), tone: 'ok' }
        : (ASSET_TRADE_LABELS[trade.status] || ASSET_TRADE_LABELS.pending));
    var mine = assetTradeForUser(trade);
    var isSavingCash = asset.type === 'saving' && (trade.kind === 'withdraw' || trade.kind === 'settle');
    var amount = (trade.kind === 'undo' || trade.kind === 'adjust') ? 0 :
      (isSavingCash ? Number(trade.quantity) || 0 : (trade.kind === 'sell' ? 1 : -1) * (Number(trade.quantity) || 0) * (Number(trade.price) || 0));
    var actions = '';
    if (trade.status === 'pending') {
      actions = (mine
        ? '<span class="trade-wait">' + icon('clock', 13) + 'Chờ người còn lại duyệt</span>'
        : '<button class="btn btn--secondary btn--sm" type="button" data-act="approve-asset-trade" data-id="' + esc(trade.id) + '">' + icon('check', 15) + 'Duyệt</button>' +
          '<button class="btn btn--ghost btn--sm" type="button" data-act="reject-asset-trade" data-id="' + esc(trade.id) + '">Từ chối</button>') +
        (trade.kind === 'undo' ? '' : '<button class="btn btn--ghost btn--sm" type="button" data-act="asset-trade-edit" data-id="' + esc(trade.id) + '">Sửa</button>') +
        '<button class="btn btn--ghost btn--sm" type="button" data-act="cancel-asset-trade" data-id="' + esc(trade.id) + '">Huỷ</button>';
    } else if (trade.status === 'approved') {
      var urgentNeedAck = trade.urgent && trade.urgentAck !== 'ok';
      if (urgentNeedAck && trade.urgentBy === state.user) {
        actions = '<span class="trade-wait">' + icon('clock', 13) + 'Chờ người còn lại xác nhận gấp</span>';
      } else if (urgentNeedAck) {
        actions = '<button class="btn btn--secondary btn--sm" type="button" data-act="ack-asset-urgent" data-id="' + esc(trade.id) + '">' + icon('check', 15) + 'Xác nhận đã biết</button>' +
          '<button class="btn btn--ghost btn--sm" type="button" data-act="ack-asset-urgent-no" data-id="' + esc(trade.id) + '">Phản đối</button>';
      } else {
        actions = '<button class="btn btn--secondary btn--sm" type="button" data-act="complete-asset-trade" data-id="' + esc(trade.id) + '">' +
              (trade.kind === 'undo' ? 'Xác nhận hoàn tác' : (trade.kind === 'sell' ? 'Xác nhận đã bán' : (trade.kind === 'withdraw' ? 'Xác nhận đã rút' : (trade.kind === 'settle' ? 'Xác nhận tất toán' : 'Xác nhận đã mua')))) + '</button>';
      }
      if (trade.kind !== 'undo') {
        actions += '<button class="btn btn--ghost btn--sm" type="button" data-act="asset-trade-edit" data-id="' + esc(trade.id) + '">Sửa</button>';
      }
      actions += '<button class="btn btn--ghost btn--sm" type="button" data-act="cancel-asset-trade" data-id="' + esc(trade.id) + '">Huỷ</button>';
    } else if (trade.status === 'done' && !trade.undone) {
      if (!assetUndoPending(trade.id) && assetUndoIsLatest(trade)) {
        actions = '<button class="btn btn--ghost btn--sm" type="button" data-act="undo-asset-trade" data-id="' + esc(trade.id) + '">Hoàn tác</button>';
      }
    }
    return '<div class="trade-card">' +
      '<div class="trade-card-head"><div class="trade-card-title">' +
      '<span class="asset-mini-icon" style="--asset-color:' + assetTypeMeta(asset.type).color + '">' + icon(assetTypeMeta(asset.type).icon, 16) + '</span>' +
      '<b>' + esc(asset.name) + '</b>' + statusChip(st.label, st.tone) +
      (trade.urgent ? '<span class="mini-status is-warn"' + pillPadStyle('bolt', 12) + '>' + icon('bolt', 12) + 'Gấp</span>' : '') + '</div>' +
      '<span class="trade-amount" data-asset-amount data-value="' + amount + '" data-format="signed">' + ((trade.kind === 'undo' || trade.kind === 'adjust') ? '—' : assetSignedText(amount)) + '</span></div>' +
      '<p class="trade-meta">' + (trade.kind === 'undo' ? 'Hoàn tác giao dịch gốc' : (trade.kind === 'adjust' ? 'Điều chỉnh ' + fmtQty(trade.adjustFrom) + ' → ' + fmtQty(trade.adjustTo) + ' ' + esc(asset.unit) :
        (isSavingCash ? assetTradeLabel(trade.kind) + ' ' + money(trade.quantity) : assetTradeLabel(trade.kind) + ' ' + fmtQty(trade.quantity) + ' ' + esc(asset.unit)))) +
      (trade.kind === 'undo' || trade.kind === 'adjust' || isSavingCash ? '' : ' · ' + money(trade.price) + '/' + esc(asset.unit)) + (trade.fee ? ' · phí ' + money(trade.fee) : '') +
      ' · ' + fmtDate(trade.date) + (trade.auto ? ' · ghi nhận ngay' : '') + ' · ' + esc(nameOf(trade.createdBy || state.user)) +
      (trade.person && (trade.kind === 'buy' || trade.kind === 'sell' || isSavingCash)
        ? ' · ' + (trade.kind === 'sell' ? 'Người bán: ' : (isSavingCash ? 'Người nhận: ' : 'Người mua: ')) + esc(nameOf(trade.person))
        : '') + '</p>' +
      ((trade.status === 'pending' || trade.status === 'approved')
        ? '<div class="trade-approvals">' + approvalChipsHtml(trade.agreed) +
          (trade.urgent
            ? (trade.urgentAck === 'ok'
              ? statusChip('Đã xác nhận gấp', 'ok')
              : (trade.urgentAck === 'no'
                ? statusChip('Phản đối gấp', 'bad')
                : statusChip('Chờ ' + (nameOf(otherOf(trade.urgentBy)) || 'người còn lại') + ' xác nhận gấp', 'warn')))
            : '') + '</div>'
        : '') +
      (actions ? '<div class="trade-actions">' + actions + '</div>' : '') +
      '</div>';
  }

  function assetPendingTradesHtml() {
    var list = state.data.assetTrades.filter(function (t) { return t.status === 'pending' || t.status === 'approved'; })
      .sort(function (a, b) { return atTime(b.createdAt) - atTime(a.createdAt); });
    if (!list.length) return '';
    return '<div class="section"><div class="section-head"><h2 class="section-title">Giao dịch đang chờ</h2>' +
      '<span class="section-count">' + list.length + '</span></div>' +
      '<div class="trade-list">' + list.map(assetTradeCard).join('') + '</div></div>';
  }

  function assetSplitHtml() {
    var list = state.data.assets.filter(function (a) { return Number(a.quantity) > 0; });
    var groups = {};
    list.forEach(function (a) {
      var type = assetTypeMeta(a.type);
      if (!groups[a.type]) groups[a.type] = { meta: type, value: 0 };
      groups[a.type].value += assetValue(a);
    });
    var rows = Object.keys(groups).map(function (key) { return groups[key]; })
      .sort(function (a, b) { return b.value - a.value; });
    var total = rows.reduce(function (s, r) { return s + r.value; }, 0);
    if (!rows.length || !total) return '';
    return '<div class="section"><div class="section-head"><h2 class="section-title">Cơ cấu tài sản</h2>' +
      '<span class="section-note">' + rows.length + ' nhóm</span></div>' +
      '<div class="card card-pad asset-split-card">' +
      '<div class="wealth-split-bar">' + rows.map(function (r) {
        return '<span style="width:' + Math.max(2, (r.value / total) * 100) + '%;background:' + r.meta.color + '"></span>';
      }).join('') + '</div>' +
      '<div class="wealth-split-list">' + rows.map(function (r) {
        return '<div class="wealth-split-row"><span class="wealth-split-name"><i style="background:' + r.meta.color + '"></i>' +
          esc(r.meta.label) + '</span><b data-asset-amount data-value="' + r.value + '">' + assetValueHtml(r.value) + '</b>' +
          '<span>' + Math.round((r.value / total) * 100) + '%</span></div>';
      }).join('') + '</div></div></div>';
  }

  function assetCardHtml(asset) {
    var meta = assetTypeMeta(asset.type);
    var value = assetValue(asset);
    var pl = assetUnrealized(asset);
    var expected = assetExpectedInterest(asset);
    var rate = Number(asset.interestRate) || 0;
    var reserved = asset.type === 'saving' ? assetReservedSavings(asset) : assetReserved(asset);
    var isClosed = asset.quantity <= 0 && asset.status !== 'pending';
    var statusText = asset.status === 'pending' ? ' · Chờ mua' : (isClosed ? ' · Đã đóng' : '');
    var maturity = assetMaturity(asset);
    var maturityTag = '';
    if (maturity && Number(asset.quantity) > 0) {
      var daysLeft = daysFromToday(maturity);
      maturityTag = daysLeft !== null && daysLeft < 0 ? ' · đã đáo hạn'
        : (daysLeft !== null && daysLeft <= 30 ? ' · sắp đáo hạn' : ' · đáo hạn ' + fmtDate(maturity));
    }
    return '<button class="asset-card' + (isClosed ? ' is-closed' : '') + '" type="button" data-open-asset="' + esc(asset.id) + '">' +
      '<span class="asset-icon" style="--asset-color:' + meta.color + '">' + icon(meta.icon, 20) + '</span>' +
      '<span class="asset-card-main"><span class="asset-card-name">' + esc(asset.name) + '</span>' +
      '<span class="asset-card-meta">' + esc(meta.label) + ' · ' + esc(asset.owner || 'Cả hai') + statusText + maturityTag + '</span>' +
      (expected > 0
        ? '<span class="asset-card-interest">Tổng lãi dự kiến <b data-asset-amount data-value="' + expected + '">' + assetValueHtml(expected) + '</b>' +
          (rate > 0 ? ' · ' + rateInputText(rate) + '%/năm' : '') + '</span>'
        : '') +
      (reserved ? '<span class="asset-card-reserved">' + (asset.type === 'saving' ? money(reserved) + ' đang chờ rút' : fmtQty(reserved) + ' ' + esc(asset.unit) + ' đang giữ chỗ để bán') + '</span>' : '') + '</span>' +
      '<span class="asset-card-figures"><b data-asset-amount data-value="' + value + '">' + assetValueHtml(value) + '</b>' +
      '<span class="' + (pl >= 0 ? 'is-income' : 'is-expense') + '" data-asset-amount data-value="' + pl + '" data-format="signed">' + assetSignedText(pl) + '</span>' +
      '<small>' + (asset.type === 'saving' ? 'Số dư sổ tiết kiệm' : fmtQty(asset.quantity) + ' ' + esc(asset.unit) + ' · ' + assetValueHtml(asset.price) + ' / ' + esc(asset.unit)) + '</small></span>' +
      '</button>';
  }

  function openCardForm(cardId) {
    var card = cardId ? findCard(cardId) : null;
    state.featureCardId = cardId || null;
    var body = '<div class="form-grid">' +
      '<label class="field"><span>Ngân hàng</span><input class="input" id="fCardBank" maxlength="40" placeholder="HSBC, Vietcombank…" value="' + esc(card ? card.bank || '' : '') + '"></label>' +
      '<label class="field"><span>Tên thẻ (ghi nhớ)</span><input class="input" id="fCardName" maxlength="40" placeholder="Thẻ chính, thẻ vợ…" value="' + esc(card ? card.name || '' : '') + '"></label>' +
      '<label class="field"><span>4 số cuối của thẻ</span><input class="input" id="fCardLast4" inputmode="numeric" maxlength="4" placeholder="1234" value="' + esc(card ? card.last4 || '' : '') + '"></label>' +
      '<label class="field"><span>Chủ thẻ</span><select class="input" id="fCardOwner">' + memberOptions(card ? card.owner : state.user) + '</select></label>' +
      '<label class="field"><span>Ngày chốt sao kê</span><input class="input" id="fCardStatementDay" inputmode="numeric" placeholder="Ví dụ: 18" value="' + esc(card && card.statementDay ? String(card.statementDay) : '') + '"></label>' +
      '<label class="field"><span>Ngày đến hạn trả</span><input class="input" id="fCardDueDay" inputmode="numeric" placeholder="Ví dụ: 5" value="' + esc(card && card.dueDay ? String(card.dueDay) : '') + '"></label>' +
      '<label class="field form-grid-wide"><span>Ghi chú <span class="opt">(không bắt buộc)</span></span><input class="input" id="fCardNote" maxlength="120" value="' + esc(card ? card.note || '' : '') + '"></label>' +
      (card ? '<label class="field"><span>Trạng thái</span><select class="input" id="fCardActive"><option value="1"' + (card.active !== false ? ' selected' : '') + '>Đang dùng</option><option value="0"' + (card.active === false ? ' selected' : '') + '>Ngừng dùng</option></select></label>' : '') +
      '</div>' +
      '<p class="form-note">' + icon('lock', 16) + '<span>Chỉ lưu 4 số cuối để nhận diện thẻ. Tuyệt đối không nhập đủ số thẻ, CVV hay PIN vào ứng dụng này.</span></p>';
    openFeatureSheet(card ? 'Sửa thẻ tín dụng' : 'Thêm thẻ tín dụng', 'Thẻ dùng để ghi các khoản trả bằng thẻ, chưa trừ số dư đến khi trả sao kê.', body,
      '<button class="btn btn--secondary" type="button" data-close>Đóng</button>' +
      '<button class="btn btn--primary" type="button" data-act="save-card">' + icon('check', 17) + 'Lưu thẻ</button>', 'card-form');
  }

  function saveCardFromForm(btn) {
    var bank = fieldValue('fCardBank').trim();
    var last4 = (fieldValue('fCardLast4') || '').replace(/[^\d]/g, '');
    var statementDay = Number(fieldValue('fCardStatementDay')) || 0;
    var dueDay = Number(fieldValue('fCardDueDay')) || 0;
    if (!validateFields([
      { el: $('#fCardBank'), ok: !!bank, message: 'Nhập tên ngân hàng phát hành thẻ.' },
      { el: $('#fCardLast4'), ok: last4.length === 4, message: 'Nhập đúng 4 số cuối in trên thẻ.' },
      { el: $('#fCardStatementDay'), ok: !statementDay || (statementDay >= 1 && statementDay <= 31), message: 'Ngày chốt sao kê phải từ 1 đến 31.' },
      { el: $('#fCardDueDay'), ok: !dueDay || (dueDay >= 1 && dueDay <= 31), message: 'Ngày đến hạn phải từ 1 đến 31.' }
    ])) return;
    var activeEl = document.getElementById('fCardActive');
    var values = {
      id: state.featureCardId || '', bank: bank, name: fieldValue('fCardName').trim(), last4: last4,
      owner: fieldValue('fCardOwner'),
      statementDay: Number(fieldValue('fCardStatementDay')) || 0,
      dueDay: Number(fieldValue('fCardDueDay')) || 0,
      note: fieldValue('fCardNote').trim(),
      active: !activeEl || activeEl.value !== '0'
    };
    runBusy(btn, 'Đang lưu…', async function () {
      try {
        var saved = await api.saveCreditCard(values);
        await refreshData(true);
        var afterExpense = state.expenseAfterCard;
        var afterPurchase = state.purchaseExpenseId;
        var afterUrgent = state.purchaseUrgent;
        state.expenseAfterCard = null;
        state.purchaseExpenseId = null;
        closeFeatureSheet();
        if (afterExpense) {
          var back = afterExpense;
          var backExpense = findExpense(back.id);
          if (backExpense) {
            openExpenseForm(backExpense);
            var payEl = document.getElementById('expPayment');
            if (payEl) { payEl.value = 'credit'; payEl.dispatchEvent(new Event('change', { bubbles: true })); }
            var cardEl = document.getElementById('expCard');
            var newId = saved && saved.card ? saved.card.id : '';
            if (cardEl && newId) cardEl.value = newId;
          }
        } else if (afterPurchase) {
          openPurchase(afterPurchase, !!afterUrgent);
        } else {
          render();
        }
        toast('Đã lưu thẻ');
      } catch (err) { fail(err); }
    });
  }

  function openPayCardStatementForm(cardId) {
    var card = findCard(cardId);
    if (!card) return;
    state.featureCardId = cardId;
    var body = '<p class="purchase-q">Trả sao kê <b>' + esc(cardLabel(card)) + '</b>?</p>' +
      '<p class="purchase-amount">' + money(creditCardUnpaid(cardId)) + '</p>' +
      '<div class="field"><span>Ngày đã trả sao kê</span><input class="input" id="fCardPaidDate" type="date" value="' + dateInputValue(new Date().toISOString()) + '"></div>' +
      '<p class="form-note">' + icon('info', 16) + '<span>Tiền sẽ trừ vào số dư tại ngày này cho các khoản thẻ chưa trả. Các khoản từ sao kê sau vẫn chờ trả tiếp.</span></p>';
    openFeatureSheet('Đã trả sao kê', 'Xác nhận đã thanh toán sao kê của thẻ.', body,
      '<button class="btn btn--secondary" type="button" data-close>Đóng</button>' +
      '<button class="btn btn--primary" type="button" data-act="confirm-pay-card" data-id="' + esc(cardId) + '">' + icon('check', 17) + 'Xác nhận đã trả</button>', 'card-pay-form');
  }

  function savePayCardStatement(btn) {
    var cardId = state.featureCardId;
    if (!cardId) return;
    runBusy(btn, 'Đang lưu…', async function () {
      try {
        var res = await api.payCreditCardStatement(cardId, fieldValue('fCardPaidDate'));
        await refreshData(true);
        closeFeatureSheet();
        toast(res && res.count ? 'Đã ghi trả sao kê · trừ ' + money(res.amount || 0) + ' vào số dư' : 'Thẻ không có khoản nào chờ trả sao kê');
        render();
      } catch (err) { fail(err); }
    });
  }

  function askDeleteCard(cardId) {
    var card = findCard(cardId);
    if (!card) return;
    openConfirm({
      title: 'Xoá thẻ này?',
      message: 'Xoá <b>' + esc(cardLabel(card)) + '</b> khỏi danh sách thẻ? Thẻ đã có khoản chi gắn vào sẽ không xoá được.',
      confirmLabel: 'Xoá thẻ',
      busyLabel: 'Đang xoá…',
      danger: true,
      onConfirm: async function () {
        await api.deleteCreditCard(cardId);
        state.data.creditCards = (state.data.creditCards || []).filter(function (c) { return c.id !== cardId; });
        render();
        toast('Đã xoá thẻ');
      }
    });
  }

  function renderCards() {
    var cards = state.data.creditCards || [];
    var html = pageHead('Thẻ tín dụng', cards.length ? cards.length + ' thẻ đã lưu' : 'Lưu thẻ để chọn khi thanh toán',
      '<button class="btn btn--primary" type="button" data-act="add-card">' + icon('plus', 18) + 'Thêm thẻ</button>');
    if (!cards.length) {
      return html + emptyState({
        icon: 'coin',
        title: 'Chưa lưu thẻ nào',
        text: 'Thêm thẻ tín dụng để khi mua chọn trả bằng thẻ: số dư chưa trừ cho đến khi bạn xác nhận đã trả sao kê.',
        actions: '<button class="btn btn--primary" type="button" data-act="add-card">' + icon('plus', 18) + 'Thêm thẻ</button>'
      });
    }
    html += '<div class="credit-card-list">' + cards.map(function (card) {
      var unpaid = creditCardUnpaid(card.id);
      var paid = creditCardPaidTotal(card.id);
      var meta = [card.name || '', card.statementDay ? 'Chốt ngày ' + card.statementDay : '', card.dueDay ? 'Hạn trả ngày ' + card.dueDay : ''].filter(Boolean).join(' · ');
      return '<article class="card card-pad credit-card-item">' +
        '<div class="credit-card-main"><b>' + esc(cardLabel(card)) + '</b>' +
        (meta ? '<small>' + esc(meta) + '</small>' : '') +
        '<small>Chưa trả sao kê: <b>' + money(unpaid) + '</b>' + (paid ? ' · Đã trả sao kê: ' + money(paid) : '') + (card.active === false ? ' · Ngừng dùng' : '') + '</small></div>' +
        '<div class="credit-card-actions">' +
        (unpaid > 0 ? '<button class="btn btn--primary btn--sm" type="button" data-act="pay-card" data-id="' + esc(card.id) + '">Đã trả sao kê</button>' : '') +
        '<button class="btn btn--secondary btn--sm" type="button" data-act="edit-card" data-id="' + esc(card.id) + '">Sửa</button>' +
        '<button class="btn btn--ghost btn--sm" type="button" data-act="delete-card" data-id="' + esc(card.id) + '">Xoá</button>' +
        '</div></article>';
    }).join('') + '</div>';
    return html;
  }

  function sortAssetsNewestFirst(list) {
    return (list || []).map(function (a, idx) { return { a: a, idx: idx }; }).sort(function (x, y) {
      var diff = atTime(y.a.createdAt) - atTime(x.a.createdAt);
      return diff || (y.idx - x.idx);
    }).map(function (x) { return x.a; });
  }

  function sortAssetsMaturityFirst(list) {
    return (list || []).map(function (a, idx) { return { a: a, idx: idx, maturity: assetMaturity(a) }; }).sort(function (x, y) {
      if (x.maturity && !y.maturity) return -1;
      if (!x.maturity && y.maturity) return 1;
      if (x.maturity && y.maturity) {
        var diff = atTime(x.maturity) - atTime(y.maturity);
        if (diff) return diff;
      }
      return (atTime(y.a.createdAt) - atTime(x.a.createdAt)) || (y.idx - x.idx);
    }).map(function (x) { return x.a; });
  }

  function assetDefaultSort(filter) {
    return isTermAssetType(filter) ? 'maturity' : 'newest';
  }

  function assetSortedList(list) {
    return state.assetSort === 'maturity' ? sortAssetsMaturityFirst(list) : sortAssetsNewestFirst(list);
  }

  function assetFilteredList() {
    var q = normText(state.assetSearch || '');
    return assetSortedList((state.data.assets || []).filter(function (a) {
      var visible = Number(a.quantity) > 0 || a.status === 'pending';
      var typeOk = state.assetFilter === 'all' || a.type === state.assetFilter;
      var ownerOk = state.assetOwnerFilter === 'all' || (a.owner || 'Cả hai') === state.assetOwnerFilter;
      var searchOk = !q || normText([a.name, a.symbol, a.owner, a.place, a.note].join(' ')).indexOf(q) !== -1;
      return visible && typeOk && ownerOk && searchOk;
    }));
  }

  function assetExpectedTotal(list) {
    var total = 0, count = 0;
    (list || []).forEach(function (a) {
      if ((Number(a.quantity) || 0) <= 0) return;
      var value = assetExpectedInterest(a);
      if (value > 0) { total += value; count += 1; }
    });
    return { total: total, count: count };
  }

  function assetInterestBar(list) {
    var sum = assetExpectedTotal(list);
    if (!(sum.total > 0)) return '';
    return '<div class="term-interest-bar"><span>Tổng lãi dự kiến cả kỳ<small>' + sum.count + ' khoản có lãi cố định</small></span>' +
      '<b data-asset-amount data-value="' + sum.total + '">' + assetValueHtml(sum.total) + '</b></div>';
  }

  function assetListHtml(list) {
    if (list.length) return assetInterestBar(list) + '<div class="asset-list">' + list.map(assetCardHtml).join('') + '</div>';
    return emptyState({
      icon: 'assets',
      title: state.data.assets.length ? 'Không có tài sản phù hợp' : 'Chưa có tài sản nào',
      text: state.data.assets.length
        ? 'Thử đổi loại tài sản, người đứng tên hoặc từ khoá tìm kiếm.'
        : 'Thêm vàng, khoản tiết kiệm hoặc tài sản đầu tiên để bắt đầu theo dõi.'
    });
  }

  // Đổi bộ lọc tài sản chỉ vẽ lại danh sách thay vì dựng lại cả trang:
  // ít DOM hơn, giữ nguyên ô tìm kiếm đang gõ, và bấm là thấy ngay.
  function renderAssetListLocal() {
    var wrap = document.getElementById('assetListWrap');
    if (!wrap || state.view !== 'assets') { render(); return; }
    var keepY = (Date.now() < scrollKeepUntil && scrollKeepView === state.view) ? currentScrollY() : null;
    var list = assetFilteredList();
    wrap.innerHTML = assetListHtml(list);
    applyQueuedState(wrap);
    var count = document.getElementById('assetListCount');
    if (count) count.textContent = list.length + ' mục';
    var sortSelect = document.getElementById('assetSortSelect');
    if (sortSelect) sortSelect.value = state.assetSort === 'maturity' ? 'maturity' : 'newest';
    Array.prototype.forEach.call(document.querySelectorAll('[data-act="asset-filter"]'), function (b) {
      var on = (b.getAttribute('data-filter') || 'all') === state.assetFilter;
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (keepY !== null) restoreScrollPosition(keepY);
  }

  function maturityBookList(assets) {
    var out = [];
    (assets || []).forEach(function (a) {
      if ((Number(a.quantity) || 0) <= 0 || !isTermAssetType(a.type)) return;
      var date = assetMaturity(a);
      if (!date) return;
      out.push({ asset: a, maturity: date, time: atTime(date) });
    });
    return out.sort(function (x, y) {
      return (x.time - y.time) || (atTime(x.asset.createdAt) - atTime(y.asset.createdAt));
    });
  }

  function maturityGroupTotals(group) {
    group.total = 0;
    group.interest = 0;
    group.books.forEach(function (b) {
      group.total += assetValue(b.asset);
      group.interest += assetExpectedInterest(b.asset);
    });
    return group;
  }

  function maturityCalendarGroups(assets, startMonth) {
    var books = maturityBookList(assets);
    var now = new Date();
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    var groups = [];
    var overdue = books.filter(function (b) { return b.time < today; });
    if (overdue.length) {
      groups.push(maturityGroupTotals({ key: 'overdue', label: 'Đã đáo hạn', sub: '', books: overdue, overdue: true }));
    }
    var byKey = {};
    for (var i = 0; i < 12; i++) {
      var key = shiftMonth(startMonth, i);
      var group = maturityGroupTotals({
        key: key,
        label: 'T' + Number(key.split('-')[1]),
        sub: key.split('-')[0],
        books: []
      });
      byKey[key] = group;
      groups.push(group);
    }
    var later = [];
    books.forEach(function (b) {
      if (b.time < today) return;
      var key = monthKey(b.maturity);
      if (byKey[key]) byKey[key].books.push(b);
      else later.push(b);
    });
    groups.forEach(function (g) { if (!g.overdue) maturityGroupTotals(g); });
    if (later.length) {
      groups.push(maturityGroupTotals({ key: 'later', label: 'Sau 12 tháng', sub: '', books: later, later: true }));
    }
    return groups;
  }

  function maturityFindGroup(groups, key) {
    for (var i = 0; i < groups.length; i++) {
      if (groups[i].key === key) return groups[i];
    }
    return null;
  }

  function maturityDefaultKey(groups) {
    if (maturityFindGroup(groups, 'overdue')) return 'overdue';
    for (var i = 0; i < groups.length; i++) {
      if (groups[i].books.length) return groups[i].key;
    }
    return groups.length ? groups[0].key : '';
  }

  function maturityGroupTitle(group) {
    if (group.overdue) return 'Sổ đã đến hạn tất toán';
    if (group.later) return 'Đáo hạn sau 12 tháng';
    return 'Tháng ' + Number(group.key.split('-')[1]) + '/' + group.key.split('-')[0];
  }

  function maturityCalendarHtml() {
    var groups = maturityCalendarGroups(state.data.assets, currentMonthKey());
    var selected = maturityFindGroup(groups, state.maturityMonth);
    if (!selected) {
      state.maturityMonth = maturityDefaultKey(groups);
      selected = maturityFindGroup(groups, state.maturityMonth);
    }
    if (!selected) return '';
    var rail = groups.map(function (g) {
      var on = g.key === selected.key;
      var monthLabel = g.overdue || g.later
        ? '<span class="maturity-month-label">' + esc(g.label) + '</span>'
        : '<span class="maturity-month-label">' + esc(g.label) + '<small>' + esc(g.sub) + '</small></span>';
      return '<button class="maturity-month' + (g.overdue ? ' is-overdue' : '') + '" type="button" role="tab" ' +
        'data-act="maturity-month" data-month="' + esc(g.key) + '" aria-selected="' + (on ? 'true' : 'false') + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
        monthLabel +
        '<span class="maturity-month-amount" data-asset-short="' + g.total + '">' + (g.total ? maskableShortMoney(g.total) : '—') + '</span>' +
        '<span class="maturity-month-count">' + g.books.length + ' sổ</span>' +
        (g.interest ? '<span class="maturity-month-interest">lãi <span data-asset-short="' + g.interest + '">' + maskableShortMoney(g.interest) + '</span></span>' : '') +
        '</button>';
    }).join('');

    var rows = selected.books.map(function (b) {
      var asset = b.asset;
      var meta = assetTypeMeta(asset.type);
      var expected = assetExpectedInterest(asset);
      var rate = Number(asset.interestRate) || 0;
      var days = daysFromToday(b.maturity);
      var daysText = days === null ? '' : (days === 0 ? 'đáo hạn hôm nay' : (days > 0 ? 'còn ' + days + ' ngày' : 'quá ' + Math.abs(days) + ' ngày'));
      return '<button class="maturity-book" type="button" data-open-asset="' + esc(asset.id) + '">' +
        '<span class="maturity-book-icon" style="--asset-color:' + meta.color + '">' + icon(meta.icon, 18) + '</span>' +
        '<span class="maturity-book-main">' +
        '<span class="maturity-book-name">' + esc(asset.name) + '</span>' +
        '<span class="maturity-book-meta">' + esc(meta.label) + ' · ' + esc(asset.owner || 'Cả hai') + ' · đáo hạn ' + fmtDate(b.maturity) + '</span>' +
        (expected > 0
          ? '<span class="maturity-book-interest">Lãi dự kiến <b data-asset-amount data-value="' + expected + '">' + assetValueHtml(expected) + '</b>' +
            (rate > 0 ? ' · ' + rateInputText(rate) + '%/năm' : '') + '</span>'
          : '') +
        '</span>' +
        '<span class="maturity-book-figures"><b data-asset-amount data-value="' + assetValue(asset) + '">' + assetValueHtml(assetValue(asset)) + '</b>' +
        '<small class="' + (days !== null && days < 0 ? 'is-overdue' : '') + '">' + esc(daysText) + '</small></span>' +
        '</button>';
    }).join('');

    var detailHead = '<div class="maturity-head"><b>' + esc(maturityGroupTitle(selected)) + '</b>' +
      '<span>' + selected.books.length + ' sổ' +
      (selected.total ? ' · <span data-asset-short="' + selected.total + '">' + maskableShortMoney(selected.total) + '</span>' : '') +
      (selected.interest ? ' · lãi dự kiến <span data-asset-short="' + selected.interest + '">' + maskableShortMoney(selected.interest) + '</span>' : '') + '</span></div>';

    return '<div class="card card-pad maturity-card">' +
      '<div class="maturity-rail" role="tablist" aria-label="Chọn tháng đáo hạn">' + rail + '</div>' +
      detailHead +
      (rows
        ? '<div class="maturity-list">' + rows + '</div>'
        : '<p class="section-empty">Không có sổ nào đáo hạn trong tháng này.</p>') +
      '</div>';
  }

  function maskableShortMoney(value) {
    return state.amountsVisible ? shortMoney(value) : '•••';
  }

  function maturitySectionHtml() {
    var books = maturityBookList(state.data.assets);
    if (!books.length) return '';
    var total = books.reduce(function (sum, b) { return sum + assetValue(b.asset); }, 0);
    return '<div class="section maturity-section"><div class="section-head">' +
      '<h2 class="section-title">Lịch đáo hạn</h2>' +
      '<span class="section-note">' + books.length + ' sổ · <span data-asset-short="' + total + '">' + maskableShortMoney(total) + '</span></span></div>' +
      '<div id="maturityWrap">' + maturityCalendarHtml() + '</div></div>';
  }

  function renderMaturityLocal() {
    var wrap = document.getElementById('maturityWrap');
    if (!wrap) return;
    wrap.innerHTML = maturityCalendarHtml();
    paintAssetDom();
    var active = wrap.querySelector('[data-act="maturity-month"][aria-pressed="true"]');
    if (active && active.scrollIntoView) {
      try { active.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (err) { /* ignore */ }
    }
  }

  function renderAssets() {
    var m = assetMetrics();
    var filters = [{ id: 'all', label: 'Tất cả' }].concat(Object.keys(ASSET_TYPES).map(function (id) {
      return { id: id, label: ASSET_TYPES[id].label };
    }));
    var ownerNames = ['Cả hai'];
    (state.members || []).forEach(function (m) {
      if (m.name && ownerNames.indexOf(m.name) === -1) ownerNames.push(m.name);
    });
    if (ownerNames.indexOf('Con') === -1) ownerNames.push('Con');
    state.data.assets.forEach(function (a) {
      var ow = a.owner || 'Cả hai';
      if (ownerNames.indexOf(ow) === -1) ownerNames.push(ow);
    });
    var list = assetFilteredList();
    var html = pageHead('Tài sản & đầu tư', m.count + ' tài sản đang giữ · cập nhật giá gần nhất ' + fmtDate(assetLastUpdated()),
      '<button class="btn btn--secondary" type="button" data-act="open-asset-price-picker">' + icon('refresh', 17) + 'Cập nhật giá</button>' +
      '<button class="btn btn--primary" type="button" data-act="open-asset">' + icon('plus', 18) + 'Thêm tài sản</button>');

    html += '<section class="wealth-hero" aria-labelledby="wealthLabel">' +
      '<div class="wealth-head"><span class="wealth-kicker" id="wealthLabel">Tài sản ròng</span>' +
      '<div class="wealth-tools">' + assetEyeButton() + '</div></div>' +
      '<span class="wealth-amount ' + (state.amountsVisible ? '' : 'is-masked') + '" data-asset-amount data-value="' + m.netWorth + '" data-format="signed">' +
      assetValueHtml(m.netWorth, 'signed') + '</span>' +
      '<div class="wealth-breakdown">' +
      '<span><small>Tiền mặt</small><b data-asset-amount data-value="' + m.cash + '">' + assetValueHtml(m.cash) + '</b></span>' +
      '<span><small>Tài sản</small><b data-asset-amount data-value="' + m.totalValue + '">' + assetValueHtml(m.totalValue) + '</b></span>' +
      '<span><small>Phải thu</small><b data-asset-amount data-value="' + m.receivable + '">' + assetValueHtml(m.receivable) + '</b></span>' +
      '<span><small>Phải trả</small><b data-asset-amount data-value="' + m.payable + '">' + assetValueHtml(m.payable) + '</b></span>' +
      (m.creditUnpaid ? '<span><small>Nợ thẻ chưa trả</small><b class="is-expense" data-asset-amount data-value="' + m.creditUnpaid + '">' + assetValueHtml(m.creditUnpaid) + '</b></span>' : '') +
      '</div></section>';

    html += '<div class="stat-row stat-row--assets">' +
      '<article class="stat-card"><span class="stat-label">Giá trị hiện tại</span>' +
      '<span class="stat-value" data-asset-amount data-value="' + m.totalValue + '">' + assetValueHtml(m.totalValue) + '</span>' +
      '<span class="stat-sub">' + m.count + ' tài sản đang giữ</span></article>' +
      '<article class="stat-card"><span class="stat-label">Giá vốn còn lại</span>' +
      '<span class="stat-value" data-asset-amount data-value="' + m.totalCost + '">' + assetValueHtml(m.totalCost) + '</span>' +
      '<span class="stat-sub">Giá vốn của tài sản đang giữ · không trừ số dư tiền</span></article>' +
      '<article class="stat-card"><span class="stat-label">Lãi chưa thực hiện</span>' +
      '<span class="stat-value ' + (m.unrealized >= 0 ? 'is-income' : 'is-expense') + '" data-asset-amount data-value="' + m.unrealized + '" data-format="signed">' + assetValueHtml(m.unrealized, 'signed') + '</span>' +
      '<span class="stat-sub">Giá hiện tại − vốn còn lại</span></article>' +
      '<article class="stat-card"><span class="stat-label">Lãi đã thực hiện</span>' +
      '<span class="stat-value ' + (m.realized >= 0 ? 'is-income' : 'is-expense') + '" data-asset-amount data-value="' + m.realized + '" data-format="signed">' + assetValueHtml(m.realized, 'signed') + '</span>' +
      '<span class="stat-sub">Từ bán tài sản, rút tiền hoặc tất toán</span></article></div>';

    html += assetPendingTradesHtml();
    html += maturitySectionHtml();

    html += '<div class="section"><div class="section-head"><h2 class="section-title">Danh mục tài sản</h2>' +
      '<span class="section-note" id="assetListCount">' + list.length + ' mục</span></div>' +
      '<div class="search-field asset-search"><span class="search-icon" aria-hidden="true">' + icon('search', 18) + '</span>' +
      '<input class="input search-input" id="assetSearchInput" type="search" value="' + esc(state.assetSearch || '') + '" placeholder="Tìm tên, mã, người đứng tên…" autocomplete="off" aria-label="Tìm tài sản"></div>' +
      '<div class="asset-filter-row">' +
      '<div class="field asset-owner-filter"><span>Người đứng tên</span><select class="input" id="assetOwnerFilter" aria-label="Lọc tài sản theo người đứng tên">' +
      '<option value="all"' + (state.assetOwnerFilter === 'all' ? ' selected' : '') + '>Tất cả</option>' +
      ownerNames.map(function (owner) {
        return '<option value="' + esc(owner) + '"' + (state.assetOwnerFilter === owner ? ' selected' : '') + '>' + esc(owner) + '</option>';
      }).join('') + '</select></div>' +
      '<div class="field asset-sort-field"><span>Sắp xếp</span><select class="input" id="assetSortSelect" aria-label="Sắp xếp danh sách tài sản">' +
      '<option value="newest"' + (state.assetSort === 'maturity' ? '' : ' selected') + '>Mới nhất trước</option>' +
      '<option value="maturity"' + (state.assetSort === 'maturity' ? ' selected' : '') + '>Đáo hạn gần nhất</option>' +
      '</select></div></div>' +
      '<div class="chip-rail" role="group" aria-label="Lọc tài sản theo loại">' +
      filters.map(function (f) {
        return '<button class="chip" type="button" data-act="asset-filter" data-filter="' + f.id + '" aria-pressed="' + (state.assetFilter === f.id ? 'true' : 'false') + '">' + f.label + '</button>';
      }).join('') + '</div>' +
      '<div id="assetListWrap">' + assetListHtml(list) + '</div>' +
      '</div>';

    html += assetSplitHtml();
    return html;
  }

  function childReportCard() {
    if (!state.data.children.length) return '';
    var rows = state.data.children.map(function (c) {
      var m = childMetrics(c.id);
      return '<div class="person-report-row"><span class="avatar avatar--c1 avatar--sm">' + esc(initials(c.name)) + '</span>' +
        '<div class="person-text"><p class="person-name">' + esc(c.name) + '</p><p class="person-role">Hạn mức của con</p></div>' +
        '<div class="person-report-values"><span>Còn ' + money(m.available) + '</span><span class="is-expense">Đã dùng ' + money(m.activeUsed) + '</span></div></div>';
    }).join('');
    return '<div class="section"><div class="section-head"><h2 class="section-title">Con &amp; hạn mức</h2>' +
      '<button class="section-link" type="button" data-act="nav" data-view="children">Mở mục Con</button></div>' +
      '<div class="card card-pad">' + rows + '</div></div>';
  }

  function assetLastUpdated() {
    var latest = '';
    state.data.assets.forEach(function (a) {
      if (a.priceDate && (!latest || a.priceDate > latest)) latest = a.priceDate;
    });
    return latest || new Date().toISOString();
  }

  function openFeatureSheet(title, sub, body, foot, type) {
    state.featureType = type || '';
    var d = $('#featureSheet');
    if (!d) return;
    $('#featureTitle').textContent = title;
    $('#featureSub').textContent = sub || '';
    $('#featureBody').innerHTML = body;
    $('#featureFoot').innerHTML = foot || '<button class="btn btn--secondary" type="button" data-close>Đóng</button>';
    openDialog(d, '#featureBody input, #featureBody select, #featureBody textarea, #featureBody button, #featureFoot .btn');
    applyQueuedState(d);
    requestAnimationFrame(function () {
      paintAssetDom();
    });
  }

  function closeFeatureSheet() {
    closeDialog($('#featureSheet'));
  }

  function fieldValue(id) {
    var el = $('#' + id);
    return el ? el.value : '';
  }

  function fieldNumber(id) {
    return Number((fieldValue(id) || '').replace(/[^\d]/g, '')) || 0;
  }

  function moneyInputText(value) {
    var n = Number(value);
    if (!isFinite(n)) return '';
    return n.toLocaleString('vi-VN', { maximumFractionDigits: 4 });
  }

  function memberOptions(selected) {
    return state.members.map(function (m) {
      return '<option value="' + esc(m.id) + '"' + (m.id === (selected || state.user) ? ' selected' : '') + '>' + esc(m.name) + '</option>';
    }).join('');
  }

  function assetTypeOptions(selected) {
    return Object.keys(ASSET_TYPES).map(function (id) {
      return '<option value="' + id + '"' + (id === (selected || 'gold') ? ' selected' : '') + '>' + esc(ASSET_TYPES[id].label) + '</option>';
    }).join('');
  }


  var ASSET_UNITS = {
    gold: ['lượng', 'chỉ', 'gram'],
    realestate: ['căn', 'm²'],
    stock: ['cổ phần'],
    fund: ['CCQ'],
    saving: ['sổ'],
    depositCert: ['chứng chỉ', 'sổ'],
    crypto: ['BTC', 'ETH', 'coin'],
    vehicle: ['xe', 'chiếc'],
    other: ['đơn vị', 'món']
  };

  function ownerOptions(selected) {
    var list = ['Cả hai'];
    state.members.forEach(function (m) { if (list.indexOf(m.name) === -1) list.push(m.name); });
    if (list.indexOf('Con') === -1) list.push('Con');
    if (selected && list.indexOf(selected) === -1) list.unshift(selected);
    var current = selected || 'Cả hai';
    return list.map(function (name) {
      return '<option value="' + esc(name) + '"' + (name === current ? ' selected' : '') + '>' + esc(name) + '</option>';
    }).join('');
  }

  function unitOptions(type, selected) {
    var list = (ASSET_UNITS[type] || ASSET_UNITS.other).slice();
    var current = selected || list[0];
    if (list.indexOf(current) === -1) list.push(current);
    return list.map(function (unit) {
      return '<option value="' + esc(unit) + '"' + (unit === current ? ' selected' : '') + '>' + esc(unit) + '</option>';
    }).join('');
  }

  var ASSET_PLACES = ['Két tại nhà', 'Ngân hàng', 'Sàn chứng khoán', 'Công ty quản lý quỹ', 'Ví lạnh', 'Gửi xe'];

  function placeOptions(selected) {
    var isCustom = !!selected && ASSET_PLACES.indexOf(selected) === -1;
    var html = '<option value=""' + (!selected ? ' selected' : '') + '>— Chọn nơi giữ —</option>';
    html += ASSET_PLACES.map(function (place) {
      return '<option value="' + esc(place) + '"' + (place === selected ? ' selected' : '') + '>' + esc(place) + '</option>';
    }).join('');
    html += '<option value="__custom"' + (isCustom ? ' selected' : '') + '>Khác…</option>';
    return html;
  }

  function assetPlaceValue() {
    var value = fieldValue('fAssetPlace');
    if (value === '__custom') return fieldValue('fAssetPlaceCustom').trim();
    return value.trim();
  }

  function wireAssetForm() {
    var typeEl = $('#fAssetType');
    if (typeEl) {
      var initialType = typeEl.value;
      var syncTermNote = function () {
        var note = $('#fAssetMaturityNote');
        if (!note) return;
        if (!isTermAssetType(typeEl.value)) { note.hidden = true; return; }
        var termEl = $('#fAssetTerm');
        var dateEl = $('#fAssetDate');
        var months = termEl ? Math.round(Number(termEl.value) || 0) : 0;
        var start = dateEl ? dateEl.value : '';
        note.hidden = false;
        if (months <= 0) {
          note.innerHTML = icon('info', 16) + '<span>Không kỳ hạn: rút lúc nào cũng được, không có ngày đáo hạn.</span>';
        } else if (!start) {
          note.innerHTML = icon('info', 16) + '<span>Chọn ngày gửi để tính ngày đáo hạn.</span>';
        } else {
          var mat = addMonthsDay(start, months);
          note.innerHTML = icon('info', 16) + '<span>Đáo hạn <b>' + fmtDate(mat) + '</b> · ' + maturityText(mat) + '.</span>';
        }
      };
      var syncAssetType = function () {
        var unitEl = $('#fAssetUnit');
        var saving = typeEl.value === 'saving';
        var isTerm = isTermAssetType(typeEl.value);
        if (unitEl && typeEl.value !== initialType) unitEl.innerHTML = unitOptions(typeEl.value, saving ? 'sổ' : '');
        var unitWrap = $('#fAssetUnitWrap');
        var qtyWrap = $('#fAssetQtyWrap');
        var qtyLabel = $('#fAssetQtyLabel');
        var priceLabel = $('#fAssetPriceLabel');
        var investmentLabel = $('#fAssetInvestmentLabel');
        if (unitWrap) unitWrap.hidden = saving;
        if (qtyWrap) qtyWrap.hidden = saving;
        if (qtyLabel) qtyLabel.textContent = saving ? 'Số lượng' : 'Số lượng';
        if (priceLabel) priceLabel.textContent = saving ? 'Số dư hiện tại' : 'Giá hiện tại / đơn vị';
        if (investmentLabel) investmentLabel.textContent = saving ? 'Vốn gốc ban đầu' : 'Vốn đầu tư ban đầu (tổng)';
        var feeLabel = $('#fAssetFeeLabel');
        if (feeLabel) feeLabel.textContent = saving ? 'Phí mở sổ' : 'Phí mua / giao dịch';
        var termWrap = $('#fAssetTermWrap');
        var rateWrap = $('#fAssetRateWrap');
        if (termWrap) termWrap.hidden = !isTerm;
        if (rateWrap) rateWrap.hidden = !isTerm;
        var dateLabel = $('#fAssetDateLabel');
        if (dateLabel) dateLabel.textContent = isTerm ? 'Ngày gửi' : 'Ngày';
        syncTermNote();
      };
      typeEl.addEventListener('change', syncAssetType);
      var termEl = $('#fAssetTerm');
      if (termEl) termEl.addEventListener('change', syncTermNote);
      var dateEl = $('#fAssetDate');
      if (dateEl) dateEl.addEventListener('change', syncTermNote);
      syncAssetType();
    }
    var placeEl = $('#fAssetPlace');
    var wrap = $('#fAssetPlaceCustomWrap');
    if (placeEl) {
      var syncPlace = function () {
        if (wrap) wrap.hidden = placeEl.value !== '__custom';
        if (placeEl.value === '__custom') {
          var custom = $('#fAssetPlaceCustom');
          if (custom) custom.focus();
        }
      };
      placeEl.addEventListener('change', syncPlace);
      if (wrap) wrap.hidden = placeEl.value !== '__custom';
    }
    var sourceEl = $('#fAssetSource');
    var investmentWrap = $('#fAssetInitialInvestmentWrap');
    if (sourceEl && investmentWrap) {
      var syncInvestment = function () { investmentWrap.hidden = sourceEl.value !== 'outside'; };
      sourceEl.addEventListener('change', syncInvestment);
      syncInvestment();
    }
  }

  function openAssetForm() {
    var today = dateInputValue(new Date().toISOString());
    var body = '<div class="form-grid">' +
      '<label class="field"><span>Tên tài sản</span><input class="input" id="fAssetName" maxlength="80" placeholder="Ví dụ: Vàng SJC, FPT, căn hộ…"></label>' +
      '<label class="field"><span>Loại</span><select class="input" id="fAssetType">' + assetTypeOptions('gold') + '</select></label>' +
      '<label class="field"><span>Mã / ký hiệu <span class="opt">(không bắt buộc)</span></span><input class="input" id="fAssetSymbol" maxlength="20" placeholder="SJC, FPT, VHM…"></label>' +
      '<label class="field"><span>Người đứng tên</span><select class="input" id="fAssetOwner">' + ownerOptions('Cả hai') + '</select></label>' +
      '<label class="field" id="fAssetUnitWrap"><span>Đơn vị</span><select class="input" id="fAssetUnit">' + unitOptions('gold', 'lượng') + '</select></label>' +
      '<label class="field" id="fAssetQtyWrap"><span id="fAssetQtyLabel">Số lượng</span><input class="input" id="fAssetQty" inputmode="decimal" placeholder="1"></label>' +
      '<label class="field"><span id="fAssetPriceLabel">Giá hiện tại / đơn vị</span><input class="input" id="fAssetPrice" inputmode="numeric" placeholder="0"></label>' +
      '<label class="field"><span id="fAssetFeeLabel">Phí mua / giao dịch</span><input class="input" id="fAssetFee" inputmode="numeric" placeholder="0"></label>' +
      '<label class="field"><span id="fAssetDateLabel">Ngày</span><input class="input" id="fAssetDate" type="date" value="' + today + '"></label>' +
      '<div class="field form-grid-wide" id="fAssetTermWrap" hidden><span>Kỳ hạn</span><select class="input" id="fAssetTerm" hidden>' + termOptions(0) + '</select>' + termSegHtml(0) + '</div>' +
      '<label class="field" id="fAssetRateWrap" hidden><span>Lãi suất (%/năm)</span><input class="input" id="fAssetRate" inputmode="decimal" placeholder="Ví dụ: 4,8"></label>' +
      '<p class="form-note form-grid-wide" id="fAssetMaturityNote" hidden></p>' +
      '<label class="field"><span>Người mua / nhận</span><select class="input" id="fAssetPerson">' + memberOptions() + '</select></label>' +
      '<label class="field"><span>Nguồn hình thành</span><select class="input" id="fAssetSource">' +
      '<option value="fund">Quỹ chung — cần cả hai duyệt</option>' +
      '<option value="outside">Tiền ngoài sổ — không đổi số dư</option>' +
      '<option value="gift">Được tặng / không có vốn — không đổi số dư</option></select></label>' +
      '<label class="field" id="fAssetInitialInvestmentWrap" hidden><span id="fAssetInvestmentLabel">Vốn đầu tư ban đầu (tổng)</span><input class="input" id="fAssetInitialInvestment" inputmode="numeric" placeholder="Ví dụ: 580.400"></label>' +
      '<label class="field"><span>Nơi giữ</span><select class="input" id="fAssetPlace">' + placeOptions('') + '</select></label>' +
      '<label class="field" id="fAssetPlaceCustomWrap" hidden><span>Nơi giữ cụ thể</span><input class="input" id="fAssetPlaceCustom" maxlength="60" placeholder="Ví dụ: Két phòng ngủ"></label>' +
      '<label class="field form-grid-wide"><span>Ghi chú</span><input class="input" id="fAssetNote" maxlength="160" placeholder="Mục đích, ngày mua, người tặng…"></label>' +
      '</div><p class="form-note">' + icon('info', 16) + '<span>Sổ tiết kiệm nhập theo số dư và vốn gốc, không cần số lượng hay đơn giá. Tài sản đã có từ trước: chọn Tiền ngoài sổ để không đổi số dư. Mua bằng quỹ chung cần cả hai duyệt.</span></p>';
    openFeatureSheet('Thêm tài sản', 'Ghi nhận tài sản đang sở hữu hoặc tạo yêu cầu mua.', body,
      '<button class="btn btn--secondary" type="button" data-close>Đóng</button>' +
      '<button class="btn btn--primary" type="button" data-act="save-asset">' + icon('check', 17) + 'Lưu tài sản</button>', 'asset-form');
    wireAssetForm();
  }

  function saveAssetFromForm(btn) {
    var type = fieldValue('fAssetType');
    var isSaving = type === 'saving';
    var price = fieldNumber('fAssetPrice');
    var initialInvestment = fieldNumber('fAssetInitialInvestment');
    var isTerm = isTermAssetType(type);
    var interestRate = isTerm ? Number((fieldValue('fAssetRate') || '').replace(',', '.')) || 0 : 0;
    var values = {
      name: fieldValue('fAssetName').trim(), type: type,
      symbol: fieldValue('fAssetSymbol').trim(), owner: fieldValue('fAssetOwner').trim() || 'Cả hai',
      unit: isSaving ? 'sổ' : (fieldValue('fAssetUnit').trim() || 'đơn vị'), quantity: isSaving ? 1 : (Number(fieldValue('fAssetQty').replace(',', '.')) || 0),
      price: price, fee: fieldNumber('fAssetFee'),
      initialInvestment: isSaving && !initialInvestment ? price : initialInvestment, date: fieldValue('fAssetDate'),
      person: fieldValue('fAssetPerson'), source: fieldValue('fAssetSource'),
      place: assetPlaceValue(), note: fieldValue('fAssetNote').trim(),
      termMonths: isTerm ? (Number(fieldValue('fAssetTerm')) || 0) : 0,
      startDate: isTerm ? fieldValue('fAssetDate') : '',
      interestRate: interestRate
    };
    if (!validateFields([
      { el: $('#fAssetName'), ok: !!values.name, message: 'Nhập tên tài sản.' },
      { el: $('#fAssetQty'), ok: isSaving || values.quantity > 0, message: 'Nhập số lượng lớn hơn 0.' },
      { el: $('#fAssetPrice'), ok: values.price > 0, message: isSaving ? 'Nhập số dư lớn hơn 0.' : 'Nhập giá hiện tại lớn hơn 0.' },
      { el: $('#fAssetQty'), ok: isSaving || !assetNeedsIntegerQty({ type: type, unit: values.unit }) || Math.abs(values.quantity - Math.round(values.quantity)) <= 1e-9, message: 'Số lượng ' + values.unit + ' phải là số nguyên.' },
      { el: $('#fAssetRate'), ok: !isTerm || (interestRate >= 0 && interestRate <= 30), message: 'Lãi suất phải từ 0 đến 30 %/năm.' },
      { el: $('#fAssetDate'), ok: !(isTerm && values.termMonths > 0 && !values.startDate), message: 'Chọn ngày gửi để tính ngày đáo hạn.' }
    ])) return;
    runBusy(btn, 'Đang lưu…', async function () {
      try {
        await api.saveAsset(values);
        await refreshData(true);
        closeFeatureSheet();
        go('assets');
        toast(values.source === 'fund' ? 'Đã tạo yêu cầu mua tài sản' : 'Đã thêm tài sản');
      } catch (err) { fail(err); }
    });
  }

  function openAssetEditForm(assetId) {
    var asset = findAsset(assetId);
    if (!asset) return;
    state.featureId = assetId;
    var isTerm = isTermAssetType(asset.type);
    var termBlock = isTerm ? (
      '<div class="field form-grid-wide"><span>Kỳ hạn</span><select class="input" id="fAssetTerm" hidden>' + termOptions(asset.termMonths) + '</select>' + termSegHtml(asset.termMonths) + '</div>' +
      '<label class="field"><span>Ngày gửi</span><input class="input" id="fAssetDate" type="date" value="' + esc(asset.startDate ? dateInputValue(asset.startDate) : '') + '"></label>' +
      '<label class="field"><span>Lãi suất (%/năm)</span><input class="input" id="fAssetRate" inputmode="decimal" placeholder="Ví dụ: 4,8" value="' + esc(rateInputText(asset.interestRate)) + '"></label>' +
      '<p class="form-note form-grid-wide" id="fAssetMaturityNote"></p>'
    ) : '';
    var body = '<div class="form-grid">' +
      '<label class="field"><span>Tên tài sản</span><input class="input" id="fAssetName" maxlength="80" value="' + esc(asset.name) + '"></label>' +
      '<label class="field"><span>Loại</span><select class="input" id="fAssetType" disabled>' + assetTypeOptions(asset.type) + '</select></label>' +
      '<label class="field"><span>Mã / ký hiệu</span><input class="input" id="fAssetSymbol" maxlength="20" value="' + esc(asset.symbol || '') + '"></label>' +
      '<label class="field"><span>Người đứng tên</span><select class="input" id="fAssetOwner">' + ownerOptions(asset.owner || 'Cả hai') + '</select></label>' +
      '<label class="field" id="fAssetUnitWrap"><span>Đơn vị</span><select class="input" id="fAssetUnit"' + (Number(asset.quantity) > 0 ? ' disabled' : '') + '>' + unitOptions(asset.type, asset.unit || '') + '</select></label>' +
      termBlock +
      '<label class="field"><span>Nơi giữ</span><select class="input" id="fAssetPlace">' + placeOptions(asset.place || '') + '</select></label>' +
      '<label class="field" id="fAssetPlaceCustomWrap" hidden><span>Nơi giữ cụ thể</span><input class="input" id="fAssetPlaceCustom" maxlength="60" value="' + esc(asset.place || '') + '"></label>' +
      '<label class="field form-grid-wide"><span>Ghi chú</span><input class="input" id="fAssetNote" maxlength="160" value="' + esc(asset.note || '') + '"></label>' +
      '<p class="form-note form-grid-wide">' + icon('info', 16) + '<span>Loại không sửa được sau khi tạo. Đơn vị chỉ sửa khi số lượng đang là 0, để khỏi lệch số lượng và vốn.</span></p></div>';
    openFeatureSheet('Sửa tài sản', 'Cập nhật thông tin nhận diện của tài sản.', body,
      '<button class="btn btn--secondary" type="button" data-close>Đóng</button>' +
      '<button class="btn btn--primary" type="button" data-act="save-asset-edit">' + icon('check', 17) + 'Lưu thay đổi</button>', 'asset-edit-form');
    wireAssetForm();
  }

  function saveAssetEditFromForm(btn) {
    var asset0 = findAsset(state.featureId);
    var isTerm = !!asset0 && isTermAssetType(asset0.type);
    var values = {
      id: state.featureId, name: fieldValue('fAssetName').trim(), type: asset0 ? asset0.type : fieldValue('fAssetType'),
      symbol: fieldValue('fAssetSymbol').trim(), owner: fieldValue('fAssetOwner').trim(),
      unit: asset0 && Number(asset0.quantity) > 0 ? (asset0.unit || '') : fieldValue('fAssetUnit').trim(), place: assetPlaceValue(),
      note: fieldValue('fAssetNote').trim()
    };
    if (isTerm) {
      values.termMonths = Number(fieldValue('fAssetTerm')) || 0;
      values.startDate = fieldValue('fAssetDate');
      values.interestRate = Number((fieldValue('fAssetRate') || '').replace(',', '.')) || 0;
    }
    if (!validateFields([
      { el: $('#fAssetName'), ok: !!values.name, message: 'Nhập tên tài sản.' },
      { el: $('#fAssetRate'), ok: !isTerm || (values.interestRate >= 0 && values.interestRate <= 30), message: 'Lãi suất phải từ 0 đến 30 %/năm.' },
      { el: $('#fAssetDate'), ok: !(isTerm && values.termMonths > 0 && !values.startDate), message: 'Chọn ngày gửi để tính ngày đáo hạn.' }
    ])) return;
    runBusy(btn, 'Đang lưu…', async function () {
      try {
        await api.saveAsset(values);
        await refreshData(true);
        closeFeatureSheet();
        openAssetDetail(values.id);
        toast('Đã cập nhật tài sản');
      } catch (err) { fail(err); }
    });
  }

  function askDeleteAsset(assetId) {
    var asset = findAsset(assetId);
    if (!asset) return;
    state.featureId = assetId;
    openFeatureSheet('Xoá tài sản?', 'Tài sản và các giao dịch chưa phát sinh tiền sẽ bị xoá khỏi danh mục.', '<p class="purchase-q">Bạn đang xoá <b>' + esc(asset.name) + '</b>. Nếu tài sản đã có giao dịch tiền, hãy hoàn tác các giao dịch đó trước; hệ thống sẽ chặn xoá để tránh lệch quỹ.</p>',
      '<button class="btn btn--secondary" type="button" data-close>Giữ lại</button>' +
      '<button class="btn btn--danger-solid" type="button" data-act="confirm-delete-asset">' + icon('trash', 16) + 'Xoá tài sản</button>', 'asset-delete-confirm');
  }

  function confirmDeleteAsset(btn) {
    runBusy(btn, 'Đang xoá…', async function () {
      try {
        await api.deleteAsset(state.featureId);
        await refreshData(true);
        closeFeatureSheet();
        go('assets');
        toast('Đã xoá tài sản');
      } catch (err) { fail(err); }
    });
  }

  function undoAssetTrade(tradeId, btn) {
    var trade = findAssetTrade(tradeId);
    var assetId = trade ? trade.assetId : null;
    runBusy(btn, 'Đang tạo…', async function () {
      try {
        await api.requestAssetUndo(tradeId);
        await refreshData(true);
        if (assetId) openAssetDetail(assetId);
        toast('Đã tạo yêu cầu hoàn tác, cần cả hai duyệt');
      } catch (err) { fail(err); }
    });
  }

  function openAssetPricePicker() {
    var visibleAssets = sortAssetsNewestFirst(state.data.assets.filter(function (a) { return Number(a.quantity) > 0 || a.status === 'pending'; }));
    if (!visibleAssets.length) { toast('Chưa có tài sản để cập nhật giá.', true); return; }
    var body = '<div class="menu-list">' + visibleAssets.map(function (a) {
        var currentText = a.type === 'saving' ? 'Số dư sổ · ' + assetValueHtml(assetValue(a)) : fmtQty(a.quantity) + ' ' + esc(a.unit) + ' · ' + assetValueHtml(a.price) + ' / ' + esc(a.unit);
        return '<button class="menu-row" type="button" data-act="asset-price" data-id="' + esc(a.id) + '">' +
        '<span class="asset-mini-icon" style="--asset-color:' + assetTypeMeta(a.type).color + '">' + icon(assetTypeMeta(a.type).icon, 18) + '</span>' +
        '<span class="menu-row-main"><b>' + esc(a.name) + '</b><small>' + currentText + '</small></span>' +
        icon('chevron', 17) + '</button>';
    }).join('') + '</div>';
    openFeatureSheet('Cập nhật giá', 'Chọn tài sản cần cập nhật giá thị trường.', body,
      '<button class="btn btn--secondary btn--block" type="button" data-close>Đóng</button>', 'asset-price-picker');
  }

  function openAssetPriceForm(assetId, presetPrice) {
    var asset = findAsset(assetId);
    if (!asset) return;
    state.featureId = assetId;
    var today = dateInputValue(new Date().toISOString());
    var isSaving = asset.type === 'saving';
    var balance = assetValue(asset);
    var body = '<div class="detail-summary"><span class="asset-mini-icon" style="--asset-color:' + assetTypeMeta(asset.type).color + '">' + icon(assetTypeMeta(asset.type).icon, 18) + '</span>' +
      '<div><b>' + esc(asset.name) + '</b><p>' + (isSaving ? 'Số dư hiện tại ' + money(balance) : fmtQty(asset.quantity) + ' ' + esc(asset.unit)) + ' · cập nhật ' + fmtDate(asset.priceDate) + '</p></div></div>' +
      '<div class="field"><span>' + (isSaving ? 'Số dư mới của sổ' : 'Giá mới / đơn vị') + '</span><div class="amount-field">' +
        '<input id="fPrice" inputmode="numeric" autocomplete="off" placeholder="0" value="' + esc(moneyInputText(presetPrice || (isSaving ? balance : asset.price) || 0)) + '">' +
        '<span class="amount-unit" aria-hidden="true">₫</span></div></div>' +
      '<div class="field"><span>Ngày cập nhật</span><input class="input" id="fPriceDate" type="date" value="' + today + '"></div>' +
      '<p class="form-note">' + icon('info', 16) + '<span>' + (isSaving ? 'Cập nhật số dư sổ không tạo giao dịch rút tiền và không thay đổi quỹ chung.' : (asset.type === 'depositCert' ? 'Mệnh giá 100.000 ₫/chứng chỉ. Giá này dùng để tính giá trị đang giữ; bán lại cho VCBS có thể cao hơn do lãi tích luỹ. Cập nhật giá không cần duyệt và không ảnh hưởng số dư.' : 'Giá do bạn nhập tay. Cập nhật giá không cần duyệt và không ảnh hưởng số dư.')) + '</span></p>';
    openFeatureSheet(isSaving ? 'Cập nhật số dư' : 'Cập nhật giá', isSaving ? 'Nhập số tiền đang có trong sổ.' : 'Lưu giá thị trường mới cho tài sản.', body,
      '<button class="btn btn--secondary" type="button" data-close>Đóng</button>' +
      '<button class="btn btn--primary" type="button" data-act="save-asset-price">' + icon('check', 17) + (isSaving ? 'Lưu số dư' : 'Lưu giá') + '</button>', 'asset-price-form');
  }

  function saveAssetPriceFromForm(btn) {
    var price = fieldNumber('fPrice');
    if (!validateFields([
      { el: $('#fPrice'), ok: price > 0, message: 'Nhập giá lớn hơn 0.' },
      { el: $('#fPriceDate'), ok: !!fieldValue('fPriceDate'), message: 'Chọn ngày cập nhật.' }
    ])) return;
    runBusy(btn, 'Đang lưu…', async function () {
      try {
        await api.updateAssetPrice({ assetId: state.featureId, price: price, date: fieldValue('fPriceDate') });
        await refreshData(true);
        closeFeatureSheet();
        openAssetDetail(state.featureId);
        toast(findAsset(state.featureId) && findAsset(state.featureId).type === 'saving' ? 'Đã cập nhật số dư sổ' : 'Đã cập nhật giá');
      } catch (err) { fail(err); }
    });
  }

  function openAssetAdjustForm(assetId) {
    var asset = findAsset(assetId);
    if (!asset) return;
    state.featureId = assetId;
    var today = dateInputValue(new Date().toISOString());
    var body = '<div class="detail-summary"><span class="asset-mini-icon" style="--asset-color:' + assetTypeMeta(asset.type).color + '">' + icon(assetTypeMeta(asset.type).icon, 18) + '</span>' +
      '<div><b>' + esc(asset.name) + '</b><p>Đang ghi nhận ' + fmtQty(asset.quantity) + ' ' + esc(asset.unit) + '</p></div></div>' +
      '<div class="field"><span>Số lượng thực tế</span><input class="input" id="fAdjustQty" inputmode="decimal" value="' + asset.quantity + '"></div>' +
      '<div class="field"><span>Ngày điều chỉnh</span><input class="input" id="fAdjustDate" type="date" value="' + today + '"></div>' +
      '<div class="field"><span>Lý do <span class="opt">(không bắt buộc)</span></span><input class="input" id="fAdjustNote" maxlength="160" placeholder="Kiểm kê lại, sai số…"></div>' +
      '<p class="form-note">' + icon('info', 16) + '<span>Điều chỉnh chỉ đổi số lượng và vốn, không tạo giao dịch tiền. Giao dịch điều chỉnh vẫn hoàn tác được.</span></p>';
    openFeatureSheet('Điều chỉnh số lượng', 'Ghi lại số lượng thực tế của tài sản.', body,
      '<button class="btn btn--secondary" type="button" data-close>Đóng</button>' +
      '<button class="btn btn--primary" type="button" data-act="save-asset-adjust">' + icon('check', 17) + 'Lưu điều chỉnh</button>', 'asset-adjust-form');
  }

  function saveAssetAdjustFromForm(btn) {
    var qty = Number(fieldValue('fAdjustQty').replace(',', '.')) || 0;
    if (!validateFields([
      { el: $('#fAdjustQty'), ok: qty >= 0, message: 'Số lượng không hợp lệ.' },
      { el: $('#fAdjustDate'), ok: !!fieldValue('fAdjustDate'), message: 'Chọn ngày điều chỉnh.' }
    ])) return;
    runBusy(btn, 'Đang lưu…', async function () {
      try {
        await api.adjustAssetQuantity({ assetId: state.featureId, quantity: qty, date: fieldValue('fAdjustDate'), note: fieldValue('fAdjustNote').trim() });
        await refreshData(true);
        closeFeatureSheet();
        openAssetDetail(state.featureId);
        toast('Đã điều chỉnh số lượng');
      } catch (err) { fail(err); }
    });
  }

  function openSavingWithdrawalForm(assetId, kind, trade) {
    var asset = findAsset(assetId);
    if (!asset || asset.type !== 'saving') return;
    var balance = assetValue(asset);
    var reserved = assetReservedSavings(asset, trade && trade.id);
    var available = Math.max(0, balance - reserved);
    if (asset.quantity <= 0 || balance <= 0) { toast('Sổ này đã tất toán.', true); return; }
    if (kind === 'settle' && reserved > 0) { toast('Sổ đang có yêu cầu rút tiền chờ xử lý.', true); return; }
    if (kind === 'withdraw' && available <= 0) { toast('Số dư sổ đang được giữ cho yêu cầu rút khác.', true); return; }
    state.featureId = assetId;
    state.editingAssetTrade = trade ? trade.id : null;
    var isSettle = kind === 'settle';
    var amount = trade ? trade.quantity : (isSettle ? balance : '');
    var amountText = amount === '' || amount == null ? '' : moneyInputText(amount);
    var source = trade ? trade.source : 'fund';
    var body = '<div class="detail-summary"><span class="asset-mini-icon" style="--asset-color:' + assetTypeMeta(asset.type).color + '">' + icon(assetTypeMeta(asset.type).icon, 18) + '</span>' +
      '<div><b>' + esc(asset.name) + '</b><p>Số dư hiện tại ' + money(balance) + (isSettle ? '' : ' · còn có thể rút ' + money(available)) + '</p></div></div>' +
      '<label class="field"><span>' + (isSettle ? 'Số tiền nhận khi tất toán' : 'Số tiền cần rút') + '</span><div class="amount-field">' +
        '<input id="fSavingAmount" inputmode="numeric" autocomplete="off" value="' + esc(amountText) + '" placeholder="0">' +
        '<span class="amount-unit" aria-hidden="true">₫</span></div></label>' +
      '<label class="field"><span>Ngày thực hiện</span><input class="input" id="fSavingDate" type="date" value="' + (trade ? trade.date : dateInputValue(new Date().toISOString())) + '"></label>' +
      '<label class="field"><span>Tiền nhận vào đâu?</span><select class="input" id="fSavingSource">' +
        '<option value="fund"' + (source === 'fund' ? ' selected' : '') + '>Cộng vào quỹ chung</option>' +
        '<option value="outside"' + (source === 'outside' ? ' selected' : '') + '>Nhận ngoài hệ thống</option></select></label>' +
      '<label class="field"><span>Người nhận</span><select class="input" id="fSavingPerson">' + memberOptions(trade ? trade.person : state.user) + '</select></label>' +
      '<label class="field"><span>Ghi chú <span class="opt">(không bắt buộc)</span></span><input class="input" id="fSavingNote" maxlength="160" placeholder="Ví dụ: rút gốc linh hoạt, tất toán đến hạn…" value="' + (trade ? esc(trade.note || '') : '') + '"></label>' +
      '<p class="form-note">' + icon('info', 16) + '<span>' + (isSettle
        ? 'Tất toán sẽ đóng sổ và cộng tiền vào quỹ chung ngay, không cần duyệt. Lịch sử vẫn ghi người thực hiện và thời gian.'
        : 'Rút một phần sẽ giảm số dư và vốn gốc của sổ. Tiền được cộng vào quỹ chung ngay, không cần duyệt.') + '</span></p>';
    openFeatureSheet(trade ? 'Sửa yêu cầu' : (isSettle ? 'Tất toán sổ' : 'Rút tiền tiết kiệm'),
      isSettle ? 'Ghi nhận số tiền nhận khi đóng sổ.' : 'Ghi nhận số tiền rút khỏi sổ.', body,
      '<button class="btn btn--secondary" type="button" data-close>Đóng</button>' +
      '<button class="btn btn--primary" type="button" data-act="save-asset-trade">' + icon('check', 17) + (trade ? 'Lưu thay đổi' : (isSettle ? 'Ghi nhận tất toán' : 'Ghi nhận rút tiền')) + '</button>', 'asset-saving-withdrawal-form');
    state.featureId = assetId;
    state.featureTradeKind = kind;
  }

  function openAssetTradeForm(assetId, kind, trade) {
    var asset = findAsset(assetId);
    if (!asset) return;
    if (asset.type === 'saving' && (kind === 'withdraw' || kind === 'settle')) {
      openSavingWithdrawalForm(assetId, kind, trade);
      return;
    }
    state.featureId = assetId;
    state.editingAssetTrade = trade ? trade.id : null;
    kind = kind || 'buy';
    var isSell = kind === 'sell' || kind === 'gift_out' || kind === 'loss';
    var available = Math.max(0, (Number(asset.quantity) || 0) - assetReserved(asset));
    if (isSell && available <= 0) { toast('Không còn số lượng có thể bán hoặc cho đi.', true); return; }
    var isDepositCert = asset.type === 'depositCert';
    var title = trade ? 'Sửa giao dịch' : (kind === 'sell' ? (isDepositCert ? 'Bán lại chứng chỉ' : 'Bán tài sản') : (kind === 'gift_out' ? 'Cho / tặng tài sản' : (kind === 'loss' ? 'Ghi nhận mất / hỏng' : (isDepositCert ? 'Mua thêm chứng chỉ' : 'Mua thêm tài sản'))));
    var sourceLabel = kind === 'sell' ? 'Nơi nhận tiền' : 'Nguồn tiền';
    var sourceOptions = kind === 'sell'
      ? '<option value="fund">Về quỹ chung</option><option value="outside">Tiền ngoài sổ</option>'
      : '<option value="fund">Trừ quỹ chung</option><option value="outside">Tiền ngoài sổ</option>';
    var body = '<div class="detail-summary"><span class="asset-mini-icon" style="--asset-color:' + assetTypeMeta(asset.type).color + '">' + icon(assetTypeMeta(asset.type).icon, 18) + '</span>' +
      '<div><b>' + esc(asset.name) + '</b><p>' + fmtQty(asset.quantity) + ' ' + esc(asset.unit) + ' đang giữ' +
      (kind === 'sell' ? ' · có thể bán ' + fmtQty(available) : '') + '</p></div></div>' +
      '<div class="form-grid">' +
      '<label class="field"><span>' + (isDepositCert ? 'Số chứng chỉ' : 'Số lượng') + '</span><input class="input" id="fTradeQty" inputmode="decimal" placeholder="0" value="' + (trade ? trade.quantity : '') + '"></label>' +
      '<label class="field"><span>' + (isDepositCert ? 'Giá / chứng chỉ' : 'Đơn giá') + '</span><input class="input" id="fTradePrice" inputmode="numeric" value="' + esc(moneyInputText(trade ? trade.price : asset.price)) + '"></label>' +
      '<label class="field"><span>Phí</span><input class="input" id="fTradeFee" inputmode="numeric" placeholder="0" value="' + esc(trade && trade.fee ? moneyInputText(trade.fee) : '') + '"></label>' +
      '<label class="field"><span>Ngày</span><input class="input" id="fTradeDate" type="date" value="' + (trade ? trade.date : dateInputValue(new Date().toISOString())) + '"></label>' +
      (kind === 'buy' || kind === 'sell' ? '<label class="field"><span>' + sourceLabel + '</span><select class="input" id="fTradeSource">' + sourceOptions + '</select></label>' : '') +
      '<label class="field"><span>' + (kind === 'sell' ? 'Người bán' : 'Người mua / nhận') + '</span><select class="input" id="fTradePerson">' + memberOptions() + '</select></label>' +
      '<label class="field form-grid-wide"><span>Ghi chú</span><input class="input" id="fTradeNote" maxlength="160" placeholder="Lý do, nơi nhận tiền…" value="' + (trade ? esc(trade.note || '') : '') + '"></label>' +
      '</div>' +
      (kind === 'buy' ? '<label class="switch-row"><input type="checkbox" id="fTradeUrgent"><span><b>Duyệt gấp</b><small>Một người duyệt trước, người còn lại xác nhận; tiền chỉ chuyển khi bấm xác nhận đã mua.</small></span></label>' : '') +
      '<p class="form-note">' + icon('info', 16) + '<span>' +
      (kind === 'buy' ? 'Mua bằng tiền ngoài sổ được ghi nhận ngay. Mua từ quỹ chung chỉ được tính sau khi đủ duyệt và xác nhận.' :
        kind === 'sell' ? 'Bán sẽ trừ tài sản và cộng tiền vào quỹ ngay, không cần duyệt. Không thể bán vượt số đang có.' :
        'Khoản cho / tặng hoặc mất / hỏng không làm đổi số dư.') +
      (isDepositCert ? ' <br>Chứng chỉ tiền gửi VCB có mệnh giá 100.000 ₫/chứng chỉ. Giá bán lại do VCBS chốt theo lãi tích luỹ nên có thể cao hơn mệnh giá — nhập đúng giá trên sao kê.' : '') + '</span></p>';
    openFeatureSheet(title, 'Ghi nhận giao dịch cho ' + asset.name + '.', body,
      '<button class="btn btn--secondary" type="button" data-close>Đóng</button>' +
      '<button class="btn btn--primary" type="button" data-act="save-asset-trade">' + icon('check', 17) + (trade ? 'Lưu thay đổi' : (kind === 'buy' ? 'Gửi giao dịch' : (kind === 'sell' ? 'Ghi nhận bán' : 'Ghi nhận'))) + '</button>', 'asset-trade-form');
    state.featureId = assetId;
    state.featureTradeKind = kind;
  }

  function saveAssetTradeFromForm(btn) {
    var asset = findAsset(state.featureId);
    var kind = state.featureTradeKind || 'buy';
    if (!asset) return;
    if (asset.type === 'saving' && (kind === 'withdraw' || kind === 'settle')) {
      var amount = fieldNumber('fSavingAmount');
      var savingBalance = assetValue(asset);
      var savingReserved = assetReservedSavings(asset, state.editingAssetTrade);
      if (!validateFields([
        { el: $('#fSavingAmount'), ok: amount > 0, message: 'Nhập số tiền lớn hơn 0.' },
        { el: $('#fSavingAmount'), ok: kind !== 'withdraw' || amount <= savingBalance - savingReserved + 0.5, message: 'Số tiền rút vượt quá số dư còn có thể rút.' },
        { el: $('#fSavingDate'), ok: !!fieldValue('fSavingDate'), message: 'Chọn ngày thực hiện.' }
      ])) return;
      if (kind === 'settle' && savingReserved > 0.5) { showFormError('Sổ đang có yêu cầu rút tiền chờ xử lý.'); return; }
      var savingValues = {
        assetId: asset.id, kind: kind, quantity: amount, price: asset.price, fee: 0,
        date: fieldValue('fSavingDate'), source: fieldValue('fSavingSource'),
        person: fieldValue('fSavingPerson'), note: fieldValue('fSavingNote').trim(), urgent: false
      };
      var savingTradeId = state.editingAssetTrade;
      runBusy(btn, savingTradeId ? 'Đang lưu…' : 'Đang gửi…', async function () {
        try {
          var savingRes;
          if (savingTradeId) {
            savingValues.id = savingTradeId;
            savingRes = await api.updateAssetTrade(savingValues);
          } else {
            savingRes = await api.saveAssetTrade(savingValues);
          }
          await refreshData(true);
          closeFeatureSheet();
          if (savingTradeId) {
            openAssetDetail(asset.id);
            toast('Đã cập nhật yêu cầu rút tiền');
          } else {
            go('assets');
            toast(savingRes.trade && savingRes.trade.status === 'done' ? 'Đã ghi nhận rút tiền' : 'Đã gửi yêu cầu để duyệt');
          }
        } catch (err) { fail(err); }
      });
      return;
    }
    var qty = Number(fieldValue('fTradeQty').replace(',', '.')) || 0;
    var price = fieldNumber('fTradePrice');
    var available = Math.max(0, (Number(asset.quantity) || 0) - assetReserved(asset));
    if (!validateFields([
      { el: $('#fTradeQty'), ok: qty > 0, message: 'Nhập số lượng lớn hơn 0.' },
      { el: $('#fTradeQty'), ok: !assetNeedsIntegerQty(asset) || Math.abs(qty - Math.round(qty)) <= 1e-9, message: 'Số lượng ' + asset.unit + ' phải là số nguyên.' },
      { el: $('#fTradeQty'), ok: (kind !== 'sell' && kind !== 'gift_out' && kind !== 'loss') || qty <= available, message: 'Chỉ còn ' + fmtQty(available) + ' ' + asset.unit + ' có thể dùng.' },
      { el: $('#fTradePrice'), ok: !(price <= 0 && kind !== 'gift_out' && kind !== 'loss'), message: 'Nhập đơn giá lớn hơn 0.' },
      { el: $('#fTradeDate'), ok: !!fieldValue('fTradeDate'), message: 'Chọn ngày giao dịch.' }
    ])) return;
    var values = {
      assetId: asset.id, kind: kind, quantity: qty, price: price, fee: fieldNumber('fTradeFee'),
      date: fieldValue('fTradeDate'), source: fieldValue('fTradeSource') || 'outside',
      person: fieldValue('fTradePerson'), note: fieldValue('fTradeNote').trim(),
      urgent: $('#fTradeUrgent') ? $('#fTradeUrgent').checked : false
    };
    var editingTradeId = state.editingAssetTrade;
    runBusy(btn, editingTradeId ? 'Đang lưu…' : 'Đang gửi…', async function () {
      try {
        var res;
        if (editingTradeId) {
          values.id = editingTradeId;
          res = await api.updateAssetTrade(values);
        } else {
          res = await api.saveAssetTrade(values);
        }
        await refreshData(true);
        closeFeatureSheet();
        if (editingTradeId) {
          openAssetDetail(asset.id);
          toast('Đã cập nhật giao dịch');
        } else {
          go('assets');
          toast(res.trade && res.trade.status === 'done' ? 'Đã ghi nhận giao dịch' : 'Đã gửi giao dịch để duyệt');
        }
      } catch (err) { fail(err); }
    });
  }

  function openAssetDetail(assetId) {
    var asset = findAsset(assetId);
    if (!asset) return;
    state.featureId = assetId;
    var meta = assetTypeMeta(asset.type);
    var value = assetValue(asset);
    var pl = assetUnrealized(asset);
    var trades = state.data.assetTrades.filter(function (t) { return t.assetId === assetId; })
      .sort(function (a, b) { return atTime(b.date) - atTime(a.date); });
    var prices = (asset.priceHistory || []).slice().reverse();
    var isSaving = asset.type === 'saving';
    var termMonths = Math.round(Number(asset.termMonths) || 0);
    var interestRate = Number(asset.interestRate) || 0;
    var maturity = assetMaturity(asset);
    var expectedInterest = assetExpectedInterest(asset);
    var showTerm = isTermAssetType(asset.type) && (termMonths > 0 || !!asset.startDate || interestRate > 0);
    var body = '<div class="asset-detail-head"><span class="asset-icon asset-icon--lg" style="--asset-color:' + meta.color + '">' + icon(meta.icon, 26) + '</span>' +
      '<div class="asset-detail-copy"><h3>' + esc(asset.name) + '</h3><p>' + esc(meta.label) + ' · ' + esc(asset.owner || 'Cả hai') +
      ' · ' + esc(asset.place || 'Chưa ghi nơi giữ') + '</p></div>' +
      statusChip(isSaving ? (asset.quantity > 0 ? 'Đang gửi' : 'Đã tất toán') : (asset.status === 'pending' ? 'Chờ mua' : (asset.quantity > 0 ? 'Đang giữ' : 'Đã đóng')), isSaving ? (asset.quantity > 0 ? 'ok' : 'muted') : (asset.status === 'pending' ? 'wait' : (asset.quantity > 0 ? 'ok' : 'muted'))) + '</div>' +
      '<div class="asset-detail-value"><small>' + (isSaving ? 'Số dư hiện tại' : 'Giá trị hiện tại') + '</small><b data-asset-amount data-value="' + value + '">' + assetValueHtml(value) + '</b>' +
      '<span class="' + (pl >= 0 ? 'is-income' : 'is-expense') + '" data-asset-amount data-value="' + pl + '" data-format="signed">' + assetSignedText(pl) + '</span><span> ' + (isSaving ? 'so với vốn gốc' : 'chưa thực hiện') + '</span></div>' +
      '<div class="detail-kv">' +
      (isSaving ? '<div><span>Số dư hiện tại</span><b data-asset-amount data-value="' + value + '">' + assetValueHtml(value) + '</b></div>' :
      '<div><span>Số lượng</span><b>' + fmtQty(asset.quantity) + ' ' + esc(asset.unit) + '</b></div>' +
      '<div><span>Giá / đơn vị</span><b data-asset-amount data-value="' + asset.price + '">' + assetValueHtml(asset.price) + '</b></div>') +
      '<div><span>Giá vốn còn lại</span><b data-asset-amount data-value="' + asset.cost + '">' + assetValueHtml(asset.cost) + '</b></div>' +
      '<div><span>Lãi đã thực hiện</span><b data-asset-amount data-value="' + (asset.realized || 0) + '" data-format="signed">' + assetValueHtml(asset.realized || 0, 'signed') + '</b></div>' +
      (showTerm ? (
        '<div><span>Kỳ hạn</span><b>' + termLabel(termMonths) + '</b></div>' +
        (asset.startDate ? '<div><span>Ngày gửi</span><b>' + fmtDate(asset.startDate) + '</b></div>' : '') +
        (maturity ? '<div><span>Đáo hạn</span><b>' + fmtDate(maturity) + '</b><span>' + maturityText(maturity) + '</span></div>' : '') +
        (interestRate > 0 ? '<div><span>Lãi suất</span><b>' + rateInputText(interestRate) + ' %/năm</b></div>' : '') +
        (expectedInterest > 0 ? '<div><span>Lãi dự kiến</span><b data-asset-amount data-value="' + expectedInterest + '">' + assetValueHtml(expectedInterest) + '</b><span>cả kỳ hạn</span></div>' : '')
      ) : '') +
      '</div>' +
      (asset.note ? '<p class="detail-note">' + esc(asset.note) + '</p>' : '') +
      '<div class="detail-section"><div class="detail-section-head"><h4>' + (isSaving ? 'Lịch sử số dư' : 'Lịch sử giá') + '</h4><span>Cập nhật ' + fmtDate(asset.priceDate) + '</span></div>' +
      '<div class="price-history">' + prices.map(function (p) {
        return '<div><span>' + fmtDate(p.date) + '</span><b data-asset-amount data-value="' + p.price + '">' + assetValueHtml(p.price) + '</b></div>';
      }).join('') + '</div></div>' +
      '<div class="detail-section"><div class="detail-section-head"><h4>Giao dịch</h4><span>' + trades.length + ' lần</span></div>' +
      (trades.length ? '<div class="trade-list">' + trades.map(assetTradeCard).join('') + '</div>' : '<p class="section-empty">Chưa có giao dịch.</p>') + '</div>';

    var foot = '<button class="btn btn--secondary" type="button" data-act="asset-edit" data-id="' + esc(asset.id) + '">Sửa</button>' +
      (isSaving ? '<button class="btn btn--secondary" type="button" data-act="asset-price" data-id="' + esc(asset.id) + '">' + icon('pencil', 16) + 'Cập nhật số dư</button>' +
      (asset.quantity > 0 ? '<button class="btn btn--secondary" type="button" data-act="asset-trade" data-id="' + esc(asset.id) + '" data-kind="withdraw">Rút một phần</button>' +
      '<button class="btn btn--primary" type="button" data-act="asset-trade" data-id="' + esc(asset.id) + '" data-kind="settle">' + icon('check', 16) + 'Tất toán sổ</button>' : '') +
      '<button class="btn btn--ghost btn--sm" type="button" data-act="asset-delete" data-id="' + esc(asset.id) + '">Xoá tài sản</button>' :
      '<button class="btn btn--secondary" type="button" data-act="asset-price" data-id="' + esc(asset.id) + '">' + icon('pencil', 16) + 'Cập nhật giá</button>' +
      '<button class="btn btn--secondary" type="button" data-act="asset-trade" data-id="' + esc(asset.id) + '" data-kind="sell">' + (asset.type === 'depositCert' ? 'Bán lại' : 'Bán') + '</button>' +
      '<button class="btn btn--primary" type="button" data-act="asset-trade" data-id="' + esc(asset.id) + '" data-kind="buy">' + icon('plus', 16) + 'Mua thêm</button>' +
      '<button class="btn btn--ghost btn--sm" type="button" data-act="asset-trade" data-id="' + esc(asset.id) + '" data-kind="gift_out">Cho / tặng</button>' +
      '<button class="btn btn--ghost btn--sm" type="button" data-act="asset-trade" data-id="' + esc(asset.id) + '" data-kind="loss">Mất / hỏng</button>' +
      '<button class="btn btn--ghost btn--sm" type="button" data-act="asset-adjust" data-id="' + esc(asset.id) + '">Điều chỉnh số lượng</button>' +
      '<button class="btn btn--ghost btn--sm" type="button" data-act="asset-delete" data-id="' + esc(asset.id) + '">Xoá tài sản</button>');
    openFeatureSheet('Chi tiết tài sản', 'Thông tin, lịch sử giá và giao dịch.', body, foot, 'asset-detail');
  }

  function assetOverviewCard() {
    if (!state.data.assets.length) return '';
    var m = assetMetrics();
    return '<section class="section"><div class="section-head"><div class="section-title-row"><h2 class="section-title">Tài sản ròng</h2>' +
      '<span class="section-note">Cập nhật ' + fmtDate(assetLastUpdated()) + '</span></div>' +
      '<button class="section-link" type="button" data-act="nav" data-view="assets">Mở tài sản</button></div>' +
      '<div class="card card-pad wealth-mini"><div class="wealth-mini-copy"><span>Tài sản ròng của gia đình</span>' +
      '<b data-asset-amount data-value="' + m.netWorth + '" data-format="signed">' + assetValueHtml(m.netWorth, 'signed') + '</b>' +
      '<small>Tiền mặt + tài sản + phải thu − phải trả' + (m.creditUnpaid ? ' − nợ thẻ' : '') + '</small></div>' +
      '<div class="wealth-mini-stats"><span><small>Giá trị tài sản</small><b data-asset-amount data-value="' + m.totalValue + '">' + assetValueHtml(m.totalValue) + '</b></span>' +
      '<span><small>Lãi chưa thực hiện</small><b class="' + (m.unrealized >= 0 ? 'is-income' : 'is-expense') + '" data-asset-amount data-value="' + m.unrealized + '" data-format="signed">' + assetSignedText(m.unrealized) + '</b></span></div></div></section>';
  }

  /* ========================= WEALTH: CHILDREN ========================= */

  var CHILD_REQUEST_LABELS = {
    pending: { label: 'Chờ duyệt', tone: 'wait' },
    approved: { label: 'Đã duyệt, chờ mua', tone: 'info' },
    purchased: { label: 'Đã mua', tone: 'ok' },
    rejected: { label: 'Bị từ chối', tone: 'bad' },
    cancelled: { label: 'Đã huỷ', tone: 'muted' },
    refund_pending: { label: 'Đã mua, chờ hoàn tiền', tone: 'warn' },
    refunded: { label: 'Đã hoàn tiền', tone: 'ok' }
  };

  function childRequestCard(row, parentMode) {
    var child = findChild(row.childId);
    var st = CHILD_REQUEST_LABELS[row.status] || CHILD_REQUEST_LABELS.pending;
    var actions = '';
    var urgentAck = row.urgent && row.status === 'approved' && row.urgentBy !== state.user &&
      row.agreed[state.user] !== true && !row.urgentAck;
    var urgentPending = row.urgent && !row.urgentAck;
    if (parentMode) {
      if (row.status === 'pending') {
        if (row.overLimit) {
          actions = '<button class="btn btn--primary btn--sm" type="button" data-act="open-allowance" data-child="' + esc(row.childId) + '">' + icon('plus', 14) + 'Cấp thêm hạn mức</button>' +
            '<button class="btn btn--ghost btn--sm" type="button" data-act="reject-child" data-id="' + esc(row.id) + '">Từ chối</button>';
        } else {
          actions = '<button class="btn btn--secondary btn--sm" type="button" data-act="approve-child" data-id="' + esc(row.id) + '">' + icon('check', 15) + 'Duyệt</button>' +
            '<button class="btn btn--ghost btn--sm" type="button" data-act="urgent-child" data-id="' + esc(row.id) + '">' + icon('bolt', 14) + 'Duyệt gấp</button>' +
            '<button class="btn btn--ghost btn--sm" type="button" data-act="reject-child" data-id="' + esc(row.id) + '">Từ chối</button>';
        }
      } else if (row.status === 'approved') {
        if (urgentAck) {
          actions = '<button class="btn btn--secondary btn--sm" type="button" data-act="ack-child-urgent-yes" data-id="' + esc(row.id) + '">Xác nhận gấp</button>' +
            '<button class="btn btn--ghost btn--sm" type="button" data-act="ack-child-urgent-no" data-id="' + esc(row.id) + '">Phản đối</button>';
        } else if (urgentPending) {
          actions = '<span class="trade-wait">' + icon('clock', 13) + 'Chờ người còn lại xác nhận gấp</span>';
        } else {
          actions = '<button class="btn btn--secondary btn--sm" type="button" data-act="complete-child" data-id="' + esc(row.id) + '">Xác nhận đã mua</button>';
        }
      } else if (row.status === 'purchased') {
        actions = '<button class="btn btn--ghost btn--sm" type="button" data-act="refund-child" data-id="' + esc(row.id) + '">Yêu cầu hoàn tiền</button>';
      } else if (row.status === 'refund_pending') {
        actions = '<button class="btn btn--secondary btn--sm" type="button" data-act="confirm-refund" data-id="' + esc(row.id) + '">Xác nhận đã nhận lại tiền</button>';
      }
    } else {
      if (row.status === 'approved') {
        if (urgentPending) {
          actions = '<span class="trade-wait">' + icon('clock', 13) + 'Chờ bố mẹ xác nhận gấp</span>';
        } else {
          actions = '<button class="btn btn--secondary btn--sm" type="button" data-act="complete-child" data-id="' + esc(row.id) + '">Đã mua</button>';
        }
      }
      if (row.status === 'pending' || row.status === 'approved') {
        actions += '<button class="btn btn--ghost btn--sm" type="button" data-act="cancel-child" data-id="' + esc(row.id) + '">Huỷ yêu cầu</button>';
      } else if (row.status === 'purchased') {
        actions = '<button class="btn btn--ghost btn--sm" type="button" data-act="refund-child" data-id="' + esc(row.id) + '">Yêu cầu hoàn tiền</button>';
      }
    }
    var allocations = row.allocations || [];
    var deductions = row.deductions || [];
    var allocTotal = allocations.reduce(function (sum, d) { return sum + (Number(d.amount) || 0); }, 0);
    var deductedTotal = deductions.reduce(function (sum, d) { return sum + (Number(d.amount) || 0); }, 0);
    var missing = Math.max(0, (Number(row.amount) || 0) - allocTotal);
    return '<div class="child-request">' +
      '<div class="child-request-head"><div><b>' + esc(row.title) + '</b>' +
      '<p>' + esc(child ? child.name : 'Con') + ' · ' + fmtDate(row.date) + ' · ' + esc(categoryLabel(row.category || 'other', 'expenses')) + '</p></div>' +
      '<strong>' + money(row.amount) + '</strong></div>' +
      '<div class="child-request-foot">' + statusChip(st.label, st.tone) +
      ((row.status === 'pending' || row.status === 'approved') ? approvalChipsHtml(row.agreed) : '') +
      (row.status === 'refund_pending' ? refundChipsHtml(row.refundAgreed) : '') +
      (row.urgent ? '<span class="mini-status is-warn"' + pillPadStyle('bolt', 12) + '>' + icon('bolt', 12) + 'Duyệt gấp</span>' : '') +
      (row.urgentAck === 'ok' ? '<span class="mini-status is-ok">Đã xác nhận gấp</span>' : '') +
      (row.urgentAck === 'no' ? '<span class="mini-status is-bad">Phản đối gấp</span>' : '') +
      (row.overLimit ? '<span class="mini-status is-warn">Vượt hạn mức</span>' : '') +
      ((row.status === 'pending' || row.status === 'approved') && allocTotal ? '<span class="child-request-alloc">Giữ chỗ ' + money(allocTotal) + '</span>' : '') +
      ((row.status === 'purchased' || row.status === 'refund_pending') && deductedTotal ? '<span class="child-request-alloc">Đã trừ ' + money(deductedTotal) + '</span>' : '') +
      (row.status === 'refunded' ? '<span class="child-request-alloc">Đã hoàn ' + money(row.amount) + '</span>' : '') +
      (row.overLimit && missing ? '<span class="child-request-alloc is-warn">Cần cấp thêm ' + money(missing) + '</span>' : '') +
      (actions ? '<div class="trade-actions">' + actions + '</div>' : '') + '</div></div>';
  }

  function childCardHtml(child) {
    var m = childMetrics(child.id);
    var pct = m.total ? Math.min(100, Math.round((m.activeUsed / m.total) * 100)) : 0;
    return '<article class="child-card"><div class="child-card-head"><span class="avatar avatar--c' + (state.data.children.indexOf(child) % 6) + '">' + esc(initials(child.name)) + '</span>' +
      '<div><h3>' + esc(child.name) + '</h3><p>' + esc(child.role) + '</p></div>' +
      '<button class="btn btn--ghost btn--sm" type="button" data-act="open-child" data-id="' + esc(child.id) + '">Xem</button></div>' +
      '<div class="child-balance"><span>Còn có thể xin</span><b>' + money(m.available) + '</b></div>' +
      '<div class="child-progress"><span style="width:' + pct + '%"></span></div>' +
      '<div class="child-card-meta"><span>Đã dùng ' + money(m.activeUsed) + '</span><span>Giữ chỗ ' + money(m.reserved) + '</span></div>' +
      '<button class="section-link child-link" type="button" data-act="preview-child" data-id="' + esc(child.id) + '">Xem như con</button></article>';
  }

  function renderChildren() {
    var kids = state.data.children || [];
    var total = kids.reduce(function (s, c) { return s + childMetrics(c.id).total; }, 0);
    var used = kids.reduce(function (s, c) { return s + childMetrics(c.id).used; }, 0);
    var available = kids.reduce(function (s, c) { return s + childMetrics(c.id).available; }, 0);
    var contributed = kids.reduce(function (s, c) { return s + childMetrics(c.id).contributed; }, 0);
    var pendingRequests = state.data.childRequests.filter(function (r) { return r.status === 'pending' || r.status === 'approved' || r.status === 'refund_pending'; });
    var pendingContribs = state.data.contributions.filter(function (c) { return c.status === 'pending'; });
    var html = pageHead('Con', kids.length + ' tài khoản con · hạn mức là mức tối đa được xin, không phải tiền đã cấp.',
      '<button class="btn btn--secondary" type="button" data-act="open-parent-child-request">' + icon('plus', 17) + 'Tạo yêu cầu</button>' +
      '<button class="btn btn--secondary" type="button" data-act="open-child-account">' + icon('child', 17) + 'Thêm con</button>' +
      '<button class="btn btn--primary" type="button" data-act="open-allowance">' + icon('plus', 18) + 'Cấp hạn mức</button>');
    html += '<div class="stat-row stat-row--children">' +
      '<article class="stat-card"><span class="stat-label">Tổng hạn mức</span><span class="stat-value">' + money(total) + '</span><span class="stat-sub">Đang còn hiệu lực</span></article>' +
      '<article class="stat-card"><span class="stat-label">Đã dùng</span><span class="stat-value is-expense">' + money(used) + '</span><span class="stat-sub">Đã mua và trừ hạn mức</span></article>' +
      '<article class="stat-card"><span class="stat-label">Còn có thể xin</span><span class="stat-value is-income">' + money(available) + '</span><span class="stat-sub">Sau khi trừ giữ chỗ</span></article>' +
      '<article class="stat-card"><span class="stat-label">Con đã đóng góp</span><span class="stat-value">' + money(contributed) + '</span><span class="stat-sub">Đã nhận vào quỹ chung</span></article></div>';
    html += '<div class="child-grid">' + (kids.length ? kids.map(childCardHtml).join('') : emptyState({ icon: 'child', title: 'Chưa có tài khoản con', text: 'Tạo tài khoản con để đặt hạn mức và duyệt chi tiêu riêng.' })) + '</div>';
    html += '<div class="section"><div class="section-head"><h2 class="section-title">Yêu cầu của con</h2><span class="section-note">' + pendingRequests.length + ' đang xử lý</span></div>' +
      (pendingRequests.length ? '<div class="request-stack">' + pendingRequests.map(function (r) { return childRequestCard(r, true); }).join('') + '</div>'
        : '<div class="card card-pad"><p class="section-empty">Không có yêu cầu nào đang chờ.</p></div>') + '</div>';
    html += '<div class="section"><div class="section-head"><h2 class="section-title">Đóng góp chờ xác nhận</h2><span class="section-note">' + pendingContribs.length + '</span></div>' +
      (pendingContribs.length ? '<div class="request-stack">' + pendingContribs.map(function (c) {
        var child = findChild(c.childId);
        return '<div class="child-request"><div class="child-request-head"><div><b>' + esc(child ? child.name : 'Con') + '</b><p>' + fmtDate(c.date) + ' · ' + esc(c.note || 'Đóng góp') + '</p></div><strong>' + money(c.amount) + '</strong></div>' +
          '<div class="child-request-foot">' + statusChip('Chờ xác nhận', 'wait') +
          '<div class="trade-actions"><button class="btn btn--secondary btn--sm" type="button" data-act="confirm-contribution" data-id="' + esc(c.id) + '">Xác nhận đã nhận tiền</button></div></div></div>';
      }).join('') + '</div>' : '<div class="card card-pad"><p class="section-empty">Không có đóng góp đang chờ.</p></div>') + '</div>';
    return html;
  }

  function openChildAccountForm() {
    var body = '<div class="field"><span>Tên của con</span><input class="input" id="fChildName" maxlength="40" placeholder="Ví dụ: Bé An"></div>' +
      '<div class="field"><span>Mô tả / tuổi</span><input class="input" id="fChildRole" maxlength="40" placeholder="Ví dụ: Con gái · 10 tuổi"></div>' +
      '<div class="field"><span>Tên đăng nhập</span><input class="input" id="fChildUsername" maxlength="40" autocomplete="off" placeholder="be-an"></div>' +
      '<div class="field"><span>Mật khẩu ban đầu</span><div class="password-wrap"><input class="input" id="fChildPassword" type="password" maxlength="64" autocomplete="new-password" placeholder="Ít nhất 6 ký tự"><button class="password-eye" type="button" data-password-toggle="fChildPassword" aria-label="Hiện mật khẩu" aria-pressed="false">Hiện</button></div></div>' +
      '<div class="field"><span>Email đăng nhập <span class="opt">(không bắt buộc)</span></span><input class="input" id="fChildEmail" type="email" inputmode="email" maxlength="80" placeholder="bean@giadinh.vn"></div>' +
      '<p class="form-note">' + icon('lock', 16) + '<span>Con đăng nhập bằng tên đăng nhập hoặc email. Tài khoản con chỉ nhận dữ liệu của chính con; bố mẹ có thể khoá hoặc đặt lại mật khẩu sau.</span></p>';
    openFeatureSheet('Thêm tài khoản con', 'Tạo không gian riêng cho con trong gia đình.', body,
      '<button class="btn btn--secondary" type="button" data-close>Đóng</button>' +
      '<button class="btn btn--primary" type="button" data-act="save-child-account">' + icon('check', 17) + 'Tạo tài khoản</button>', 'child-account-form');
  }

  function saveChildAccountFromForm(btn) {
    var name = fieldValue('fChildName').trim();
    var childUsername = fieldValue('fChildUsername').trim();
    var childPassword = fieldValue('fChildPassword');
    if (!validateFields([
      { el: $('#fChildName'), ok: !!name, message: 'Nhập tên của con.' },
      { el: $('#fChildUsername'), ok: !!childUsername, message: 'Nhập tên đăng nhập cho con.' },
      { el: $('#fChildPassword'), ok: childPassword.length >= 6, message: 'Mật khẩu cần ít nhất 6 ký tự.' }
    ])) return;
    runBusy(btn, 'Đang tạo…', async function () {
      try {
        await api.saveChild({ name: name, role: fieldValue('fChildRole').trim() || 'Con', username: fieldValue('fChildUsername').trim(), password: fieldValue('fChildPassword'), email: fieldValue('fChildEmail').trim() });
        await refreshData(true);
        closeFeatureSheet();
        toast('Đã tạo tài khoản con');
      } catch (err) { fail(err); }
    });
  }

  function openAllowanceForm(childId) {
    var child = childId ? findChild(childId) : null;
    var options = state.data.children.map(function (c) {
      return '<option value="' + esc(c.id) + '"' + (child && child.id === c.id ? ' selected' : '') + '>' + esc(c.name) + '</option>';
    }).join('');
    var body = '<div class="field"><span>Tài khoản con</span><select class="input" id="fAllowChild">' + options + '</select></div>' +
      '<div class="field"><span>Tên khoản hạn mức</span><input class="input" id="fAllowLabel" maxlength="60" value="Cấp thêm"></div>' +
      '<div class="field"><span>Số tiền</span><input class="input" id="fAllowAmount" inputmode="numeric" placeholder="0"></div>' +
      '<div class="field"><span>Hạn sử dụng</span><select class="input" id="fAllowExpiry"><option value="1d">1 ngày</option><option value="1w">1 tuần</option><option value="1m" selected>1 tháng</option><option value="1y">1 năm</option><option value="custom">Đến ngày cụ thể</option><option value="">Không thời hạn</option></select></div>' +
      '<div class="field" id="fAllowCustomWrap" hidden><span>Ngày hết hạn</span><input class="input" id="fAllowCustom" type="date"></div>' +
      '<div class="field"><span>Tự cấp lại</span><select class="input" id="fAllowPeriod"><option value="extra" selected>Không tự cấp lại</option><option value="weekly">Hàng tuần</option><option value="monthly">Hàng tháng</option><option value="yearly">Hàng năm</option></select></div>' +
      '<p class="form-note">' + icon('info', 16) + '<span>Hạn mức chỉ là mức tối đa con được xin. Nếu chọn tự cấp lại, khi khoản hạn mức hết hạn hệ thống sẽ sinh một kỳ mới cùng số tiền. Cấp hạn mức không trừ quỹ.</span></p>';
    openFeatureSheet('Cấp hạn mức', 'Đặt mức tối đa cho một khoảng thời gian.', body,
      '<button class="btn btn--secondary" type="button" data-close>Đóng</button>' +
      '<button class="btn btn--primary" type="button" data-act="save-allowance">' + icon('check', 17) + 'Lưu hạn mức</button>', 'allowance-form');
  }

  function expiryFromSelect(value) {
    if (!value) return '';
    if (value === 'custom') return fieldValue('fAllowCustom');
    var d = new Date();
    if (value === '1d') d.setDate(d.getDate() + 1);
    if (value === '1w') d.setDate(d.getDate() + 7);
    if (value === '1m') d.setMonth(d.getMonth() + 1);
    if (value === '1y') d.setFullYear(d.getFullYear() + 1);
    return dateInputValue(d.toISOString());
  }

  function saveAllowanceFromForm(btn) {
    var amount = fieldNumber('fAllowAmount');
    var allowanceExpiry = fieldValue('fAllowExpiry');
    if (!validateFields([
      { el: $('#fAllowAmount'), ok: amount > 0, message: 'Nhập hạn mức lớn hơn 0.' },
      { el: $('#fAllowCustom'), ok: allowanceExpiry !== 'custom' || !!fieldValue('fAllowCustom'), message: 'Chọn ngày hết hạn.' }
    ])) return;
    runBusy(btn, 'Đang lưu…', async function () {
      try {
        await api.saveAllowance({ childId: fieldValue('fAllowChild'), label: fieldValue('fAllowLabel').trim(), amount: amount, expiresAt: expiryFromSelect(fieldValue('fAllowExpiry')), period: fieldValue('fAllowPeriod') || 'extra' });
        await refreshData(true);
        closeFeatureSheet();
        toast('Đã cấp hạn mức');
      } catch (err) { fail(err); }
    });
  }

  function allowanceHtml(child) {
    var list = state.data.allowances.filter(function (a) { return a.childId === child.id; }).slice().sort(function (a, b) {
      var aExp = a.expiresAt || '';
      var bExp = b.expiresAt || '';
      if (!aExp && bExp) return 1;
      if (aExp && !bExp) return -1;
      return String(aExp).localeCompare(String(bExp)) || String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
    });
    var m = childMetrics(child.id);
    var firstActive = m.active[0] || null;
    return '<div class="detail-section"><div class="detail-section-head"><h4>Hạn mức</h4><span>' + list.length + ' khoản · trừ gần hết hạn trước</span></div>' +
      '<div class="allowance-totals"><span>Đã dùng <b>' + money(m.used) + '</b></span>' +
      '<span>Trong đó đã dùng khoản hết hạn <b>' + money(m.expiredUsed) + '</b></span>' +
      '<span>Đang giữ chỗ <b>' + money(m.reserved) + '</b></span>' +
      '<span>Đã hết hạn <b>' + money(m.expired) + '</b></span></div>' +
      (list.length ? '<div class="allowance-list">' + list.map(function (a) {
        var expired = a.expiresAt && toDate(a.expiresAt) && toDate(a.expiresAt).getTime() < new Date().setHours(0, 0, 0, 0);
        var remain = Math.max(0, (Number(a.amount) || 0) - (Number(a.used) || 0));
        return '<div class="allowance-row' + (expired ? ' is-expired' : '') + '"><div><b>' + esc(a.label) + '</b>' +
          '<p>' + (a.expiresAt ? 'Hết hạn ' + fmtDate(a.expiresAt) : 'Không thời hạn') + '</p></div>' +
          '<div class="allowance-values"><b>' + money(remain) + '</b><small>còn lại / ' + money(a.amount) + '</small></div>' +
          statusChip(expired ? 'Hết hạn' : (a === firstActive ? 'Trừ trước' : 'Đang hiệu lực'), expired ? 'muted' : (a === firstActive ? 'info' : 'ok')) + '</div>';
      }).join('') + '</div>' : '<p class="section-empty">Chưa có hạn mức.</p>') + '</div>';
  }

  function openChildSelfPasswordForm() {
    var body = '<div class="field"><span>Mật khẩu hiện tại</span><div class="password-wrap"><input class="input" id="fChildCurrentPassword" type="password" maxlength="64" autocomplete="current-password"><button class="password-eye" type="button" data-password-toggle="fChildCurrentPassword" aria-label="Hiện mật khẩu" aria-pressed="false">Hiện</button></div></div>' +
      '<div class="field"><span>Mật khẩu mới</span><div class="password-wrap"><input class="input" id="fChildSelfNewPassword" type="password" maxlength="64" autocomplete="new-password" placeholder="Ít nhất 6 ký tự"><button class="password-eye" type="button" data-password-toggle="fChildSelfNewPassword" aria-label="Hiện mật khẩu" aria-pressed="false">Hiện</button></div></div>' +
      '<div class="field"><span>Nhập lại mật khẩu mới</span><div class="password-wrap"><input class="input" id="fChildSelfNewPasswordConfirm" type="password" maxlength="64" autocomplete="new-password"><button class="password-eye" type="button" data-password-toggle="fChildSelfNewPasswordConfirm" aria-label="Hiện mật khẩu" aria-pressed="false">Hiện</button></div></div>' +
      '<p class="form-note">' + icon('lock', 16) + '<span>Mật khẩu chỉ dùng cho tài khoản con. Bố mẹ vẫn có thể đặt lại nếu con quên.</span></p>';
    openFeatureSheet('Đổi mật khẩu', 'Cập nhật mật khẩu đăng nhập của con.', body,
      '<button class="btn btn--secondary" type="button" data-close>Đóng</button>' +
      '<button class="btn btn--primary" type="button" data-act="save-child-self-password">' + icon('check', 17) + 'Lưu mật khẩu</button>', 'child-self-password-form');
  }

  function saveChildSelfPasswordFromForm(btn) {
    var current = fieldValue('fChildCurrentPassword');
    var pass = fieldValue('fChildSelfNewPassword');
    var confirm = fieldValue('fChildSelfNewPasswordConfirm');
    if (!validateFields([
      { el: $('#fChildCurrentPassword'), ok: !!current, message: 'Nhập mật khẩu hiện tại.' },
      { el: $('#fChildSelfNewPassword'), ok: pass.length >= 6, message: 'Mật khẩu mới cần ít nhất 6 ký tự.' },
      { el: $('#fChildSelfNewPasswordConfirm'), ok: pass === confirm, message: 'Mật khẩu nhập lại chưa khớp.' }
    ])) return;
    runBusy(btn, 'Đang lưu…', async function () {
      try {
        await api.changeChildPassword(current, pass);
        closeFeatureSheet();
        toast('Đã đổi mật khẩu');
      } catch (err) { fail(err); }
    });
  }

  function openChildPasswordForm(childId) {
    var child = findChild(childId);
    if (!child) return;
    state.featureChildId = childId;
    var body = '<div class="detail-summary"><span class="avatar avatar--lg">' + esc(initials(child.name)) + '</span><div><b>' + esc(child.name) + '</b><p>Tên đăng nhập: ' + esc(child.username || '—') + '</p></div></div>' +
      '<div class="field"><span>Mật khẩu mới</span><div class="password-wrap"><input class="input" id="fChildNewPassword" type="password" maxlength="64" autocomplete="new-password" placeholder="Ít nhất 6 ký tự"><button class="password-eye" type="button" data-password-toggle="fChildNewPassword" aria-label="Hiện mật khẩu" aria-pressed="false">Hiện</button></div></div>' +
      '<div class="field"><span>Nhập lại mật khẩu</span><div class="password-wrap"><input class="input" id="fChildNewPasswordConfirm" type="password" maxlength="64" autocomplete="new-password"><button class="password-eye" type="button" data-password-toggle="fChildNewPasswordConfirm" aria-label="Hiện mật khẩu" aria-pressed="false">Hiện</button></div></div>' +
      '<p class="form-note">' + icon('lock', 16) + '<span>Chỉ bố mẹ đặt lại được mật khẩu. Con có thể đổi mật khẩu của mình trong phần tài khoản.</span></p>';
    openFeatureSheet('Đặt lại mật khẩu', 'Cập nhật mật khẩu đăng nhập cho con.', body,
      '<button class="btn btn--secondary" type="button" data-close>Đóng</button>' +
      '<button class="btn btn--primary" type="button" data-act="save-child-password">' + icon('check', 17) + 'Lưu mật khẩu</button>', 'child-password-form');
  }

  function saveChildPasswordFromForm(btn) {
    var pass = fieldValue('fChildNewPassword');
    var confirm = fieldValue('fChildNewPasswordConfirm');
    if (!validateFields([
      { el: $('#fChildNewPassword'), ok: pass.length >= 6, message: 'Mật khẩu cần ít nhất 6 ký tự.' },
      { el: $('#fChildNewPasswordConfirm'), ok: pass === confirm, message: 'Mật khẩu nhập lại chưa khớp.' }
    ])) return;
    runBusy(btn, 'Đang lưu…', async function () {
      try {
        await api.setChildPassword(state.featureChildId, pass);
        await refreshData(true);
        closeFeatureSheet();
        toast('Đã đặt lại mật khẩu');
      } catch (err) { fail(err); }
    });
  }

  function toggleChildActiveFromButton(btn) {
    var child = findChild(state.featureChildId);
    if (!child) return;
    var next = child.active === false;
    runBusy(btn, 'Đang lưu…', async function () {
      try {
        await api.setChildActive(child.id, next);
        await refreshData(true);
        openChildDetail(child.id);
        toast(next ? 'Đã mở khoá tài khoản con' : 'Đã khoá tài khoản con');
      } catch (err) { fail(err); }
    });
  }

  function openChildDetail(childId) {
    var child = findChild(childId);
    if (!child) return;
    state.featureChildId = childId;
    var m = childMetrics(childId);
    var requests = state.data.childRequests.filter(function (r) { return r.childId === childId; })
      .sort(function (a, b) { return atTime(b.createdAt) - atTime(a.createdAt); });
    var contributors = state.data.contributions.filter(function (c) { return c.childId === childId; });
    var body = '<div class="asset-detail-head"><span class="avatar avatar--lg">' + esc(initials(child.name)) + '</span>' +
      '<div class="asset-detail-copy"><h3>' + esc(child.name) + '</h3><p>' + esc(child.role) + ' · ' + esc(child.email) + ' · ' + esc(child.username || '') + ' · ' + (child.active === false ? 'Đã khoá' : 'Đang hoạt động') + '</p></div></div>' +
      '<div class="child-summary"><span><small>Còn có thể xin</small><b>' + money(m.available) + '</b></span>' +
      '<span><small>Đã dùng</small><b>' + money(m.used) + '</b></span><span><small>Giữ chỗ</small><b>' + money(m.reserved) + '</b></span>' +
      '<span><small>Đã đóng góp</small><b>' + money(m.contributed) + '</b></span></div>' +
      allowanceHtml(child) +
      '<div class="detail-section"><div class="detail-section-head"><h4>Yêu cầu chi tiêu</h4><span>' + requests.length + '</span></div>' +
      (requests.length ? '<div class="request-stack">' + requests.map(function (r) { return childRequestCard(r, true); }).join('') + '</div>' : '<p class="section-empty">Chưa có yêu cầu.</p>') + '</div>' +
      '<div class="detail-section"><div class="detail-section-head"><h4>Đóng góp</h4><span>' + contributors.length + '</span></div>' +
      (contributors.length ? contributors.map(function (c) {
        return '<div class="contribution-row"><span>' + fmtDate(c.date) + ' · ' + esc(c.note || 'Đóng góp') + '</span><b>' + money(c.amount) + '</b>' +
          statusChip(c.status === 'received' ? 'Đã nhận' : 'Chờ xác nhận', c.status === 'received' ? 'ok' : 'wait') + '</div>';
      }).join('') : '<p class="section-empty">Chưa có đóng góp.</p>') + '</div>' +
      '<button class="btn btn--secondary btn--block" type="button" data-act="preview-child" data-id="' + esc(child.id) + '">' + icon('eye', 17) + 'Xem như con</button>';
    openFeatureSheet(child.name, 'Hạn mức, yêu cầu và đóng góp của con.', body,
      '<button class="btn btn--secondary" type="button" data-close>Đóng</button>' +
      '<button class="btn btn--ghost" type="button" data-act="child-password">Đặt lại mật khẩu</button>' +
      '<button class="btn btn--ghost" type="button" data-act="child-toggle">' + (child.active === false ? 'Mở khoá' : 'Khoá') + ' tài khoản</button>' +
      '<button class="btn btn--primary" type="button" data-act="open-allowance" data-child="' + esc(child.id) + '">' + icon('plus', 16) + 'Cấp hạn mức</button>', 'child-detail');
  }

  function contributionRow(c, childMode) {
    var st = c.status === 'received' ? { label: 'Đã nhận', tone: 'ok' } : (c.status === 'rejected' ? { label: 'Bị từ chối', tone: 'bad' } : { label: 'Chờ xác nhận', tone: 'wait' });
    return '<div class="child-request"><div class="child-request-head"><div><b>' + (childMode ? 'Đóng góp' : (findChild(c.childId) ? findChild(c.childId).name : 'Con')) + '</b>' +
      '<p>' + fmtDate(c.date) + ' · ' + esc(c.note || 'Không ghi chú') + '</p></div><strong>' + money(c.amount) + '</strong></div>' +
      '<div class="child-request-foot">' + statusChip(st.label, st.tone) + '</div></div>';
  }

  function openChildRequestForm(childId, parentMode) {
    var targetId = childId || state.childId;
    if (parentMode && !findChild(targetId)) targetId = state.data.children[0] ? state.data.children[0].id : '';
    var options = parentMode ? state.data.children.map(function (c) {
      return '<option value="' + esc(c.id) + '"' + (c.id === targetId ? ' selected' : '') + '>' + esc(c.name) + '</option>';
    }).join('') : '';
    var m = childMetrics(targetId);
    var body = (parentMode
      ? '<label class="field"><span>Tạo cho</span><select class="input" id="fChildPick">' + options + '</select></label>'
      : '') +
      '<div class="form-grid">' +
      '<label class="field form-grid-wide"><span>Tên món</span><input class="input" id="fChildTitle" maxlength="70" placeholder="Ví dụ: Sách bài tập"></label>' +
      '<label class="field"><span>Số tiền</span><input class="input" id="fChildAmount" inputmode="numeric" placeholder="0"></label>' +
      '<label class="field"><span>Nhóm chi</span><select class="input" id="fChildCategory">' +
      ['education', 'shopping', 'entertainment', 'food', 'other'].map(function (id) { return '<option value="' + id + '">' + esc(categoryLabel(id, 'expenses')) + '</option>'; }).join('') +
      '</select></label><label class="field form-grid-wide"><span>Lý do</span><textarea class="textarea" id="fChildReason" rows="3" maxlength="200" placeholder="Vì sao cần khoản này?"></textarea></label></div>' +
      '<p class="form-note">' + icon('info', 16) + '<span>Còn có thể xin <b>' + money(m.available) + '</b>. Khoản vượt hạn mức vẫn gửi được; bố mẹ sẽ cấp thêm hạn mức trước khi duyệt.</span></p>';
    openFeatureSheet(parentMode ? 'Tạo yêu cầu chi cho con' : 'Xin chi tiêu',
      parentMode ? 'Bố mẹ tạo trước; hai người vẫn cần duyệt.' : 'Gửi yêu cầu để bố mẹ duyệt.', body,
      '<button class="btn btn--secondary" type="button" data-close>Đóng</button>' +
      '<button class="btn btn--primary" type="button" data-act="save-child-request">' + icon('check', 17) + 'Gửi yêu cầu</button>', 'child-request-form');
    state.featureChildId = targetId;
    state.featureParentChildRequest = !!parentMode;
  }

  function saveChildRequestFromForm(btn) {
    var amount = fieldNumber('fChildAmount');
    var title = fieldValue('fChildTitle').trim();
    if (!validateFields([
      { el: $('#fChildTitle'), ok: !!title, message: 'Nhập tên món.' },
      { el: $('#fChildAmount'), ok: amount > 0, message: 'Nhập số tiền lớn hơn 0.' }
    ])) return;
    var parentMode = !!state.featureParentChildRequest;
    var targetId = parentMode ? (fieldValue('fChildPick') || state.featureChildId) : state.childId;
    var m = childMetrics(targetId);
    runBusy(btn, 'Đang gửi…', async function () {
      try {
        var payload = { title: title, amount: amount, category: fieldValue('fChildCategory'), reason: fieldValue('fChildReason').trim(), date: dateInputValue(new Date().toISOString()) };
        if (parentMode) payload.childId = targetId;
        await api.addChildRequest(payload);
        await refreshData(true);
        closeFeatureSheet();
        toast(amount > m.available ? 'Đã gửi — khoản này vượt hạn mức, cần cấp thêm trước khi duyệt' : 'Đã gửi yêu cầu');
      } catch (err) { fail(err); }
    });
  }

  function openContributionForm() {
    var m = childMetrics(state.childId);
    var body = '<div class="field"><span>Số tiền đóng góp</span><input class="input" id="fContribAmount" inputmode="numeric" placeholder="0"></div>' +
      '<div class="field"><span>Ghi chú</span><input class="input" id="fContribNote" maxlength="100" placeholder="Ví dụ: tiền mừng tuổi"></div>' +
      '<div class="field"><span>Ngày</span><input class="input" id="fContribDate" type="date" value="' + dateInputValue(new Date().toISOString()) + '"></div>' +
      '<p class="form-note">' + icon('info', 16) + '<span>Bố mẹ cần xác nhận đã nhận tiền. Khoản này chỉ cộng vào quỹ khi đủ hai người xác nhận.</span></p>';
    openFeatureSheet('Đóng góp cho gia đình', 'Cảm ơn con đã chia sẻ.', body,
      '<button class="btn btn--secondary" type="button" data-close>Đóng</button>' +
      '<button class="btn btn--primary" type="button" data-act="save-contribution">' + icon('check', 17) + 'Gửi đóng góp</button>', 'contribution-form');
  }

  function saveContributionFromForm(btn) {
    var amount = fieldNumber('fContribAmount');
    if (!validateFields([
      { el: $('#fContribAmount'), ok: amount > 0, message: 'Nhập số tiền đóng góp.' },
      { el: $('#fContribDate'), ok: !!fieldValue('fContribDate'), message: 'Chọn ngày đóng góp.' }
    ])) return;
    runBusy(btn, 'Đang gửi…', async function () {
      try {
        await api.addContribution({ amount: amount, note: fieldValue('fContribNote').trim(), date: fieldValue('fContribDate') });
        await refreshData(true);
        closeFeatureSheet();
        toast('Đã gửi đóng góp, chờ bố mẹ xác nhận');
      } catch (err) { fail(err); }
    });
  }

  function childSafetyFallbackHtml() {
    return pageHead('Không gian của con', 'Màn hình gia đình không hiển thị cho tài khoản con.') +
      fakeBalanceHtml() +
      '<p class="form-note">' + icon('lock', 16) + '<span>Đây là thông tin giả để kiểm tra hệ thống, không phải số thật.</span></p>';
  }

  function restrictedViewHtml() {
    var note = state.decoyNote || 'Số liệu số dư là dữ liệu giả để thử nghiệm hệ thống.';
    return pageHead('Chế độ xem thử nghiệm', 'Chỉ bố mẹ (Luật hoặc Thương) mới xem được số liệu thật của gia đình.') +
      '<section class="card card-pad">' +
      '<p class="req-note is-bad">' + icon('lock', 15) + esc(note) + '</p>' +
      '<p class="section-foot">Tài khoản này không đạt đủ hai lớp: quyền đọc bảng dữ liệu gia đình ở nguồn, và danh tính bố mẹ ' +
      '(tên Luật hoặc Thương, vai cha hoặc mẹ). Toàn bộ số dư, thu chi, tài sản, vay nợ, ngân sách, báo cáo và thị trường đã bị ẩn.</p>' +
      '</section>' +
      fakeBalanceHtml();
  }

  function fakeBalanceHtml() {
    var note = state.data.fakeBalanceNote || 'Đây là thông tin giả để kiểm tra hệ thống, không phải số thật.';
    return '<section class="fake-balance-card" role="note" aria-label="Số dư giả để kiểm tra hệ thống">' +
      '<div class="fake-balance-head"><span>Số dư thử nghiệm</span><span class="fake-balance-badge">Số giả</span></div>' +
      '<span class="fake-balance-amount">' + money(state.data.fakeBalance) + '</span>' +
      '<p class="fake-balance-note">' + icon('info', 15) + '<span>' + esc(note) + '</span></p></section>';
  }

  async function previewChild(childId) {
    if (state.busy) return;
    try {
      var data = await api.loadChild(childId);
      state.childPreview = true;
      state.childReturnView = state.view;
      applyData(data);
      state.childPreview = true;
      state.view = 'child-home';
      closeFeatureSheet();
      render();
      window.scrollTo(0, 0);
      toast('Đang xem giao diện của con');
    } catch (err) { fail(err); }
  }

  async function exitChildPreview() {
    if (!state.childPreview) return;
    try {
      var data = await api.load();
      state.childPreview = false;
      state.childMode = false;
      state.childId = null;
      applyData(data);
      state.view = state.childReturnView || 'children';
      render();
      window.scrollTo(0, 0);
      toast('Đã quay lại sổ gia đình');
    } catch (err) { fail(err); }
  }

  function renderChildHome() {
    var m = childMetrics(state.childId);
    var requests = state.data.childRequests.slice().sort(function (a, b) { return atTime(b.createdAt) - atTime(a.createdAt); });
    var html = pageHead('Của con', state.childPreview ? 'Đang xem như con · chỉ dữ liệu an toàn.' : 'Hạn mức và các khoản con đã xin.',
      '<button class="btn btn--secondary" type="button" data-act="open-contribution">' + icon('gift', 17) + 'Đóng góp</button>' +
      '<button class="btn btn--primary" type="button" data-act="open-child-request">' + icon('plus', 18) + 'Xin chi tiêu</button>');
    html += '<section class="child-hero"><div class="child-hero-head"><span class="child-hero-label">Còn có thể xin</span>' +
      '<span class="child-hero-avatar">' + esc(String(state.profile && state.profile.name || 'Con').charAt(0)) + '</span></div>' +
      '<span class="child-hero-amount">' + money(m.available) + '</span>' +
      '<p>Hạn mức tối đa còn lại sau khi trừ các yêu cầu đang chờ.</p>' +
      '<div class="child-hero-meter"><span style="width:' + (m.total ? Math.min(100, Math.round((m.used / m.total) * 100)) : 0) + '%"></span></div>' +
      '<div class="child-hero-foot"><span>Đã dùng ' + money(m.used) + '</span><span>Đang giữ chỗ ' + money(m.reserved) + '</span></div></section>';
    html += '<div class="stat-row stat-row--child">' +
      '<article class="stat-card"><span class="stat-label">Hạn mức còn hiệu lực</span><span class="stat-value">' + money(m.total) + '</span><span class="stat-sub">Tổng các khoản</span></article>' +
      '<article class="stat-card"><span class="stat-label">Đã dùng</span><span class="stat-value is-expense">' + money(m.used) + '</span><span class="stat-sub">Gồm cả khoản đã hết hạn</span></article>' +
      '<article class="stat-card"><span class="stat-label">Đang giữ chỗ</span><span class="stat-value">' + money(m.reserved) + '</span><span class="stat-sub">Cho yêu cầu chờ duyệt</span></article>' +
      '<article class="stat-card"><span class="stat-label">Đã hết hạn</span><span class="stat-value ' + (m.expired ? 'is-expense' : '') + '">' + money(m.expired) + '</span><span class="stat-sub">Phần còn lại không dùng được</span></article>' +
      '</div>';
    html += '<div class="section"><div class="section-head"><h2 class="section-title">Hạn mức của con</h2></div>' +
      allowanceHtml(state.profile) + '</div>';
    html += '<div class="section"><div class="section-head"><h2 class="section-title">Yêu cầu của con</h2><span class="section-note">' + requests.length + '</span></div>' +
      (requests.length ? '<div class="request-stack">' + requests.map(function (r) { return childRequestCard(r, false); }).join('') + '</div>' : '<div class="card card-pad"><p class="section-empty">Con chưa gửi yêu cầu nào.</p></div>') + '</div>';
    html += '<div class="child-demo-foot"><span>Đây là không gian riêng của con. Con chỉ thấy hạn mức của mình; bố mẹ thấy hạn mức của tất cả các con.</span>' +
      (state.childPreview ? '<button class="section-link" type="button" data-act="exit-child-preview">Thoát chế độ xem</button>' : '<span>Chế độ tài khoản con</span>') + '</div>';
    return html;
  }

  function renderChildContribute() {
    var m = childMetrics(state.childId);
    var list = state.data.contributions.slice().sort(function (a, b) { return atTime(b.date) - atTime(a.date); });
    var html = pageHead('Đóng góp', state.childPreview ? 'Đang xem như con · đóng góp của con.' : 'Cảm ơn con đã chia sẻ với gia đình.',
      '<button class="btn btn--primary" type="button" data-act="open-contribution">' + icon('plus', 18) + 'Gửi đóng góp</button>');
    html += '<section class="child-hero child-hero--contribute"><span class="child-hero-label">Tổng đã đóng góp</span>' +
      '<span class="child-hero-amount">' + money(m.contributed) + '</span><p>Khoản đóng góp chỉ cộng vào quỹ khi cả bố và mẹ xác nhận đã nhận tiền.</p></section>';
    html += '<div class="section"><div class="section-head"><h2 class="section-title">Lịch sử đóng góp</h2></div>' +
      (list.length ? '<div class="request-stack">' + list.map(function (c) { return contributionRow(c, true); }).join('') + '</div>' : '<div class="card card-pad"><p class="section-empty">Con chưa đóng góp lần nào.</p></div>') + '</div>';
    html += '<div class="child-demo-foot"><span>Khoản đóng góp chưa đủ xác nhận sẽ không cộng vào quỹ chung.</span>' +
      (state.childPreview ? '<button class="section-link" type="button" data-act="exit-child-preview">Thoát chế độ xem</button>' : '<span>Chế độ tài khoản con</span>') + '</div>';
    return html;
  }

  function openMoreSheet() {
    var items = [
      { id: 'loans', label: 'Vay nợ', icon: 'loan', sub: 'Theo dõi khoản vay và lãi' },
      { id: 'cards', label: 'Thẻ tín dụng', icon: 'coin', sub: 'Thẻ đã lưu & sao kê chờ trả' },
      { id: 'children', label: 'Con', icon: 'child', sub: 'Hạn mức và yêu cầu của con' },
      { id: 'report', label: 'Báo cáo', icon: 'report', sub: 'Dòng tiền và tài sản' },
    ];
    var body = '<div class="menu-list">' + items.map(function (item) {
      return '<button class="menu-row" type="button" data-act="nav" data-view="' + item.id + '">' +
        icon(item.icon, 20) + '<span class="menu-row-main"><b>' + item.label + '</b><small>' + item.sub + '</small></span>' + icon('chevron', 17) + '</button>';
    }).join('') + '</div>';
    state.featureType = 'more';
    $('#moreBody').innerHTML = body;
    openDialog($('#moreSheet'), '#moreBody .menu-row');
  }

  // Đổi bộ lọc tại chỗ: giữ nguyên vị trí cuộn. Nếu nội dung mới ngắn hơn,
  // thêm khoảng đệm để trình duyệt không kéo trang về đầu (giống bị tải lại).
  var scrollKeepUntil = 0;
  var scrollKeepView = '';
  var SCROLL_KEEP_MS = 8000;

  function keepScrollThroughRender() {
    scrollKeepView = state.view;
    scrollKeepUntil = Date.now() + SCROLL_KEEP_MS;
  }

  function currentScrollY() {
    var scroller = document.scrollingElement || document.documentElement;
    return window.pageYOffset != null ? window.pageYOffset : (scroller ? scroller.scrollTop : 0);
  }

  function restoreScrollPosition(y) {
    var scroller = document.scrollingElement || document.documentElement;
    if (!scroller) return;
    var content = $('#content');
    var spacer = content ? content.querySelector('.scroll-keep-spacer') : null;
    // Đệm ẩn vừa đủ để trình duyệt giữ được vị trí y sau khi nội dung co lại.
    // Đo lại tối đa 3 lần: thêm đệm có thể làm hiện thanh cuộn, đổi bề rộng
    // và khiến chiều cao nội dung xê vài px. Đệm cũng được thu lại (hoặc bỏ)
    // khi danh sách dài trở lại, tránh để lại khoảng trống thừa cuối trang.
    for (var i = 0; i < 3 && content; i++) {
      var spacerH = spacer ? (parseFloat(spacer.style.height) || 0) : 0;
      var base = scroller.scrollHeight - spacerH;
      var need = Math.ceil(y + scroller.clientHeight - base) + 1;
      if (need <= 0) {
        if (spacer && spacer.parentNode) spacer.parentNode.removeChild(spacer);
        spacer = null;
        break;
      }
      if (Math.abs(need - spacerH) < 2) break;
      if (!spacer) {
        spacer = document.createElement('div');
        spacer.className = 'scroll-keep-spacer';
        spacer.setAttribute('aria-hidden', 'true');
        content.appendChild(spacer);
      }
      spacer.style.height = need + 'px';
    }
    var limit = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    window.scrollTo(0, Math.min(y, limit));
  }

  function render() {
    var keepY = (Date.now() < scrollKeepUntil && scrollKeepView === state.view) ? currentScrollY() : null;
    renderContent();
    applyQueuedState();
    if (keepY !== null) restoreScrollPosition(keepY);
  }

  function renderContent() {
    renderNav();
    var content = $('#content');
    if (!content) return;
    if (state.loading) {
      content.innerHTML = pageHead(state.childMode ? 'Của con' : 'Tổng quan', 'Đang tải sổ của gia đình…') +
        '<div class="skeleton-block" style="height:150px"></div>' +
        '<div class="skeleton-grid" style="margin-top:12px">' +
        '<div class="skeleton-block" style="height:88px"></div><div class="skeleton-block" style="height:88px"></div></div>' +
        '<div class="skeleton-block" style="height:180px;margin-top:20px"></div>' +
        '<div class="skeleton-block" style="height:140px;margin-top:16px"></div>';
      return;
    }
    var view = state.view;
    if (state.restricted) {
      content.innerHTML = restrictedViewHtml();
      return;
    }
    if (state.childMode) {
      if (view !== 'child-home' && view !== 'child-contribute') {
        content.innerHTML = childSafetyFallbackHtml();
        return;
      }
      content.innerHTML = view === 'child-contribute' ? renderChildContribute() : renderChildHome();
      return;
    }
    if (view === 'income') content.innerHTML = renderIncome();
    else if (view === 'expenses') content.innerHTML = renderExpenses();
    else if (view === 'loans') content.innerHTML = renderLoans();
    else if (view === 'report') content.innerHTML = renderReport();
    else if (view === 'assets') content.innerHTML = renderAssets();
    else if (view === 'children') content.innerHTML = renderChildren();
    else if (view === 'cards') content.innerHTML = renderCards();
    else content.innerHTML = renderOverview();
    updateChipRailOverflow();
  }

  function updateChipRailOverflow() {
    $$('.chip-rail').forEach(function (rail) {
      rail.classList.toggle('has-overflow', rail.scrollWidth > rail.clientWidth + 2);
    });
  }

  function go(view) {
    if (state.restricted) { state.view = 'restricted'; render(); return; }
    var allowed = state.childMode
      ? ['child-home', 'child-contribute']
      : ['overview', 'income', 'expenses', 'loans', 'report', 'assets', 'children', 'cards'];
    if (allowed.indexOf(view) === -1) view = state.childMode ? 'child-home' : 'overview';
    state.view = view;
    scrollKeepUntil = 0;
    render();
    window.scrollTo(0, 0);
    if (window.history && window.history.replaceState) {
      try { window.history.replaceState(null, '', '#' + view); } catch (err) { /* preview sandbox */ }
    }
  }

  function findExpense(id) {
    var c = listQueryCache && listQueryCache.expenses;
    if (c && c.rows) {
      var hit = c.rows.filter(function (e) { return e.id === id; })[0];
      if (hit) return hit;
    }
    return state.data.expenses.filter(function (e) { return e.id === id; })[0];
  }

  function openDialog(dialog, focusSelector) {
    if (!dialog) return;
    dialog.setAttribute('tabindex', '-1');
    if (!dialog.open) dialog.showModal();
    document.body.classList.add('sheet-open');
    clearFormErrors(dialog);
    dialog.focus({ preventScroll: true });
  }

  var pickerSelectEl = null;
  var swallowPickerClick = false;

  function ensureOptionSheet() {
    if (document.getElementById('optionSheet')) return;
    var d = document.createElement('dialog');
    d.className = 'sheet sheet--picker';
    d.id = 'optionSheet';
    d.setAttribute('aria-labelledby', 'optionTitle');
    d.innerHTML = '<div class="sheet-grip" aria-hidden="true"></div>' +
      '<div class="sheet-head"><div><h2 id="optionTitle">Chọn</h2><p class="sheet-sub" id="optionSub">Chọn một mục bên dưới.</p></div>' +
      '<button class="btn-icon" type="button" data-close aria-label="Đóng">' + icon('x', 20) + '</button></div>' +
      '<div class="sheet-body" id="optionBody"></div>';
    document.body.appendChild(d);
    d.addEventListener('close', function () {
      pickerSelectEl = null;
      if (!$$('dialog.sheet[open]').length) document.body.classList.remove('sheet-open');
    });
  }

  function fieldLabel(el) {
    var field = el.closest('.field') || el.closest('label');
    if (!field) return 'Chọn';
    var node = field.querySelector('span, label, legend');
    var text = node ? node.textContent : '';
    if (!text) {
      for (var i = 0; i < field.childNodes.length; i++) {
        var child = field.childNodes[i];
        if (child.nodeType === 3 && child.textContent.trim()) { text = child.textContent; break; }
      }
    }
    return (text || 'Chọn').replace(/\s*\(.*?\)\s*$/, '').trim() || 'Chọn';
  }

  function openOptionPicker(select) {
    if (!select) return;
    ensureOptionSheet();
    var sheet = document.getElementById('optionSheet');
    var body = document.getElementById('optionBody');
    var current = select.value;
    pickerSelectEl = select;
      var title = fieldLabel(select);
    document.getElementById('optionTitle').textContent = title || 'Chọn';
    function pickerRow(o) {
      var isSel = o.value === current;
      return '<button type="button" class="picker-row' + (isSel ? ' is-selected' : '') + '" role="option" aria-selected="' + (isSel ? 'true' : 'false') + '" data-picker-value="' + esc(o.value) + '"' + (o.disabled ? ' disabled' : '') + '>' +
        '<span>' + esc(o.textContent.trim()) + '</span>' + (isSel ? icon('check', 18) : '') + '</button>';
    }
    var rows = [];
    Array.prototype.forEach.call(select.children, function (node) {
      if (node.tagName === 'OPTGROUP') {
        rows.push('<div class="picker-group">' + esc(node.label) + '</div>');
        Array.prototype.forEach.call(node.children, function (o) {
          if (o.tagName === 'OPTION') rows.push(pickerRow(o));
        });
      } else if (node.tagName === 'OPTION') {
        rows.push(pickerRow(node));
      }
    });
    body.innerHTML = '<div class="picker-list" role="listbox" aria-label="' + esc(title) + '">' + rows.join('') + '</div>';
    openDialog(sheet, '#optionBody .picker-row.is-selected, #optionBody .picker-row');
    requestAnimationFrame(function () {
      var active = body.querySelector('.picker-row.is-selected') || body.querySelector('.picker-row');
      if (!active) return;
      // Cuộn bên trong sheet, không dùng scrollIntoView để tránh kéo cả trang.
      var box = body.getBoundingClientRect();
      var rect = active.getBoundingClientRect();
      var delta = (rect.top + rect.height / 2) - (box.top + box.height / 2);
      if (delta) body.scrollTop += delta;
    });
  }

  function choosePickerValue(value) {
    var select = pickerSelectEl;
    var sheet = document.getElementById('optionSheet');
    pickerSelectEl = null;
    if (!select) { if (sheet && sheet.open) sheet.close(); return; }
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    if (sheet && sheet.open) sheet.close();
  }

  var datePickerInput = null;
  var datePickerView = null;
  var datePickerSelected = null;
  var swallowDateClick = false;

  function isoDateOf(y, m, d) {
    return y + '-' + String(m + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  }

  function parseIsoDate(value) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
    if (!match) return null;
    return { y: Number(match[1]), m: Number(match[2]) - 1, d: Number(match[3]) };
  }

  function todayParts() {
    var now = new Date();
    return { y: now.getFullYear(), m: now.getMonth(), d: now.getDate() };
  }

  function ensureDateSheet() {
    if (document.getElementById('dateSheet')) return;
    var d = document.createElement('dialog');
    d.className = 'sheet sheet--date';
    d.id = 'dateSheet';
    d.setAttribute('aria-labelledby', 'dateTitle');
    d.innerHTML = '<div class="sheet-grip" aria-hidden="true"></div>' +
      '<div class="sheet-head"><div><h2 id="dateTitle">Chọn ngày</h2><p class="sheet-sub" id="dateSub">Chọn một ngày trên lịch.</p></div>' +
      '<button class="btn-icon" type="button" data-close aria-label="Đóng">' + icon('x', 20) + '</button></div>' +
      '<div class="sheet-body" id="dateBody"><div class="cal">' +
        '<div class="cal-head">' +
          '<button class="cal-nav" type="button" data-cal-nav="-1" aria-label="Tháng trước">' + icon('chevron', 18) + '</button>' +
          '<div class="cal-month"><b id="dateMonthLabel">Tháng 1</b><span id="dateYearLabel">2026</span></div>' +
          '<button class="cal-nav" type="button" data-cal-nav="1" aria-label="Tháng sau">' + icon('chevron', 18) + '</button>' +
        '</div>' +
        '<div class="cal-week" aria-hidden="true"><span>T2</span><span>T3</span><span>T4</span><span>T5</span><span>T6</span><span>T7</span><span>CN</span></div>' +
        '<div class="cal-grid" id="dateGrid"></div>' +
      '</div></div>' +
      '<div class="sheet-foot">' +
        '<button class="btn btn--secondary" type="button" data-cal-today>Hôm nay</button>' +
        '<button class="btn btn--primary" type="button" data-close>Đóng</button>' +
      '</div>';
    document.body.appendChild(d);
    d.addEventListener('close', function () {
      datePickerInput = null;
      if (!$$('dialog.sheet[open]').length) document.body.classList.remove('sheet-open');
    });
  }

  function renderDatePicker() {
    var view = datePickerView;
    if (!view) return;
    var monthLabel = document.getElementById('dateMonthLabel');
    var yearLabel = document.getElementById('dateYearLabel');
    var grid = document.getElementById('dateGrid');
    if (!monthLabel || !yearLabel || !grid) return;
    monthLabel.textContent = 'Tháng ' + (view.m + 1);
    yearLabel.textContent = String(view.y);
    var today = todayParts();
    var todayIso = isoDateOf(today.y, today.m, today.d);
    var first = new Date(view.y, view.m, 1);
    var offset = (first.getDay() + 6) % 7;
    var start = new Date(view.y, view.m, 1 - offset);
    var html = '';
    for (var i = 0; i < 42; i++) {
      var day = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      var iso = isoDateOf(day.getFullYear(), day.getMonth(), day.getDate());
      var isOut = day.getMonth() !== view.m;
      var cls = 'cal-day' + (isOut ? ' is-out' : '') +
        (iso === datePickerSelected ? ' is-selected' : '') +
        (iso === todayIso ? ' is-today' : '');
      html += '<button type="button" class="' + cls + '" data-cal-date="' + iso + '">' + day.getDate() + '</button>';
    }
    grid.innerHTML = html;
  }

  function openDatePicker(input) {
    if (!input) return;
    ensureDateSheet();
    var parts = parseIsoDate(input.value) || todayParts();
    datePickerInput = input;
    datePickerSelected = isoDateOf(parts.y, parts.m, parts.d);
    datePickerView = { y: parts.y, m: parts.m };
    document.getElementById('dateTitle').textContent = fieldLabel(input) || 'Chọn ngày';
    renderDatePicker();
    openDialog(document.getElementById('dateSheet'), '#dateGrid .cal-day.is-selected');
  }

  function chooseDate(iso) {
    var input = datePickerInput;
    datePickerInput = null;
    var sheet = document.getElementById('dateSheet');
    if (sheet && sheet.open) sheet.close();
    if (!input) return;
    input.value = iso;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function shiftDatePickerMonth(delta) {
    if (!datePickerView) return;
    var total = datePickerView.y * 12 + datePickerView.m + delta;
    datePickerView = { y: Math.floor(total / 12), m: ((total % 12) + 12) % 12 };
    renderDatePicker();
  }

  function closeDialog(dialog) {
    if (dialog && dialog.open) dialog.close();
  }

  function focusPage() {
    var title = $('#pageTitle');
    if (title) title.focus({ preventScroll: true });
  }

  function setBusy(button, label) {
    state.busy = true;
    document.body.classList.add('is-busy');

    var original = button ? button.innerHTML : '';
    var wasDisabled = button ? button.disabled : false;
    var scope = button ? (button.closest('dialog') || button.closest('.req-card')) : null;
    var others = [];
    if (scope) {
      others = $$('button', scope).filter(function (b) { return b !== button; });
    }
    var previous = others.map(function (b) { return { el: b, disabled: b.disabled }; });
    previous.forEach(function (item) { item.el.disabled = true; });

    if (button) {
      button.disabled = true;
      button.classList.add('is-loading');
      button.setAttribute('aria-busy', 'true');
      button.innerHTML = '<span class="btn-spinner" aria-hidden="true"></span><span>' + esc(label || 'Đang xử lý…') + '</span>';
    }

    return function done() {
      state.busy = false;
      document.body.classList.remove('is-busy');
      previous.forEach(function (item) { item.el.disabled = item.disabled; });
      if (button) {
        button.classList.remove('is-loading');
        button.removeAttribute('aria-busy');
        button.disabled = wasDisabled;
        button.innerHTML = original;
      }
    };
  }

  async function runBusy(button, label, task) {
    if (state.busy) return false;
    var done = setBusy(button, label);
    try {
      return await task();
    } finally {
      done();
    }
  }

  /* ===== Duyệt gộp: gom nhiều yêu cầu vào một lần gọi, server xử lý lần lượt ===== */
  var APPROVAL_ACT_MAP = {
    approve: 'approve',
    'approve-child': 'approveChildRequest',
    'complete-child': 'completeChildRequest',
    'confirm-refund': 'confirmChildRefund',
    'confirm-contribution': 'confirmContribution',
    'urgent-child': 'urgentChildRequest',
    'ack-child-urgent-yes': 'ackChildUrgent',
    'approve-asset-trade': 'approveAssetTrade',
    'complete-asset-trade': 'completeAssetTrade',
    'ack-asset-urgent': 'ackAssetUrgent'
  };
  var APPROVAL_BATCH_MAX = 20;
  var approvalPending = [];
  var approvalInFlight = null;
  var approvalBusy = {};
  var approvalTotal = 0;
  var approvalDone = 0;

  function approvalStorageKey() {
    return 'sochitieu.approvals.' + (state.user || 'anon');
  }

  function saveApprovalQueue() {
    try {
      var items = approvalPending.map(function (spec) { return { ui: spec.ui, id: spec.id }; });
      if (!items.length) localStorage.removeItem(approvalStorageKey());
      else localStorage.setItem(approvalStorageKey(), JSON.stringify(items));
    } catch (err) { /* ignore */ }
  }

  function loadApprovalQueue() {
    try {
      var raw = localStorage.getItem(approvalStorageKey());
      if (!raw) return [];
      var items = JSON.parse(raw);
      if (!Array.isArray(items)) return [];
      return items.filter(function (it) { return it && it.ui && it.id && APPROVAL_ACT_MAP[it.ui]; });
    } catch (err) { return []; }
  }

  function restoreApprovalQueue() {
    if (!state.user || state.childMode) return;
    var saved = loadApprovalQueue();
    if (!saved.length) return;
    var restored = 0;
    saved.forEach(function (it) {
      if (queueApproval(it.ui, it.id, null, null, true)) restored += 1;
    });
    if (!restored) return;
    applyQueuedState();
    toast('Đang duyệt tiếp ' + restored + ' yêu cầu còn dở');
    drainApprovals();
  }

  function markQueuedButton(button, isQueued) {
    if (!button) return;
    if (isQueued) {
      if (!button.hasAttribute('data-queued-prev')) button.setAttribute('data-queued-prev', button.disabled ? '1' : '0');
      button.classList.add('is-queued');
      button.setAttribute('aria-busy', 'true');
      button.disabled = true;
    } else if (button.hasAttribute('data-queued-prev')) {
      button.classList.remove('is-queued');
      button.removeAttribute('aria-busy');
      button.disabled = button.getAttribute('data-queued-prev') === '1';
      button.removeAttribute('data-queued-prev');
    }
  }

  function applyQueuedState(root) {
    var scope = root || document;
    Array.prototype.forEach.call(scope.querySelectorAll('[data-act][data-id]'), function (button) {
      var key = (button.getAttribute('data-act') || '') + '|' + (button.getAttribute('data-id') || '');
      markQueuedButton(button, Object.prototype.hasOwnProperty.call(approvalBusy, key));
    });
  }

  function ensureTaskPill() {
    var el = document.getElementById('taskPill');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'taskPill';
    el.className = 'task-pill';
    el.setAttribute('popover', 'manual');
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.hidden = true;
    el.innerHTML = '<span class="btn-spinner" aria-hidden="true"></span><span id="taskPillText"></span>';
    document.body.appendChild(el);
    return el;
  }

  function updateTaskPill() {
    var el = ensureTaskPill();
    var waiting = approvalPending.length + (approvalInFlight ? approvalInFlight.length : 0);
    if (!waiting) {
      if (el.hidePopover) { try { el.hidePopover(); } catch (e) {} }
      el.hidden = true;
      return;
    }
    var txt = document.getElementById('taskPillText');
    var current = Math.min(approvalTotal || 1, approvalDone + 1);
    if (txt) txt.textContent = approvalTotal > 1 ? 'Đang xử lý ' + current + '/' + approvalTotal + ' yêu cầu…' : 'Đang xử lý…';
    el.hidden = false;
    if (el.showPopover) {
      try { if (!el.matches(':popover-open')) el.showPopover(); } catch (e) {}
    }
  }

  function queueApproval(ui, id, button, opts, noDrain) {
    var act = APPROVAL_ACT_MAP[ui];
    if (!act || !id) return false;
    var key = ui + '|' + id;
    if (Object.prototype.hasOwnProperty.call(approvalBusy, key)) return false;
    if (!approvalPending.length && !approvalInFlight) {
      approvalTotal = 0;
      approvalDone = 0;
    }
    approvalBusy[key] = true;
    approvalTotal += 1;
    approvalPending.push({
      key: key,
      ui: ui,
      act: act,
      id: id,
      keepDetail: !!(opts && opts.keepDetail),
      childId: (opts && opts.childId) || ''
    });
    if (button) markQueuedButton(button, true);
    saveApprovalQueue();
    updateTaskPill();
    if (!noDrain) drainApprovals();
    return true;
  }

  function approvalResultMessage(spec, result) {
    var data = (result && result.data) || {};
    var partner;
    var trade;
    switch (spec.act) {
      case 'approve':
        partner = otherOf(state.user);
        return data.approved
          ? 'Đã đồng ý · yêu cầu đủ hai người duyệt'
          : 'Đã đồng ý · chờ ' + (partner ? nameOf(partner) : 'người còn lại') + ' duyệt';
      case 'approveChildRequest': return 'Đã duyệt yêu cầu của con';
      case 'completeChildRequest': return 'Đã xác nhận mua cho con';
      case 'confirmChildRefund': return 'Đã xác nhận hoàn tiền';
      case 'confirmContribution': return 'Đã xác nhận đóng góp';
      case 'urgentChildRequest': return 'Đã duyệt gấp yêu cầu của con';
      case 'ackChildUrgent': return 'Đã xác nhận duyệt gấp';
      case 'approveAssetTrade': return 'Đã duyệt giao dịch tài sản';
      case 'completeAssetTrade':
        trade = findAssetTrade(spec.id);
        return trade && trade.kind === 'sell' ? 'Đã xác nhận bán' : 'Đã xác nhận mua';
      case 'ackAssetUrgent': return 'Đã xác nhận giao dịch gấp';
      default: return 'Đã xử lý';
    }
  }

  function reopenApprovalDetail(spec) {
    if (!spec.keepDetail) return;
    if (spec.act === 'approveAssetTrade' || spec.act === 'completeAssetTrade' || spec.act === 'ackAssetUrgent') {
      var trade = findAssetTrade(spec.id);
      if (trade) { openAssetDetail(trade.assetId); return; }
    }
    if (spec.childId) { openChildDetail(spec.childId); return; }
    var row = (state.data.childRequests || []).filter(function (r) { return r.id === spec.id; })[0];
    if (row) openChildDetail(row.childId);
  }

  function finishApproval(spec, result, single) {
    if (!result || result.ok === false) return;
    if (result.skipped) {
      if (single) toast('Yêu cầu này đã được xử lý trước đó');
      return;
    }
    if (!single) return;
    if (spec.act === 'approve') {
      var e = findExpense(spec.id);
      var data = result.data || {};
      if (e) {
        e.agreed[state.user] = true;
        if (data.approved) {
          e.status = 'approved';
          e.approvedAt = data.approvedAt || new Date().toISOString();
        }
      }
      toast(approvalResultMessage(spec, result));
      afterMutation();
      return;
    }
    toast(approvalResultMessage(spec, result));
    reopenApprovalDetail(spec);
  }

  async function drainApprovals() {
    if (approvalInFlight) return;
    if (!approvalPending.length) {
      if (approvalTotal) {
        approvalTotal = 0;
        approvalDone = 0;
      }
      document.body.classList.remove('is-queueing');
      updateTaskPill();
      return;
    }

    var chunk = approvalPending.splice(0, APPROVAL_BATCH_MAX);
    approvalInFlight = chunk;
    saveApprovalQueue();
    updateTaskPill();
    document.body.classList.add('is-queueing');

    var payload = chunk.map(function (spec) { return { act: spec.act, id: spec.id }; });
    var results = [];
    var batchError = null;
    try {
      var res = await api.approveMany(payload);
      results = (res && res.results) || [];
    } catch (err) {
      batchError = err;
    }
    if (!batchError) {
      try { await refreshData(true); } catch (err) { /* refreshData tự báo lỗi */ }
    }

    var single = chunk.length === 1;
    var okCount = 0;
    var skipCount = 0;
    var failures = [];
    chunk.forEach(function (spec) {
      var result = null;
      for (var i = 0; i < results.length; i++) {
        if (results[i] && results[i].act === spec.act && String(results[i].id) === String(spec.id)) {
          result = results[i];
          break;
        }
      }
      if (!result) {
        result = { ok: false, error: (batchError && batchError.message) || 'Không nhận được phản hồi từ máy chủ.' };
      }
      if (result.ok) {
        if (result.skipped) skipCount += 1;
        else okCount += 1;
      } else {
        failures.push(result);
      }
      try { finishApproval(spec, result, single); } catch (err) { console.error(err); }
      delete approvalBusy[spec.key];
    });
    approvalInFlight = null;
    approvalDone += chunk.length;
    saveApprovalQueue();
    updateTaskPill();
    try { render(); } catch (err) { /* ignore */ }

    if (single) {
      if (batchError) fail(batchError);
      else if (failures.length) toast(failures[0].error || 'Không duyệt được yêu cầu này.', true);
    } else if (batchError) {
      toast((batchError && batchError.message) || 'Không gửi được cả lô. Bấm lại để thử lại.', true);
    } else if (failures.length && !okCount && !skipCount) {
      toast(failures[0].error || 'Không duyệt được yêu cầu nào.', true);
    } else {
      var parts = [];
      if (okCount) parts.push('Đã xử lý ' + okCount + ' yêu cầu');
      if (skipCount) parts.push(skipCount + ' đã xử lý trước đó');
      if (failures.length) parts.push(failures.length + ' lỗi');
      toast(parts.join(' · ') || 'Đã xử lý', failures.length > 0);
    }

    drainApprovals();
  }

  window.addEventListener('beforeunload', function (ev) {
    if (!approvalPending.length && !approvalInFlight) return;
    ev.preventDefault();
    ev.returnValue = '';
  });

  function timelineHtml(e) {
    var items = [];
    var order = [e.requester].concat(memberIds().filter(function (id) { return id !== e.requester; }));
    items.push({ cls: 'is-done', icon: 'check', title: 'Gửi yêu cầu', time: fmtDate(e.created) + ' · ' + relTime(e.created) });
    order.forEach(function (id) {
      if (e.agreed[id] === true) {
        items.push({ cls: 'is-done', icon: 'check', title: nameOf(id) + ' đã đồng ý', time: '' });
      }
    });
    if (e.status === 'pending') {
      order.forEach(function (id) {
        if (e.agreed[id] !== true) {
          items.push({ cls: 'is-wait', icon: 'clock', title: 'Chờ ' + nameOf(id) + ' duyệt', time: '' });
        }
      });
    } else if (e.status === 'approved') {
      items.push({ cls: 'is-done', icon: 'check', title: 'Đã duyệt', time: e.approvedAt ? fmtDate(e.approvedAt) : '' });
    } else if (e.status === 'purchased' && e.urgent) {
      items.push({ cls: 'is-done', icon: 'bolt', title: nameOf(e.urgentBy) + ' đã chi gấp', time: fmtDate(e.urgentAt || e.purchasedAt) });
      if (e.urgentAck) {
        items.push({
          cls: e.urgentAck === 'ok' ? 'is-done' : 'is-bad',
          icon: e.urgentAck === 'ok' ? 'check' : 'x',
          title: nameOf(otherOf(e.urgentBy)) + (e.urgentAck === 'ok' ? ' đã xác nhận' : ' phản đối') +
            (e.urgentAckNote ? ': ' + e.urgentAckNote : ''),
          time: fmtDate(e.urgentAckAt)
        });
      } else {
        items.push({ cls: 'is-wait', icon: 'clock', title: 'Chờ ' + nameOf(otherOf(e.urgentBy)) + ' xác nhận', time: '' });
      }
    } else if (e.status === 'purchased') {
      items.push({ cls: 'is-done', icon: 'cart', title: 'Đã mua', time: fmtDate(e.purchasedAt) });
    } else if (e.status === 'rejected') {
      items.push({
        cls: 'is-bad', icon: 'x',
        title: nameOf(e.rejectedBy) + ' từ chối' + (e.rejectNote ? ': ' + e.rejectNote : ''),
        time: relTime(e.rejectedAt)
      });
    } else if (e.status === 'cancelled') {
      items.push({
        cls: 'is-bad', icon: 'slash',
        title: nameOf(e.cancelledBy || e.requester) + ' đã huỷ' + (e.cancelReason ? ': ' + e.cancelReason : ''),
        time: relTime(e.cancelledAt || e.created)
      });
    }
    return '<div class="timeline">' + items.map(function (item) {
      return '<div class="tl-item ' + item.cls + '"><span class="tl-dot">' + icon(item.icon, 14) + '</span>' +
        '<div class="tl-text"><span class="tl-title">' + esc(item.title) + '</span>' +
        (item.time ? '<span class="tl-time">' + item.time + '</span>' : '') + '</div></div>';
    }).join('') + '</div>';
  }

  function approverCards(e) {
    return '<div class="approver-cards">' + memberIds().map(function (id) {
      var cls = '';
      var label = 'Đang chờ';
      var ic = 'clock';
      if (e.rejectedBy === id) { cls = 'is-no'; label = 'Từ chối · ' + relTime(e.rejectedAt); ic = 'x'; }
      else if (e.agreed[id] === true) { cls = 'is-ok'; label = 'Đã đồng ý'; ic = 'check'; }
      else if (e.status === 'cancelled') { cls = ''; label = 'Không xét'; ic = 'slash'; }
      else { cls = 'is-wait'; label = 'Đang chờ'; ic = 'clock'; }
      return '<div class="approver-card ' + cls + '"><div class="approver-card-top">' + avatar(id, 'avatar--sm') +
        '<span class="approver-card-name">' + esc(nameOf(id)) + '</span></div>' +
        '<span class="approver-card-state">' + icon(ic, 14) + esc(label) + '</span></div>';
    }).join('') + '</div>';
  }

  function urgentApproverCards(e) {
    return '<div class="approver-cards">' + memberIds().map(function (id) {
      var cls = '';
      var label = '';
      var ic = 'clock';
      if (id === e.urgentBy) {
        cls = 'is-ok'; label = 'Đã chi gấp'; ic = 'bolt';
      } else if (!e.urgentAck) {
        cls = 'is-wait'; label = 'Chờ xác nhận'; ic = 'clock';
      } else if (e.urgentAck === 'ok') {
        cls = 'is-ok'; label = 'Đã xác nhận'; ic = 'check';
      } else {
        cls = 'is-no'; label = 'Phản đối'; ic = 'x';
      }
      return '<div class="approver-card ' + cls + '"><div class="approver-card-top">' + avatar(id, 'avatar--sm') +
        '<span class="approver-card-name">' + esc(nameOf(id)) + '</span></div>' +
        '<span class="approver-card-state">' + icon(ic, 14) + esc(label) + '</span></div>';
    }).join('') + '</div>';
  }

  function urgentDetailBanner(e) {
    if (!e.urgent) return '';
    var acker = e.urgentBy ? otherOf(e.urgentBy) : null;
    var isBuyer = e.urgentBy === state.user;
    var who = acker ? nameOf(acker) : 'người còn lại';
    if (!e.urgentAck) {
      return '<div class="banner banner--urgent"><span class="banner-icon">' + icon('bolt', 16) + '</span>' +
        '<div class="banner-copy"><p class="banner-title">Khoản này đã chi gấp</p>' +
        '<p class="banner-text">Không chờ duyệt trước. ' + esc(nameOf(e.urgentBy)) + ' đã chi ' + money(e.amount) +
        (isBuyer ? ' và đang chờ ' + esc(who) + ' xác nhận sau.' : ' và đang chờ bạn xác nhận.') +
        '</p></div></div>';
    }
    if (e.urgentAck === 'ok') {
      return '<div class="banner banner--urgent"><span class="banner-icon">' + icon('check', 17) + '</span>' +
        '<div class="banner-copy"><p class="banner-title">Chi gấp đã được xác nhận</p>' +
        '<p class="banner-text">' + (isBuyer ? esc(who) + ' đã xác nhận' : 'Bạn đã xác nhận') +
        ' khoản chi gấp này' + (e.urgentAckAt ? ' · ' + fmtDate(e.urgentAckAt) : '') + '.</p></div></div>';
    }
    return '<div class="banner banner--danger"><span class="banner-icon">' + icon('alert', 16) + '</span>' +
      '<div class="banner-copy"><p class="banner-title">Khoản chi gấp bị phản đối</p>' +
      '<p class="banner-text">' + (isBuyer ? esc(who) + ' phản đối' : 'Bạn đã phản đối') +
      (e.urgentAckNote ? ': ' + esc(e.urgentAckNote) : '.') + ' Tiền vẫn đã trừ vì đã chi thật.</p></div></div>';
  }

  function openDetail(id) {
    var e = findExpense(id);
    if (!e) return;
    var sheet = $('#detailSheet');
    var body = $('#detailBody');
    if (!sheet || !body) return;

    var s = STATUS[e.status];
    var meta = categoryMeta(e.category || 'other', 'expenses');
    body.innerHTML = urgentDetailBanner(e) +
      '<div class="detail-hero"><span class="detail-amount">' + money(e.amount) + '</span>' +
      '<span class="detail-title">' + esc(e.title) + '</span>' +
      (e.urgent ? urgentPill(e) : '') +
      '<p class="detail-reason">' + esc(e.reason) + '</p></div>' +
      '<dl class="detail-facts">' +
      '<div class="fact"><dt>Người gửi</dt><dd>' + esc(nameOf(e.requester)) + '</dd></div>' +
      '<div class="fact"><dt>Nhóm chi</dt><dd><span class="cat-dot" style="background:' + meta.color + '"></span> ' + esc(meta.label) + '</dd></div>' +
      '<div class="fact"><dt>Thời gian tạo</dt><dd>' + fmtDate(e.created) + '</dd></div>' +
      (e.loanId ? '<div class="fact"><dt>Nguồn</dt><dd>Khoản tự sinh từ sổ vay</dd></div>' : '') +
      (e.urgent ? '<div class="fact"><dt>Chi gấp bởi</dt><dd>' + esc(nameOf(e.urgentBy)) + ' · ' + fmtDate(e.urgentAt) + '</dd></div>' : '') +
      (e.urgent && e.urgentAck ? '<div class="fact"><dt>Xác nhận sau</dt><dd>' +
        esc(urgentStateText(e)) + (e.urgentAckAt ? ' · ' + fmtDate(e.urgentAckAt) : '') +
        (e.urgentAckNote ? '<br>Lý do: ' + esc(e.urgentAckNote) : '') + '</dd></div>' : '') +
      (e.status === 'purchased' ? '<div class="fact"><dt>Đã mua</dt><dd>' + fmtDate(e.purchasedAt) + '</dd></div>' : '') +
      (e.status === 'purchased' ? '<div class="fact"><dt>Thanh toán</dt><dd>' + (e.paymentMethod === 'credit' ? ('Thẻ ' + esc(cardLabel(findCard(e.cardId))) + (e.cardPaidAt ? ' · Đã trả sao kê ' + fmtDate(e.cardPaidAt) : ' · Chờ trả sao kê, chưa trừ số dư')) : 'Tiền mặt / số dư · đã trừ') + '</dd></div>' : '') +
      (e.status === 'rejected' ? '<div class="fact"><dt>Từ chối bởi</dt><dd>' + esc(nameOf(e.rejectedBy)) + ' · ' + fmtDate(e.rejectedAt) +
        (e.rejectNote ? '<br>Lý do: ' + esc(e.rejectNote) : '') + '</dd></div>' : '') +
      (e.status === 'cancelled' ? '<div class="fact"><dt>Huỷ bởi</dt><dd>' + esc(nameOf(e.cancelledBy || e.requester)) + ' · ' + fmtDate(e.cancelledAt) +
        (e.cancelReason ? '<br>Lý do: ' + esc(e.cancelReason) : '') + '</dd></div>' : '') +
      '</dl>' +
      (e.loanId
        ? '<div class="banner"><span class="banner-icon">' + icon('info', 17) + '</span>' +
          '<div class="banner-copy"><p class="banner-title">Khoản tự sinh từ sổ vay</p>' +
          '<p class="banner-text">Sửa hoặc xoá trong tab Vay nợ để sổ thu/chi và số dư khớp nhau.</p></div></div>'
        : '<div><p class="block-label">Dòng thời gian</p>' + timelineHtml(e) + '</div>' +
          '<div><p class="block-label">' + (e.urgent ? 'Chi gấp &amp; xác nhận' : 'Người duyệt') + '</p>' +
          (e.urgent ? urgentApproverCards(e) : approverCards(e)) + '</div>');

    var waitingIds = e.status === 'pending'
      ? memberIds().filter(function (id) { return e.agreed[id] !== true; })
      : [];
    if (e.status === 'pending') {
      $('#detailSub').textContent = waitingIds.length ? 'Đang chờ ' + nameOf(waitingIds[0]) + ' duyệt' : 'Đang chờ đủ người duyệt';
    } else if (e.status === 'purchased' && e.urgent) {
      $('#detailSub').textContent = urgentStateText(e);
    } else if (e.loanId) {
      $('#detailSub').textContent = 'Khoản tự sinh từ sổ vay';
    } else {
      $('#detailSub').textContent = s.label;
    }

    var actions = actionButtons(e);
    $('#detailActions').innerHTML = actions || '<button class="btn btn--secondary btn--block" type="button" data-close>Đóng</button>';
    openDialog(sheet, '#detailActions [data-act]');
  }

  function openPurchase(id, urgentMode) {
    var e = findExpense(id);
    if (!e) return;
    if (urgentMode) {
      if (e.status !== 'pending') return;
    } else if (e.status !== 'approved') {
      return;
    }
    closeDialog($('#detailSheet'));
    state.purchaseExpenseId = e.id;
    state.purchaseUrgent = urgentMode;

    var c = compute();
    var other = otherOf(state.user);
    var otherName = other ? nameOf(other) : 'người còn lại';
    var after = c.balance - e.amount;
    var body = $('#purchaseBody');
    var foot = $('#purchaseFoot');
    var title = $('#purchaseTitle');
    var sub = $('#purchaseSub');
    if (!body || !foot) return;

    if (title) title.textContent = urgentMode ? 'Chi gấp khoản này?' : 'Xác nhận đã mua';
    if (sub) sub.textContent = urgentMode
      ? 'Không cần chờ duyệt. Số dư trừ ngay, gắn nhãn Đã chi gấp.'
      : 'Số dư sẽ được trừ ngay sau khi xác nhận.';

    body.innerHTML =
      '<p class="purchase-q">' + (urgentMode ? 'Chi gấp' : 'Xác nhận đã mua') + ' <b>' + esc(e.title) + '</b>?</p>' +
      '<p class="purchase-amount">' + money(e.amount) + '</p>' +
      '<div class="purchase-balance' + (after < 0 ? ' is-neg' : '') + '" id="purchaseBalanceRow">' +
      '<span>Số dư sau khi chi</span><b id="purchaseBalanceValue">Chưa chọn</b></div>' +
      '<div class="field"><span>Thanh toán bằng</span><select class="input" id="purchaseMethod" hidden>' +
      '<option value="" selected>Chọn phương thức thanh toán</option>' +
      '<option value="cash">Tiền mặt (trừ số dư ngay)</option>' +
      '<option value="credit">Thẻ tín dụng (trừ khi trả sao kê)</option></select>' +
      '<div class="seg" data-seg-for="purchaseMethod" role="group" aria-label="Thanh toán bằng">' +
      '<button type="button" class="seg-btn loan-type-btn" data-set-select="purchaseMethod" data-value="cash" aria-pressed="false">' +
      '<span class="loan-type-label">Tiền mặt</span><span class="loan-type-sub">Trừ số dư ngay</span></button>' +
      '<button type="button" class="seg-btn loan-type-btn" data-set-select="purchaseMethod" data-value="credit" aria-pressed="false">' +
      '<span class="loan-type-label">Thẻ tín dụng</span><span class="loan-type-sub">Trừ khi trả sao kê</span></button>' +
      '</div></div>' +
      '<div class="field" id="purchaseCardWrap" hidden><span>Thẻ tín dụng</span><select class="input" id="purchaseCard">' +
      (state.data.creditCards || []).filter(function (c) { return c.active !== false; }).map(function (c) {
        return '<option value="' + esc(c.id) + '">' + esc(cardLabel(c)) + (c.name ? ' · ' + esc(c.name) : '') + '</option>';
      }).join('') +
      '<option value="__new">+ Thêm thẻ mới…</option></select></div>' +
      '<p class="purchase-note" id="purchaseCreditNote" hidden>Trả bằng thẻ: số dư chưa trừ. Chỉ khi bạn xác nhận đã trả sao kê của thẻ, số dư mới giảm.</p>' +
      (urgentMode
        ? '<p class="purchase-warn is-urgent">' + icon('bolt', 16) +
          'Khoản này sẽ chờ ' + esc(otherName) + ' xác nhận sau. Nếu số dư âm, sổ sẽ ghi Chi vượt thu.</p>'
        : (after < 0
          ? '<p class="purchase-warn">' + icon('alert', 16) + 'Sau khi mua, bạn sẽ chi vượt thu ' + money(after) + '.</p>'
          : '<p class="purchase-note">Khoản này sẽ bị trừ vào số dư chung ngay khi bạn xác nhận.</p>'));

    foot.innerHTML = '<button class="btn btn--secondary" type="button" data-close>Huỷ</button>' +
      (urgentMode
        ? '<button class="btn btn--urgent" type="button" data-act="confirm-urgent" data-id="' + e.id + '">' + icon('bolt', 16) + 'Chi gấp ngay</button>'
        : '<button class="btn btn--primary" type="button" data-act="confirm-buy" data-id="' + e.id + '">' + icon('check', 17) + 'Đã mua</button>');
    openDialog($('#purchaseSheet'), '#purchaseSheet [data-close]');
  }

  var confirmAction = null;
  var confirmBusyLabel = 'Đang xử lý…';
  var confirmReasonRequired = false;
  function openConfirm(opts) {
    var sheet = $('#confirmSheet');
    if (!sheet) return;
    closeDialog($('#detailSheet'));
    $('#confirmTitle').textContent = opts.title;
    $('#confirmText').innerHTML = opts.message;
    var btn = $('#confirmBtn');
    btn.textContent = opts.confirmLabel || 'Xác nhận';
    btn.className = 'btn ' + (opts.danger === false ? 'btn--primary' : 'btn--danger-solid');
    confirmAction = opts.onConfirm || null;
    confirmBusyLabel = opts.busyLabel || 'Đang xử lý…';

    var reasonCfg = opts.reason || null;
    var reasonWrap = $('#confirmReasonField');
    var reasonEl = $('#confirmReason');
    var reasonLabel = $('#confirmReasonLabel');
    var reasonErr = $('#confirmReasonErr');
    confirmReasonRequired = Boolean(reasonCfg && reasonCfg.required);
    if (reasonWrap) reasonWrap.hidden = !reasonCfg;
    if (reasonCfg) {
      if (reasonLabel) reasonLabel.textContent = reasonCfg.label || 'Lý do';
      if (reasonEl) {
        reasonEl.value = '';
        reasonEl.placeholder = reasonCfg.placeholder || '';
        reasonEl.setAttribute('aria-invalid', 'false');
      }
      if (reasonErr) { reasonErr.hidden = true; reasonErr.textContent = ''; }
    }
    openDialog(sheet, reasonCfg && reasonCfg.required ? '#confirmReason' : '#confirmCancel');
  }

  function afterMutation() {
    closeDialog($('#detailSheet'));
    closeDialog($('#confirmSheet'));
    closeDialog($('#incomeSheet'));
    closeDialog($('#incomeMenu'));
    closeDialog($('#expenseSheet'));
    closeDialog($('#purchaseSheet'));
    state.version = api.currentVersion() || state.version;
    render();
    requestAnimationFrame(focusPage);
  }

  function memberSeg(selected) {
    return state.members.map(function (m) {
      return '<button class="seg-btn" type="button" data-act="pick-member" data-member="' + esc(m.id) + '" aria-pressed="' + (selected === m.id ? 'true' : 'false') + '">' +
        avatar(m.id, 'avatar--xs') + '<span class="seg-name">' + esc(m.name || 'Thành viên') + '</span></button>';
    }).join('');
  }

  function findIncome(id) {
    return state.data.incomes.filter(function (i) { return i.id === id; })[0];
  }

  function renderIncomeCategorySelect(selected) {
    var el = $('#incCategory');
    if (!el) return;
    var groups = [
      { id: 'income', label: 'Thu nhập' },
      { id: 'other', label: 'Tiền vào khác' }
    ];
    el.innerHTML = groups.map(function (group) {
      var cats = manualCategoryList('income').filter(function (c) { return c.group === group.id; });
      if (!cats.length) return '';
      return '<optgroup label="' + esc(group.label) + '">' + cats.map(function (c) {
        return '<option value="' + esc(c.id) + '">' + esc(c.label) + '</option>';
      }).join('') + '</optgroup>';
    }).join('');
    el.value = selected || 'other_income';
    if (!el.value) el.value = 'other_income';
  }

  function openIncomeForm(income) {
    var form = $('#incomeForm');
    if (!form) return;
    if (income && (income.loanId || isAutoCategory(income.category, 'income'))) return;
    var editing = !!income;
    state.editingIncome = editing ? income.id : null;
    state.incomeMember = editing ? income.member : state.user;

    $('#incomeTitle').textContent = editing ? 'Sửa khoản thu' : 'Thêm thu nhập';
    $('#incomeSheetSub').textContent = editing
      ? 'Cập nhật số tiền, ngày, người kiếm hoặc nhóm thu.'
      : 'Khoản tiền này sẽ cộng vào số dư chung.';
    $('#incomeSubmit').textContent = editing ? 'Lưu thay đổi' : 'Lưu';
    $('#incMember').innerHTML = memberSeg(state.incomeMember);

    $('#incAmount').value = editing ? Number(income.amount).toLocaleString('de-DE') : '';
    $('#incAmount').setAttribute('aria-invalid', 'false');
    var incFieldWrap = $('#incAmount').closest('.amount-field');
    if (incFieldWrap) incFieldWrap.classList.remove('is-error');
    $('#incAmountErr').hidden = true;
    $('#incAmountErr').textContent = '';
    $('#incDate').value = dateInputValue(editing ? income.date : new Date().toISOString());
    $('#incNote').value = editing ? (income.note || '') : '';
    renderIncomeCategorySelect(editing ? (income.category || 'other_income') : 'other_income');
    openDialog($('#incomeSheet'), '#incAmount');
  }

  function openExpenseForm(expense) {
    var form = $('#expenseForm');
    if (!form) return;
    var payOnly = !!expense && expense.requester !== state.user;
    if (expense && payOnly) {
      if (expense.status !== 'purchased' || expense.assetId || expense.childId || expense.childRequestId) return;
    } else if (expense && ['pending', 'approved', 'purchased'].indexOf(expense.status) === -1) {
      return;
    }
    if (expense && (expense.loanId || isAutoCategory(expense.category, 'expenses'))) return;

    var editing = !!expense;
    state.editingExpense = editing ? expense.id : null;
    var canPayEdit = editing && expense.status === 'purchased' && !expense.assetId && !expense.childId && !expense.childRequestId;

    $('#expenseTitle').textContent = payOnly ? 'Đổi cách thanh toán' : (editing ? 'Sửa yêu cầu chi' : 'Tạo yêu cầu chi');
    $('#expenseSheetSub').textContent = payOnly
      ? 'Chỉ đổi cách thanh toán; nội dung và số tiền giữ nguyên.'
      : (editing ? 'Cập nhật thông tin yêu cầu chi.' : 'Cả hai cùng duyệt trước khi mua.');
    $('#expenseSubmit').textContent = payOnly ? 'Lưu cách thanh toán' : (editing ? 'Lưu thay đổi' : 'Gửi yêu cầu');

    $('#expTitle').value = editing ? expense.title : '';
    $('#expAmount').value = editing ? Number(expense.amount).toLocaleString('de-DE') : '';
    $('#expReason').value = editing ? (expense.reason || '') : '';
    var category = editing ? (expense.category || 'other') : 'other';
    if (isAutoCategory(category, 'expenses')) category = 'other';
    $('#expCategory').value = category;
    if (!$('#expCategory').value) $('#expCategory').value = 'other';
    ['#expTitle', '#expAmount', '#expCategory', '#expReason'].forEach(function (sel) {
      var el = $(sel);
      if (el) el.disabled = payOnly;
    });
    if (editing && expense.cardPaidAt) $('#expAmount').disabled = true;

    var payWrap = $('#expPaymentWrap');
    var cardWrap = $('#expCardWrap');
    var cardSel = $('#expCard');
    if (payWrap) payWrap.hidden = !canPayEdit;
    var unpurchaseWrap = $('#expUnpurchaseWrap');
    if (unpurchaseWrap) {
      unpurchaseWrap.hidden = !(editing && expense.status === 'purchased' && !expense.assetId && !expense.childId && !expense.childRequestId && !expense.cardPaidAt);
    }
    var dateWrap = $('#expDateWrap');
    if (dateWrap) {
      var showDate = !!(editing && expense.status === 'purchased' && !expense.assetId && !expense.childId && !expense.childRequestId);
      dateWrap.hidden = !showDate;
      if (showDate) $('#expDate').value = dateInputValue(expense.purchasedAt);
    }
    if (canPayEdit) {
      if (cardSel) {
        cardSel.innerHTML = (state.data.creditCards || []).map(function (c) {
          return '<option value="' + esc(c.id) + '">' + esc(cardLabel(c)) + (c.name ? ' · ' + esc(c.name) : '') + (c.active === false ? ' (ngừng dùng)' : '') + '</option>';
        }).join('') + '<option value="__new">+ Thêm thẻ mới…</option>';
      }
      var isCredit = expense.paymentMethod === 'credit';
      $('#expPayment').value = isCredit ? 'credit' : 'cash';
      if (isCredit && expense.cardId) {
        var hasCard = [...cardSel.options].some(function (o) { return o.value === expense.cardId; });
        if (!hasCard && cardSel) {
          cardSel.insertAdjacentHTML('afterbegin', '<option value="' + esc(expense.cardId) + '">Thẻ không còn trong danh sách</option>');
          hasCard = true;
        }
        if (hasCard) cardSel.value = expense.cardId;
      }
      if (cardWrap) cardWrap.hidden = !isCredit;
      syncSegFor('expPayment');
      var payHint = $('#expPaymentHint');
      if (payHint) payHint.textContent = isCredit
        ? (expense.cardPaidAt ? 'Khoản này đã trả sao kê ngày ' + fmtDate(expense.cardPaidAt) + '. Đổi sang thẻ khác sẽ tính là chưa trả trên thẻ mới.' : 'Khoản này chưa trừ số dư vì đang chờ trả sao kê thẻ.')
        : 'Khoản này đã trừ số dư. Đổi sang thẻ sẽ hoàn lại số dư cho đến khi trả sao kê.';
    }

    ['#expTitleErr', '#expAmountErr', '#expReasonErr'].forEach(function (sel) {
      $(sel).hidden = true;
      $(sel).textContent = '';
    });
    ['#expTitle', '#expAmount', '#expReason'].forEach(function (sel) { $(sel).setAttribute('aria-invalid', 'false'); });
    var expFieldWrap = $('#expAmount').closest('.amount-field');
    if (expFieldWrap) expFieldWrap.classList.remove('is-error');

    var notice;
    if (!editing) {
      notice = 'Người gửi được tính là đã đồng ý. ' + esc(nameOf(otherOf(state.user))) + ' sẽ nhận được yêu cầu để duyệt.';
    } else if (expense.status === 'approved') {
      notice = 'Yêu cầu đã duyệt sẽ quay về Chờ duyệt để ' + esc(nameOf(otherOf(expense.requester))) + ' duyệt lại sau khi lưu.';
    } else if (expense.status === 'purchased' && expense.cardPaidAt) {
      notice = 'Khoản này đã trả sao kê ngày ' + fmtDate(expense.cardPaidAt) + ' nên số tiền đã khoá. Vẫn đổi được cách thanh toán nếu cần.';
    } else if (expense.status === 'purchased') {
      notice = 'Đây là khoản đã mua. Nếu đổi số tiền, số dư sẽ được tính lại.';
    } else {
      notice = 'Yêu cầu vẫn ở trạng thái Chờ duyệt sau khi sửa.';
    }
    $('#expNotice').innerHTML = icon('info', 16) + '<span>' + notice + '</span>';

    closeDialog($('#detailSheet'));
    openDialog($('#expenseSheet'), '#expTitle');
  }

  function openAccount() {
    var body = $('#accountBody');
    if (!body) return;
    var accountSub = $('#accountSub');
    if (accountSub) accountSub.textContent = state.childMode ? 'Tài khoản con · dữ liệu an toàn' : 'Hai người ngang quyền trong sổ này.';
    var me = state.profile || {};
    if (state.childMode) {
      var decoyLine = state.decoyNote || 'Số liệu số dư là dữ liệu giả để thử nghiệm hệ thống.';
      var introLine = state.restricted
        ? 'Chỉ bố mẹ (Luật hoặc Thương) mới xem được số liệu thật. Tài khoản này đang ở chế độ xem thử nghiệm.'
        : 'Đây là không gian riêng của con. Con chỉ thấy hạn mức, yêu cầu và đóng góp của mình; không thấy số dư hay dữ liệu của bố mẹ.';
      body.innerHTML = '<div class="account-head">' + avatar(state.user) +
        '<div class="account-text"><p class="account-name">' + esc(me.name || 'Con') + '</p>' +
        '<p class="account-mail">' + esc(me.email || 'Tài khoản con') + '</p></div></div>' +
        '<div class="form-note">' + icon('lock', 16) + '<span>' + esc(introLine) + '</span></div>' +
        '<p class="req-note is-bad" style="margin-top:12px">' + icon('alert', 15) + esc(decoyLine) + '</p>' +
        '<p class="card-sub">Nếu thấy số dư ở bất kỳ đâu trong lúc hệ thống đang lỗi, đó là số giả để thử nghiệm, không phải số thật của bố mẹ.</p>' +
        (state.restricted ? '' : '<button class="btn btn--secondary btn--block" type="button" data-act="child-self-password">' + icon('lock', 17) + 'Đổi mật khẩu</button>') +
        '<button class="btn btn--danger btn--block" type="button" data-act="logout" style="margin-top:12px">' + icon('logout', 17) + 'Đăng xuất</button>';
      openDialog($('#accountSheet'), '#accountBody .btn');
      return;
    }
    var rows = state.members.map(function (m) {
      return '<div class="person-row">' + avatar(m.id, 'avatar--sm') +
        '<div class="person-text"><p class="person-name">' + esc(m.name || 'Thành viên') + '</p>' +
        '<p class="person-role">' + esc(m.role || 'Thành viên') + '</p></div>' +
        (m.id === state.user ? '<span class="req-stamp">Bạn</span>' : '') + '</div>';
    }).join('');

    body.innerHTML =
      '<div class="account-head">' + avatar(state.user) +
      '<div class="account-text"><p class="account-name">' + esc(me.name || 'Thành viên') + '</p>' +
      '<p class="account-mail">' + esc(me.email || '') + '</p></div></div>' +
      '<div class="field"><label for="accName">Tên hiển thị</label>' +
      '<input class="input" id="accName" value="' + esc(me.name || '') + '" maxlength="24" autocomplete="off"></div>' +
      '<div class="field"><label for="accRole">Vai trò <span class="opt">(không bắt buộc)</span></label>' +
      '<select class="input" id="accRole">' + (me.role && ['Chồng', 'Vợ', 'Con', 'Khác'].indexOf(me.role) === -1 ? '<option value="' + esc(me.role) + '" selected>' + esc(me.role) + '</option>' : '') + '<option value="">Chọn vai trò</option>' +
      ['Chồng', 'Vợ', 'Con', 'Khác'].map(function (role) { return '<option value="' + role + '"' + (me.role === role ? ' selected' : '') + '>' + role + '</option>'; }).join('') +
      '</select></div>' +
      '<button class="btn btn--primary btn--block" type="button" data-act="save-name">' + icon('check', 17) + 'Lưu thay đổi</button>' +
      '<p class="block-label" style="margin-top:22px">Thành viên sổ</p>' +
      '<div style="display:flex;flex-direction:column;gap:12px">' + rows + '</div>' +
      '<button class="btn btn--danger btn--block" type="button" data-act="logout" style="margin-top:20px">' + icon('logout', 17) + 'Đăng xuất</button>';
    openDialog($('#accountSheet'), '#accName');
  }

  function newId() {
    if (window.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    return 'id-' + Date.now() + '-' + Math.random().toString(16).slice(2, 10);
  }

  function addIncome() {
    var amount = Number($('#incAmount').value.replace(/[^\d]/g, ''));
    var dateVal = $('#incDate').value;
    if (!validateFields([
      { el: $('#incAmount'), ok: !!amount, message: 'Nhập số tiền lớn hơn 0.' },
      { el: $('#incDate'), ok: !!dateVal, message: 'Chọn ngày nhận.' }
    ])) return;

    var editing = state.editingIncome ? findIncome(state.editingIncome) : null;
    var values = {
      amount: amount,
      date: dateVal,
      member: state.incomeMember || state.user,
      note: $('#incNote').value.trim(),
      category: $('#incCategory') ? $('#incCategory').value : 'other_income'
    };

    runBusy($('#incomeSubmit'), 'Đang lưu…', async function () {
      try {
        if (editing) {
          await api.updateIncome(Object.assign({ id: editing.id }, values));
          editing.amount = values.amount;
          editing.date = values.date;
          editing.member = values.member;
          editing.note = values.note;
          editing.category = values.category;
          toast('Đã cập nhật thu nhập');
        } else {
          var id = newId();
          await api.addIncome(Object.assign({ id: id }, values));
          state.data.incomes.push({
            id: id,
            amount: amount,
            date: values.date,
            member: values.member,
            note: values.note,
            category: values.category,
            createdAt: new Date().toISOString()
          });
          toast('Đã thêm thu nhập ' + money(amount));
        }
        state.editingIncome = null;
        afterMutation();
      } catch (err) {
        fail(err);
      }
    });
  }

  function createExpense() {
    var title = $('#expTitle').value.trim();
    var amount = Number($('#expAmount').value.replace(/[^\d]/g, ''));
    var reason = $('#expReason').value.trim();
    var category = $('#expCategory').value || 'other';
    if (!validateFields([
      { el: $('#expTitle'), ok: !!title, message: 'Nhập tên món cần mua.' },
      { el: $('#expAmount'), ok: !!amount, message: 'Nhập số tiền lớn hơn 0.' },
      { el: $('#expReason'), ok: !!reason, message: 'Cho người duyệt biết lý do mua.' }
    ])) return;

    var editing = state.editingExpense ? findExpense(state.editingExpense) : null;
    var me = state.user;
    var payOnly = !!editing && editing.requester !== state.user;
    var payPatch = null;
    if (editing && editing.status === 'purchased' && !editing.assetId && !editing.childId && !editing.childRequestId) {
      var paySel = $('#expPayment');
      var payMethod = paySel && paySel.value === 'credit' ? 'credit' : 'cash';
      var payCard = payMethod === 'credit' && $('#expCard') ? $('#expCard').value : '';
      if (payMethod === 'credit' && payCard === '__new') {
        state.expenseAfterCard = { id: editing.id, method: 'credit' };
        closeDialog($('#expenseSheet'));
        openCardForm(null);
        return;
      }
      if (payMethod === 'credit' && !payCard) {
        markFieldError($('#expCard'), 'Chọn thẻ tín dụng hoặc thêm thẻ mới.');
        $('#expCard').focus();
        return;
      }
      var currentMethod = editing.paymentMethod === 'credit' ? 'credit' : 'cash';
      var payChanged = payMethod !== currentMethod || (payMethod === 'credit' && payCard !== (editing.cardId || ''));
      if (payChanged) payPatch = { paymentMethod: payMethod, cardId: payCard };
    }
    var datePatch = null;
    if (editing && editing.status === 'purchased' && !editing.assetId && !editing.childId && !editing.childRequestId) {
      var dateVal = $('#expDate') ? $('#expDate').value : '';
      if (!dateVal) { markFieldError($('#expDate'), 'Chọn ngày mua.'); $('#expDate').focus(); return; }
      if (dateVal !== dateInputValue(editing.purchasedAt)) datePatch = { purchasedAt: dateVal };
    }
    if (payOnly && !payPatch && !datePatch) {
      showFormError('Chưa thay đổi cách thanh toán hay ngày mua.');
      return;
    }

    runBusy($('#expenseSubmit'), editing ? 'Đang lưu…' : 'Đang gửi…', async function () {
      try {
        if (editing) {
          var payload = payOnly
            ? { id: editing.id }
            : { id: editing.id, title: title, amount: amount, category: category, reason: reason };
          if (payPatch) { payload.paymentMethod = payPatch.paymentMethod; payload.cardId = payPatch.cardId; }
          if (datePatch) payload.purchasedAt = datePatch.purchasedAt;
          await api.updateExpense(payload);
          editing.title = title;
          editing.amount = amount;
          editing.category = category;
          editing.reason = reason;
          if (payPatch) {
            editing.paymentMethod = payPatch.paymentMethod;
            editing.cardId = payPatch.paymentMethod === 'credit' ? payPatch.cardId : '';
            if (payPatch.paymentMethod !== 'credit') editing.cardPaidAt = '';
            else if (editing.cardId !== payPatch.cardId) editing.cardPaidAt = '';
          }

          if (datePatch) editing.purchasedAt = datePatch.purchasedAt;

          if (editing.status === 'approved') {
            var reset = {};
            reset[editing.requester] = true;
            state.members.forEach(function (m) { if (m.id !== editing.requester) reset[m.id] = null; });
            editing.status = 'pending';
            editing.approvedAt = null;
            editing.agreed = reset;
            var partner = otherOf(editing.requester);
            toast('Đã cập nhật · chờ ' + (partner ? nameOf(partner) : 'người còn lại') + ' duyệt lại');
          } else if (editing.status === 'purchased') {
            if (editing.urgent) {
              editing.urgentAck = '';
              editing.urgentAckAt = null;
              editing.urgentAckNote = '';
              toast('Đã cập nhật chi tiêu · cần xác nhận lại khoản gấp');
            } else {
              toast('Đã cập nhật chi tiêu · số dư đã tính lại');
            }
          } else {
            toast('Đã cập nhật yêu cầu');
          }
        } else {
          var id = newId();
          var agreed = {};
          agreed[me] = true;
          state.members.forEach(function (m) { if (m.id !== me) agreed[m.id] = null; });

          await api.addExpense({
            id: id,
            title: title,
            amount: amount,
            category: category,
            reason: reason
          });

          state.data.expenses.push({
            id: id,
            title: title,
            amount: amount,
            category: category,
            reason: reason,
            requester: me,
            created: new Date().toISOString(),
            agreed: agreed,
            status: 'pending'
          });
          state.filter = 'all';
          state.view = 'expenses';
          var other = otherOf(me);
          toast('Đã gửi yêu cầu' + (other ? ' tới ' + nameOf(other) : ''));
        }
        state.editingExpense = null;
        afterMutation();
      } catch (err) {
        fail(err);
      }
    });
  }

  function approve(id, button) {
    var e = findExpense(id);
    if (!e || e.status !== 'pending') return;
    queueApproval('approve', id, button);
  }

  function askReject(id) {
    var e = findExpense(id);
    if (!e || e.status !== 'pending') return;
    openConfirm({
      title: 'Từ chối yêu cầu?',
      message: '<b>' + esc(e.title) + '</b> · ' + money(e.amount) + '. Yêu cầu sẽ dừng ở trạng thái Từ chối.',
      confirmLabel: 'Từ chối',
      busyLabel: 'Đang từ chối…',
      reason: {
        required: false,
        label: 'Lý do từ chối (không bắt buộc)',
        placeholder: 'Ví dụ: đắt quá, chưa cần mua…'
      },
      onConfirm: async function (reason) {
        try {
          var res = await api.reject(id, reason);
          e.status = 'rejected';
          e.rejectedBy = state.user;
          e.rejectedAt = res.rejectedAt || new Date().toISOString();
          e.rejectNote = res.rejectNote || reason;
          e.agreed[state.user] = false;
          toast('Đã từ chối yêu cầu');
          afterMutation();
        } catch (err) {
          fail(err);
        }
      }
    });
  }

  function askCancel(id) {
    var e = findExpense(id);
    if (!e) return;
    var can = (e.status === 'pending' && e.requester === state.user) || e.status === 'approved';
    if (!can) return;
    var required = e.status === 'approved';
    openConfirm({
      title: 'Huỷ yêu cầu?',
      message: '<b>' + esc(e.title) + '</b> · ' + money(e.amount) + '. ' +
        (required
          ? 'Cả hai đã duyệt nhưng chưa mua. Huỷ sẽ không trừ số dư.'
          : 'Yêu cầu sẽ dừng ở trạng thái Đã huỷ và không trừ số dư.'),
      confirmLabel: 'Huỷ yêu cầu',
      busyLabel: 'Đang huỷ…',
      reason: required
        ? { required: true, label: 'Lý do huỷ', placeholder: 'Vì sao không cần mua nữa?' }
        : { required: false, label: 'Lý do huỷ (không bắt buộc)', placeholder: 'Không bắt buộc' },
      onConfirm: async function (reason) {
        try {
          var res = await api.cancel(id, reason);
          e.status = 'cancelled';
          e.cancelledBy = state.user;
          e.cancelledAt = res.cancelledAt || new Date().toISOString();
          e.cancelReason = res.cancelReason || reason;
          toast('Đã huỷ yêu cầu');
          afterMutation();
        } catch (err) {
          fail(err);
        }
      }
    });
  }

  function askUnpurchase(id) {
    var e = findExpense(id);
    if (!e || e.status !== 'purchased' || e.assetId || e.childId || e.childRequestId || e.cardPaidAt) return;
    var effect = e.urgent
      ? 'Khoản sẽ quay về trạng thái chờ duyệt, bỏ nhãn chi gấp và ' + (e.paymentMethod === 'credit' ? 'hết khoản thẻ chờ trả sao kê.' : 'được cộng lại vào số dư.')
      : (e.paymentMethod === 'credit'
        ? 'Khoản sẽ quay về đã duyệt, chưa mua và hết khoản thẻ chờ trả sao kê.'
        : 'Khoản sẽ quay về đã duyệt, chưa mua và số tiền được cộng lại vào số dư.');
    openConfirm({
      title: 'Sửa thành chưa mua?',
      message: '<b>' + esc(e.title) + '</b> · ' + money(e.amount) + '. ' + effect + ' Dùng khi lỡ bấm nhầm "Đã mua".',
      confirmLabel: 'Chưa mua',
      busyLabel: 'Đang sửa…',
      danger: false,
      onConfirm: async function () {
        try {
          var res = await api.unpurchaseExpense(id);
          e.status = (res && res.status) || (e.urgent ? 'pending' : 'approved');
          e.purchasedAt = '';
          e.paymentMethod = 'cash';
          e.cardId = '';
          e.cardPaidAt = '';
          if (e.urgent) {
            e.urgent = false;
            e.urgentAt = '';
            e.urgentBy = '';
            e.urgentAck = '';
            e.urgentAckAt = '';
            e.urgentAckNote = '';
            e.agreed = {};
            e.agreed[e.requester] = true;
          }
          toast('Đã sửa thành chưa mua');
          afterMutation();
        } catch (err) { fail(err); }
      }
    });
  }

  function confirmUrgent(id, button) {
    if (state.busy) return;
    var e = findExpense(id);
    if (!e || e.status !== 'pending') return;
    var other = otherOf(state.user);
    var pay = purchasePaymentChoice();
    if (pay.paymentMethod !== 'cash' && pay.paymentMethod !== 'credit') {
      markFieldError($('#purchaseMethod'), 'Chọn phương thức thanh toán.');
      var urgSeg = document.querySelector('[data-seg-for="purchaseMethod"] .seg-btn');
      if (urgSeg) urgSeg.focus();
      return;
    }
    if (pay.paymentMethod === 'credit') {
      if (!pay.cardId) { markFieldError($('#purchaseCard'), 'Chọn thẻ tín dụng.'); $('#purchaseCard').focus(); return; }
      if (pay.cardId === '__new') {
        state.purchaseExpenseId = id;
        state.purchaseUrgent = true;
        closeDialog($('#purchaseSheet'));
        openCardForm(null);
        return;
      }
    }
    runBusy(button, 'Đang chi gấp…', async function () {
      try {
        var res = await api.urgentPurchase(id, pay);
        e.status = 'purchased';
        e.purchasedAt = res.purchasedAt || new Date().toISOString();
        e.urgent = true;
        e.urgentAt = res.urgentAt || e.purchasedAt;
        e.urgentBy = state.user;
        e.urgentAck = '';
        e.urgentAckAt = '';
        e.urgentAckNote = '';
        e.agreed[state.user] = true;
        e.paymentMethod = res.paymentMethod || pay.paymentMethod;
        e.cardId = res.cardId || pay.cardId || '';
        e.cardPaidAt = res.cardPaidAt || '';
        toast(e.paymentMethod === 'credit'
          ? 'Đã chi gấp bằng thẻ · chờ xác nhận & trả sao kê'
          : 'Đã chi gấp · chờ ' + (other ? nameOf(other) : 'người còn lại') + ' xác nhận');
        afterMutation();
      } catch (err) {
        fail(err);
      }
    });
  }

  function askUrgentAck(id, ok) {
    var e = findExpense(id);
    if (!e || !e.urgent || e.status !== 'purchased' || e.urgentBy === state.user) return;

    if (ok) {
      openConfirm({
        title: 'Xác nhận khoản chi gấp?',
        message: '<b>' + esc(e.title) + '</b> · ' + money(e.amount) + '. Xác nhận rằng khoản này đã chi đúng mục đích.',
        confirmLabel: 'Xác nhận',
        busyLabel: 'Đang xác nhận…',
        danger: false,
        onConfirm: async function () {
          try {
            var res = await api.urgentAck(id, true, '');
            e.urgentAck = 'ok';
            e.urgentAckAt = res.urgentAckAt || new Date().toISOString();
            e.urgentAckNote = '';
            e.agreed[state.user] = true;
            toast('Đã xác nhận khoản chi gấp');
            afterMutation();
          } catch (err) {
            fail(err);
          }
        }
      });
      return;
    }

    openConfirm({
      title: 'Có vấn đề với khoản chi gấp?',
      message: '<b>' + esc(e.title) + '</b> · ' + money(e.amount) + '. Tiền đã trừ; phản hồi này để hai người trao đổi lại.',
      confirmLabel: 'Gửi phản hồi',
      busyLabel: 'Đang gửi…',
      reason: { required: true, label: 'Lý do', placeholder: 'Vì sao khoản này chưa ổn?' },
      onConfirm: async function (reason) {
        try {
          var res = await api.urgentAck(id, false, reason);
          e.urgentAck = 'no';
          e.urgentAckAt = res.urgentAckAt || new Date().toISOString();
          e.urgentAckNote = res.urgentAckNote || reason;
          e.agreed[state.user] = false;
          toast('Đã gửi phản hồi');
          afterMutation();
        } catch (err) {
          fail(err);
        }
      }
    });
  }

  function askDeleteExpense(id) {
    var e = findExpense(id);
    if (!e || e.assetId || e.childId || e.childRequestId) return;
    openConfirm({
      title: 'Xoá yêu cầu?',
      message: '<b>' + esc(e.title) + '</b> sẽ bị xoá khỏi sổ. Thao tác này không thể hoàn tác.',
      confirmLabel: 'Xoá',
      busyLabel: 'Đang xoá…',
      onConfirm: async function () {
        try {
          await api.deleteExpense(id);
          state.data.expenses = state.data.expenses.filter(function (x) { return x.id !== id; });
          toast('Đã xoá yêu cầu');
          afterMutation();
        } catch (err) {
          fail(err);
        }
      }
    });
  }

  function purchasePaymentChoice() {
    var methodEl = document.getElementById('purchaseMethod');
    var cardEl = document.getElementById('purchaseCard');
    var method = methodEl && (methodEl.value === 'cash' || methodEl.value === 'credit') ? methodEl.value : '';
    return { paymentMethod: method, cardId: method === 'credit' && cardEl ? cardEl.value : '' };
  }

  function confirmBuy(id, button) {
    if (state.busy) return;
    var e = findExpense(id);
    if (!e || e.status !== 'approved') return;
    var pay = purchasePaymentChoice();
    if (pay.paymentMethod !== 'cash' && pay.paymentMethod !== 'credit') {
      markFieldError($('#purchaseMethod'), 'Chọn phương thức thanh toán.');
      var paySeg = document.querySelector('[data-seg-for="purchaseMethod"] .seg-btn');
      if (paySeg) paySeg.focus();
      return;
    }
    if (pay.paymentMethod === 'credit') {
      if (!pay.cardId) { markFieldError($('#purchaseCard'), 'Chọn thẻ tín dụng.'); $('#purchaseCard').focus(); return; }
      if (pay.cardId === '__new') {
        state.purchaseExpenseId = id;
        state.purchaseUrgent = false;
        closeDialog($('#purchaseSheet'));
        openCardForm(null);
        return;
      }
    }
    runBusy(button, 'Đang xử lý…', async function () {
      try {
        var res = await api.purchase(id, pay);
        e.status = 'purchased';
        e.purchasedAt = res.purchasedAt || new Date().toISOString();
        e.paymentMethod = res.paymentMethod || pay.paymentMethod;
        e.cardId = res.cardId || pay.cardId || '';
        e.cardPaidAt = res.cardPaidAt || '';
        toast(e.paymentMethod === 'credit'
          ? 'Đã ghi trả bằng thẻ · chưa trừ số dư, sẽ trừ khi trả sao kê'
          : 'Đã ghi nhận chi tiêu · số dư đã cập nhật');
        afterMutation();
      } catch (err) { fail(err); }
    });
  }

  function askDeleteIncome(id) {
    var inc = findIncome(id);
    if (!inc) return;
    if (inc.loanId || isAutoCategory(inc.category, 'income')) return;
    openConfirm({
      title: 'Xoá khoản thu?',
      message: '<b>' + (inc.note ? esc(inc.note) : esc(nameOf(inc.member))) + '</b> · +' + money(inc.amount) + '. Số dư sẽ được tính lại.',
      confirmLabel: 'Xoá',
      busyLabel: 'Đang xoá…',
      onConfirm: async function () {
        try {
          await api.deleteIncome(id);
          state.data.incomes = state.data.incomes.filter(function (i) { return i.id !== id; });
          toast('Đã xoá khoản thu');
          afterMutation();
        } catch (err) {
          fail(err);
        }
      }
    });
  }
  function openIncomeMenu(id) {
    var income = findIncome(id);
    var sheet = $('#incomeMenu');
    if (!income || !sheet) return;
    var meta = categoryMeta(income.category || 'other_income', 'income');
    $('#incomeMenuTitle').textContent = income.note || 'Khoản thu';
    $('#incomeMenuSub').textContent = nameOf(income.member) + ' · ' + money(income.amount) + ' · ' + fmtDate(income.date) + ' · ' + meta.label;
    if (income.loanId || isAutoCategory(income.category, 'income')) {
      $('#incomeMenuBody').innerHTML =
        '<p class="menu-note">Khoản này tự sinh từ sổ vay. Sửa hoặc xoá trong tab Vay nợ để số liệu khớp.</p>' +
        (income.loanId ? '<button class="menu-row" type="button" data-act="open-loan" data-id="' + income.loanId + '">' + icon('loan', 20) + '<span>Mở sổ vay</span></button>' : '');
      openDialog(sheet, '#incomeMenuBody .menu-row');
      return;
    }
    $('#incomeMenuBody').innerHTML =
      '<button class="menu-row" type="button" data-act="edit-income" data-id="' + income.id + '">' + icon('pencil', 20) + '<span>Chỉnh sửa</span></button>' +
      '<button class="menu-row menu-row--danger" type="button" data-act="delete-income" data-id="' + income.id + '">' + icon('trash', 20) + '<span>Xoá khoản thu</span></button>';
    openDialog(sheet, '#incomeMenuBody .menu-row');
  }

  function showLogin() {
    $('#loginView').hidden = false;
    $('#appView').hidden = true;
    state.loggedIn = false;
    document.body.classList.remove('sheet-open');
  }

  function showAccessDenied(message) {
    var alert = $('#loginAlert');
    if (alert) {
      alert.textContent = message || 'Tài khoản này chưa được cấp quyền vào sổ.';
      alert.hidden = false;
    }
    showLogin();
  }

  function resetForgotSheet() {
    var title = $('#forgotTitle');
    var sub = $('#forgotSub');
    var fields = $('#forgotFields');
    var done = $('#forgotDone');
    var email = $('#forgotEmail');
    var err = $('#forgotEmailErr');
    var submit = $('#forgotSubmit');
    var close = $('#forgotClose');
    var resetLink = $('#forgotResetLink');
    if (title) title.textContent = 'Quên mật khẩu';
    if (sub) sub.textContent = 'Liên kết đặt lại mật khẩu sẽ được gửi đến đúng email của tài khoản.';
    if (fields) fields.hidden = false;
    if (done) done.hidden = true;
    if (resetLink) {
      resetLink.hidden = true;
      resetLink.setAttribute('href', 'reset-password.html?token=demo');
    }
    if (email) {
      email.value = '';
      email.setAttribute('aria-invalid', 'false');
    }
    if (err) {
      err.textContent = '';
      err.hidden = true;
    }
    if (submit) {
      submit.hidden = false;
      submit.disabled = false;
      submit.innerHTML = 'Gửi liên kết';
      submit.removeAttribute('aria-busy');
      submit.classList.remove('is-loading');
    }
    if (close) {
      close.hidden = false;
      close.disabled = false;
      close.textContent = 'Đóng';
      close.classList.remove('btn--primary');
      close.classList.add('btn--secondary');
    }
    var doneText = $('#forgotDoneText');
    if (doneText) doneText.textContent = '';
  }

  function openForgotSheet() {
    var sheet = $('#forgotSheet');
    if (!sheet || state.loggedIn) return;
    var loginBtn = $('#loginBtn');
    if (loginBtn && loginBtn.disabled) return;
    resetForgotSheet();
    var loginEmail = $('#loginEmail');
    var email = $('#forgotEmail');
    if (email && loginEmail) email.value = loginEmail.value.trim();
    openDialog(sheet, '#forgotEmail');
  }

  function showForgotError(message) {
    var email = $('#forgotEmail');
    var err = $('#forgotEmailErr');
    if (err) {
      err.textContent = message;
      err.hidden = false;
    }
    if (email) {
      email.setAttribute('aria-invalid', 'true');
      email.focus();
    }
  }

  function syncForgotSent(member, resetUrl) {
    var fields = $('#forgotFields');
    var done = $('#forgotDone');
    var title = $('#forgotTitle');
    var sub = $('#forgotSub');
    var text = $('#forgotDoneText');
    var email = $('#forgotEmail');
    var err = $('#forgotEmailErr');
    var submit = $('#forgotSubmit');
    var close = $('#forgotClose');
    var resetLink = $('#forgotResetLink');
    if (fields) fields.hidden = true;
    if (done) done.hidden = false;
    if (title) title.textContent = 'Kiểm tra email';
    if (sub) sub.textContent = 'Nếu email thuộc một tài khoản trong sổ, liên kết đặt lại sẽ được gửi đến đó.';
    if (text) text.textContent = 'Hãy kiểm tra hộp thư đến và thư rác. Nếu không nhận được email, hãy kiểm tra địa chỉ hoặc thử lại sau.';
    if (email) email.setAttribute('aria-invalid', 'false');
    if (err) {
      err.hidden = true;
      err.textContent = '';
    }
    if (submit) submit.hidden = true;
    if (resetLink) {
      resetLink.hidden = !resetUrl;
      if (resetUrl) resetLink.setAttribute('href', resetUrl);
    }
    if (close) {
      close.textContent = 'Đóng';
      close.classList.remove('btn--secondary');
      close.classList.add('btn--primary');
    }
    if (done) done.focus();
  }

  function sendForgotEmail() {
    if (state.busy) return;
    var fields = $('#forgotFields');
    if (fields && fields.hidden) return;
    var emailEl = $('#forgotEmail');
    if (!emailEl) return;
    var email = emailEl.value.trim();
    var err = $('#forgotEmailErr');
    if (err) {
      err.textContent = '';
      err.hidden = true;
    }
    emailEl.setAttribute('aria-invalid', 'false');
    if (!email) {
      showForgotError('Nhập email tài khoản.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showForgotError('Email chưa đúng định dạng.');
      return;
    }
    var btn = $('#forgotSubmit');
    if (!btn) return;

    runBusy(btn, 'Đang gửi…', async function () {
      try {
        var res = await api.forgotPassword(email);
        syncForgotSent(res.member, res.resetUrl);
      } catch (e) {
        showForgotError((e && e.message) || 'Không gửi được email.');
      }
    });
  }

  function enterApp(withSkeleton) {
    var hashView = (location.hash || '').replace('#', '');
    var allowed = state.childMode
      ? ['child-home', 'child-contribute']
      : ['overview', 'income', 'expenses', 'loans', 'report', 'assets', 'children', 'cards'];
    state.view = allowed.indexOf(hashView) !== -1 ? hashView : (state.childMode ? 'child-home' : 'overview');
    $('#loginView').hidden = true;
    $('#appView').hidden = false;
    state.loggedIn = true;
    if (withSkeleton) {
      state.loading = true;
      render();
      requestAnimationFrame(focusPage);
    } else {
      state.loading = false;
      render();
      requestAnimationFrame(focusPage);
    }
  }

  function resetState() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
    api.stopLive();
    state.user = null;
    state.profile = null;
    state.members = [];
    state.data = {
      incomes: [], expenses: [], loans: [], loanPayments: [], budgets: [],
      assets: [], assetTrades: [], children: [], allowances: [], childRequests: [],
      creditCards: [], contributions: [], fakeBalance: 0, fakeBalanceNote: ''
    };
    state.childMode = false;
    state.childId = null;
    state.childPreview = false;
    state.childReturnView = null;
    document.body.classList.remove('is-child-mode');
    state.assetFilter = 'all';
    state.assetSearch = '';
    state.assetSort = 'newest';
    state.maturityMonth = null;
    state.editingAssetTrade = null;
    state.amountsVisible = storedAmountsVisible();
    state.assetsVisible = state.amountsVisible;
    state.balanceVisible = state.amountsVisible;
    state.assetOwnerFilter = 'all';
    state.loading = true;
    state.loggedIn = false;
    state.busy = false;
    state.editingIncome = null;
    state.editingExpense = null;
    state.incomeMember = null;
    state.editingLoan = null;
    state.payingLoan = null;
    state.interestLoan = null;
    state.interestEntry = null;
    state.interestMode = 'pay';
    state.loanType = 'lend';
    state.loanTerm = 'open';
    state.loanFilter = 'all';
    state.balanceVisible = state.amountsVisible;
    state.filter = 'all';
    state.refreshing = false;
    state.syncing = false;
    state.version = null;
    state.summary = null;
    state.checking = false;
    state.reportMonth = monthKey(new Date().toISOString());
    state.filters = {
      income: { person: 'all', preset: 'all', from: '', to: '', category: 'all', q: '' },
      expenses: { person: 'all', preset: 'all', from: '', to: '', category: 'all', q: '' }
    };
  }

  // Server chỉ gửi những tab vừa đổi (delta), nên ở đây chỉ thay khoá có mặt.
  // Khoá vắng mặt = giữ nguyên dữ liệu đang có trong máy, không xoá.
  var DATA_LISTS = ['incomes', 'expenses', 'loans', 'loanPayments', 'budgets', 'assets',
    'assetTrades', 'children', 'allowances', 'childRequests', 'contributions',
    'creditCards'];

  // Lưu snapshot dữ liệu vào IndexedDB: mở lại app vẽ ngay từ bản đã lưu
  // rồi đối chiếu delta với server (thay vì tải toàn bộ mỗi lần reload).
  // Snapshot chỉ dùng khi thuộc đúng tài khoản của token hiện tại.
  function tokenUserIdApp() {
    try {
      var raw = (localStorage.getItem('sochitieu.token') || '').split('.')[0];
      if (!raw) return '';
      return (JSON.parse(atob(raw.replace(/-/g, '+').replace(/_/g, '/'))) || {}).id || '';
    } catch (err) { return ''; }
  }

  function idbOpen() {
    return new Promise(function (resolve) {
      try {
        var req = indexedDB.open('sochitieu-cache', 1);
        req.onupgradeneeded = function () { req.result.createObjectStore('snap'); };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { resolve(null); };
      } catch (err) { resolve(null); }
    });
  }

  function idbSave(snap) {
    idbOpen().then(function (db) {
      if (!db) return;
      try {
        var tx = db.transaction('snap', 'readwrite');
        tx.objectStore('snap').put(snap, 'current');
        tx.oncomplete = function () { db.close(); };
      } catch (err) { /* bỏ qua */ }
    });
  }

  function idbLoad() {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve) {
        if (!db) { resolve(null); return; }
        try {
          var req = db.transaction('snap', 'readonly').objectStore('snap').get('current');
          req.onsuccess = function () { resolve(req.result || null); };
          req.onerror = function () { resolve(null); };
        } catch (err) { resolve(null); }
      });
    });
  }

  function idbClear() {
    return idbOpen().then(function (db) {
      return new Promise(function (resolve) {
        if (!db) { resolve(); return; }
        try {
          var tx = db.transaction('snap', 'readwrite');
          tx.objectStore('snap').delete('current');
          tx.oncomplete = function () { db.close(); resolve(); };
          tx.onerror = function () { resolve(); };
        } catch (err) { resolve(); }
      });
    });
  }

  function snapshotPayload() {
    return {
      ok: true, v: state.version, me: state.profile,
      members: state.members, adults: state.adults, childMode: state.childMode,
      restricted: state.restricted, decoyNote: state.decoyNote,
      child: state.childId ? { id: state.childId } : null,
      incomes: state.data.incomes, expenses: state.data.expenses,
      loans: state.data.loans, loanPayments: state.data.loanPayments,
      budgets: state.data.budgets, assets: state.data.assets,
      assetTrades: state.data.assetTrades, children: state.data.children,
      allowances: state.data.allowances, childRequests: state.data.childRequests,
      contributions: state.data.contributions, creditCards: state.data.creditCards,
      fakeBalance: state.data.fakeBalance, fakeBalanceNote: state.data.fakeBalanceNote,
      summary: state.summary || null
    };
  }

  var snapshotTimer = null;

  function writeSnapshot() {
    // Đang tải dở các trang thì không lưu: snapshot phải luôn đầy đủ.
    if (!state.profile || !state.profile.id || state.syncing) return;
    idbSave({ userId: state.profile.id, savedAt: Date.now(), payload: snapshotPayload() });
  }

  // Gộp các lần lưu snapshot trong 1,2 giây: dữ liệu lớn không làm giật máy.
  function persistSnapshot() {
    if (!state.profile || !state.profile.id) return;
    if (snapshotTimer) return;
    snapshotTimer = setTimeout(function () {
      snapshotTimer = null;
      writeSnapshot();
    }, 1200);
  }

  function persistSnapshotNow() {
    if (snapshotTimer) { clearTimeout(snapshotTimer); snapshotTimer = null; }
    writeSnapshot();
  }

  function applyData(data) {
    if (!data) { state.loading = false; return; }
    if (data.notModified) {
      state.loading = false;
      state.lastSync = Date.now();
      if (data.v !== undefined) state.version = String(data.v);
      return;
    }
    if (data.me) {
      state.user = data.me.id;
      state.profile = data.me;
    }
    if (data.members !== undefined) state.members = data.members || [];
    if (data.adults !== undefined) state.adults = data.adults || [];
    if (data.childMode !== undefined) state.childMode = !!data.childMode;
    if (data.restricted !== undefined) state.restricted = !!data.restricted;
    if (data.decoyNote !== undefined) state.decoyNote = data.decoyNote || '';
    if (data.child !== undefined) state.childId = data.child ? data.child.id : null;
    for (var i = 0; i < DATA_LISTS.length; i++) {
      var key = DATA_LISTS[i];
      if (data[key] !== undefined) state.data[key] = data[key] || [];
    }
    if (data.fakeBalance !== undefined) state.data.fakeBalance = data.fakeBalance || 0;
    if (data.fakeBalanceNote !== undefined) state.data.fakeBalanceNote = data.fakeBalanceNote || '';
    if (data.summary !== undefined) state.summary = data.summary || null;
    if (state.childMode) {
      state.members = [];
      if (['child-home', 'child-contribute'].indexOf(state.view) === -1) state.view = 'child-home';
    }
    state.loading = false;
    state.lastSync = Date.now();
    if (data.v !== undefined) state.version = String(data.v);
  }

  // Tải đủ các trang rồi mới áp dụng; nếu dữ liệu đổi giữa chừng thì thử lại
  // từ đầu (tối đa 3 lần) để không bao giờ hiển thị số liệu dở dang.
  async function refreshSummary() {
    try {
      var s = await api.summary(state.reportMonth || undefined);
      if (s && s.ok !== false && state.loggedIn) state.summary = s;
    } catch (err) { /* giữ bản tự tính tại máy */ }
  }

  async function fetchComplete(loader) {
    var lastErr = null;
    state.syncing = true;
    try {
      for (var attempt = 0; attempt < 3; attempt++) {
        var data = await loader();
        try {
          return await api.fetchAllPages(data);
        } catch (err) {
          lastErr = err;
          if (!err || err.code !== 'stale') throw err;
        }
      }
      throw lastErr || new Error('Không tải đủ dữ liệu.');
    } finally {
      state.syncing = false;
    }
  }

  var refreshPromise = null;

  function refreshData(silent) {
    if (!state.loggedIn) return Promise.resolve();
    if (refreshPromise) {
      return refreshPromise.then(function () { return refreshData(silent); });
    }
    state.refreshing = true;
    refreshPromise = fetchComplete(function () {
      return state.childPreview && state.childId ? api.loadChild(state.childId) : api.load();
    }).then(async function (data) {
      if (!state.loggedIn) return;
      applyData(data);
      render();
      persistSnapshot();
      await refreshSummary();
      if (!state.loggedIn) return;
      render();
      persistSnapshot();
    }).catch(function (err) {
      if (err && err.code === 'auth') {
        stopSession();
        showAccessDenied('Phiên đăng nhập đã hết. Đăng nhập lại nhé.');
      } else if (!silent) {
        toast((err && err.message) || 'Không tải được dữ liệu.', true);
      }
    }).finally(function () {
      state.refreshing = false;
    state.syncing = false;
      refreshPromise = null;
    });
    return refreshPromise;
  }

  function stopSession() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
    api.stopLive();
    idbClear();
    api.logout();
  }

  // Đồng bộ realtime qua WebSocket là chính. Interval 60 giây bên dưới chỉ là
  // lưới an toàn: khi WebSocket khoẻ, checkForChanges trả về ngay trong máy
  // (0 request); chỉ khi rớt WebSocket nó mới thực sự gọi poll version.
  function startVersionWatch() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = setInterval(function () {
      if (document.visibilityState === 'visible' && state.loggedIn && !state.refreshing && !state.busy) {
        checkForChanges(false);
      }
    }, 60000);
    startLiveSync();
  }

  // Realtime: máy khác vừa ghi dữ liệu thì tải lại ngay, không chờ 60 giây.
  function startLiveSync() {
    api.startLive(function (version) {
      if (!state.loggedIn || state.refreshing || state.busy || state.checking) return;
      if (String(version) === String(state.version)) return;
      refreshData(true);
    });
  }

  async function checkForChanges(force) {
    if (!state.loggedIn || state.checking || state.loading) return;
    // Realtime đang khoẻ và dữ liệu đang đồng bộ: không gửi request nào cả.
    // Hàm poll (interval 60s / focus / visibility) chỉ còn tác dụng khi
    // WebSocket rớt hoặc khi version trong máy bị lệch.
    if (!force && api.isLiveConnected()) {
      var liveV = api.currentVersion();
      if (liveV !== null && String(liveV) === String(state.version)) return;
    }
    state.checking = true;
    try {
      var res = await api.version();
      if (force || String(res.v) !== String(state.version)) {
        await refreshData(false);
      }
    } catch (err) {
      if (err && err.code === 'auth') {
        stopSession();
        showAccessDenied('Phiên đăng nhập đã hết. Đăng nhập lại nhé.');
      }
    } finally {
      state.checking = false;
    }
  }

  async function startSession() {
    enterApp(true);
    var restoredApplied = false;
    try {
      var snapshot = null;
      try { snapshot = await idbLoad(); } catch (err) { snapshot = null; }
      if (snapshot && snapshot.payload && String(snapshot.userId || '') === String(tokenUserIdApp())) {
        api.restoreSync();
        applyData(snapshot.payload);
        state.loading = false;
        render();
        restoredApplied = true;
      }
      var data = await fetchComplete(function () { return api.load(); });
      applyData(data);
      render();
      persistSnapshot();
      await refreshSummary();
      render();
      persistSnapshot();
      startVersionWatch();
      restoreApprovalQueue();
    } catch (err) {
      if (err && err.code === 'auth') {
        stopSession();
        resetState();
        showLogin();
        return;
      }
      state.loading = false;
      if (restoredApplied) {
        render();
        toast('Không tải được dữ liệu mới. Đang hiển thị bản đã lưu.', true);
        startVersionWatch();
        restoreApprovalQueue();
      } else {
        showAccessDenied((err && err.message) || 'Không tải được dữ liệu từ máy chủ.');
      }
    }
  }
  /* ============================ LOANS ============================ */

  function findLoan(id) {
    return state.data.loans.filter(function (l) { return l.id === id; })[0];
  }

  function loanPaymentsFor(id) {
    return state.data.loanPayments
      .filter(function (p) { return p.loanId === id; })
      .sort(function (a, b) { return atTime(b.date) - atTime(a.date); });
  }

  function loanInterestEntries(loan) {
    var list = Array.isArray(loan.interests) ? loan.interests.slice() : [];
    if (loan.interest) {
      list.push({
        id: loan.interest.id || 'legacy-' + loan.id,
        amount: Number(loan.interest.amount) || 0,
        date: loan.interest.date || '',
        note: loan.interest.note || '',
        mode: 'pay',
        cashId: loan.interest.cashId || ''
      });
    }
    return list.sort(function (a, b) { return atTime(b.date) - atTime(a.date); });
  }

  function sumLoanInterest(entries, mode) {
    return entries
      .filter(function (entry) { return (entry.mode || 'pay') === mode; })
      .reduce(function (sum, entry) { return sum + (Number(entry.amount) || 0); }, 0);
  }

  function loanStats(loan) {
    var payments = loanPaymentsFor(loan.id);
    var paid = payments.reduce(function (s, p) { return s + p.amount; }, 0);
    var interests = loanInterestEntries(loan);
    var interestPaid = sumLoanInterest(interests, 'pay');
    var interestCapitalized = sumLoanInterest(interests, 'capitalize');
    var principal = (Number(loan.amount) || 0) + interestCapitalized;
    var remaining = Math.max(0, principal - paid);
    var closed = remaining <= 0;
    var dueState = '';
    var dueText = closed ? 'Đã tất toán' : (loan.dueDate ? 'Hạn ' + fmtDate(loan.dueDate) : 'Không kỳ hạn');

    if (!closed && loan.dueDate) {
      var due = toDate(loan.dueDate);
      if (due) {
        var today = new Date();
        today.setHours(0, 0, 0, 0);
        due.setHours(0, 0, 0, 0);
        var diff = Math.round((due.getTime() - today.getTime()) / 86400000);
        if (diff < 0) { dueState = 'overdue'; dueText = 'Quá hạn ' + Math.abs(diff) + ' ngày'; }
        else if (diff === 0) { dueState = 'soon'; dueText = 'Đến hạn hôm nay'; }
        else if (diff <= 7) { dueState = 'soon'; dueText = 'Còn ' + diff + ' ngày'; }
      }
    }
    return {
      payments: payments, paid: paid, principal: principal, remaining: remaining, closed: closed,
      interests: interests, interestPaid: interestPaid, interestCapitalized: interestCapitalized,
      interestTotal: interestPaid + interestCapitalized,
      dueState: dueState, dueText: dueText
    };
  }

  function loanTotalsLocal() {
    var out = { count: 0, receivable: 0, payable: 0, soon: 0, overdue: 0, closed: 0 };
    state.data.loans.forEach(function (loan) {
      var s = loanStats(loan);
      out.count++;
      if (s.closed) { out.closed++; return; }
      if (loan.type === 'borrow') out.payable += s.remaining;
      else out.receivable += s.remaining;
      if (s.dueState === 'overdue') out.overdue++;
      else if (s.dueState === 'soon') out.soon++;
    });
    return out;
  }

  function loanTotals() {
    if (summaryOk() && state.summary.loans) return Object.assign({}, state.summary.loans);
    return loanTotalsLocal();
  }

  function loanDueCount() {
    var t = loanTotals();
    return t.overdue + t.soon;
  }

  function allAgreedLocal() {
    var agreed = {};
    memberIds().forEach(function (id) { agreed[id] = true; });
    return agreed;
  }

  function addLoanCashLocal(loan) {
    var me = state.user;
    var now = loan.createdAt || new Date().toISOString();
    if (loan.type === 'borrow') {
      if (state.data.incomes.some(function (i) { return i.id === loan.cashId; })) return;
      state.data.incomes.push({
        id: loan.cashId, amount: loan.amount, date: loan.date, member: me,
        note: 'Vay ' + loan.person + (loan.note ? ' · ' + loan.note : ''),
        createdBy: me, createdAt: now, category: 'borrow', loanId: loan.id
      });
      return;
    }
    if (state.data.expenses.some(function (e) { return e.id === loan.cashId; })) return;
    state.data.expenses.push({
      id: loan.cashId, title: 'Cho ' + loan.person + ' vay', amount: loan.amount,
      category: 'lend', reason: loan.note || 'Khoản cho vay', requester: me,
      created: now, status: 'purchased', agreed: allAgreedLocal(), approvedAt: '',
      purchasedAt: loan.date, rejectedBy: '', rejectedAt: '', rejectNote: '',
      cancelledBy: '', cancelledAt: '', cancelReason: '',
      urgent: false, urgentAt: '', urgentBy: '', urgentAck: '', urgentAckAt: '', urgentAckNote: '',
      loanId: loan.id
    });
  }

  function updateLoanCashLocal(loan) {
    if (loan.type === 'borrow') {
      var inc = state.data.incomes.filter(function (i) { return i.id === loan.cashId; })[0];
      if (inc) {
        inc.amount = loan.amount;
        inc.date = loan.date;
        inc.note = 'Vay ' + loan.person + (loan.note ? ' · ' + loan.note : '');
      }
      return;
    }
    var exp = state.data.expenses.filter(function (e) { return e.id === loan.cashId; })[0];
    if (exp) {
      exp.title = 'Cho ' + loan.person + ' vay';
      exp.reason = loan.note || 'Khoản cho vay';
      exp.amount = loan.amount;
      exp.purchasedAt = loan.date;
    }
  }

  function addPaymentCashLocal(loan, payment) {
    var me = state.user;
    var now = payment.createdAt || new Date().toISOString();
    if (loan.type === 'borrow') {
      if (state.data.expenses.some(function (e) { return e.id === payment.cashId; })) return;
      state.data.expenses.push({
        id: payment.cashId, title: 'Trả nợ ' + loan.person, amount: payment.amount,
        category: 'repay', reason: payment.note || 'Trả nợ', requester: me,
        created: now, status: 'purchased', agreed: allAgreedLocal(), approvedAt: '',
        purchasedAt: payment.date, rejectedBy: '', rejectedAt: '', rejectNote: '',
        cancelledBy: '', cancelledAt: '', cancelReason: '',
        urgent: false, urgentAt: '', urgentBy: '', urgentAck: '', urgentAckAt: '', urgentAckNote: '',
        loanId: loan.id
      });
      return;
    }
    if (state.data.incomes.some(function (i) { return i.id === payment.cashId; })) return;
    state.data.incomes.push({
      id: payment.cashId, amount: payment.amount, date: payment.date, member: me,
      note: 'Thu nợ ' + loan.person + (payment.note ? ' · ' + payment.note : ''),
      createdBy: me, createdAt: now, category: 'collect', loanId: loan.id
    });
  }

  function removeCashLocal(ids) {
    state.data.expenses = state.data.expenses.filter(function (e) { return ids.indexOf(e.id) === -1; });
    state.data.incomes = state.data.incomes.filter(function (i) { return ids.indexOf(i.id) === -1; });
  }

  function loanCard(loan) {
    var s = loanStats(loan);
    var isBorrow = loan.type === 'borrow';
    var pct = s.principal ? Math.round(Math.min(1, s.paid / s.principal) * 100) : 0;
    var dueCls = s.dueState === 'overdue' ? ' is-overdue' : (s.dueState === 'soon' ? ' is-soon' : '');
    return '<article class="loan-card' + (s.closed ? ' is-closed' : '') + '" data-open-loan="' + loan.id + '">' +
      '<div class="loan-card-head"><div class="loan-card-title">' +
      '<span class="pill ' + (isBorrow ? 'pill--borrow' : 'pill--lend') + '">' + (isBorrow ? 'Đi vay' : 'Cho vay') + '</span>' +
      '<span class="loan-person">' + esc(loan.person) + '</span></div>' +
      '<span class="loan-card-amount">' + money(s.remaining) + '</span></div>' +
      '<div class="loan-card-meta"><span>' + (isBorrow ? 'Còn phải trả' : 'Còn phải thu') + '</span>' +
      '<span>Vay ' + fmtDate(loan.date) + '</span></div>' +
      '<div class="loan-bar"><span style="width:' + pct + '%"></span></div>' +
      '<div class="loan-card-foot"><span>Đã ' + (isBorrow ? 'trả' : 'thu') + ' ' + money(s.paid) + ' / ' + money(s.principal) + '</span>' +
      '<span class="loan-due' + dueCls + '">' + esc(s.dueText) + '</span></div>' +
      (s.interestPaid
        ? '<div class="loan-interest-mini"><span>Lãi đã ' + (isBorrow ? 'trả' : 'nhận') + '</span>' +
          '<b class="' + (isBorrow ? 'is-expense' : 'is-income') + '">' + money(s.interestPaid) + '</b></div>'
        : '') +
      (s.interestCapitalized
        ? '<div class="loan-interest-mini"><span>Lãi cộng vào gốc</span>' +
          '<b class="' + (isBorrow ? 'is-expense' : 'is-income') + '">' + money(s.interestCapitalized) + '</b></div>'
        : '') +
      '</article>';
  }

  function renderLoans() {
    var totals = loanTotals();
    var html = pageHead('Vay nợ',
      totals.count
        ? (totals.count - totals.closed) + ' khoản đang mở · cần thu ' + money(totals.receivable) + ' · cần trả ' + money(totals.payable)
        : 'Chưa có khoản vay nào',
      '<button class="btn btn--primary" type="button" data-act="add-loan">' + icon('plus', 18) + 'Thêm khoản vay</button>');

    if (!state.data.loans.length) {
      return html + emptyState({
        icon: 'loan',
        title: 'Sổ vay còn trống',
        text: 'Ghi lại khoản cho vay hoặc đi vay để biết còn phải thu, phải trả bao nhiêu.',
        actions: '<button class="btn btn--primary" type="button" data-act="add-loan">' + icon('plus', 18) + 'Thêm khoản vay</button>'
      });
    }

    html += '<div class="stat-row stat-row--loans">' +
      '<article class="stat-card"><span class="stat-label">Cho vay còn thu</span>' +
      '<span class="stat-value is-income">' + money(totals.receivable) + '</span>' +
      '<span class="stat-sub">' + (totals.count - totals.closed) + ' khoản đang mở</span></article>' +
      '<article class="stat-card"><span class="stat-label">Đi vay còn trả</span>' +
      '<span class="stat-value is-expense">' + money(totals.payable) + '</span>' +
      '<span class="stat-sub">' + (totals.overdue ? totals.overdue + ' quá hạn' : (totals.soon ? totals.soon + ' sắp đến hạn' : 'Không có khoản gấp')) +
      '</span></article></div>';

    var filters = [
      { id: 'all', label: 'Tất cả' },
      { id: 'lend', label: 'Cho vay' },
      { id: 'borrow', label: 'Đi vay' },
      { id: 'due', label: 'Đến hạn' }
    ];
    html += '<div class="chip-rail chip-rail--loans" role="group" aria-label="Lọc khoản vay">' + filters.map(function (f) {
      var count = 0;
      if (f.id === 'all') count = state.data.loans.length;
      else if (f.id === 'due') count = totals.overdue + totals.soon;
      else count = state.data.loans.filter(function (l) { return l.type === f.id; }).length;
      return '<button class="chip" type="button" data-act="loan-filter" data-filter="' + f.id + '" aria-pressed="' +
        (state.loanFilter === f.id ? 'true' : 'false') + '">' + f.label + (count ? '<b>' + count + '</b>' : '') + '</button>';
    }).join('') + '</div>';

    var list = state.data.loans.slice().sort(function (a, b) {
      var sa = loanStats(a), sb = loanStats(b);
      if (sa.closed !== sb.closed) return sa.closed ? 1 : -1;
      var da = sa.dueState === 'overdue' ? 0 : (sa.dueState === 'soon' ? 1 : 2);
      var db = sb.dueState === 'overdue' ? 0 : (sb.dueState === 'soon' ? 1 : 2);
      if (da !== db) return da - db;
      return atTime(b.date) - atTime(a.date);
    });

    if (state.loanFilter !== 'all') {
      list = list.filter(function (l) {
        if (state.loanFilter === 'due') {
          var s = loanStats(l);
          return !s.closed && (s.dueState === 'overdue' || s.dueState === 'soon');
        }
        return l.type === state.loanFilter;
      });
    }

    if (!list.length) {
      html += emptyState({
        icon: 'loan',
        title: 'Không có khoản phù hợp',
        text: 'Thử chọn “Tất cả” để xem các khoản khác.',
        actions: '<button class="btn btn--secondary" type="button" data-act="loan-filter" data-filter="all">Xem tất cả</button>'
      });
      return html;
    }

    html += '<div class="loan-list">' + list.map(loanCard).join('') + '</div>';
    return html;
  }

  function openLoanDetail(id) {
    var loan = findLoan(id);
    if (!loan) return;
    var s = loanStats(loan);
    var isBorrow = loan.type === 'borrow';
    var body = $('#loanDetailBody');
    var actions = $('#loanDetailActions');
    if (!body || !actions) return;
    closeDialog($('#detailSheet'));
    closeDialog($('#incomeMenu'));

    $('#loanDetailTitle').textContent = loan.person;
    $('#loanDetailSub').textContent = (isBorrow ? 'Đi vay' : 'Cho vay') + ' · ' +
      (s.closed ? 'Đã tất toán' : (isBorrow ? 'còn phải trả ' : 'còn phải thu ') + money(s.remaining));

    var payments = s.payments.map(function (p) {
      return '<div class="payment-row"><div class="payment-main">' +
        '<span class="payment-amount">' + money(p.amount) + '</span>' +
        '<span class="payment-date">' + fmtDate(p.date) + (p.note ? ' · ' + esc(p.note) : '') + '</span></div>' +
        '<button class="btn-icon btn-icon--danger" type="button" data-act="delete-loan-payment" data-id="' + p.id + '" aria-label="Xoá lần trả">' + icon('trash', 18) + '</button></div>';
    }).join('') || '<p class="section-empty">Chưa có lần ' + (isBorrow ? 'trả' : 'thu') + ' nào.</p>';

    var interestRows = s.interests.length ? s.interests.map(function (entry) {
      var isCapitalize = (entry.mode || 'pay') === 'capitalize';
      var modeLabel = isCapitalize
        ? 'Cộng vào gốc'
        : (isBorrow ? 'Lãi đã trả' : 'Lãi đã nhận');
      return '<div class="payment-row interest-row"><div class="payment-main">' +
        '<span class="payment-amount">' + money(entry.amount) + '</span>' +
        '<span class="payment-date">' + modeLabel + ' · ' + fmtDate(entry.date) +
        (entry.note ? ' · ' + esc(entry.note) : '') + '</span></div>' +
        '<div class="interest-actions">' +
        '<button class="btn-icon" type="button" data-act="edit-loan-interest" data-id="' + loan.id + '" data-interest-id="' + entry.id + '" aria-label="Sửa lần lãi ' + fmtDate(entry.date) + '">' + icon('pencil', 18) + '</button>' +
        '<button class="btn-icon btn-icon--danger" type="button" data-act="delete-loan-interest" data-id="' + loan.id + '" data-interest-id="' + entry.id + '" aria-label="Xoá lần lãi ' + fmtDate(entry.date) + '">' + icon('trash', 18) + '</button>' +
        '</div></div>';
    }).join('') : '<p class="section-empty">Chưa ghi lãi. Có thể ghi nhiều kỳ: trả lãi hoặc cộng vào gốc.</p>';

    var interestHtml = '<div class="loan-interest">' +
      '<div class="loan-interest-head"><span class="loan-interest-label">Lãi khoản vay</span>' +
      '<button class="btn btn--secondary btn--sm" type="button" data-act="add-loan-interest" data-id="' + loan.id + '">' +
      icon('plus', 16) + 'Ghi lãi</button></div>' +
      (s.interestTotal
        ? '<p class="loan-interest-meta">Đã ' + (isBorrow ? 'trả' : 'nhận') + ' lãi ' + money(s.interestPaid) +
          ' · Lãi cộng gốc ' + money(s.interestCapitalized) + '</p>'
        : '') +
      '<div class="payment-list">' + interestRows + '</div></div>';

    body.innerHTML =
      '<div class="loan-hero"><span class="loan-hero-label">' + (isBorrow ? 'Còn phải trả' : 'Còn phải thu') + '</span>' +
      '<span class="loan-hero-amount">' + money(s.remaining) + '</span>' +
      '<p class="loan-hero-sub">Gốc ' + money(loan.amount) +
      (s.interestCapitalized ? ' · lãi gộp ' + money(s.interestCapitalized) : '') +
      ' · đã ' + (isBorrow ? 'trả gốc ' : 'thu gốc ') + money(s.paid) + '</p></div>' +
      '<dl class="detail-facts">' +
      '<div class="fact"><dt>Ngày vay</dt><dd>' + fmtDate(loan.date) + '</dd></div>' +
      '<div class="fact"><dt>Hạn trả</dt><dd>' +
        (loan.dueDate
          ? fmtDate(loan.dueDate) + (s.closed ? ' · Đã tất toán' : (s.dueState ? ' · ' + esc(s.dueText) : ''))
          : esc(s.dueText)) +
        '</dd></div>' +
      (loan.note ? '<div class="fact"><dt>Ghi chú</dt><dd>' + esc(loan.note) + '</dd></div>' : '') +
      '<div class="fact"><dt>Người tạo</dt><dd>' + esc(nameOf(loan.createdBy)) + '</dd></div>' +
      '</dl>' +
      interestHtml +
      '<div><p class="block-label">Lịch sử ' + (isBorrow ? 'trả nợ' : 'thu nợ') + '</p>' +
      '<div class="payment-list">' + payments + '</div></div>';

    actions.innerHTML =
      (s.closed ? '<span class="req-stamp">' + icon('check', 15) + 'Đã tất toán</span>' : '') +
      (!s.closed
        ? '<button class="btn btn--primary btn--block" type="button" data-act="add-loan-payment" data-id="' + loan.id + '">' +
          icon('check', 17) + (isBorrow ? 'Ghi nhận trả nợ' : 'Ghi nhận thu nợ') + '</button>' +
          '<div class="detail-actions-row"><button class="btn btn--secondary" type="button" data-act="edit-loan" data-id="' + loan.id + '">Sửa</button>' +
          '<button class="btn btn--danger" type="button" data-act="delete-loan" data-id="' + loan.id + '">Xoá khoản vay</button></div>'
        : '<div class="detail-actions-row"><button class="btn btn--secondary" type="button" data-act="edit-loan" data-id="' + loan.id + '">Sửa</button>' +
          '<button class="btn btn--danger" type="button" data-act="delete-loan" data-id="' + loan.id + '">Xoá khoản vay</button></div>');
    openDialog($('#loanDetailSheet'), '#loanDetailActions button');
  }

  function renderLoanTypeSeg() {
    var wrap = $('#loanTypeSeg');
    if (!wrap) return;
    var editing = !!state.editingLoan;
    wrap.innerHTML = [
      { id: 'lend', label: 'Cho vay', sub: 'Mình cho người khác vay' },
      { id: 'borrow', label: 'Đi vay', sub: 'Mình mượn của người khác' }
    ].map(function (t) {
      return '<button class="seg-btn loan-type-btn" type="button" data-act="pick-loan-type" data-type="' + t.id + '" aria-pressed="' +
        (state.loanType === t.id ? 'true' : 'false') + '"' + (editing ? ' disabled' : '') + '>' +
        '<span class="loan-type-label">' + t.label + '</span><span class="loan-type-sub">' + t.sub + '</span></button>';
    }).join('');
  }

  function renderLoanTermSeg() {
    var wrap = $('#loanTermSeg');
    if (!wrap) return;
    wrap.innerHTML = [
      { id: 'open', label: 'Không kỳ hạn', sub: 'Trả khi thu xếp được' },
      { id: 'fixed', label: 'Có ngày hẹn', sub: 'Có hạn trả cụ thể' }
    ].map(function (t) {
      return '<button class="seg-btn loan-type-btn" type="button" data-act="pick-loan-term" data-term="' + t.id + '" aria-pressed="' +
        (state.loanTerm === t.id ? 'true' : 'false') + '">' +
        '<span class="loan-type-label">' + t.label + '</span><span class="loan-type-sub">' + t.sub + '</span></button>';
    }).join('');
  }

  function syncLoanTerm() {
    var open = state.loanTerm === 'open';
    var dates = $('#loanDates');
    var wrap = $('#loanDueWrap');
    var due = $('#loanDue');
    if (dates) dates.classList.toggle('is-single', open);
    if (wrap) wrap.hidden = open;
    if (due) {
      due.disabled = open;
      if (open) due.value = '';
      due.setAttribute('aria-invalid', 'false');
    }
    var dueErr = $('#loanDueErr');
    if (dueErr) {
      dueErr.hidden = true;
      dueErr.textContent = '';
    }
  }

  function openLoanForm(loan) {
    var form = $('#loanForm');
    if (!form) return;
    var editing = !!loan;
    state.editingLoan = editing ? loan.id : null;
    state.loanType = editing ? loan.type : 'lend';
    state.loanTerm = editing ? (loan.dueDate ? 'fixed' : 'open') : 'open';
    var hasPayments = editing && loanPaymentsFor(loan.id).length > 0;

    $('#loanTitle').textContent = editing ? 'Sửa khoản vay' : 'Thêm khoản vay';
    $('#loanSheetSub').textContent = editing
      ? 'Sửa người, kỳ hạn hoặc ghi chú.'
      : 'Khoản vay sẽ tự ghi vào sổ thu/chi và tính vào số dư.';
    $('#loanSubmit').textContent = editing ? 'Lưu thay đổi' : 'Thêm khoản vay';
    $('#loanPerson').value = editing ? loan.person : '';
    $('#loanAmount').value = editing ? Number(loan.amount).toLocaleString('de-DE') : '';
    $('#loanDate').value = dateInputValue(editing ? loan.date : new Date().toISOString());
    $('#loanDue').value = editing ? (loan.dueDate || '') : '';
    $('#loanNote').value = editing ? (loan.note || '') : '';
    $('#loanAmount').disabled = hasPayments;
    $('#loanDate').disabled = hasPayments;
    $('#loanAmountErr').hidden = true;
    $('#loanAmountErr').textContent = '';
    $('#loanPersonErr').hidden = true;
    $('#loanPersonErr').textContent = '';
    $('#loanNotice').innerHTML = hasPayments
      ? icon('info', 16) + '<span>Đã có lần ' + (loan.type === 'borrow' ? 'trả' : 'thu') + ' nên không sửa được số tiền hoặc ngày vay. Xoá khoản vay rồi tạo lại nếu cần.</span>'
      : icon('info', 16) + '<span>' + (editing ? 'Số tiền/ngày chỉ sửa được khi chưa có lần trả nào.' : (state.loanType === 'borrow' ? 'Tiền vay sẽ cộng vào số dư.' : 'Tiền cho vay sẽ trừ khỏi số dư.')) + '</span>';
    renderLoanTypeSeg();
    renderLoanTermSeg();
    syncLoanTerm();
    closeDialog($('#detailSheet'));
    closeDialog($('#loanDetailSheet'));
    openDialog($('#loanSheet'), '#loanPerson');
  }

  function saveLoan() {
    var loan = state.editingLoan ? findLoan(state.editingLoan) : null;
    var person = $('#loanPerson').value.trim();
    var amount = Number(($('#loanAmount').value || '').replace(/[^\d]/g, ''));
    var date = $('#loanDate').value;
    var due = $('#loanDue').value;
    var note = $('#loanNote').value.trim();
    var checks = [
      { el: $('#loanPerson'), ok: !!person, message: 'Nhập tên người vay / cho vay.' }
    ];
    if (!loan || !$('#loanAmount').disabled) {
      checks.push({ el: $('#loanAmount'), ok: !!amount, message: 'Nhập số tiền lớn hơn 0.' });
    }
    if (!loan || !$('#loanDate').disabled) {
      checks.push({ el: $('#loanDate'), ok: !!date, message: 'Chọn ngày vay.' });
    }
    if (state.loanTerm === 'fixed') {
      checks.push({ el: $('#loanDue'), ok: !!due, message: 'Chọn hạn trả hoặc chuyển sang không kỳ hạn.' });
    }
    if (!validateFields(checks)) return;
    if (state.loanTerm === 'open') due = '';

    var values = { person: person, dueDate: due, note: note };
    if (!loan || !$('#loanAmount').disabled) values.amount = amount;
    if (!loan || !$('#loanDate').disabled) values.date = date;

    runBusy($('#loanSubmit'), 'Đang lưu…', async function () {
      try {
        var res = loan
          ? await api.updateLoan(Object.assign({ id: loan.id }, values))
          : await api.addLoan(Object.assign({ id: newId(), type: state.loanType }, values));
        var saved = res && res.loan ? res.loan : null;

        if (saved) {
          if (loan) {
            for (var i = 0; i < state.data.loans.length; i++) {
              if (state.data.loans[i].id === saved.id) state.data.loans[i] = saved;
            }
            updateLoanCashLocal(saved);
            toast('Đã cập nhật khoản vay');
          } else {
            state.data.loans.push(saved);
            addLoanCashLocal(saved);
            toast('Đã thêm khoản vay');
          }
        } else {
          toast('Khoản vay đã được lưu trước đó');
        }

        closeDialog($('#loanSheet'));
        state.version = null;
        render();
        if (saved) openLoanDetail(saved.id);
        refreshData(true);
      } catch (err) {
        fail(err);
      }
    });
  }

  function openLoanPaymentForm(id) {
    var loan = findLoan(id);
    if (!loan) return;
    var s = loanStats(loan);
    if (s.closed) return;
    state.payingLoan = loan.id;
    var isBorrow = loan.type === 'borrow';

    $('#loanPayTitle').textContent = isBorrow ? 'Ghi nhận trả nợ' : 'Ghi nhận thu nợ';
    $('#loanPaySub').textContent = loan.person + ' · còn ' + money(s.remaining);
    $('#loanPayAmount').value = Number(s.remaining).toLocaleString('de-DE');
    $('#loanPayDate').value = dateInputValue(new Date().toISOString());
    $('#loanPayNote').value = '';
    $('#loanPayAmountErr').hidden = true;
    $('#loanPayAmountErr').textContent = '';
    $('#loanPayAmount').setAttribute('aria-invalid', 'false');
    $('#loanPaySubmit').textContent = isBorrow ? 'Xác nhận trả' : 'Xác nhận thu';
    closeDialog($('#loanDetailSheet'));
    openDialog($('#loanPaymentSheet'), '#loanPayAmount');
  }

  function saveLoanPayment() {
    var loan = state.payingLoan ? findLoan(state.payingLoan) : null;
    if (!loan) return;
    var s = loanStats(loan);
    var amount = Number(($('#loanPayAmount').value || '').replace(/[^\d]/g, ''));
    var date = $('#loanPayDate').value;
    var note = $('#loanPayNote').value.trim();

    if (!validateFields([
      { el: $('#loanPayAmount'), ok: !!amount && amount <= s.remaining, message: 'Nhập số tiền từ 1 đến ' + money(s.remaining) + '.' },
      { el: $('#loanPayDate'), ok: !!date, message: 'Chọn ngày ghi nhận.' }
    ])) return;

    runBusy($('#loanPaySubmit'), 'Đang lưu…', async function () {
      try {
        var res = await api.addLoanPayment({ id: newId(), loanId: loan.id, amount: amount, date: date, note: note });
        var saved = res && res.payment ? res.payment : null;
        if (saved) {
          if (!state.data.loanPayments.some(function (p) { return p.id === saved.id; })) {
            state.data.loanPayments.push(saved);
          }
          addPaymentCashLocal(loan, saved);
          toast(amount >= s.remaining ? 'Đã tất toán khoản vay' : 'Đã ghi nhận ' + (loan.type === 'borrow' ? 'trả nợ' : 'thu nợ'));
        } else {
          toast('Lần trả đã được lưu trước đó');
        }
        closeDialog($('#loanPaymentSheet'));
        state.version = null;
        render();
        if (saved) openLoanDetail(loan.id);
        var pending = refreshData(true);
        if (!saved) pending.then(function () { openLoanDetail(loan.id); });
      } catch (err) {
        fail(err);
      }
    });
  }

  function renderLoanInterestModeSeg() {
    var wrap = $('#loanInterestModeSeg');
    if (!wrap) return;
    var loan = state.interestLoan ? findLoan(state.interestLoan) : null;
    var isBorrow = loan && loan.type === 'borrow';
    wrap.innerHTML = [
      { id: 'pay', label: isBorrow ? 'Trả lãi' : 'Thu lãi', sub: 'Ghi vào sổ thu/chi' },
      { id: 'capitalize', label: 'Cộng vào gốc', sub: 'Tăng số còn phải ' + (isBorrow ? 'trả' : 'thu') }
    ].map(function (m) {
      return '<button class="seg-btn loan-type-btn" type="button" data-act="pick-interest-mode" data-mode="' + m.id + '" aria-pressed="' +
        (state.interestMode === m.id ? 'true' : 'false') + '">' +
        '<span class="loan-type-label">' + m.label + '</span><span class="loan-type-sub">' + m.sub + '</span></button>';
    }).join('');
  }

  function syncLoanInterestNotice() {
    var loan = state.interestLoan ? findLoan(state.interestLoan) : null;
    if (!loan) return;
    var isBorrow = loan.type === 'borrow';
    var notice = $('#loanInterestNotice');
    if (!notice) return;
    var s = loanStats(loan);
    var reopen = s.closed && state.interestMode === 'capitalize';
    notice.innerHTML = icon('info', 16) + '<span>' +
      (state.interestMode === 'capitalize'
        ? 'Lãi sẽ cộng vào gốc, làm tăng số còn phải ' + (isBorrow ? 'trả' : 'thu') + ' và không tạo giao dịch tiền mặt.'
        : 'Lãi ' + (isBorrow ? 'trả' : 'thu') + ' theo kỳ được ghi vào sổ thu/chi và không giảm gốc vay.') +
      (reopen ? ' Khoản đã tất toán; lãi cộng gốc sẽ mở lại khoản vay.' : '') +
      '</span>';
    var label = $('#loanInterestDateLabel');
    if (label) {
      label.textContent = state.interestMode === 'capitalize'
        ? 'Ngày ghi nhận lãi'
        : (isBorrow ? 'Ngày trả lãi' : 'Ngày nhận lãi');
    }
  }

  function openLoanInterestForm(id, interestId) {
    var loan = findLoan(id);
    if (!loan) return;
    var entries = loanInterestEntries(loan);
    var entry = interestId ? entries.filter(function (item) { return item.id === interestId; })[0] : null;
    if (interestId && !entry) return;
    state.interestLoan = loan.id;
    state.interestEntry = entry ? entry.id : null;
    state.interestMode = entry ? (entry.mode || 'pay') : 'pay';
    var isBorrow = loan.type === 'borrow';
    var editing = !!entry;

    $('#loanInterestTitle').textContent = (editing ? 'Sửa lãi ' : 'Ghi lãi ') + (isBorrow ? 'đi vay' : 'cho vay');
    $('#loanInterestSub').textContent = editing
      ? 'Cập nhật lần lãi cho ' + loan.person + '.'
      : 'Ghi một kỳ lãi cho ' + loan.person + '. Có thể ghi nhiều lần.';
    $('#loanInterestAmount').value = editing ? Number(entry.amount).toLocaleString('de-DE') : '';
    $('#loanInterestDate').value = editing
      ? (entry.date || dateInputValue(new Date().toISOString()))
      : dateInputValue(new Date().toISOString());
    $('#loanInterestNote').value = editing ? (entry.note || '') : '';
    $('#loanInterestAmountErr').hidden = true;
    $('#loanInterestAmountErr').textContent = '';
    $('#loanInterestDateErr').hidden = true;
    $('#loanInterestDateErr').textContent = '';
    $('#loanInterestAmount').setAttribute('aria-invalid', 'false');
    $('#loanInterestDate').setAttribute('aria-invalid', 'false');
    $('#loanInterestSubmit').textContent = editing ? 'Lưu thay đổi' : 'Lưu lãi';

    renderLoanInterestModeSeg();
    syncLoanInterestNotice();
    closeDialog($('#loanDetailSheet'));
    openDialog($('#loanInterestSheet'), '#loanInterestAmount');
  }

  function saveLoanInterest() {
    var loan = state.interestLoan ? findLoan(state.interestLoan) : null;
    if (!loan) return;
    var amount = Number(($('#loanInterestAmount').value || '').replace(/[^\d]/g, ''));
    var date = $('#loanInterestDate').value;
    var note = $('#loanInterestNote').value.trim();

    if (!validateFields([
      { el: $('#loanInterestAmount'), ok: !!amount, message: 'Nhập số lãi lớn hơn 0.' },
      { el: $('#loanInterestDate'), ok: !!date, message: 'Chọn ngày ghi nhận lãi.' }
    ])) return;

    var editId = state.interestEntry;
    var mode = state.interestMode;
    runBusy($('#loanInterestSubmit'), 'Đang lưu…', async function () {
      try {
        await api.saveLoanInterest({
          loanId: loan.id,
          id: editId || undefined,
          amount: amount,
          date: date,
          note: note,
          mode: mode
        });
        state.interestLoan = null;
        state.interestEntry = null;
        closeDialog($('#loanInterestSheet'));
        await refreshData(true);
        openLoanDetail(loan.id);
        toast(editId
          ? 'Đã cập nhật lần lãi'
          : (mode === 'capitalize' ? 'Đã cộng lãi vào gốc' : 'Đã ghi lãi ' + (loan.type === 'borrow' ? 'đi vay' : 'cho vay')));
      } catch (err) {
        fail(err);
      }
    });
  }

  function askDeleteLoanInterest(id, interestId) {
    var loan = findLoan(id);
    if (!loan) return;
    var entry = loanInterestEntries(loan).filter(function (item) { return item.id === interestId; })[0];
    if (!entry) return;
    var isCapitalize = (entry.mode || 'pay') === 'capitalize';
    openConfirm({
      title: 'Xoá lần lãi?',
      message: isCapitalize
        ? 'Lãi ' + money(entry.amount) + ' đang cộng vào gốc sẽ bị xoá; số còn lại sẽ tính lại.'
        : 'Lãi ' + (loan.type === 'borrow' ? 'đã trả ' : 'đã nhận ') + money(entry.amount) +
          ' sẽ bị xoá khỏi khoản vay và khỏi sổ thu/chi.',
      confirmLabel: 'Xoá lãi',
      busyLabel: 'Đang xoá…',
      onConfirm: async function () {
        try {
          await api.deleteLoanInterest(loan.id, entry.id);
          closeDialog($('#confirmSheet'));
          closeDialog($('#loanDetailSheet'));
          await refreshData(true);
          openLoanDetail(loan.id);
          toast('Đã xoá lần lãi');
        } catch (err) {
          fail(err);
        }
      }
    });
  }

  function askDeleteLoan(id) {
    var loan = findLoan(id);
    if (!loan) return;
    var s = loanStats(loan);
    openConfirm({
      title: 'Xoá khoản vay?',
      message: '<b>' + esc(loan.person) + '</b> · ' + money(loan.amount) + '. Sẽ xoá luôn ' +
        (s.payments.length ? s.payments.length + ' lần ' + (loan.type === 'borrow' ? 'trả' : 'thu') + ', ' : '') +
        (s.interests.length ? s.interests.length + ' lần lãi và ' : '') +
        'các khoản tiền đã ghi trong sổ. Số dư sẽ tính lại.',
      confirmLabel: 'Xoá khoản vay',
      busyLabel: 'Đang xoá…',
      onConfirm: async function () {
        try {
          var cashIds = [loan.cashId]
            .concat(s.payments.map(function (p) { return p.cashId; }))
            .concat(s.interests.map(function (entry) { return entry.cashId; }))
            .filter(function (id) { return !!id; });
          await api.deleteLoan(loan.id);
          state.data.loans = state.data.loans.filter(function (l) { return l.id !== loan.id; });
          state.data.loanPayments = state.data.loanPayments.filter(function (p) { return p.loanId !== loan.id; });
          removeCashLocal(cashIds);
          closeDialog($('#confirmSheet'));
          closeDialog($('#loanDetailSheet'));
          state.version = null;
          render();
          refreshData(true);
          toast('Đã xoá khoản vay');
        } catch (err) {
          fail(err);
        }
      }
    });
  }

  function askDeleteLoanPayment(id) {
    var payment = state.data.loanPayments.filter(function (p) { return p.id === id; })[0];
    if (!payment) return;
    var loan = findLoan(payment.loanId);
    if (!loan) return;
    openConfirm({
      title: 'Xoá lần ' + (loan.type === 'borrow' ? 'trả' : 'thu') + '?',
      message: money(payment.amount) + ' · ' + fmtDate(payment.date) + '. Khoản tiền tương ứng trong sổ cũng bị xoá.',
      confirmLabel: 'Xoá',
      busyLabel: 'Đang xoá…',
      onConfirm: async function () {
        try {
          await api.deleteLoanPayment(payment.id);
          state.data.loanPayments = state.data.loanPayments.filter(function (p) { return p.id !== payment.id; });
          removeCashLocal([payment.cashId]);
          closeDialog($('#confirmSheet'));
          closeDialog($('#loanDetailSheet'));
          state.version = null;
          render();
          openLoanDetail(loan.id);
          refreshData(true);
          toast('Đã xoá lần ' + (loan.type === 'borrow' ? 'trả' : 'thu'));
        } catch (err) {
          fail(err);
        }
      }
    });
  }

  /* ============================ REPORT =========================== */

  function currentMonthKey() {
    return monthKey(new Date().toISOString());
  }

  function shiftMonth(key, delta) {
    var parts = String(key || currentMonthKey()).split('-');
    var d = new Date(Number(parts[0]), Number(parts[1]) - 1 + delta, 1);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1);
  }

  function monthBounds(key) {
    var parts = String(key).split('-');
    var y = Number(parts[0]);
    var m = Number(parts[1]);
    return { start: new Date(y, m - 1, 1), end: new Date(y, m, 0, 23, 59, 59, 999) };
  }

  function monthTotals(key) {
    if (summaryOk() && state.summary.month === key && state.summary.report) {
      var r = state.summary.report;
      return {
        key: key, realIn: r.realIn, otherIn: r.otherIn, spend: r.spend, debt: r.debt,
        countIn: r.countIn, countOut: r.countOut,
        incomeBy: r.incomeBy || {}, spendBy: r.spendBy || {}, flows: r.flows
      };
    }
    var incomes = state.data.incomes.filter(function (i) { return monthKey(i.date) === key; });
    var expenses = state.data.expenses.filter(function (e) {
      return e.status === 'purchased' && monthKey(e.purchasedAt) === key;
    });
    var realIncome = incomes.filter(isRealIncome);
    var otherIncome = incomes.filter(isOtherIncome);
    var spend = expenses.filter(function (e) { return isConsumptionExpense(e) && !isRefundedChildSpend(e); });
    var debt = expenses.filter(isDebtExpense);
    var incomeBy = {};
    var spendBy = {};
    var flows = { collect: 0, borrow: 0, refund: 0, lend: 0, repay: 0, interestIn: 0, interestOut: 0 };

    realIncome.forEach(function (i) {
      var id = i.category || 'other_income';
      incomeBy[id] = (incomeBy[id] || 0) + i.amount;
    });
    spend.forEach(function (e) {
      var id = e.category || 'other';
      spendBy[id] = (spendBy[id] || 0) + e.amount;
    });
    incomes.forEach(function (i) {
      if (i.category === 'loan_interest') flows.interestIn += i.amount;
      else if (i.category === 'child_refund') flows.refund += i.amount;
      else if (flows[i.category] !== undefined) flows[i.category] += i.amount;
    });
    expenses.forEach(function (e) {
      if (e.category === 'loan_interest') flows.interestOut += e.amount;
      else if (flows[e.category] !== undefined) flows[e.category] += e.amount;
    });

    return {
      key: key,
      realIn: realIncome.reduce(function (s, i) { return s + i.amount; }, 0),
      otherIn: otherIncome.reduce(function (s, i) { return s + i.amount; }, 0),
      spend: spend.reduce(function (s, e) { return s + e.amount; }, 0),
      debt: debt.reduce(function (s, e) { return s + e.amount; }, 0),
      countIn: realIncome.length,
      countOut: spend.length,
      incomeBy: incomeBy,
      spendBy: spendBy,
      flows: flows
    };
  }

  function endBalance(key) {
    if (summaryOk() && state.summary.month === key && typeof state.summary.endBalance === 'number') {
      return state.summary.endBalance;
    }
    var bounds = monthBounds(key);
    var totalIn = state.data.incomes.reduce(function (s, i) {
      var d = toDate(i.date);
      return d && d <= bounds.end ? s + i.amount : s;
    }, 0);
    var totalOut = state.data.expenses.reduce(function (s, e) {
      if (e.status !== 'purchased') return s;
      var deductDay = e.paymentMethod === 'credit' ? e.cardPaidAt : e.purchasedAt;
      if (!deductDay) return s;
      var d = toDate(deductDay);
      return d && d <= bounds.end ? s + e.amount : s;
    }, 0);
    return totalIn - totalOut;
  }

  function shortMoney(n) {
    var v = Math.round(Math.abs(Number(n) || 0));
    if (v >= 1000000000) return (v / 1000000000).toFixed(v >= 10000000000 ? 0 : 1).replace('.', ',') + ' tỷ';
    if (v >= 1000000) return (v / 1000000).toFixed(v >= 10000000 ? 0 : 1).replace('.', ',') + ' tr';
    if (v >= 1000) return Math.round(v / 1000) + ' k';
    return String(v);
  }

  function deltaText(current, prev) {
    if (!prev) return current ? 'mới' : '—';
    var pct = Math.round((current - prev) / prev * 100);
    return (pct > 0 ? '+' : '') + pct + '%';
  }

  function compareColor(current, prev, lowerIsGood) {
    if (current === prev) return 'is-neutral';
    return ((lowerIsGood ? current < prev : current > prev) ? 'is-income' : 'is-expense');
  }

  function breakdownRows(map, kind) {
    return Object.keys(map).map(function (id) {
      var meta = categoryMeta(id, kind);
      return { id: id, label: meta.label, color: meta.color, value: map[id] };
    }).filter(function (r) { return r.value > 0; })
      .sort(function (a, b) { return b.value - a.value; });
  }

  function breakdownCard(title, rows, total, emptyText) {
    var body;
    if (!rows.length) {
      body = '<p class="section-empty">' + esc(emptyText) + '</p>';
    } else {
      body = '<div class="report-breakdown">' + rows.map(function (r) {
        var pct = total ? Math.round(r.value / total * 100) : 0;
        return '<div class="report-break-row"><div class="report-break-head">' +
          '<span class="report-break-name"><span class="cat-dot" style="background:' + r.color + '"></span>' + esc(r.label) + '</span>' +
          '<span class="report-break-value">' + money(r.value) + ' <small>' + pct + '%</small></span></div>' +
          '<div class="report-break-bar"><span style="width:' + pct + '%;background:' + r.color + '"></span></div></div>';
      }).join('') + '</div>';
    }
    return '<div class="card card-pad report-card"><div class="report-card-head"><h3 class="report-card-title">' + esc(title) + '</h3>' +
      '<span class="report-card-total">' + money(total) + '</span></div>' + body + '</div>';
  }

  function budgetMap() {
    var map = {};
    state.data.budgets.forEach(function (b) { map[b.category] = b.amount; });
    return map;
  }

  function budgetSpent(key) {
    if (summaryOk() && state.summary.month === key && state.summary.report) {
      return Object.assign({}, state.summary.report.spendBy || {});
    }
    var spent = {};
    state.data.expenses.forEach(function (e) {
      if (e.status !== 'purchased' || !isConsumptionExpense(e) || isRefundedChildSpend(e) || monthKey(e.purchasedAt) !== key) return;
      spent[e.category] = (spent[e.category] || 0) + e.amount;
    });
    return spent;
  }

  function budgetSection(key) {
    var map = budgetMap();
    var categories = Object.keys(map).filter(function (c) { return map[c] > 0; });
    var head = '<div class="section-head"><h2 class="section-title">Ngân sách tháng</h2>' +
      '<button class="section-link" type="button" data-act="edit-budgets">' + (categories.length ? 'Sửa' : 'Đặt ngân sách') + '</button></div>';

    if (!categories.length) {
      return '<div class="section">' + head +
        '<div class="card card-pad"><p class="section-empty">Chưa đặt ngân sách. Đặt hạn mức cho Ăn uống, Đi lại… để biết tháng này đã dùng bao nhiêu.</p></div></div>';
    }

    var spent = budgetSpent(key);
    var totalLimit = 0;
    var totalSpent = 0;
    var rows = categories.map(function (cat) {
      var limit = map[cat];
      var used = spent[cat] || 0;
      totalLimit += limit;
      totalSpent += used;
      return { cat: cat, limit: limit, used: used, ratio: limit ? used / limit : 0 };
    }).sort(function (a, b) { return b.ratio - a.ratio; });

    var html = '<div class="section">' + head + '<div class="card card-pad budget-list">' +
      '<div class="budget-total-row"><span>Tổng đã dùng</span><b>' + money(totalSpent) + ' / ' + money(totalLimit) + '</b></div>';
    rows.forEach(function (r) {
      var meta = categoryMeta(r.cat, 'expenses');
      var pct = Math.round(r.ratio * 100);
      var cls = pct >= 100 ? ' is-over' : (pct >= 80 ? ' is-warn' : '');
      html += '<div class="budget-row"><div class="budget-row-head">' +
        '<span class="budget-row-name"><span class="cat-dot" style="background:' + meta.color + '"></span>' + esc(meta.label) + '</span>' +
        '<span class="budget-row-value' + cls + '">' + money(r.used) + ' / ' + money(r.limit) + '</span></div>' +
        '<div class="budget-bar"><span class="budget-fill' + cls + '" style="width:' + Math.min(100, pct) + '%"></span></div>' +
        '<span class="budget-pct' + cls + '">' + pct + '%</span></div>';
    });
    html += '</div></div>';
    return html;
  }

  function trendCard(key) {
    var months = [];
    for (var i = 5; i >= 0; i--) months.push(shiftMonth(key, -i));
    var data = months.map(function (m) {
      var st = summaryOk() && state.summary.month === key && state.summary.trend
        ? state.summary.trend.filter(function (x) { return x.key === m; })[0] : null;
      if (st) return { key: m, income: st.income, spend: st.spend };
      var t = monthTotals(m);
      return { key: m, income: t.realIn, spend: t.spend };
    });
    var max = 1;
    data.forEach(function (d) { max = Math.max(max, d.income, d.spend); });

    var rows = data.map(function (d) {
      var parts = d.key.split('-');
      var label = 'T' + Number(parts[1]) + '/' + parts[0].slice(2);
      return '<div class="trend-row"><span class="trend-label">' + label + '</span>' +
        '<div class="trend-bars">' +
        (d.income ? '<span class="trend-bar is-in" style="width:' + Math.max(2, Math.round(d.income / max * 100)) + '%"></span>' : '') +
        (d.spend ? '<span class="trend-bar is-out" style="width:' + Math.max(2, Math.round(d.spend / max * 100)) + '%"></span>' : '') +
        '</div><span class="trend-values">' + (d.income ? '<b class="is-income">' + shortMoney(d.income) + '</b>' : '') +
        (d.spend ? '<b class="is-expense">' + shortMoney(d.spend) + '</b>' : '') + '</span></div>';
    }).join('');

    return '<div class="section"><div class="section-head"><h2 class="section-title">Xu hướng 6 tháng</h2>' +
      '<span class="chart-period">Thu nhập thực · Chi tiêu</span></div>' +
      '<div class="card card-pad trend-card"><div class="trend-legend">' +
      '<span><i class="trend-key is-in"></i>Thu nhập</span><span><i class="trend-key is-out"></i>Chi tiêu</span></div>' +
      rows + '</div></div>';
  }

  function perPersonCard(key) {
    var rows = state.members.map(function (m) {
      var income = state.data.incomes.filter(function (i) {
        return i.member === m.id && isRealIncome(i) && monthKey(i.date) === key;
      }).reduce(function (s, i) { return s + i.amount; }, 0);
      var spent = state.data.expenses.filter(function (e) {
        return e.requester === m.id && e.status === 'purchased' && isConsumptionExpense(e) && !isRefundedChildSpend(e) && monthKey(e.purchasedAt) === key;
      }).reduce(function (s, e) { return s + e.amount; }, 0);
      var sp = summaryOk() && state.summary.month === key && state.summary.perPerson ? state.summary.perPerson[m.id] : null;
      if (sp) { income = sp.income; spent = sp.spent; }
      return '<div class="person-report-row">' + avatar(m.id, 'avatar--sm') +
        '<div class="person-text"><p class="person-name">' + esc(m.name || 'Thành viên') + '</p>' +
        '<p class="person-role">Thu nhập · chi tiêu</p></div>' +
        '<div class="person-report-values"><span class="is-income">+' + money(income) + '</span>' +
        '<span class="is-expense">−' + money(spent) + '</span></div></div>';
    }).join('');
    return '<div class="section"><div class="section-head"><h2 class="section-title">Theo người</h2></div>' +
      '<div class="card card-pad">' + rows +
      '<p class="section-foot">Chi tiêu tính theo người gửi yêu cầu, không phải người trả tiền.</p></div></div>';
  }

  function loanReportCard() {
    var totals = loanTotals();
    if (!totals.count) return '';
    return '<div class="section"><div class="section-head"><h2 class="section-title">Vay &amp; nợ hiện tại</h2>' +
      '<button class="section-link" type="button" data-act="nav" data-view="loans">Mở sổ vay</button></div>' +
      '<div class="card card-pad loan-summary-card">' +
      '<div class="loan-summary-row"><span>Cho vay còn thu</span><b class="is-income">' + money(totals.receivable) + '</b></div>' +
      '<div class="loan-summary-row"><span>Đi vay còn trả</span><b class="is-expense">' + money(totals.payable) + '</b></div>' +
      (totals.overdue ? '<div class="loan-summary-row"><span>Quá hạn</span><b class="is-expense">' + totals.overdue + ' khoản</b></div>' : '') +
      '</div></div>';
  }

  function assetReportCard() {
    if (!state.data.assets.length) return '';
    var m = assetMetrics();
    var key = state.reportMonth;
    var trades = state.data.assetTrades.filter(function (t) {
      return t.status === 'done' && monthKey(t.date) === key;
    });
    var bought = trades.filter(function (t) { return t.kind === 'buy' && t.source === 'fund'; }).reduce(function (s, t) { return s + (Number(t.quantity) || 0) * (Number(t.price) || 0) + (Number(t.fee) || 0); }, 0);
    var sold = trades.filter(function (t) { return t.kind === 'sell' && t.source === 'fund'; }).reduce(function (s, t) { return s + (Number(t.quantity) || 0) * (Number(t.price) || 0) - (Number(t.fee) || 0); }, 0);
    if (summaryOk() && state.summary.month === key && state.summary.assets) {
      bought = state.summary.assets.boughtMonth || 0;
      sold = state.summary.assets.soldMonth || 0;
    }
    return '<div class="section"><div class="section-head"><h2 class="section-title">Tài sản &amp; đầu tư</h2>' +
      '<button class="section-link" type="button" data-act="nav" data-view="assets">Mở tài sản</button></div>' +
      '<div class="card card-pad asset-report-card">' +
      '<div class="report-card-head"><span>Tài sản ròng hiện tại</span><b data-asset-amount data-value="' + m.netWorth + '" data-format="signed">' + assetValueHtml(m.netWorth, 'signed') + '</b></div>' +
      '<div class="report-compare-row"><span>Giá trị tài sản</span><b data-asset-amount data-value="' + m.totalValue + '">' + assetValueHtml(m.totalValue) + '</b><em class="' + (m.unrealized >= 0 ? 'is-income' : 'is-expense') + '" data-asset-amount data-value="' + m.unrealized + '" data-format="signed">' + assetSignedText(m.unrealized) + '</em><em> chưa thực hiện</em></div>' +
      '<div class="report-compare-row"><span>Lãi đã thực hiện</span><b data-asset-amount data-value="' + m.realized + '" data-format="signed">' + assetValueHtml(m.realized, 'signed') + '</b><em>từ bán tài sản</em></div>' +
      '<div class="report-compare-row"><span>Mua / bán trong tháng</span><b><span data-asset-amount data-value="' + (-bought) + '" data-format="signed">' + assetValueHtml(-bought, 'signed') + '</span> / <span data-asset-amount data-value="' + sold + '">' + assetValueHtml(sold) + '</span></b><em class="' + (sold - bought >= 0 ? 'is-income' : 'is-expense') + '" data-asset-amount data-value="' + (sold - bought) + '" data-format="signed">' + assetValueHtml(sold - bought, 'signed') + '</em><em> dòng tiền</em></div>' +
      '</div></div>';
  }

  function renderReport() {
    var current = currentMonthKey();
    var key = /^\d{4}-\d{2}$/.test(state.reportMonth || '') ? state.reportMonth : current;
    state.reportMonth = key;
    var t = monthTotals(key);
    var prev = monthTotals(shiftMonth(key, -1));
    var endBal = endBalance(key);
    var prevEnd = endBalance(shiftMonth(key, -1));
    var diff = t.realIn - t.spend;
    var prevDiff = prev.realIn - prev.spend;

    var html = pageHead('Báo cáo', 'Tháng ' + Number(key.split('-')[1]) + '/' + key.split('-')[0] +
      ' · số dư cuối tháng <span data-balance-amount data-value="' + endBal + '" data-format="signed">' +
      balanceValueHtml(endBal, 'signed') + '</span>',
      '<button class="btn btn--secondary" type="button" data-act="open-export">' + icon('download', 17) + 'Xuất CSV</button>');

    html += '<div class="report-month card"><button class="btn-icon" type="button" data-act="report-prev" aria-label="Tháng trước">' +
      icon('arrowLeft', 20) + '</button>' +
      '<div class="report-month-copy"><span>Kỳ báo cáo</span><b>Tháng ' + Number(key.split('-')[1]) + '/' + key.split('-')[0] + '</b></div>' +
      '<button class="btn-icon" type="button" data-act="report-next" aria-label="Tháng sau"' + (key >= current ? ' disabled' : '') + '>' +
      icon('arrowRight', 20) + '</button>' +
      (key !== current ? '<button class="btn btn--ghost btn--sm" type="button" data-act="report-current">Tháng này</button>' : '') +
      '</div>';

    html += '<div class="stat-row stat-row--report">' +
      '<article class="stat-card"><span class="stat-label">Thu nhập thực</span>' +
      '<span class="stat-value is-income">' + money(t.realIn) + '</span>' +
      '<span class="stat-sub">' + t.countIn + ' khoản' + (t.otherIn ? ' · vào khác ' + money(t.otherIn) : '') + '</span></article>' +
      '<article class="stat-card"><span class="stat-label">Chi tiêu</span>' +
      '<span class="stat-value is-expense">' + money(t.spend) + '</span>' +
      '<span class="stat-sub">' + t.countOut + ' khoản' + (t.debt ? ' · nợ ' + money(t.debt) : '') + '</span></article>' +
      '<article class="stat-card"><span class="stat-label">Chênh lệch</span>' +
      '<span class="stat-value ' + (diff < 0 ? 'is-expense' : 'is-income') + '">' + signedMoney(diff) + '</span>' +
      '<span class="stat-sub">Thu nhập thực − chi tiêu</span></article>' +
      '<article class="stat-card"><span class="stat-label">Số dư cuối tháng' + balanceEyeButton('balance-eye--stat') + '</span>' +
      '<span class="stat-value' + (state.amountsVisible ? '' : ' is-masked') + '" data-balance-amount data-value="' + endBal + '" data-format="signed">' +
      balanceValueHtml(endBal, 'signed') + '</span>' +
      '<span class="stat-sub">So cuối tháng trước ' + deltaText(endBal, prevEnd) + '</span></article>' +
      '</div>';

    html += '<div class="card card-pad report-compare">' +
      '<div class="report-compare-row"><span>Thu nhập</span><b>' + money(prev.realIn) + ' → ' + money(t.realIn) + '</b><em class="' +
        (t.realIn >= prev.realIn ? 'is-income' : 'is-expense') + '">' + deltaText(t.realIn, prev.realIn) + '</em></div>' +
      '<div class="report-compare-row"><span>Chi tiêu</span><b>' + money(prev.spend) + ' → ' + money(t.spend) + '</b><em class="' +
        compareColor(t.spend, prev.spend, true) + '">' + deltaText(t.spend, prev.spend) + '</em></div>' +
      '<div class="report-compare-row"><span>Chênh lệch</span><b>' + signedMoney(prevDiff) + ' → ' + signedMoney(diff) + '</b><em class="' +
        (diff >= prevDiff ? 'is-income' : 'is-expense') + '">' + deltaText(diff, prevDiff) + '</em></div>' +
      '</div>';

    html += '<div class="report-grid">' +
      breakdownCard('Thu nhập theo nhóm', breakdownRows(t.incomeBy, 'income'), t.realIn, 'Chưa có thu nhập thực trong tháng.') +
      breakdownCard('Chi tiêu theo nhóm', breakdownRows(t.spendBy, 'expenses'), t.spend, 'Chưa có chi tiêu trong tháng.') +
      '</div>';

    var flowRows = [
      { label: 'Thu nợ', value: t.flows.collect, kind: 'in' },
      { label: 'Đi vay', value: t.flows.borrow, kind: 'in' },
      { label: 'Hoàn tiền', value: t.flows.refund, kind: 'in' },
      { label: 'Cho vay', value: t.flows.lend, kind: 'out' },
      { label: 'Trả nợ', value: t.flows.repay, kind: 'out' },
      { label: 'Lãi cho vay', value: t.flows.interestIn, kind: 'in' },
      { label: 'Lãi đi vay', value: t.flows.interestOut, kind: 'out' }
    ].filter(function (r) { return r.value > 0; });
    var flowTotal = flowRows.reduce(function (s, r) { return s + r.value; }, 0);
    html += '<div class="card card-pad report-card"><div class="report-card-head"><h3 class="report-card-title">Dòng tiền vay &amp; khác</h3>' +
      '<span class="report-card-total">Tổng phát sinh ' + money(flowTotal) + '</span></div>' +
      (flowRows.length
        ? '<div class="flow-list">' + flowRows.map(function (r) {
            return '<div class="flow-row"><span>' + esc(r.label) + '</span><b class="' +
              (r.kind === 'in' ? 'is-income' : 'is-expense') + '">' + (r.kind === 'in' ? '+' : '−') + money(r.value) + '</b></div>';
          }).join('') + '</div>'
        : '<p class="section-empty">Không có phát sinh vay, trả nợ, lãi hoặc hoàn tiền.</p>') +
      '</div>';

    html += budgetSection(key);
    html += trendCard(key);
    html += perPersonCard(key);
    html += loanReportCard();
    html += assetReportCard();
    html += childReportCard();
    return html;
  }

  /* =========================== BUDGETS ========================== */

  function openBudgetForm() {
    var wrap = $('#budgetRows');
    if (!wrap) return;
    var map = budgetMap();
    wrap.innerHTML = EXPENSE_CATEGORIES.filter(function (c) { return c.group === 'spend'; }).map(function (c) {
      return '<label class="budget-edit-row"><span class="budget-edit-name">' +
        '<span class="cat-dot" style="background:' + c.color + '"></span>' + esc(c.label) + '</span>' +
        '<span class="budget-input-wrap"><input class="input budget-input" data-cat="' + c.id + '" inputmode="numeric" autocomplete="off" ' +
        'value="' + (map[c.id] ? Number(map[c.id]).toLocaleString('vi-VN') : '') + '" placeholder="0"><span class="amount-unit" aria-hidden="true">₫</span></span></label>';
    }).join('');
    openDialog($('#budgetSheet'), '[data-close]');
  }

  function saveBudgetsFromForm() {
    var list = $$('#budgetRows .budget-input').map(function (el) {
      var amount = Number((el.value || '').replace(/[^\d]/g, ''));
      return { category: el.getAttribute('data-cat'), amount: amount };
    }).filter(function (b) { return b.amount > 0; });

    runBusy($('#budgetSubmit'), 'Đang lưu…', async function () {
      try {
        var res = await api.saveBudgets(list);
        state.data.budgets = res.budgets || [];
        state.version = api.currentVersion() || state.version;
        closeDialog($('#budgetSheet'));
        render();
        toast('Đã lưu ngân sách');
      } catch (err) {
        fail(err);
      }
    });
  }

  /* ============================ CSV ============================= */

  function csvCell(value) {
    var s = String(value == null ? '' : value);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }

  function downloadCsv(filename, header, rows) {
    var lines = [header.map(csvCell).join(',')];
    rows.forEach(function (row) { lines.push(row.map(csvCell).join(',')); });
    var blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function statusLabel(status) {
    return STATUS[status] ? STATUS[status].label : status;
  }

  function exportIncomes() {
    var header = ['Ngày', 'Số tiền', 'Người', 'Nhóm', 'Ghi chú', 'Từ sổ vay'];
    var rows = state.data.incomes.slice().sort(function (a, b) { return atTime(b.date) - atTime(a.date); })
      .map(function (i) {
        return [
          i.date, i.amount, nameOf(i.member), categoryLabel(i.category || 'other_income', 'income'),
          i.note || '', i.loanId ? 'Có' : ''
        ];
      });
    downloadCsv('so-chi-tieu-thu-nhap-' + dateInputValue(new Date().toISOString()) + '.csv', header, rows);
    closeDialog($('#exportSheet'));
    toast('Đã tải file thu nhập');
  }

  async function exportExpenses() {
    var header = ['Tạo lúc', 'Mua lúc', 'Tên', 'Số tiền', 'Nhóm', 'Lý do', 'Người gửi', 'Trạng thái',
      'Chi gấp', 'Xác nhận gấp', 'Ghi chú gấp', 'Lý do từ chối', 'Lý do huỷ', 'Từ sổ vay'];
    var allRows;
    try {
      allRows = await api.queryAllExpenses();
    } catch (err) { fail(err); return; }
    var rows = allRows.slice().sort(function (a, b) { return atTime(b.created) - atTime(a.created); })
      .map(function (e) {
        var ack = e.urgentAck === 'ok' ? 'Đã xác nhận' : (e.urgentAck === 'no' ? 'Phản đối' : (e.urgent ? 'Chờ xác nhận' : ''));
        return [
          e.created, e.purchasedAt, e.title, e.amount, categoryLabel(e.category || 'other', 'expenses'),
          e.reason, nameOf(e.requester), statusLabel(e.status), e.urgent ? 'Có' : '', ack,
          e.urgentAckNote || '', e.rejectNote || '', e.cancelReason || '', e.loanId ? 'Có' : ''
        ];
      });
    downloadCsv('so-chi-tieu-chi-tieu-' + dateInputValue(new Date().toISOString()) + '.csv', header, rows);
    closeDialog($('#exportSheet'));
    toast('Đã tải file chi tiêu');
  }

  function exportLoans() {
    var header = ['Loại bản ghi', 'Chiều', 'Người', 'Số tiền', 'Ngày', 'Hạn trả', 'Ghi chú',
      'Đã trả/thu', 'Còn lại', 'Lãi đã trả/nhận', 'Lãi cộng gốc', 'Tổng gốc + lãi gộp', 'Trạng thái'];
    var rows = [];
    state.data.loans.forEach(function (loan) {
      var s = loanStats(loan);
      rows.push([
        'Khoản vay', loan.type === 'borrow' ? 'Đi vay' : 'Cho vay', loan.person, loan.amount,
        loan.date, loan.dueDate || 'Không kỳ hạn', loan.note || '', s.paid, s.remaining,
        s.interestPaid, s.interestCapitalized, s.principal,
        s.closed ? 'Đã tất toán' : 'Đang mở'
      ]);
      s.payments.slice().reverse().forEach(function (p) {
        rows.push([
          'Thanh toán', loan.type === 'borrow' ? 'Trả nợ' : 'Thu nợ', loan.person, p.amount,
          p.date, '', p.note || '', '', '', '', '', '', ''
        ]);
      });
      s.interests.slice().reverse().forEach(function (entry) {
        rows.push([
          'Lần lãi', (entry.mode || 'pay') === 'capitalize' ? 'Cộng vào gốc' : (loan.type === 'borrow' ? 'Trả lãi' : 'Thu lãi'),
          loan.person, entry.amount, entry.date, '', entry.note || '', '', '', '', '', '', ''
        ]);
      });
    });
    downloadCsv('so-chi-tieu-vay-no-' + dateInputValue(new Date().toISOString()) + '.csv', header, rows);
    closeDialog($('#exportSheet'));
    toast('Đã tải file vay nợ');
  }

  function exportAssets() {
    var header = ['Tên', 'Loại', 'Mã', 'Người đứng tên', 'Đơn vị', 'Số lượng', 'Giá hiện tại',
      'Giá trị hiện tại', 'Giá vốn còn lại', 'Lãi chưa thực hiện', 'Lãi đã thực hiện', 'Nơi giữ', 'Trạng thái'];
    var rows = state.data.assets.map(function (a) {
      return [a.name, assetTypeMeta(a.type).label, a.symbol || '', a.owner || '', a.unit, a.quantity,
        a.price, assetValue(a), a.cost, assetUnrealized(a), a.realized || 0, a.place || '',
        a.quantity > 0 ? 'Đang giữ' : 'Đã đóng'];
    });
    downloadCsv('so-chi-tieu-tai-san-' + dateInputValue(new Date().toISOString()) + '.csv', header, rows);
    closeDialog($('#exportSheet'));
    toast('Đã tải file tài sản');
  }

  function exportAssetTrades() {
    var header = ['Tài sản', 'Loại giao dịch', 'Số lượng', 'Đơn giá', 'Phí', 'Ngày', 'Nguồn tiền',
      'Người thực hiện', 'Trạng thái', 'Lãi/lỗ đã thực hiện', 'Ghi chú'];
    var rows = state.data.assetTrades.map(function (t) {
      var asset = findAsset(t.assetId);
      return [asset ? asset.name : '', assetTradeLabel(t.kind), t.quantity, t.price, t.fee || 0, t.date,
        t.source === 'fund' ? 'Quỹ chung' : 'Ngoài sổ', nameOf(t.createdBy), (ASSET_TRADE_LABELS[t.status] || {}).label || t.status,
        t.realized || 0, t.note || ''];
    });
    downloadCsv('so-chi-tieu-giao-dich-tai-san-' + dateInputValue(new Date().toISOString()) + '.csv', header, rows);
    closeDialog($('#exportSheet'));
    toast('Đã tải file giao dịch tài sản');
  }

  function exportAllowances() {
    var header = ['Con', 'Khoản hạn mức', 'Số tiền', 'Đã dùng', 'Còn lại', 'Hạn sử dụng', 'Trạng thái'];
    var today = new Date().setHours(0, 0, 0, 0);
    var rows = state.data.allowances.map(function (a) {
      var child = findChild(a.childId);
      var expired = a.expiresAt && toDate(a.expiresAt) && toDate(a.expiresAt).getTime() < today;
      return [child ? child.name : '', a.label, a.amount, a.used, Math.max(0, a.amount - a.used),
        a.expiresAt || 'Không thời hạn', expired ? 'Hết hạn' : 'Đang hiệu lực'];
    });
    downloadCsv('so-chi-tieu-han-muc-con-' + dateInputValue(new Date().toISOString()) + '.csv', header, rows);
    closeDialog($('#exportSheet'));
    toast('Đã tải file hạn mức');
  }

  function exportContributions() {
    var header = ['Con', 'Số tiền', 'Ngày', 'Ghi chú', 'Trạng thái'];
    var rows = state.data.contributions.map(function (c) {
      var child = findChild(c.childId);
      return [child ? child.name : '', c.amount, c.date, c.note || '', c.status === 'received' ? 'Đã nhận' : 'Chờ xác nhận'];
    });
    downloadCsv('so-chi-tieu-dong-gop-con-' + dateInputValue(new Date().toISOString()) + '.csv', header, rows);
    closeDialog($('#exportSheet'));
    toast('Đã tải file đóng góp');
  }

  function openExportSheet() {
    openDialog($('#exportSheet'), '#exportBody .menu-row');
  }

  function bindEvents() {
    ['input', 'change'].forEach(function (type) {
      document.addEventListener(type, function (ev) {
        var el = ev.target;
        if (el && el.getAttribute && el.getAttribute('aria-invalid') === 'true') clearFieldError(el);
      }, true);
    });
    document.addEventListener('close', function (ev) {
      var t = ev.target;
      if (t && t.tagName === 'DIALOG' && !$$('dialog.sheet[open]').length) {
        document.body.classList.remove('sheet-open');
      }
    }, true);
    $$('dialog.sheet').forEach(function (d) {
      d.addEventListener('click', function (ev) {
        if (state.busy) return;
        if (ev.target === d) d.close();
      });
      d.addEventListener('cancel', function (ev) {
        if (state.busy) ev.preventDefault();
      });
      d.addEventListener('close', function () {
        if (!$$('dialog.sheet[open]').length) document.body.classList.remove('sheet-open');
      });
    });

    var loginForm = $('#loginForm');
    if (loginForm) {
      loginForm.addEventListener('submit', async function (ev) {
        ev.preventDefault();
        var email = $('#loginEmail').value.trim();
        var pass = $('#loginPass').value;
        var alertBox = $('#loginAlert');
        var btn = $('#loginBtn');
        alertBox.hidden = true;
        if (btn.disabled) return;
        if (!email || !pass) {
          clearFormErrors($('#loginForm'));
          if (!email) markFieldError($('#loginEmail'), 'Nhập email hoặc tên đăng nhập.');
          if (!pass) markFieldError($('#loginPass'), 'Nhập mật khẩu.');
          alertBox.textContent = 'Vui lòng nhập email và mật khẩu.';
          alertBox.hidden = false;
          var firstEmpty = !email ? $('#loginEmail') : $('#loginPass');
          if (firstEmpty) firstEmpty.focus();
          return;
        }
        btn.disabled = true;
        btn.innerHTML = '<span class="btn-spinner" aria-hidden="true"></span>Đang đăng nhập…';
        try {
          await api.login(email, pass);
          await idbClear();
          api.clearSync();
          await startSession();
        } catch (err) {
          alertBox.textContent = (err && err.message) || 'Email hoặc mật khẩu không đúng.';
          alertBox.hidden = false;
        } finally {
          btn.disabled = false;
          btn.innerHTML = 'Đăng nhập';
        }
      });
    }

    var forgotForm = $('#forgotForm');
    if (forgotForm) {
      forgotForm.addEventListener('submit', function (ev) {
        ev.preventDefault();
        sendForgotEmail();
      });
    }
    var forgotEmail = $('#forgotEmail');
    if (forgotEmail) {
      forgotEmail.addEventListener('input', function () {
        this.setAttribute('aria-invalid', 'false');
        var err = $('#forgotEmailErr');
        if (err) {
          err.textContent = '';
          err.hidden = true;
        }
      });
    }

    var incomeForm = $('#incomeForm');
    if (incomeForm) {
      incomeForm.addEventListener('submit', function (ev) { ev.preventDefault(); addIncome(); });
    }
    var expenseForm = $('#expenseForm');
    if (expenseForm) {
      expenseForm.addEventListener('submit', function (ev) { ev.preventDefault(); createExpense(); });
    }
    var loanForm = $('#loanForm');
    if (loanForm) {
      loanForm.addEventListener('submit', function (ev) { ev.preventDefault(); saveLoan(); });
    }
    var loanDue = $('#loanDue');
    if (loanDue) {
      loanDue.addEventListener('input', function () {
        this.setAttribute('aria-invalid', 'false');
        var err = $('#loanDueErr');
        if (err) {
          err.textContent = '';
          err.hidden = true;
        }
      });
    }
    var loanPaymentForm = $('#loanPaymentForm');
    if (loanPaymentForm) {
      loanPaymentForm.addEventListener('submit', function (ev) { ev.preventDefault(); saveLoanPayment(); });
    }
    var loanInterestForm = $('#loanInterestForm');
    if (loanInterestForm) {
      loanInterestForm.addEventListener('submit', function (ev) { ev.preventDefault(); saveLoanInterest(); });
    }
    var budgetForm = $('#budgetForm');
    if (budgetForm) {
      budgetForm.addEventListener('submit', function (ev) { ev.preventDefault(); saveBudgetsFromForm(); });
    }
    var budgetRows = $('#budgetRows');
    if (budgetRows) {
      budgetRows.addEventListener('input', function (ev) {
        if (!ev.target || !ev.target.classList.contains('budget-input')) return;
        var digits = ev.target.value.replace(/[^\d]/g, '');
        ev.target.value = digits ? Number(digits).toLocaleString('vi-VN') : '';
      });
    }

    var incAmount = $('#incAmount');
    if (incAmount) {
      incAmount.addEventListener('input', function () {
        var digits = this.value.replace(/[^\d]/g, '');
        this.value = digits ? Number(digits).toLocaleString('vi-VN') : '';
        this.setAttribute('aria-invalid', 'false');
        var f = this.closest('.amount-field');
        if (f) f.classList.remove('is-error');
        $('#incAmountErr').hidden = true;
      });
    }
    var expAmount = $('#expAmount');
    if (expAmount) {
      expAmount.addEventListener('input', function () {
        var digits = this.value.replace(/[^\d]/g, '');
        this.value = digits ? Number(digits).toLocaleString('vi-VN') : '';
        this.setAttribute('aria-invalid', 'false');
        var f = this.closest('.amount-field');
        if (f) f.classList.remove('is-error');
        $('#expAmountErr').hidden = true;
      });
    }
    ['#loanAmount', '#loanPayAmount', '#loanInterestAmount'].forEach(function (sel) {
      var el = $(sel);
      if (!el) return;
      el.addEventListener('input', function () {
        var digits = this.value.replace(/[^\d]/g, '');
        this.value = digits ? Number(digits).toLocaleString('vi-VN') : '';
        this.setAttribute('aria-invalid', 'false');
        var err = sel === '#loanAmount' ? $('#loanAmountErr')
          : (sel === '#loanPayAmount' ? $('#loanPayAmountErr') : $('#loanInterestAmountErr'));
        if (err) err.hidden = true;
      });
    });
    var loanInterestDate = $('#loanInterestDate');
    if (loanInterestDate) {
      loanInterestDate.addEventListener('input', function () {
        this.setAttribute('aria-invalid', 'false');
        var err = $('#loanInterestDateErr');
        if (err) err.hidden = true;
      });
    }
    var loanPerson = $('#loanPerson');
    if (loanPerson) {
      loanPerson.addEventListener('input', function () {
        this.setAttribute('aria-invalid', 'false');
        var err = $('#loanPersonErr');
        if (err) err.hidden = true;
      });
    }
    ['#expTitle', '#expReason'].forEach(function (sel) {
      var el = $(sel);
      if (el) el.addEventListener('input', function () {
        this.setAttribute('aria-invalid', 'false');
        var err = $(sel + 'Err');
        if (err) err.hidden = true;
      });
    });

    ['#filterFrom', '#filterTo'].forEach(function (sel) {
      var el = $(sel);
      if (el) el.addEventListener('change', onFilterDateChange);
    });
    var filterSheet = $('#filterSheet');
    if (filterSheet) {
      filterSheet.addEventListener('close', function () { state.filterDraft = null; });
    }

    var contentEl = $('#content');
    if (contentEl) {
      contentEl.addEventListener('input', function (ev) {
        if (!ev.target) return;
        var isAssetSearch = ev.target.id === 'assetSearchInput';
        if (!isAssetSearch && ev.target.id !== 'searchInput') return;
        if (isAssetSearch) {
          state.assetSearch = ev.target.value;
        } else {
          if (state.view !== 'income' && state.view !== 'expenses') return;
          state.filters[state.view].q = ev.target.value;
        }
      var pos = ev.target.selectionStart || 0;
        var targetId = isAssetSearch ? 'assetSearchInput' : 'searchInput';
        if (state.searchTimer) clearTimeout(state.searchTimer);
        state.searchTimer = setTimeout(function () {
          keepScrollThroughRender();
          // Tìm tài sản chỉ vẽ lại danh sách: ô nhập không bị dựng lại nên
          // không mất focus, không nháy bàn phím, không phải đặt lại con trỏ.
          if (isAssetSearch) { renderAssetListLocal(); return; }
          render();
          var input = $('#' + targetId);
          if (input) {
            input.focus({ preventScroll: true });
            try { input.setSelectionRange(pos, pos); } catch (err) { /* ignore */ }
          }
        }, 180);
      });
    }

    var featureMoneyIds = ['fAssetPrice', 'fAssetFee', 'fTradePrice', 'fTradeFee', 'fAllowAmount', 'fChildAmount', 'fContribAmount', 'fPrice', 'fSavingAmount', 'fAssetInitialInvestment'];
    document.addEventListener('input', function (ev) {
      if (!ev.target || featureMoneyIds.indexOf(ev.target.id) === -1) return;
      var digits = ev.target.value.replace(/[^\d]/g, '');
      ev.target.value = digits ? Number(digits).toLocaleString('vi-VN') : '';
    });
    document.addEventListener('change', function (ev) {
      if (ev.target && ev.target.tagName === 'SELECT') syncSegFor(ev.target.id);
      if (ev.target && ev.target.id === 'expPayment') {
        var expCardWrap = document.getElementById('expCardWrap');
        if (expCardWrap) expCardWrap.hidden = ev.target.value !== 'credit';
        var expPayHint = document.getElementById('expPaymentHint');
        if (expPayHint) expPayHint.textContent = ev.target.value === 'credit'
          ? 'Khoản này sẽ chưa trừ số dư cho đến khi bạn trả sao kê thẻ.'
          : 'Khoản này sẽ trừ số dư ngay khi lưu.';
      }
      if (ev.target && ev.target.id === 'purchaseMethod') {
        if (ev.target.value === 'cash' || ev.target.value === 'credit') clearFieldError(ev.target);
        var wrap = document.getElementById('purchaseCardWrap');
        var note = document.getElementById('purchaseCreditNote');
        var amtEl = document.getElementById('purchaseBalanceValue');
        var rowEl = document.getElementById('purchaseBalanceRow');
        var isCredit = ev.target.value === 'credit';
        if (wrap) wrap.hidden = !isCredit;
        if (note) note.hidden = !isCredit;
        if (rowEl) rowEl.classList.toggle('is-dim', isCredit);
        if (amtEl) {
          var pAmt = 0;
          var pe = state.purchaseExpenseId ? findExpense(state.purchaseExpenseId) : null;
          if (pe) pAmt = Number(pe.amount) || 0;
          amtEl.textContent = isCredit ? 'Không đổi · ' + signedMoney(compute().balance) : signedMoney(compute().balance - pAmt);
        }
      }
      if (ev.target && ev.target.id === 'assetOwnerFilter') {
        state.assetOwnerFilter = ev.target.value || 'all';
        keepScrollThroughRender();
        renderAssetListLocal();
      }
      if (ev.target && ev.target.id === 'assetSortSelect') {
        state.assetSort = ev.target.value === 'maturity' ? 'maturity' : 'newest';
        keepScrollThroughRender();
        renderAssetListLocal();
      }
      if (ev.target && ev.target.id === 'fAllowExpiry') {
        var wrap = document.getElementById('fAllowCustomWrap');
        if (wrap) wrap.hidden = ev.target.value !== 'custom';
      }
    });
    var featureSheet = $('#featureSheet');
    if (featureSheet) {
      featureSheet.addEventListener('close', function () {
        var closedType = state.featureType;
        state.featureType = null;
        state.featureCardId = null;
        if (closedType === 'card-form') {
          var pendingExpense = state.expenseAfterCard;
          var pendingPurchase = state.purchaseExpenseId;
          var pendingUrgent = state.purchaseUrgent;
          state.expenseAfterCard = null;
          state.purchaseExpenseId = null;
          if (pendingExpense) {
            var backExpense = findExpense(pendingExpense.id);
            if (backExpense) openExpenseForm(backExpense);
          } else if (pendingPurchase) {
            openPurchase(pendingPurchase, !!pendingUrgent);
          }
        }
      });
    }

    function selectTarget(ev) {
      var t = ev.target;
      return (t && t.closest) ? t.closest('select.input') : null;
    }
    function dateTarget(ev) {
      var t = ev.target;
      return (t && t.closest) ? t.closest('input[type="date"].input') : null;
    }
    var pickerTouchTarget = null;
    var dateTouchTarget = null;
    var touchStartX = 0;
    var touchStartY = 0;
    var touchStartScroll = 0;
    var touchMoved = false;
    var tapGuardUntil = 0;
    document.addEventListener('touchstart', function (ev) {
      var touch = ev.touches && ev.touches[0];
      if (touch) {
        touchStartX = touch.clientX; touchStartY = touch.clientY;
        touchStartScroll = currentScrollY();
        touchMoved = false;
      }
      if (state.busy) return;
      var date = dateTarget(ev);
      if (date) { dateTouchTarget = date; return; }
      var select = selectTarget(ev);
      if (!select || select.disabled) return;
      pickerTouchTarget = select;
    }, { capture: true, passive: true });
    document.addEventListener('touchmove', function (ev) {
      var touch = ev.touches && ev.touches[0];
      if (!touch) return;
      if (Math.abs(touch.clientX - touchStartX) > 14 || Math.abs(touch.clientY - touchStartY) > 14) {
        touchMoved = true;
        pickerTouchTarget = null;
        dateTouchTarget = null;
      }
    }, { capture: true, passive: true });
    document.addEventListener('touchend', function (ev) {
      if (touchMoved) {
        // Chỉ chặn cú bấm khi trang thật sự đã cuộn. Vuốt nhẹ trên thanh chip
        // (hoặc ngón tay xê vài px) không được nuốt mất cú bấm của người dùng.
        if (Math.abs(currentScrollY() - touchStartScroll) > 4) tapGuardUntil = Date.now() + 400;
        dateTouchTarget = null;
        pickerTouchTarget = null;
        return;
      }
      var date = dateTouchTarget;
      var select = pickerTouchTarget;
      dateTouchTarget = null;
      pickerTouchTarget = null;
      if (date) {
        if (ev && ev.cancelable) ev.preventDefault();
        openDatePicker(date);
        swallowDateClick = true;
        setTimeout(function () { swallowDateClick = false; }, 300);
        return;
      }
      if (!select) return;
      if (ev && ev.cancelable) ev.preventDefault();
      openOptionPicker(select);
      swallowPickerClick = true;
      setTimeout(function () { swallowPickerClick = false; }, 300);
    }, true);
    document.addEventListener('touchcancel', function () {
      dateTouchTarget = null;
      pickerTouchTarget = null;
      touchMoved = true;
      tapGuardUntil = Date.now() + 400;
    }, true);
    document.addEventListener('click', function (ev) {
      if (Date.now() < tapGuardUntil) {
        // Chuyển tab, đổi bộ lọc hay mở bảng lọc vẫn phải ăn ngay cả khi
        // vừa cuộn xong — đây là các thao tác chỉ đọc, không sợ bấm nhầm.
        var t = ev.target;
        var allow = t && t.closest ? t.closest('[data-act="nav"],[data-act="asset-filter"],[data-act="maturity-month"],[data-act="filter"],[data-act="open-filter"],[data-act="clear-search"],[data-act="clear-filter"]') : null;
        if (!allow) {
          ev.preventDefault();
          ev.stopPropagation();
        }
      }
    }, true);
    document.addEventListener('mousedown', function (ev) {
      if (state.busy) return;
      var date = dateTarget(ev);
      if (date) { ev.preventDefault(); return; }
      var select = selectTarget(ev);
      if (!select || select.disabled) return;
      ev.preventDefault();
    }, true);
    document.addEventListener('keydown', function (ev) {
      if (state.busy) return;
      var date = dateTarget(ev);
      if (date && (ev.key === 'Enter' || ev.key === ' ')) {
        ev.preventDefault();
        openDatePicker(date);
        return;
      }
      var select = selectTarget(ev);
      if (!select || select.disabled) return;
      if (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        openOptionPicker(select);
      }
    }, true);

    document.addEventListener('click', function (ev) {
      if (state.busy) return;
      var setSelectBtn = ev.target.closest ? ev.target.closest('[data-set-select]') : null;
      if (setSelectBtn) {
        var targetSelect = document.getElementById(setSelectBtn.getAttribute('data-set-select'));
        if (targetSelect) {
          targetSelect.value = setSelectBtn.getAttribute('data-value');
          targetSelect.dispatchEvent(new Event('change', { bubbles: true }));
          syncSegFor(targetSelect.id);
        }
        return;
      }
      var date = dateTarget(ev);
      if (date) { ev.preventDefault(); openDatePicker(date); return; }
      var select = selectTarget(ev);
      if (select) { ev.preventDefault(); openOptionPicker(select); return; }
      var calDay = ev.target.closest('.cal-day');
      if (calDay) {
        if (!swallowDateClick) chooseDate(calDay.getAttribute('data-cal-date'));
        return;
      }
      var calNav = ev.target.closest('[data-cal-nav]');
      if (calNav) { shiftDatePickerMonth(Number(calNav.getAttribute('data-cal-nav'))); return; }
      var calToday = ev.target.closest('[data-cal-today]');
      if (calToday) {
        var tp = todayParts();
        chooseDate(isoDateOf(tp.y, tp.m, tp.d));
        return;
      }
      var pickerRow = ev.target.closest('.picker-row');
      if (pickerRow) {
        if (!swallowPickerClick) choosePickerValue(pickerRow.getAttribute('data-picker-value'));
        return;
      }
      if (ev.target.closest('[data-close]')) {
        var d = ev.target.closest('dialog');
        if (d) d.close();
        return;
      }
      var passwordToggle = ev.target.closest('[data-password-toggle]');
      if (passwordToggle) {
        var passwordInput = document.getElementById(passwordToggle.getAttribute('data-password-toggle'));
        if (passwordInput) {
          var revealPassword = passwordInput.type === 'password';
          passwordInput.type = revealPassword ? 'text' : 'password';
          passwordToggle.setAttribute('aria-pressed', revealPassword ? 'true' : 'false');
          passwordToggle.setAttribute('aria-label', revealPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu');
          passwordToggle.textContent = revealPassword ? 'Ẩn' : 'Hiện';
        }
        return;
      }

      var trigger = ev.target.closest('[data-act]');
      if (!trigger) {
        var assetEl = ev.target.closest('[data-open-asset]');
        if (assetEl) { openAssetDetail(assetEl.getAttribute('data-open-asset')); return; }
        var card = ev.target.closest('.req-card[data-open]');
        if (card && !ev.target.closest('button, a, input, textarea')) openDetail(card.getAttribute('data-open'));
        var loanCardEl = ev.target.closest('.loan-card[data-open-loan]');
        if (loanCardEl && !ev.target.closest('button, a')) openLoanDetail(loanCardEl.getAttribute('data-open-loan'));
        return;
      }

      var act = trigger.getAttribute('data-act');
      var id = trigger.getAttribute('data-id');
      var interestId = trigger.getAttribute('data-interest-id');

      switch (act) {
        case 'nav':
          if ($('#moreSheet') && $('#moreSheet').open) closeDialog($('#moreSheet'));
          go(trigger.getAttribute('data-view'));
          break;
        case 'report-prev':
          state.reportMonth = shiftMonth(state.reportMonth, -1);
          render();
          refreshSummary().then(function () { render(); });
          break;
        case 'report-next':
          if (state.reportMonth < currentMonthKey()) {
            state.reportMonth = shiftMonth(state.reportMonth, 1);
            render();
            refreshSummary().then(function () { render(); });
          }
          break;
        case 'report-current':
          state.reportMonth = currentMonthKey();
          render();
          refreshSummary().then(function () { render(); });
          break;
        case 'edit-budgets': openBudgetForm(); break;
        case 'expenses-more': fetchExpensesPage(false); break;
        case 'open-export': openExportSheet(); break;
        case 'toggle-balance': toggleBalance(); break;
        case 'export-income': exportIncomes(); break;
        case 'export-expense': exportExpenses(); break;
        case 'export-loans': exportLoans(); break;
        case 'export-assets': exportAssets(); break;
        case 'export-asset-trades': exportAssetTrades(); break;
        case 'export-allowances': exportAllowances(); break;
        case 'export-contributions': exportContributions(); break;
        case 'open-income': openIncomeForm(); break;
        case 'open-expense': openExpenseForm(); break;
        case 'income-menu': openIncomeMenu(id); break;
        case 'edit-income':
          closeDialog($('#incomeMenu'));
          var editIncome = findIncome(id);
          if (editIncome) openIncomeForm(editIncome);
          break;
        case 'edit-expense':
          var editExpense = findExpense(id);
          if (editExpense) openExpenseForm(editExpense);
          break;
        case 'open-request': openDetail(id); break;
        case 'add-loan': openLoanForm(); break;
        case 'edit-loan':
          var editLoan = findLoan(id);
          if (editLoan) openLoanForm(editLoan);
          break;
        case 'open-loan': openLoanDetail(id); break;
        case 'add-loan-payment': openLoanPaymentForm(id); break;
        case 'add-loan-interest': openLoanInterestForm(id); break;
        case 'edit-loan-interest': openLoanInterestForm(id, interestId); break;
        case 'delete-loan-interest': askDeleteLoanInterest(id, interestId); break;
        case 'delete-loan': askDeleteLoan(id); break;
        case 'delete-loan-payment': askDeleteLoanPayment(id); break;
        case 'loan-filter':
          state.loanFilter = trigger.getAttribute('data-filter') || 'all';
          render();
          break;
        case 'pick-loan-type':
          if (!state.editingLoan) {
            state.loanType = trigger.getAttribute('data-type') || 'lend';
            renderLoanTypeSeg();
            var loanNotice = $('#loanNotice');
            if (loanNotice) {
              loanNotice.innerHTML = icon('info', 16) + '<span>' +
                (state.loanType === 'borrow' ? 'Tiền vay sẽ cộng vào số dư.' : 'Tiền cho vay sẽ trừ khỏi số dư.') +
                '</span>';
            }
          }
          break;
        case 'pick-loan-term':
          state.loanTerm = trigger.getAttribute('data-term') === 'fixed' ? 'fixed' : 'open';
          renderLoanTermSeg();
          syncLoanTerm();
          break;
        case 'pick-interest-mode':
          state.interestMode = trigger.getAttribute('data-mode') === 'capitalize' ? 'capitalize' : 'pay';
          renderLoanInterestModeSeg();
          syncLoanInterestNotice();
          break;
        case 'open-account': openAccount(); break;
        case 'pick-member':
          state.incomeMember = trigger.getAttribute('data-member');
          $$('#incMember .seg-btn').forEach(function (b) {
            b.setAttribute('aria-pressed', b === trigger ? 'true' : 'false');
          });
          break;
        case 'filter':
          state.filter = trigger.getAttribute('data-filter');
          keepScrollThroughRender();
          render();
          break;
        case 'open-filter': openFilterSheet(); break;
        case 'filter-person':
          if (state.filterDraft) {
            state.filterDraft.person = trigger.getAttribute('data-person');
            syncFilterSheet();
          }
          break;
        case 'filter-preset':
          if (state.filterDraft) {
            var preset = trigger.getAttribute('data-preset');
            var range = presetRange(preset);
            state.filterDraft.preset = preset;
            state.filterDraft.from = range.from;
            state.filterDraft.to = range.to;
            syncFilterSheet();
          }
          break;
        case 'filter-category':
          if (state.filterDraft) {
            state.filterDraft.category = trigger.getAttribute('data-category') || 'all';
            syncFilterSheet();
          }
          break;
        case 'clear-search':
          if (state.view === 'income' || state.view === 'expenses') state.filters[state.view].q = '';
          keepScrollThroughRender();
          render();
          var searchInput = $('#searchInput');
          if (searchInput) searchInput.focus();
          break;
        case 'filter-reset': resetFilterDraft(); break;
        case 'filter-apply': applyFilterDraft(); break;
        case 'clear-filter': clearFilter(state.view, false); break;
        case 'clear-all-filters': clearFilter(state.view, true); break;
        case 'approve': approve(id, trigger); break;
        case 'reject': askReject(id); break;
        case 'ask-buy': openPurchase(id, false); break;
        case 'confirm-buy': confirmBuy(id, trigger); break;
        case 'urgent': openPurchase(id, true); break;
        case 'confirm-urgent': confirmUrgent(id, trigger); break;
        case 'urgent-ack-yes': askUrgentAck(id, true); break;
        case 'urgent-ack-no': askUrgentAck(id, false); break;
        case 'view-urgent':
          state.filter = 'urgent';
          go('expenses');
          break;
        case 'cancel': askCancel(id); break;
        case 'delete-req': askDeleteExpense(id); break;
        case 'unpurchase': askUnpurchase(id); break;
        case 'unpurchase-current': askUnpurchase(state.editingExpense); break;
        case 'delete-income': closeDialog($('#incomeMenu')); askDeleteIncome(id); break;
        case 'save-name':
          var nameInput = $('#accName');
          var roleInput = $('#accRole');
          if (nameInput) {
            var next = nameInput.value.trim();
            if (!next) { markFieldError(nameInput, 'Nhập tên hiển thị.'); nameInput.focus(); break; }
            runBusy(trigger, 'Đang lưu…', async function () {
              try {
                var role = roleInput ? roleInput.value.trim() : '';
                await api.saveMember({ name: next, role: role });
                state.version = api.currentVersion() || state.version;
                state.profile.name = next;
                state.profile.role = role;
                var mine = findMember(state.user);
                if (mine) { mine.name = next; mine.role = role; }
                closeDialog($('#accountSheet'));
                render();
                toast('Đã lưu thông tin');
              } catch (err) {
                fail(err);
              }
            });
          }
          break;
        case 'logout':
          closeDialog($('#accountSheet'));
          stopSession();
          resetState();
          showLogin();
          toast('Đã đăng xuất');
          break;
        case 'toggle-assets': toggleAmounts(); break;
        case 'open-more': openMoreSheet(); break;
        case 'add-card': openCardForm(null); break;
        case 'edit-card': openCardForm(id); break;
        case 'delete-card': askDeleteCard(id); break;
        case 'save-card': saveCardFromForm(trigger); break;
        case 'pay-card': openPayCardStatementForm(id); break;
        case 'confirm-pay-card': savePayCardStatement(trigger); break;
        case 'open-asset': openAssetForm(); break;
        case 'asset-edit': openAssetEditForm(id); break;
        case 'save-asset-edit': saveAssetEditFromForm(trigger); break;
        case 'asset-delete': askDeleteAsset(id); break;
        case 'confirm-delete-asset': confirmDeleteAsset(trigger); break;
        case 'undo-asset-trade': undoAssetTrade(id, trigger); break;
        case 'open-asset-price-picker': openAssetPricePicker(); break;
        case 'asset-filter':
          state.assetFilter = trigger.getAttribute('data-filter') || 'all';
          state.assetSort = assetDefaultSort(state.assetFilter);
          keepScrollThroughRender();
          renderAssetListLocal();
          break;
        case 'maturity-month':
          state.maturityMonth = trigger.getAttribute('data-month') || '';
          renderMaturityLocal();
          break;
        case 'asset-price':
          state.featureId = id;
          openAssetPriceForm(id);
          break;
        case 'asset-adjust': openAssetAdjustForm(id); break;
        case 'asset-trade-edit':
          var editTrade = findAssetTrade(id);
          if (editTrade) openAssetTradeForm(editTrade.assetId, editTrade.kind, editTrade);
          break;
        case 'asset-trade':
          state.featureId = id;
          openAssetTradeForm(id, trigger.getAttribute('data-kind') || 'buy');
          break;
        case 'save-asset': saveAssetFromForm(trigger); break;
        case 'save-asset-price': saveAssetPriceFromForm(trigger); break;
        case 'save-asset-adjust': saveAssetAdjustFromForm(trigger); break;
        case 'save-asset-trade': saveAssetTradeFromForm(trigger); break;
        case 'ack-asset-urgent':
          var urgentTrade = findAssetTrade(id);
          var keepUrgentDetail = state.featureType === 'asset-detail';
          runBusy(trigger, 'Đang xác nhận…', async function () {
            try {
              await api.ackAssetUrgent(id, true);
              await refreshData(true);
              if (keepUrgentDetail && urgentTrade) openAssetDetail(urgentTrade.assetId);
              toast('Đã xác nhận giao dịch gấp');
            } catch (err) { fail(err); }
          });
          break;
        case 'ack-asset-urgent-no':
          var rejectedUrgentTrade = findAssetTrade(id);
          var keepRejectedUrgentDetail = state.featureType === 'asset-detail';
          runBusy(trigger, 'Đang phản đối…', async function () {
            try {
              await api.ackAssetUrgent(id, false);
              await refreshData(true);
              if (keepRejectedUrgentDetail && rejectedUrgentTrade && findAsset(rejectedUrgentTrade.assetId)) openAssetDetail(rejectedUrgentTrade.assetId);
              else if (keepRejectedUrgentDetail) closeFeatureSheet();
              toast('Đã phản đối giao dịch gấp');
            } catch (err) { fail(err); }
          });
          break;
        case 'approve-asset-trade':
          queueApproval('approve-asset-trade', id, trigger, { keepDetail: state.featureType === 'asset-detail' });
          break;
        case 'complete-asset-trade':
          queueApproval('complete-asset-trade', id, trigger, { keepDetail: state.featureType === 'asset-detail' });
          break;
        case 'cancel-asset-trade':
          var tradeToCancel = findAssetTrade(id);
          var keepAssetDetailCancel = state.featureType === 'asset-detail';
          runBusy(trigger, 'Đang huỷ…', async function () {
            try {
              await api.cancelAssetTrade(id, '');
              await refreshData(true);
              if (keepAssetDetailCancel && tradeToCancel && findAsset(tradeToCancel.assetId)) openAssetDetail(tradeToCancel.assetId);
              else if (keepAssetDetailCancel) closeFeatureSheet();
              toast('Đã huỷ giao dịch tài sản');
            } catch (err) { fail(err); }
          });
          break;
        case 'reject-asset-trade':
          runBusy(trigger, 'Đang từ chối…', async function () {
            try {
              await api.rejectAssetTrade(id, '');
              await refreshData(true);
              closeFeatureSheet();
              toast('Đã từ chối giao dịch');
            } catch (err) { fail(err); }
          });
          break;
        case 'urgent-child':
          queueApproval('urgent-child', id, trigger, { keepDetail: state.featureType === 'child-detail' });
          break;
        case 'ack-child-urgent-yes':
          queueApproval('ack-child-urgent-yes', id, trigger, { keepDetail: state.featureType === 'child-detail' });
          break;
        case 'ack-child-urgent-no':
          var ackNoRow = state.data.childRequests.filter(function (r) { return r.id === id; })[0];
          var keepAckNo = state.featureType === 'child-detail';
          runBusy(trigger, 'Đang phản đối…', async function () {
            try {
              await api.ackChildUrgent(id, false, 'Phản đối duyệt gấp');
              await refreshData(true);
              if (keepAckNo && ackNoRow) openChildDetail(ackNoRow.childId);
              toast('Đã phản đối duyệt gấp');
            } catch (err) { fail(err); }
          });
          break;
        case 'child-password': openChildPasswordForm(state.featureChildId); break;
        case 'child-self-password':
          closeDialog($('#accountSheet'));
          openChildSelfPasswordForm();
          break;
        case 'save-child-self-password': saveChildSelfPasswordFromForm(trigger); break;
        case 'save-child-password': saveChildPasswordFromForm(trigger); break;
        case 'child-toggle': toggleChildActiveFromButton(trigger); break;
        case 'open-child': openChildDetail(id); break;
        case 'preview-child': previewChild(id); break;
        case 'exit-child-preview': exitChildPreview(); break;
        case 'open-child-account': openChildAccountForm(); break;
        case 'save-child-account': saveChildAccountFromForm(trigger); break;
        case 'open-allowance':
          state.featureChildId = trigger.getAttribute('data-child') || state.featureChildId;
          openAllowanceForm(state.featureChildId);
          break;
        case 'save-allowance': saveAllowanceFromForm(trigger); break;
        case 'open-child-request': openChildRequestForm(); break;
        case 'open-parent-child-request': openChildRequestForm(null, true); break;
        case 'save-child-request': saveChildRequestFromForm(trigger); break;
        case 'open-contribution': openContributionForm(); break;
        case 'save-contribution': saveContributionFromForm(trigger); break;
        case 'approve-child':
          queueApproval('approve-child', id, trigger, { keepDetail: state.featureType === 'child-detail' });
          break;
        case 'complete-child':
          queueApproval('complete-child', id, trigger, { keepDetail: state.featureType === 'child-detail' });
          break;
        case 'reject-child':
          var childReqReject = state.data.childRequests.filter(function (r) { return r.id === id; })[0];
          var keepChildDetail3 = state.featureType === 'child-detail';
          runBusy(trigger, 'Đang từ chối…', async function () {
            try {
              await api.rejectChildRequest(id, '');
              await refreshData(true);
              if (keepChildDetail3 && childReqReject) openChildDetail(childReqReject.childId);
              toast('Đã từ chối yêu cầu');
            } catch (err) { fail(err); }
          });
          break;
        case 'cancel-child':
          runBusy(trigger, 'Đang huỷ…', async function () {
            try {
              await api.cancelChildRequest(id, '');
              await refreshData(true);
              toast('Đã huỷ yêu cầu');
            } catch (err) { fail(err); }
          });
          break;
        case 'refund-child':
          var childReqRefund = state.data.childRequests.filter(function (r) { return r.id === id; })[0];
          var keepChildDetail4 = state.featureType === 'child-detail';
          runBusy(trigger, 'Đang gửi…', async function () {
            try {
              await api.requestChildRefund(id);
              await refreshData(true);
              if (keepChildDetail4 && childReqRefund) openChildDetail(childReqRefund.childId);
              toast('Đã tạo yêu cầu hoàn tiền');
            } catch (err) { fail(err); }
          });
          break;
        case 'confirm-refund':
          queueApproval('confirm-refund', id, trigger, { keepDetail: state.featureType === 'child-detail' });
          break;
        case 'confirm-contribution':
          queueApproval('confirm-contribution', id, trigger, {
            keepDetail: state.featureType === 'child-detail',
            childId: state.featureChildId
          });
          break;
        case 'forgot': openForgotSheet(); break;
        default: break;
      }
    });

    var confirmSheet = $('#confirmSheet');
    if (confirmSheet) {
      confirmSheet.addEventListener('close', function () {
        confirmAction = null;
        confirmReasonRequired = false;
      });
    }

    var confirmReason = $('#confirmReason');
    if (confirmReason) {
      confirmReason.addEventListener('input', function () {
        this.setAttribute('aria-invalid', 'false');
        var err = $('#confirmReasonErr');
        if (err) { err.hidden = true; err.textContent = ''; }
      });
    }

    var confirmBtn = $('#confirmBtn');
    if (confirmBtn) {
      confirmBtn.addEventListener('click', async function () {
        if (state.busy) return;
        var fn = confirmAction;
        if (!fn) return;

        var wrap = $('#confirmReasonField');
        var reason = '';
        if (wrap && !wrap.hidden) {
          var reasonEl = $('#confirmReason');
          reason = reasonEl ? reasonEl.value.trim() : '';
          if (confirmReasonRequired && !reason) {
            var err = $('#confirmReasonErr');
            if (err) { err.textContent = 'Nhập lý do trước khi tiếp tục.'; err.hidden = false; }
            if (reasonEl) { reasonEl.setAttribute('aria-invalid', 'true'); reasonEl.focus(); }
            return;
          }
        }

        confirmAction = null;
        var done = setBusy(confirmBtn, confirmBusyLabel);
        try {
          await fn(reason);
        } finally {
          done();
        }
      });
    }
  }

  function init() {
    bindEvents();

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && state.loggedIn) checkForChanges(false);
    });

    window.addEventListener('focus', function () {
      if (state.loggedIn) checkForChanges(false);
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') persistSnapshotNow();
    });
    window.addEventListener('pagehide', function () {
      persistSnapshotNow();
    });
    window.addEventListener('resize', updateChipRailOverflow, { passive: true });

    if (!api.isConfigured()) {
      showLogin();
      var alertBox = $('#loginAlert');
      if (alertBox) {
        alertBox.textContent = 'Chưa cấu hình địa chỉ máy chủ. Mở assets/api.js và đặt API_URL thành địa chỉ Worker sau khi deploy.';
        alertBox.hidden = false;
      }
      var btn = $('#loginBtn');
      if (btn) btn.disabled = true;
      return;
    }

    showLogin();
    if (api.hasToken()) startSession();
  }

  if (document.getElementById('appView')) init();
})();
