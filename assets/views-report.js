/* Chunk lazy cho man hinh "report" — tach tu assets/app.js de giam dung luong tai lan dau.
   Chi tai khi mo man nay lan dau trong phien (xem loadLazy trong app.js). install(ctx) nhan
   cac ham/state cua core; nghiep vu quyen va tien van do Worker kiem tra nhu cu. */
export function install(ctx) {
  var { $, $$, ASSET_TRADE_LABELS, EXPENSE_CATEGORIES, STATUS, api, assetMetrics, assetSignedText, assetTradeLabel, assetTypeMeta, assetUnrealized, assetValue, assetValueHtml, atTime, avatar, balanceEyeButton, balanceValueHtml, budgetSpent, categoryLabel, categoryMeta, childReportCard, closeDialog, currentMonthKey, dateInputValue, esc, exportExpenses, fail, findAsset, findChild, icon, isConsumptionExpense, isDebtExpense, isOtherIncome, isRealIncome, isRefundedChildSpend, loanStats, loanTotals, money, monthKey, nameOf, openDialog, pageHead, render, runBusy, shiftMonth, shortMoney, signedMoney, state, summaryOk, toDate, toast } = ctx;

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
        countOut: spend.filter(function (e) { return e.category !== 'card_refund' && Number(e.amount) >= 0; }).length,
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
      }).filter(function (r) { return Math.abs(Number(r.value) || 0) > 0.5; })
        .sort(function (a, b) { return b.value - a.value; });
    }

  function breakdownCard(title, rows, total, emptyText) {
      var body;
      if (!rows.length) {
        body = '<p class="section-empty">' + esc(emptyText) + '</p>';
      } else {
        var positiveTotal = rows.reduce(function (s, r) { return r.value > 0 ? s + r.value : s; }, 0);
        body = '<div class="report-breakdown">' + rows.map(function (r) {
          var value = Number(r.value) || 0;
          var pct = positiveTotal ? Math.round(value / positiveTotal * 100) : 0;
          var width = Math.max(0, Math.min(100, pct));
          return '<div class="report-break-row"><div class="report-break-head">' +
            '<span class="report-break-name"><span class="cat-dot" style="background:' + r.color + '"></span>' + esc(r.label) + '</span>' +
            '<span class="report-break-value">' + (value < 0 ? signedMoney(value) : money(value)) + ' <small>' + pct + '%</small></span></div>' +
            '<div class="report-break-bar"><span style="width:' + width + '%;background:' + r.color + '"></span></div></div>';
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

  function budgetSection(key) {
      var map = budgetMap();
      var categories = Object.keys(map).filter(function (c) { return map[c] > 0 && c !== 'card_refund'; });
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

  function openBudgetForm() {
      var wrap = $('#budgetRows');
      if (!wrap) return;
      var map = budgetMap();
      wrap.innerHTML = EXPENSE_CATEGORIES.filter(function (c) { return c.group === 'spend' && c.id !== 'card_refund'; }).map(function (c) {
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

  return { renderReport, openBudgetForm, saveBudgetsFromForm, exportIncomes, exportExpenses, exportLoans, exportAssets, exportAssetTrades, exportAllowances, exportContributions };
}
