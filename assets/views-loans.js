/* Chunk lazy cho man hinh "loans" — tach tu assets/app.js de giam dung luong tai lan dau.
   Chi tai khi mo man nay lan dau trong phien (xem loadLazy trong app.js). install(ctx) nhan
   cac ham/state cua core; nghiep vu quyen va tien van do Worker kiem tra nhu cu. */
export function install(ctx) {
  var { $, api, atTime, closeDialog, dateInputValue, emptyState, esc, fail, findLoan, fmtDate, icon, loanInterestEntries, loanPaymentsFor, loanStats, loanTotals, memberIds, money, nameOf, newId, openConfirm, openDialog, pageHead, pill, refreshData, render, runBusy, state, toast, validateFields } = ctx;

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

  return { renderLoans, openLoanDetail, openLoanForm, saveLoan, openLoanPaymentForm, saveLoanPayment, openLoanInterestForm, saveLoanInterest, askDeleteLoanInterest, askDeleteLoan, askDeleteLoanPayment, renderLoanTypeSeg, renderLoanTermSeg, syncLoanTerm, renderLoanInterestModeSeg, syncLoanInterestNotice };
}
