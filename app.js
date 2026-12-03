/* UI for the take-home pay calculator. All tax rules live in tax.js. */
(function () {
  'use strict';

  var T = window.UKTax;
  var R = T.RATES;
  var STORE_KEY = 'takehome.site.v1';

  // Your workplace pension. "Smart" contributions are salary sacrifice.
  // Each tier is [your %, employer %]; the employer contribution stops rising at the last tier.
  var PENSION_SCHEME = { name: 'workplace pension', tiers: [[5, 5], [6, 7], [7, 8], [8, 10]] };
  function employerPct(yourPct) {
    var pct = 0;
    PENSION_SCHEME.tiers.forEach(function (t) { if (yourPct >= t[0]) pct = t[1]; });
    return pct;
  }

  var state = {
    gross: 52000,
    bonus: 0,
    pensionPct: 8,
    pensionMethod: 'sacrifice',
    pensionBasis: 'salary',
    loanPlan: 'none',
    postgrad: false,
    sacrifices: [],   // { label, amount, per: 'month' | 'year', type: 'ni' | 'both' }
    benefits: 0,
    marriage: 'none',
    payslipCode: '',
    newGross: null,
    // Backdated pay award, paid as a lump in one month
    backPayRise: 0,
    backPayMonths: 0,
    backPayPension: true,
    // Student loan details, from your Student Loans Company account
    loanBalance: 0,
    loanBalanceDate: '',
    loanRate: 4.1,            // Plan 1 interest, November 2026
    loanWriteOffYear: 0    // written off in April of this year
  };

  try {
    var saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      Object.keys(state).forEach(function (k) { if (k in saved) state[k] = saved[k]; });
      if (!Array.isArray(state.sacrifices)) state.sacrifices = [];
    }
  } catch (e) { /* storage unavailable: carry on with defaults */ }

  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }

  // ---------- helpers ----------
  var $ = function (id) { return document.getElementById(id); };
  var nf0 = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 });
  var nf2 = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function gbp(n) { return nf0.format(Math.round(n)); }
  function gbp2(n) { return nf2.format(n); }
  function signed(n, f) { f = f || gbp; return (n < 0 ? '−' : '+') + f(Math.abs(n)); }
  function minus(n, f) { f = f || gbp; return '−' + f(Math.abs(n)); }
  function pence(n) { return Math.round(n * 100) + 'p'; }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function listOf(parts) {
    parts = parts.filter(Boolean);
    return parts.length > 1 ? parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1] : parts[0] || "";
  }
  function toNum(v) { var n = parseFloat(v); return isFinite(n) && n > 0 ? n : 0; }

  function engineInput(overrides) {
    var inp = {
      gross: state.gross,
      bonus: state.bonus,
      pensionPct: state.pensionPct,
      pensionMethod: state.pensionMethod,
      pensionBasis: state.pensionBasis,
      loanPlan: state.loanPlan,
      postgrad: state.postgrad,
      benefits: state.benefits,
      marriage: state.marriage,
      sacrifices: state.sacrifices.map(function (s) {
        return { label: s.label, annual: toNum(s.amount) * (s.per === 'month' ? 12 : 1), type: s.type };
      })
    };
    if (overrides) Object.keys(overrides).forEach(function (k) { inp[k] = overrides[k]; });
    return inp;
  }

  function withExtraSacrifice(inp, amount) {
    var copy = Object.assign({}, inp);
    copy.sacrifices = inp.sacrifices.concat([{ label: 'extra', annual: amount, type: 'both' }]);
    return T.calculate(copy);
  }

  var BAND_NAMES = {
    none: 'not paying income tax',
    basic: 'a basic-rate (20%) taxpayer',
    higher: 'a higher-rate (40%) taxpayer',
    taper: 'in the £100,000 to £125,140 zone (60% effective rate)',
    additional: 'an additional-rate (45%) taxpayer'
  };

  // ---------- salary sacrifice rows ----------
  function renderSacRows() {
    var box = $('sacRows');
    box.innerHTML = '';
    state.sacrifices.forEach(function (s, i) {
      var row = document.createElement('div');
      row.className = 'sac-row';
      row.innerHTML =
        '<input type="text" data-k="label" placeholder="What is it? e.g. Car scheme" aria-label="Name">' +
        '<div class="line">' +
          '<input type="number" data-k="amount" min="0" step="10" inputmode="decimal" placeholder="£ amount" aria-label="Amount in pounds">' +
          '<select data-k="per" aria-label="Per"><option value="month">a month</option><option value="year">a year</option></select>' +
          '<button type="button" class="remove" aria-label="Remove">✕</button>' +
        '</div>' +
        '<select data-k="type" aria-label="What it saves">' +
          '<option value="ni">Saves NI only (benefit is still taxed)</option>' +
          '<option value="both">Saves tax + NI</option>' +
          '<option value="net">No saving (taken from take-home pay)</option>' +
        '</select>';
      row.querySelector('[data-k=label]').value = s.label || '';
      row.querySelector('[data-k=amount]').value = s.amount || '';
      row.querySelector('[data-k=per]').value = s.per || 'month';
      row.querySelector('[data-k=type]').value = s.type || 'ni';
      row.addEventListener('input', function (ev) {
        var k = ev.target.getAttribute('data-k');
        if (!k) return;
        state.sacrifices[i][k] = ev.target.value;
        update();
      });
      row.querySelector('.remove').addEventListener('click', function () {
        state.sacrifices.splice(i, 1);
        renderSacRows();
        update();
      });
      box.appendChild(row);
    });
  }

  // ---------- results ----------
  function renderHero(r, normal, month) {
    var rate = r.gross > 0 ? r.deductions / r.gross * 100 : 0;
    var html = '<div class="label">Take-home pay' + (r.bonus > 0 ? ' in a normal month' : '') + '</div>' +
      '<div class="big">' + gbp2(month.net) + '</div>' +
      '<div class="sub">' + gbp(r.net) + ' a year · ' + gbp2(normal.net / 52) + ' a week · ' +
      rate.toFixed(1) + '% of your pay goes on ' + listOf(['tax', 'NI', r.studentLoan + r.postgradLoan > 0 && 'loans']) + '</div>';
    if (r.bonus > 0) {
      var kept = r.net - normal.net;
      html += '<p class="note">Your ' + gbp(r.bonus) + ' bonus adds <strong>' + gbp(kept) + '</strong> take-home. You keep ' +
        pence(kept / r.bonus) + ' of each £1.</p>';
    }
    $('hero').innerHTML = html;
  }

  // One list of rows, shared by "Where your pay goes" and "What if my pay changes?"
  // so the two tables always use the same names in the same order.
  // A row is shown if it applies to result a, or to result b when one is given.
  function payRows(a, b, showBonus) {
    var rows = [];
    function has(get) { return get(a) > 0 || (!!b && get(b) > 0); }
    function add(label, get, cls, neg, exact) { rows.push({ label: label, get: get, cls: cls || '', neg: !!neg, exact: !!exact }); }
    function itemRows(net) {
      a.items.forEach(function (item, i) {
        if ((item.type === 'net') !== net) return;
        var tag = net ? 'from take-home' : item.type === 'ni' ? 'NI only' : 'tax + NI';
        add(esc(item.label || (net ? 'Deduction' : 'Salary sacrifice')) + ' <small>(' + tag + ')</small>',
          function (x) { return x.items[i] ? x.items[i].annual : 0; }, '', true);
      });
    }

    add('Gross salary', function (x) { return x.salary; });
    if (showBonus && a.bonus > 0) add('Bonus', function (x) { return x.bonus; });
    if (has(function (x) { return x.pensionSacrifice; })) add('Pension (salary sacrifice)', function (x) { return x.pensionSacrifice; }, '', true);
    itemRows(false);
    if (has(function (x) { return x.totalSacrifice; })) add('Pay after salary sacrifice', function (x) { return x.niPay; }, 'subtotal');
    if (has(function (x) { return x.pensionNetPay; })) add('Pension (net pay)', function (x) { return x.pensionNetPay; }, '', true);
    add('Income tax', function (x) { return x.incomeTax; }, '', true, true);
    add('National Insurance', function (x) { return x.ni; }, '', true, true);
    if (has(function (x) { return x.studentLoan; })) add('Student loan', function (x) { return x.studentLoan; }, '', true, true);
    if (has(function (x) { return x.postgradLoan; })) add('Postgraduate loan', function (x) { return x.postgradLoan; }, '', true, true);
    if (has(function (x) { return x.pensionRasNet; })) add('Pension (relief at source)', function (x) { return x.pensionRasNet; }, '', true);
    itemRows(true);
    add('Take-home pay', function (x) { return x.net; }, 'total', false, true);
    return rows;
  }

  // A row's value for one normal month: payroll-exact where payroll rounds, otherwise the year divided by 12
  function monthValue(row, normal, month) {
    return row.exact ? row.get(month) : row.get(normal) / 12;
  }

  function renderBreakdown(r, normal, month) {
    var rows = payRows(r, null, true);

    var html = '<table><thead><tr><th></th><th>Year</th><th>Month</th><th>Week</th></tr></thead><tbody>';
    rows.forEach(function (row) {
      var y = row.get(r), n = row.get(normal);
      var f = function (v, fmt) { return row.neg ? minus(v, fmt) : fmt(v); };
      html += '<tr class="' + row.cls + '"><td>' + row.label + '</td><td>' + f(y, gbp) + '</td><td>' +
        (row.label === 'Bonus' ? '–' : f(row.exact ? row.get(month) : n / 12, gbp2)) + '</td><td>' +
        (row.label === 'Bonus' ? '–' : f(n / 52, gbp2)) + '</td></tr>';
    });
    html += '</tbody></table>';

    html += '<p class="hint">The Month column uses payroll rounding, so it should match your payslip to within a few pence.' +
      (r.bonus > 0 ? ' Month and week show a normal pay period without the bonus.' : '') + '</p>';

    if (r.totalSacrifice > 0) {
      var without = T.calculate(engineInput({ sacrifices: engineInput().sacrifices.filter(function (s) { return s.type === 'net'; }), pensionPct: state.pensionMethod === 'sacrifice' ? 0 : state.pensionPct }));
      var drop = without.net - r.net;
      html += '<p class="note">You give up <strong>' + gbp(r.totalSacrifice) + '</strong> of salary a year, but your take-home is only <strong>' +
        gbp(drop) + '</strong> lower. The other ' + gbp(r.totalSacrifice - drop) + ' is ' +
        listOf(['tax', 'NI', without.studentLoan + without.postgradLoan > 0 && 'loan repayments']) + ' you no longer pay.</p>';
    }
    if (r.sacrificeNiOnly > 0) {
      var noNiItems = engineInput();
      noNiItems.sacrifices = noNiItems.sacrifices.filter(function (s) { return s.type !== 'ni'; });
      noNiItems.benefits = toNum(state.benefits) + r.sacrificeNiOnly; // same benefit, paid for by the employer instead
      var alt = T.calculate(noNiItems);
      html += '<p class="note">Your NI-only sacrifice of ' + gbp(r.sacrificeNiOnly) + ' saves <strong>' + gbp(alt.ni - r.ni) +
        '</strong> NI a year' + (alt.studentLoan + alt.postgradLoan - r.studentLoan - r.postgradLoan > 0
          ? ' and ' + gbp(alt.studentLoan + alt.postgradLoan - r.studentLoan - r.postgradLoan) + ' of loan repayments' : '') +
        '. Income tax is unchanged: you still pay tax on the benefit through your tax code.</p>';
    }
    $('breakdown').innerHTML = html;
  }

  function renderTaxCode(r, code) {
    var html = '<div class="code">' + esc(code.code) + '</div><p style="margin:.2rem 0 .8rem">' + esc(code.meaning) + '</p>';

    html += '<div class="scroll"><table><tbody>';
    code.steps.forEach(function (s) {
      html += '<tr><td>' + esc(s.label) + '</td><td>' + (s.amount < 0 ? minus(s.amount) : gbp(s.amount)) + '</td></tr>';
    });
    html += '<tr class="subtotal"><td>Tax-free pay through payroll</td><td>' +
      (code.freePay < 0 ? minus(code.freePay) : gbp(code.freePay)) + '</td></tr></tbody></table></div>';

    if (code.kind === 'standard') {
      html += '<p class="hint">HMRC drops the last digit and adds a letter: ' + gbp(code.freePay) + ' becomes ' + esc(code.code) +
        '. Payroll gives you one twelfth each month, so the first <strong>' + gbp2(code.freePayMonthly) + '</strong> of each month\'s pay is tax-free.</p>';
    } else if (code.kind === 'k') {
      html += '<p class="hint">A K code works in reverse: the number times 10 is added to your taxable pay. HMRC cannot take more than half your pay this way. The exact number is an estimate.</p>';
    }
    if (r.pensionRas > 0 && (r.band !== 'basic' && r.band !== 'none')) {
      html += '<p class="hint">HMRC may raise your code to give you higher-rate relief on your relief-at-source pension. That would make your real code higher than this.</p>';
    }
    if (state.marriage === 'received' && r.band !== 'basic' && r.band !== 'none') {
      html += '<p class="note warn">Marriage Allowance can only be received by a basic-rate taxpayer. At your income you would not qualify.</p>';
    }

    var cmp = T.compareCode(state.payslipCode, code);
    if (cmp) {
      var rate = r.band === 'additional' ? 0.45 : (r.band === 'higher' || r.band === 'taper') ? 0.40 : 0.20;
      var msg;
      if (cmp.match) {
        msg = '<p class="note"><strong>Your payslip code matches.</strong> ' + cmp.notes.map(esc).join(' ') + '</p>';
      } else if (cmp.difference === null) {
        msg = '<p class="note warn"><strong>Your payslip code (' + esc(cmp.normalised) + ') is different.</strong> ' + cmp.notes.map(esc).join(' ') + '</p>';
      } else if (cmp.difference === 0) {
        msg = '<p class="note"><strong>Same tax-free amount, different letter.</strong> ' + cmp.notes.map(esc).join(' ') + '</p>';
      } else {
        var less = cmp.difference < 0;
        msg = '<p class="note warn"><strong>Your payslip code gives you ' + gbp(Math.abs(cmp.difference)) + (less ? ' less' : ' more') +
          ' tax-free pay than expected.</strong> That is about ' + gbp(Math.abs(cmp.difference) * rate) + (less ? ' more' : ' less') +
          ' tax a year. ' + (less
            ? 'Usual reasons: a taxable benefit, tax owed from an earlier year, or untaxed income such as savings interest.'
            : 'Usual reasons: Marriage Allowance, job expenses, or HMRC holding old details about your benefits or income. If the payslip code is too generous you will owe the difference later.') +
          ' Check it in your HMRC Personal Tax Account. ' + cmp.notes.map(esc).join(' ') + '</p>';
      }
      html += msg;
    }

    html += '<details><summary>What the letters mean</summary><dl class="letters">' +
      '<dt>L</dt><dd>Standard tax-free Personal Allowance. 1257L is the most common code.</dd>' +
      '<dt>M / N</dt><dd>Marriage Allowance: M you received 10% of your partner\'s allowance, N you gave 10% of yours.</dd>' +
      '<dt>T</dt><dd>Other calculations are included, for example income over £100,000.</dd>' +
      '<dt>K</dt><dd>Untaxed income or benefits are bigger than your allowance.</dd>' +
      '<dt>0T</dt><dd>No allowance left, or a new employer without your P45 or Starter Checklist.</dd>' +
      '<dt>BR / D0 / D1</dt><dd>All pay from this job taxed at 20% / 40% / 45%. Usual for a second job.</dd>' +
      '<dt>NT</dt><dd>No tax taken on this income.</dd>' +
      '<dt>W1 / M1 / X</dt><dd>Emergency code. Tax is worked out on each pay day alone, not on your year so far. A new starter with no P45 is often put on 0T M1.</dd>' +
      '<dt>S / C</dt><dd>Scottish / Welsh income tax rates.</dd>' +
      '</dl><p class="hint">Only HMRC can change your code. Your employer can only apply a code from HMRC, a P45 or a Starter Checklist.</p></details>';

    $('taxcode').innerHTML = html;
  }

  var THRESHOLDS = [
    { key: 'higher', at: 50270, title: 'Higher rate starts',
      text: 'Tax on pay above this rises from 20% to 40%, and NI falls from 8% to 2%. Your tax-free savings interest halves to £500 a year.' },
    { key: 'hicbc', at: R.childBenefitChargeStart, title: 'Child Benefit charge starts',
      text: 'If you or your partner get Child Benefit, you repay 1% of it for every £200 above this. Above £80,000 you repay all of it.' },
    { key: 'taper', at: R.taperStart, title: 'Personal Allowance starts to shrink',
      text: 'You lose £1 of tax-free allowance for every £2 above this, so each extra £1 is effectively taxed at 60%. Tax-Free Childcare stops too.' },
    { key: 'additional', at: R.additionalThreshold, title: 'Additional rate starts',
      text: 'Your Personal Allowance is gone and pay above this is taxed at 45%. No tax-free savings interest.' }
  ];

  function distanceTo(th, r) {
    if (th.key === 'higher') return r.allowance + r.basicLimit - r.totalIncome;
    return th.at - r.adjustedNetIncome;
  }

  function renderBands(r, inp) {
    var rowsDef = [
      ['none', 'Up to £12,570', '0%', '0%', '£1.00'],
      ['basic', '£12,571 to £50,270', '20%', '8%', '72p'],
      ['higher', '£50,271 to £100,000', '40%', '2%', '58p'],
      ['taper', '£100,001 to £125,140', '60% (40% + lost allowance)', '2%', '38p'],
      ['additional', 'Over £125,140', '45%', '2%', '53p']
    ];
    var html = '<p style="margin:0 0 10px">You are <strong>' + BAND_NAMES[r.band] + '</strong>. Income counted for tax: ' +
      gbp(r.adjustedNetIncome) + '.</p>';
    html += '<div class="scroll"><table><thead><tr><th>Income band</th><th>Income tax</th><th>NI</th><th>Kept per extra £1</th></tr></thead><tbody>';
    rowsDef.forEach(function (d) {
      html += '<tr class="' + (d[0] === r.band ? 'here' : '') + '"><td>' + d[1] + (d[0] === r.band ? '<span class="pill">You</span>' : '') +
        '</td><td>' + d[2] + '</td><td>' + d[3] + '</td><td>' + d[4] + '</td></tr>';
    });
    html += '</tbody></table></div>';
    html += '<p class="hint">A higher band only applies to the pay inside that band. Moving up a band never lowers the tax-free or 20% part of your pay. "Kept per extra £1" is before pension and student loan.</p>';

    // Your own marginal position
    var step = 1000;
    var up = T.calculate(Object.assign({}, inp, { gross: toNum(inp.gross) + step }));
    var kept = up.net - r.net;
    var pensionUp = up.pension - r.pension;
    html += '<h3>Your next £1,000 of salary</h3><p class="note">You keep <strong>' + gbp(kept) + '</strong> as take-home' +
      (pensionUp > 0.5 ? ', ' + gbp(pensionUp) + ' goes into your pension' : '') + ', and ' +
      gbp(step - kept - (up.pension - r.pension) + (up.pensionRas - r.pensionRas) * R.basicRate) + ' goes on ' +
      listOf(['tax', 'NI', r.studentLoan + r.postgradLoan > 0 && 'loan repayments']) + '.</p>';

    var ahead = THRESHOLDS.map(function (th) { return { th: th, d: distanceTo(th, r) }; })
      .filter(function (x) { return x.d > 0; }).slice(0, 2);
    if (ahead.length) {
      html += '<h3>Coming up next</h3><ul class="plain">';
      ahead.forEach(function (x) {
        html += '<li><strong>' + gbp(x.d) + ' away: ' + esc(x.th.title) + ' (' + gbp(x.th.at) + ').</strong> ' + esc(x.th.text) + '</li>';
      });
      html += '</ul>';
    }
    $('bands').innerHTML = html;
  }

  function renderPayRise(r, inp) {
    var newGross = state.newGross === null || state.newGross === '' ? toNum(state.gross) + 5000 : toNum(state.newGross);
    if (document.activeElement !== $('newGross')) $('newGross').value = newGross;
    var n = T.calculate(Object.assign({}, inp, { gross: newGross }));
    var change = newGross - r.salary;
    if (Math.abs(change) < 1) { $('payrise').innerHTML = '<p class="hint">Enter a different salary to compare.</p>'; return; }

    var dNet = n.net - r.net;

    // Same rows, names and order as "Where your pay goes", for one normal month
    var newInp = Object.assign({}, inp, { gross: newGross });
    var nowNormal = T.calculate(Object.assign({}, inp, { bonus: 0 }));
    var newNormal = T.calculate(Object.assign({}, newInp, { bonus: 0 }));
    var nowMonth = T.payslipMonth(inp), newMonth = T.payslipMonth(newInp);
    var html = '<div class="scroll"><table><thead><tr><th>Each month</th><th>Now</th><th>New</th><th>Change</th></tr></thead><tbody>';
    payRows(nowNormal, newNormal, false).forEach(function (row) {
      var a = monthValue(row, nowNormal, nowMonth), b = monthValue(row, newNormal, newMonth);
      var f = function (v) { return row.neg ? minus(v, gbp2) : gbp2(v); };
      var diff = row.neg ? a - b : b - a; // a bigger deduction shows as a minus
      html += '<tr class="' + row.cls + '"><td>' + row.label + '</td><td>' + f(a) + '</td><td>' + f(b) + '</td><td>' +
        (Math.abs(diff) < 0.005 ? '–' : signed(diff, gbp2)) + '</td></tr>';
    });
    html += '</tbody></table></div>';

    html += '<p class="note">' + (change > 0 ? 'Of the ' + gbp(change) + ' rise you keep ' : 'A ' + gbp(-change) + ' cut costs you ') +
      '<strong>' + gbp(Math.abs(dNet)) + '</strong> a year in take-home (' + Math.round(dNet / change * 100) + '%).</p>';

    if (n.band !== r.band) {
      html += '<p class="note warn"><strong>This moves you from "' + BAND_NAMES[r.band] + '" to "' + BAND_NAMES[n.band] + '".</strong> ';
      if (change > 0 && n.band === 'higher') html += 'Only the ' + gbp(n.higherAmount) + ' above the threshold is taxed at 40%. The rest of your pay is taxed exactly as before.';
      else if (change > 0 && n.band === 'taper') html += 'You start losing Personal Allowance: ' + gbp(R.personalAllowance - n.personalAllowance) + ' of it at this salary. Your tax code would change to ' + esc(T.taxCode(n).code) + '.';
      else if (change > 0 && n.band === 'additional') html += 'Your Personal Allowance is fully gone and ' + gbp(n.additionalAmount) + ' is taxed at 45%.';
      html += '</p>';
    }
    var crossed = THRESHOLDS.filter(function (th) {
      var before = distanceTo(th, r), after = distanceTo(th, n);
      return change > 0 && before > 0 && after <= 0 && th.key !== n.band;
    });
    crossed.forEach(function (th) {
      html += '<p class="note warn"><strong>Crosses ' + gbp(th.at) + ': ' + esc(th.title) + '.</strong> ' + esc(th.text) + '</p>';
    });
    $('payrise').innerHTML = html;
  }

  // ---------- back pay: the month a backdated pay award is paid ----------
  function renderBackPay(inp) {
    var rise = toNum(state.backPayRise), months = toNum(state.backPayMonths);
    var amount = rise / 12 * months;
    if (!(amount > 0)) {
      $('backpay').innerHTML = '<p class="hint">Enter the yearly rise and how many months it is backdated to see the month it is paid.</p>';
      return;
    }
    var pensionable = !!state.backPayPension;
    var base = Object.assign({}, inp, { bonus: 0 });
    var normal = T.payslipMonth(base);
    var paid = T.payslipMonth(base, { gross: amount, pensionable: pensionable });
    var oneMonth = T.payslipMonth(base, { gross: rise / 12, pensionable: pensionable });
    var pensionLabel = state.pensionMethod === 'netpay' ? 'Pension (net pay)'
      : state.pensionMethod === 'ras' ? 'Pension (relief at source)' : 'Pension (salary sacrifice)';

    var rows = [
      { label: 'Gross pay', get: function (x) { return x.gross; } },
      { label: '<small>of which back pay</small>', get: function (x) { return x.lump; }, cls: 'subtle' },
      { label: pensionLabel, get: function (x) { return state.pensionMethod === 'ras' ? x.pensionRasNet : x.pensionSacrifice + x.pensionNetPay; }, neg: true },
      { label: 'Income tax', get: function (x) { return x.incomeTax; }, neg: true },
      { label: 'National Insurance', get: function (x) { return x.ni; }, neg: true },
      { label: 'Student loan', get: function (x) { return x.studentLoan; }, neg: true, skip: !(paid.studentLoan > 0) },
      { label: 'Postgraduate loan', get: function (x) { return x.postgradLoan; }, neg: true, skip: !(paid.postgradLoan > 0) },
      { label: 'Other deductions <small>(from take-home)</small>', get: function (x) { return x.netDeductions; }, neg: true, skip: !(paid.netDeductions > 0) },
      { label: 'Take-home pay', get: function (x) { return x.net; }, cls: 'total' }
    ];

    var html = '<div class="scroll"><table><thead><tr><th></th><th>Normal month</th><th>Back pay month</th><th>Change</th></tr></thead><tbody>';
    rows.forEach(function (row) {
      if (row.skip) return;
      var a = row.get(normal), b = row.get(paid);
      var f = function (v) { return row.neg ? minus(v, gbp2) : gbp2(v); };
      var diff = row.neg ? a - b : b - a;
      html += '<tr class="' + (row.cls || '') + '"><td>' + row.label + '</td><td>' + f(a) + '</td><td>' + f(b) + '</td><td>' +
        (Math.abs(diff) < 0.005 ? '–' : signed(diff, gbp2)) + '</td></tr>';
    });
    html += '</tbody></table></div>';

    var kept = paid.net - normal.net;
    var emp = pensionable ? amount * employerPct(Number(state.pensionPct)) / 100 : 0;
    html += '<p class="note">' + months + ' month' + (months === 1 ? '' : 's') + ' of a ' + gbp(rise) + ' rise is <strong>' + gbp2(amount) +
      '</strong> of back pay. You take home <strong>' + gbp2(kept) + '</strong> of it (' + pence(kept / amount) + ' per £1)' +
      (paid.lumpPension > 0 ? ', ' + gbp2(paid.lumpPension) + ' goes into your pension' + (emp > 0 ? ' and your employer adds about ' + gbp2(emp) : '') : '') +
      '.</p>';

    var notes = [];
    notes.push('Back pay is taxed in the month it is paid, with the tax code you have then. Your code works on your year so far, so it is taxed at your normal rate, not as one big month.');
    if (paid.niPay > Math.floor(R.niUpperEarningsLimit / 12)) {
      notes.push('NI is worked out on that month alone. The part of this month\'s pay above ' + gbp(Math.floor(R.niUpperEarningsLimit / 12)) + ' pays 2% NI instead of 8%, so you keep slightly more.');
    }
    if (paid.studentLoan + paid.postgradLoan > 0) {
      notes.push('Student loan is also worked out on that month alone, at the usual rate.');
    }
    notes.push('Each extra month the award is delayed adds ' + gbp2(rise / 12) + ' gross (' + gbp2(oneMonth.net - normal.net) + ' take-home) to the back pay. You get the same money in the end, just later.');
    notes.push('If the back pay covers months in the previous tax year, it is still taxed in the year you are paid it.');
    html += '<ul class="plain">' + notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul>';
    $('backpay').innerHTML = html;
  }

  // ---------- roadmap: what changes at each salary milestone, for these exact settings ----------
  function salaryToReach(th, inp) {
    var at = function (g) { return distanceTo(th, T.calculate(Object.assign({}, inp, { gross: g }))); };
    var lo = toNum(inp.gross), hi = 500000;
    if (at(lo) <= 0 || at(hi) > 0) return null; // already passed, or out of range
    while (hi - lo > 1) {
      var mid = (lo + hi) / 2;
      if (at(mid) <= 0) hi = mid; else lo = mid;
    }
    return Math.ceil(hi);
  }

  // Take-home lost for each extra £1 paid into pension by salary sacrifice, at a given salary
  function pensionCostPerPound(inp, gross) {
    var at = Object.assign({}, inp, { gross: gross });
    return (T.calculate(at).net - withExtraSacrifice(at, 100).net) / 100;
  }

  // Pay days left between the balance date and the April the loan is written off
  function monthsToWriteOff() {
    var year = parseInt(state.loanWriteOffYear, 10);
    var m = /^(\d{4})-(\d{2})/.exec(String(state.loanBalanceDate || ''));
    var now = new Date();
    var y = m ? Number(m[1]) : now.getFullYear();
    var mo = m ? Number(m[2]) - 1 : now.getMonth();
    return year ? (year - y) * 12 + (3 - mo) : 0;
  }

  function monthName(monthsAhead) {
    var m = /^(\d{4})-(\d{2})/.exec(String(state.loanBalanceDate || ''));
    var d = m ? new Date(Number(m[1]), Number(m[2]) - 1, 1) : new Date();
    d.setMonth(d.getMonth() + monthsAhead);
    return d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  }

  // Student loan: cleared or written off? Returns '' when the loan details are not filled in.
  function renderLoanPlan(inp, salary, costNow) {
    var balance = toNum(state.loanBalance);
    var months = monthsToWriteOff();
    var year = parseInt(state.loanWriteOffYear, 10);
    if (!(balance > 0) || !(months > 0)) return '';
    var opts = { balance: balance, ratePct: toNum(state.loanRate), months: months };
    var project = function (g) { return T.loanProjection(Object.assign({}, inp, { gross: g, bonus: 0 }), opts); };
    var now = project(salary);

    // Lowest salary that clears the loan just before write-off
    var clearSalary = null;
    if (project(500000).clearedAfter !== null) {
      var lo = 0, hi = 500000;
      while (hi - lo > 1) { var mid = (lo + hi) / 2; if (project(mid).clearedAfter !== null) hi = mid; else lo = mid; }
      clearSalary = Math.ceil(hi);
    }

    var newGross = state.newGross === null || state.newGross === '' ? salary + 5000 : toNum(state.newGross);
    var rows = [{ label: gbp(salary) + '<span class="pill">You</span>', p: now }];
    if (Math.abs(newGross - salary) >= 1) rows.push({ label: gbp(newGross) + ' <small>(new salary)</small>', p: project(newGross) });
    if (clearSalary !== null && clearSalary > salary) rows.push({ label: gbp(clearSalary) + ' <small>(to clear it)</small>', p: project(clearSalary) });

    var html = '<h3>Your student loan: ' + gbp(balance) + ', written off April ' + year + '</h3>' +
      '<div class="scroll"><table><thead><tr><th>Salary</th><th>Repay a month</th><th>You pay by April ' + year + '</th><th>Outcome</th></tr></thead><tbody>';
    rows.forEach(function (row, i) {
      html += '<tr class="' + (i === 0 ? 'here' : '') + '"><td>' + row.label + '</td><td>' + gbp2(row.p.monthly) + '</td><td>' + gbp(row.p.paid) + '</td><td>' +
        (row.p.clearedAfter !== null ? 'Cleared ' + monthName(row.p.clearedAfter) : gbp(row.p.writtenOff) + ' written off') + '</td></tr>';
    });
    html += '</tbody></table></div>';

    if (now.clearedAfter === null) {
      html += '<p class="note"><strong>At this salary, treat the loan as a 9% tax that ends in April ' + year + '.</strong> ' +
        'Overpaying would be money lost, because ' + gbp(now.writtenOff) + ' is written off anyway. ' +
        'Lower repayments from salary sacrifice are a real saving for you.' +
        (now.monthly < now.interestMonthly
          ? ' Your balance is growing (interest adds about ' + gbp2(now.interestMonthly) + ' a month and you repay ' + gbp2(now.monthly) + '), but that does not change what you pay.'
          : '') + '</p>';
      if (now.monthly > 0) {
        html += '<p class="hint">From April ' + year + ' your take-home rises by ' + gbp2(now.monthly) + ' a month at this salary.</p>';
      }
    } else {
      var noLoan = pensionCostPerPound(Object.assign({}, inp, { loanPlan: 'none' }), salary);
      html += '<p class="note warn"><strong>At this salary you clear the loan around ' + monthName(now.clearedAfter) + ', before the write-off.</strong> ' +
        'It is a real debt: repaying less now through salary sacrifice only delays it. So extra pension really costs you ' + pence(noLoan) +
        ' per £1, not ' + pence(costNow) + '. Your take-home rises by ' + gbp2(now.monthly) + ' a month once it is cleared.</p>';
    }
    if (clearSalary !== null && now.clearedAfter === null) {
      html += '<p class="hint">Review this if your salary heads towards ' + gbp(clearSalary) + ': from there you would repay it all before the write-off.</p>';
    }
    html += '<p class="hint">Assumes your salary, the ' + toNum(state.loanRate) + '% interest rate and today\'s repayment threshold all stay the same. They will not, so treat this as a guide.</p>';
    return html;
  }

  function renderRoadmap(r, inp, month) {
    var salary = toNum(inp.gross);
    var pct = Number(state.pensionPct);
    var top = PENSION_SCHEME.tiers[PENSION_SCHEME.tiers.length - 1];
    var costNow = pensionCostPerPound(inp, salary);
    var items = [];

    items.push({
      title: 'Now, at ' + gbp(salary) + ': you are ' + BAND_NAMES[r.band],
      body: 'Each extra £1 into your pension costs you ' + pence(costNow) + ' of take-home. ' +
        (pct >= top[0]
          ? 'You already get the full ' + top[1] + '% from your employer, and it adds nothing above ' + top[0] + '%.'
          : 'First priority: raise your contribution to ' + top[0] + '% to get the full ' + top[1] + '% from your employer.'),
      here: true
    });

    THRESHOLDS.forEach(function (th) {
      var s = salaryToReach(th, inp);
      if (s === null) return;
      var cost = pensionCostPerPound(inp, s + 2000);
      var costText = 'Extra pension then costs you ' + pence(cost) + ' per £1' +
        (cost < costNow - 0.005 ? ', down from ' + pence(costNow) + ' now' : '') + '.';
      var body;
      if (th.key === 'higher') {
        body = 'Only the pay above this line is taxed at 40%. The rest is taxed exactly as before. ' + costText +
          ' This is the point where paying more than ' + top[0] + '% becomes better value. Tax-free savings interest halves to £500 a year, so use an ISA.';
      } else if (th.key === 'hicbc') {
        body = 'Only matters if you or a partner get Child Benefit. You repay 1% of it for every £200 above this line. Extra pension lowers the income it is measured on.';
      } else if (th.key === 'taper') {
        body = 'You lose £1 of tax-free allowance for every £2 above this line, an effective 60% tax rate. ' + costText +
          ' Sacrificing the pay above this line keeps your full allowance and Tax-Free Childcare.';
      } else {
        body = 'Pay above this line is taxed at 45%. ' + costText + ' The pension annual allowance is £60,000, including employer contributions.';
      }
      items.push({ title: 'At ' + gbp(s) + ' salary: ' + th.title.toLowerCase(), body: body, gap: s - salary });
    });

    var html = '<ol class="plan">' + items.map(function (it) {
      return '<li><b>' + esc(it.title) + (it.here ? '<span class="pill">You</span>' : '') + '</b><span>' +
        (it.gap ? '<strong>' + gbp(it.gap) + ' above today.</strong> ' : '') + esc(it.body) + '</span></li>';
    }).join('') + '</ol>';

    var loanMonth = month.studentLoan + month.postgradLoan;
    var loanHtml = state.loanPlan !== 'none' ? renderLoanPlan(inp, salary, costNow) : '';
    if (loanHtml) {
      html += loanHtml;
    } else if (loanMonth > 0) {
      var noLoan = pensionCostPerPound(Object.assign({}, inp, { loanPlan: 'none', postgrad: false }), salary);
      html += '<p class="note"><strong>When your student loan is paid off:</strong> your take-home rises by ' + gbp2(loanMonth) +
        ' a month at today\'s salary. Extra pension then costs you ' + pence(noLoan) + ' per £1 instead of ' + pence(costNow) +
        ', because there are no repayments left to reduce.</p>';
    }
    html += '<p class="hint">These salaries are worked out from your settings above (' + pct + '% pension, your deductions and tax code). ' +
      'They move if you change those. Thresholds are for ' + R.taxYear + ' and can change each April.</p>';
    $('roadmap').innerHTML = html;
  }

  function buildStrategies(r, inp) {
    var S = [];
    var ani = r.adjustedNetIncome;
    var viaSac = state.pensionMethod === 'sacrifice' ? 'by salary sacrifice' : 'by salary sacrifice (if your employer offers it)';
    var hasLoan = r.studentLoan + r.postgradLoan > 0;
    var psa = r.band === 'basic' || r.band === 'none' ? R.savingsAllowance.basic
      : r.band === 'additional' ? R.savingsAllowance.additional : R.savingsAllowance.higher;
    var divRate = r.band === 'additional' ? R.dividendRates.additional
      : (r.band === 'higher' || r.band === 'taper') ? R.dividendRates.higher : R.dividendRates.basic;

    function sacrificeToReach(target, title, tail) {
      var amount = ani - target;
      if (amount <= 0 || amount >= r.niPay) return;
      var alt = withExtraSacrifice(inp, amount);
      var cost = r.net - alt.net;
      S.push({
        title: title.replace('{amount}', gbp(amount)),
        body: 'Paying ' + gbp(amount) + ' more a year into your pension ' + viaSac + ' lowers your take-home by only ' + gbp(cost) +
          ' (' + pence(cost / amount) + ' per £1). ' + tail
      });
    }

    // 0. Employer contribution tiers
    var pctNow = Number(state.pensionPct);
    var topTier = PENSION_SCHEME.tiers[PENSION_SCHEME.tiers.length - 1];
    if (pctNow < topTier[0] && r.pensionBase > 0) {
      var top = T.calculate(Object.assign({}, inp, { pensionPct: topTier[0] }));
      var extraYou = top.pension - r.pension;
      var extraEmp = top.pensionBase * (topTier[1] - employerPct(pctNow)) / 100;
      S.push({
        title: 'Raise your pension from ' + pctNow + '% to ' + topTier[0] + '% to get the full ' + topTier[1] + '% from your employer',
        body: 'It costs you ' + gbp2((r.net - top.net) / 12) + ' a month of take-home. Your ' + PENSION_SCHEME.name + ' gets ' +
          gbp(extraYou + extraEmp) + ' more a year: ' + gbp(extraYou) + ' from you and ' + gbp(extraEmp) + ' extra from your employer.'
      });
    }

    // 1. The headline move for each band
    if (r.band === 'taper') {
      sacrificeToReach(R.taperStart, 'Escape the 60% zone: put {amount} more into your pension',
        'That brings your income to £100,000, restores your full £12,570 Personal Allowance and keeps you eligible for Tax-Free Childcare. Gift Aid donations count towards this too.');
    } else if (r.band === 'additional') {
      if (ani - R.taperStart <= R.pensionAnnualAllowance - r.pension) {
        sacrificeToReach(R.taperStart, 'Getting back to £100,000 would take {amount} of pension',
          'It is a big number, but it wins back your whole Personal Allowance. Check it fits inside your £60,000 pension annual allowance, which includes employer contributions.');
      }
      sacrificeToReach(R.additionalThreshold, 'Put {amount} into pension to stop paying 45% tax', 'Everything above £125,140 is taxed at 45% plus 2% NI.');
    } else if (r.band === 'higher') {
      var over = r.taxable - r.basicLimit;
      if (over > 0 && over <= 20000) {
        var alt = withExtraSacrifice(inp, over);
        var cost = r.net - alt.net;
        S.push({
          title: gbp(over) + ' of your pay is taxed at 40%',
          body: 'Paying that ' + gbp(over) + ' into your pension ' + viaSac + ' instead would lower your take-home by only ' + gbp(cost) +
            ' a year (' + pence(cost / over) + ' per £1). You would be a basic-rate taxpayer again, and your tax-free savings interest goes back up to £1,000.'
        });
      }
    }

    // 2. Child Benefit charge zone
    if (ani > R.childBenefitChargeStart && ani <= R.childBenefitChargeEnd) {
      S.push({
        title: 'If you get Child Benefit: you are in the charge zone',
        body: 'You repay 1% of it for every £200 of income over £60,000. Lowering your income by ' + gbp(ani - R.childBenefitChargeStart) +
          ' through pension or salary sacrifice removes the charge completely.'
      });
    }

    // 3. Small, easy pension step
    if (r.band !== 'none' && r.niPay > 14000) {
      var small = withExtraSacrifice(inp, 1200);
      var smallCost = (r.net - small.net) / 12;
      S.push({
        title: 'An extra £100 a month into your pension costs you ' + gbp2(smallCost),
        body: 'Paid ' + viaSac + '. The other ' + gbp2(100 - smallCost) + ' is ' + listOf(['tax', 'NI', hasLoan && 'loan repayments']) +
          ' you would otherwise have paid.' + (pctNow >= topTier[0] ? ' You already get the maximum employer contribution, so this part is your money only.' : '')
      });
    }

    // 4. Pension method
    if (r.pension > 0 && state.pensionMethod !== 'sacrifice') {
      var asSac = T.calculate(Object.assign({}, inp, { pensionMethod: 'sacrifice' }));
      var gain = asSac.net - r.net;
      if (gain > 1) {
        S.push({
          title: 'Ask if your pension can be paid by salary sacrifice',
          body: 'Same pension contribution, ' + gbp(gain) + ' a year more take-home, because you stop paying NI' +
            (hasLoan ? ' and loan repayments' : '') + ' on that money.'
        });
      }
    }
    if (r.pensionRas > 0 && r.band !== 'basic' && r.band !== 'none') {
      S.push({
        title: 'Claim your extra pension tax relief',
        body: 'Relief at source only adds 20% automatically. As a ' + (r.band === 'additional' ? '45%' : '40%') +
          ' taxpayer you must claim the rest from HMRC, through Self Assessment or by contacting them. This calculator assumes you do.'
      });
    }

    // 5. Savings and investments
    S.push({
      title: 'Use your ISA allowance for savings and investments',
      body: (psa > 0 ? 'Outside an ISA, only your first ' + gbp(psa) + ' of savings interest a year is tax-free at your rate'
        : 'At your rate you get no tax-free savings interest outside an ISA') +
        ', and dividends above £500 are taxed at ' + (divRate * 100).toFixed(2) + '%. Inside an ISA (up to £20,000 a year) it is all tax-free.'
    });

    // 6. Marriage Allowance
    if (state.marriage === 'none' && r.band === 'basic') {
      S.push({
        title: 'Married or in a civil partnership? Check Marriage Allowance',
        body: 'If your partner earns under £12,570, they can transfer £1,260 of their allowance to you. It cuts your tax by up to £252 a year and your code would end in M.'
      });
    }
    if (state.marriage === 'none' && r.band === 'none') {
      S.push({
        title: 'Married or in a civil partnership? Check Marriage Allowance',
        body: 'You are not using all your Personal Allowance. You can transfer £1,260 of it to a partner who pays basic-rate tax, saving them up to £252 a year.'
      });
    }

    // 7. Watch-outs ahead
    if (ani > 50270 && ani <= R.childBenefitChargeStart) {
      S.push({
        title: 'Keep an eye on £60,000 if you get Child Benefit',
        body: 'You are ' + gbp(R.childBenefitChargeStart - ani) + ' below the point where the High Income Child Benefit Charge starts.'
      });
    }
    if (ani > 90000 && ani <= R.taperStart) {
      S.push({
        title: 'Plan for £100,000 before a pay rise or bonus takes you over',
        body: 'You are ' + gbp(R.taperStart - ani) + ' below it. Above £100,000 each extra £1 is effectively taxed at 60% and Tax-Free Childcare stops. Extra pension contributions keep you under.'
      });
    }

    // 8. Student loan
    if (hasLoan) {
      S.push({
        title: 'Salary sacrifice also lowers your student loan repayments',
        body: 'Repayments are worked out on pay after salary sacrifice. That is a real saving only if you do not expect to clear the loan before it is written off.'
      });
    }

    // 9. Tax code check
    if (!String(state.payslipCode || '').trim()) {
      S.push({
        title: 'Check the tax code on your payslip',
        body: 'Type it into section 3. A wrong code means you pay too much now or owe HMRC later.'
      });
    }
    return S;
  }

  function renderStrategies(r, inp) {
    var S = buildStrategies(r, inp);
    var li = function (s) { return '<li><b>' + esc(s.title) + '</b><span>' + esc(s.body) + '</span></li>'; };
    var html = '<ol class="plan">' + S.slice(0, 5).map(li).join('') + '</ol>';
    if (S.length > 5) {
      html += '<details><summary>' + (S.length - 5) + ' more</summary><ol class="plan" style="counter-reset: plan 5">' +
        S.slice(5).map(li).join('') + '</ol></details>';
    }
    html += '<details><summary>Before you sacrifice more salary</summary><ul class="plain">' +
      '<li>Pension money is locked away until minimum pension age (55, rising to 57 from April 2028).</li>' +
      '<li>A lower contractual salary can reduce mortgage borrowing, life cover and other pay-linked benefits. Ask if your employer keeps a "reference salary".</li>' +
      '<li>Sacrifice cannot take your pay below the National Minimum Wage.</li>' +
      '<li>The pension annual allowance is £60,000 a year, including what your employer pays in.</li>' +
      '</ul></details>';
    $('strategies').innerHTML = html;
  }

  function renderPension(normal, inpNormal) {
    var current = Number(state.pensionPct);
    var options = PENSION_SCHEME.tiers.map(function (t) { return t[0]; });
    if (options.indexOf(current) === -1) options.push(current);
    options.sort(function (a, b) { return a - b; });

    var html = '<div class="scroll"><table><thead><tr><th>You pay</th><th>Employer pays</th><th>Into pension a year</th><th>Take-home a month</th><th>Change</th></tr></thead><tbody>';
    var currentTotal = 0;
    var nowMonth = T.payslipMonth(inpNormal).net;
    options.forEach(function (p) {
      var x = T.calculate(Object.assign({}, inpNormal, { pensionPct: p }));
      var emp = employerPct(p);
      var xm = T.payslipMonth(Object.assign({}, inpNormal, { pensionPct: p })).net;
      var total = x.pension + x.pensionBase * emp / 100;
      var isNow = p === current;
      if (isNow) currentTotal = total;
      html += '<tr class="' + (isNow ? 'here' : '') + '"><td>' + p + '%' + (isNow ? '<span class="pill">You</span>' : '') + '</td><td>' + emp + '%</td><td>' +
        gbp(total) + '</td><td>' + gbp2(xm) + '</td><td>' + (isNow ? 'now' : signed(xm - nowMonth, gbp2)) + '</td></tr>';
    });
    html += '</tbody></table></div>';

    var top = PENSION_SCHEME.tiers[PENSION_SCHEME.tiers.length - 1];
    if (current < PENSION_SCHEME.tiers[0][0]) {
      html += '<p class="note warn">The ' + PENSION_SCHEME.name + ' table starts at ' + PENSION_SCHEME.tiers[0][0] + '%, so no employer contribution is shown below that.</p>';
    } else if (current >= top[0]) {
      html += '<p class="note">You get the maximum ' + top[1] + '% employer contribution. Anything you pay above ' + top[0] + '% is your money only.</p>';
    } else {
      html += '<p class="note">Your employer pays more for each 1% you add, up to ' + top[1] + '% when you pay ' + top[0] + '%.</p>';
    }
    if (currentTotal > R.pensionAnnualAllowance) {
      html += '<p class="note warn">' + gbp(currentTotal) + ' a year is over the £60,000 pension annual allowance.</p>';
    }
    if (state.pensionMethod !== 'sacrifice') {
      html += '<p class="hint">Smart contributions are salary sacrifice. Set "Pension type" to Salary sacrifice to match your scheme.</p>';
    }
    $('pension').innerHTML = html;
  }

  // ---------- wiring ----------
  function update() {
    save();
    var inp = engineInput();
    var r = T.calculate(inp);
    var normal = r.bonus > 0 ? T.calculate(Object.assign({}, inp, { bonus: 0 })) : r;
    var code = T.taxCode(normal);

    $('pensionPctLabel').textContent = Number(state.pensionPct) + '% (' + gbp(r.pension) + ' a year)';
    var hints = {
      sacrifice: 'Taken before tax and NI, so it saves both.',
      netpay: 'Taken before tax but after NI, so it saves tax only.',
      ras: 'Paid from take-home pay. Your provider adds 20% tax relief; higher-rate relief is claimed from HMRC.'
    };
    $('pensionHint').textContent = hints[state.pensionMethod] +
      (state.pensionBasis === 'qualifying' ? ' Percentage applies to salary between £6,240 and £50,270.' : '') +
      ' Your employer adds ' + employerPct(Number(state.pensionPct)) + '% (' +
      gbp(r.pensionBase * employerPct(Number(state.pensionPct)) / 100) + ' a year).';
    renderPension(normal, Object.assign({}, inp, { bonus: 0 }));

    var month = T.payslipMonth(inp);
    renderHero(r, normal, month);
    renderBreakdown(r, normal, month);
    renderTaxCode(normal, code);
    renderBands(r, inp);
    renderPayRise(r, inp);
    renderBackPay(inp);
    renderRoadmap(r, inp, month);
    renderStrategies(r, inp);
  }

  function bind(id, key, kind) {
    var el = $(id);
    if (kind === 'check') el.checked = !!state[key];
    else if (state[key] !== null && state[key] !== 0 || key === 'pensionPct') el.value = state[key];
    el.addEventListener('input', function () {
      state[key] = kind === 'check' ? el.checked : kind === 'num' ? (el.value === '' ? (key === 'newGross' ? null : 0) : el.value) : el.value;
      update();
    });
  }

  $('taxYear').textContent = R.taxYear + ' (' + R.taxYearDates + ')';
  bind('gross', 'gross', 'num');
  bind('bonus', 'bonus', 'num');
  bind('pensionPct', 'pensionPct', 'num');
  bind('pensionMethod', 'pensionMethod');
  bind('pensionBasis', 'pensionBasis');
  bind('loanPlan', 'loanPlan');
  bind('postgrad', 'postgrad', 'check');
  bind('benefits', 'benefits', 'num');
  bind('marriage', 'marriage');
  bind('payslipCode', 'payslipCode');
  bind('newGross', 'newGross', 'num');
  bind('backPayRise', 'backPayRise', 'num');
  bind('backPayMonths', 'backPayMonths', 'num');
  bind('backPayPension', 'backPayPension', 'check');
  bind('loanBalance', 'loanBalance', 'num');
  bind('loanBalanceDate', 'loanBalanceDate');
  bind('loanRate', 'loanRate', 'num');
  bind('loanWriteOffYear', 'loanWriteOffYear', 'num');

  $('addSac').addEventListener('click', function () {
    state.sacrifices.push({ label: '', amount: '', per: 'month', type: 'ni' });
    renderSacRows();
    update();
    var rows = $('sacRows').querySelectorAll('.sac-row');
    rows[rows.length - 1].querySelector('input').focus();
  });

  renderSacRows();
  update();
})();
