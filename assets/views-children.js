/* Chunk lazy cho man hinh "children" — tach tu assets/app.js de giam dung luong tai lan dau.
   Chi tai khi mo man nay lan dau trong phien (xem loadLazy trong app.js). install(ctx) nhan
   cac ham/state cua core; nghiep vu quyen va tien van do Worker kiem tra nhu cu. */
export function install(ctx) {
  var { $, api, approvalChipsHtml, approve, atTime, avatar, categoryLabel, childMetrics, closeFeatureSheet, dateInputValue, emptyState, esc, fail, fieldNumber, fieldValue, findChild, fmtDate, icon, initials, money, openFeatureSheet, pageHead, pillPadStyle, refreshData, refundChipsHtml, runBusy, state, statusChip, toDate, toast, validateFields } = ctx;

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

  return { renderChildren, renderChildHome, renderChildContribute, openChildAccountForm, saveChildAccountFromForm, openAllowanceForm, saveAllowanceFromForm, openChildSelfPasswordForm, saveChildSelfPasswordFromForm, openChildPasswordForm, saveChildPasswordFromForm, toggleChildActiveFromButton, openChildDetail, openChildRequestForm, saveChildRequestFromForm, openContributionForm, saveContributionFromForm };
}
