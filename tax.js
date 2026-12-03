/*
 * UK take-home pay engine: England, tax year 2026/27 (6 April 2026 to 5 April 2027).
 *
 * Figures checked against GOV.UK on 11 November 2026:
 *   https://www.gov.uk/guidance/rates-and-thresholds-for-employers-2026-to-2027
 *   https://www.gov.uk/income-tax-rates/income-over-100000
 *   https://www.gov.uk/tax-codes/what-your-tax-code-means
 *
 * To move to a new tax year, change the numbers in RATES. Nothing else needs editing.
 * Works in a browser (window.UKTax) and in Node (require('./tax.js')).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.UKTax = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var RATES = {
    taxYear: '2026/27',
    taxYearDates: '6 April 2026 to 5 April 2027',

    // Income tax (England and Northern Ireland)
    personalAllowance: 12570,
    taperStart: 100000,          // allowance falls £1 for every £2 above this
    basicBand: 37700,            // taxable income charged at the basic rate
    additionalThreshold: 125140, // taxable income above this is charged at the additional rate
    basicRate: 0.20,
    higherRate: 0.40,
    additionalRate: 0.45,
    marriageAllowance: 1260,

    // Employee Class 1 National Insurance, category A
    niPrimaryThreshold: 12570,
    niUpperEarningsLimit: 50270,
    niMainRate: 0.08,
    niUpperRate: 0.02,

    // Auto-enrolment qualifying earnings band (as listed by thesalarycalculator.co.uk for April 2026)
    qualifyingEarningsLower: 6240,
    qualifyingEarningsUpper: 50270,

    // Student loans
    loanThresholds: { plan1: 26900, plan2: 29385, plan4: 33795, plan5: 25000 },
    loanRate: 0.09,
    postgradThreshold: 21000,
    postgradRate: 0.06,

    // Thresholds used by the "what this means for you" notes
    childBenefitChargeStart: 60000,
    childBenefitChargeEnd: 80000,
    taxFreeChildcareLimit: 100000,
    savingsAllowance: { basic: 1000, higher: 500, additional: 0 },
    dividendRates: { basic: 0.1075, higher: 0.3575, additional: 0.3935 },
    dividendAllowance: 500,
    isaAllowance: 20000,
    pensionAnnualAllowance: 60000
  };

  function num(v) {
    var n = Number(v);
    return isFinite(n) ? n : 0;
  }

  /*
   * input = {
   *   gross:          annual gross salary
   *   bonus:          bonus paid this tax year (taxed and NI'd, no pension taken)
   *   pensionPct:     pension contribution as a %
   *   pensionBasis:   'salary' (default) | 'qualifying' (auto-enrolment qualifying earnings)
   *   pensionMethod:  'sacrifice' | 'netpay' | 'ras'
   *   sacrifices:     [{ label, annual, type: 'both' | 'ni' | 'net' }]
   *                     net  = no saving; taken from take-home pay after tax
   *                     both = saves income tax and NI
   *                     ni   = saves NI only; the benefit is still taxed through the tax code
   *   benefits:       other taxable benefits in kind per year (not paid for by sacrifice)
   *   marriage:       'none' | 'received' | 'transferred'
   *   loanPlan:       'none' | 'plan1' | 'plan2' | 'plan4' | 'plan5'
   *   postgrad:       true if repaying a postgraduate loan
   * }
   */
  function calculate(input) {
    var R = RATES;
    var salary = Math.max(0, num(input.gross));
    var bonus = Math.max(0, num(input.bonus));
    var gross = salary + bonus;

    // Pension is a % of salary (not bonus), or of auto-enrolment qualifying earnings
    var pensionBase = salary;
    if (input.pensionBasis === 'qualifying') {
      pensionBase = Math.max(0, Math.min(salary, R.qualifyingEarningsUpper) - R.qualifyingEarningsLower);
    }
    var pension = pensionBase * Math.max(0, num(input.pensionPct)) / 100;
    var method = input.pensionMethod || 'sacrifice';

    var pensionSacrifice = method === 'sacrifice' ? pension : 0;
    var pensionNetPay = method === 'netpay' ? pension : 0;
    var pensionRas = method === 'ras' ? pension : 0; // gross contribution, including basic-rate relief

    var items = (input.sacrifices || []).map(function (s) {
      return { label: s.label || '', annual: Math.max(0, num(s.annual)), type: s.type === 'ni' ? 'ni' : s.type === 'net' ? 'net' : 'both' };
    }).filter(function (s) { return s.annual > 0; });

    var sacrificeBoth = 0, sacrificeNiOnly = 0, netDeductions = 0;
    items.forEach(function (s) {
      if (s.type === 'ni') sacrificeNiOnly += s.annual;
      else if (s.type === 'net') netDeductions += s.annual; // taken from take-home pay: no tax or NI saving
      else sacrificeBoth += s.annual;
    });

    var totalSacrifice = pensionSacrifice + sacrificeBoth + sacrificeNiOnly;

    // Pay that National Insurance and student loans are worked out on
    var niPay = Math.max(0, gross - totalSacrifice);
    // Cash pay that income tax is worked out on
    var taxablePay = Math.max(0, niPay - pensionNetPay);

    // Benefits in kind: taxed, but not subject to employee NI
    var bik = sacrificeNiOnly + Math.max(0, num(input.benefits));
    var totalIncome = taxablePay + bik;

    // Adjusted net income drives the £100,000 taper and the Child Benefit charge
    var adjustedNetIncome = Math.max(0, totalIncome - pensionRas);

    var personalAllowance = R.personalAllowance;
    if (adjustedNetIncome > R.taperStart) {
      personalAllowance = Math.max(0, R.personalAllowance - (adjustedNetIncome - R.taperStart) / 2);
    }
    var marriageAdj = input.marriage === 'received' ? R.marriageAllowance
      : input.marriage === 'transferred' ? -R.marriageAllowance : 0;
    var allowance = personalAllowance + marriageAdj;

    var taxable = Math.max(0, totalIncome - allowance);
    var basicLimit = R.basicBand + pensionRas;            // relief at source stretches the bands
    var additionalLimit = R.additionalThreshold + pensionRas;

    var basicAmount = Math.min(taxable, basicLimit);
    var higherAmount = Math.max(0, Math.min(taxable, additionalLimit) - basicLimit);
    var additionalAmount = Math.max(0, taxable - additionalLimit);
    var incomeTax = basicAmount * R.basicRate + higherAmount * R.higherRate + additionalAmount * R.additionalRate;

    // Employee NI is worked out on each pay period alone, not on the year.
    // So: NI on 12 normal months, plus the extra NI in the one month the bonus is paid.
    function niOn(pay, pt, uel) {
      if (pay <= pt) return 0;
      return (Math.min(pay, uel) - pt) * R.niMainRate + Math.max(0, pay - uel) * R.niUpperRate;
    }
    var normalNiPay = Math.max(0, salary - totalSacrifice);
    var bonusNiPay = niPay - normalNiPay;
    var ptMonth = R.niPrimaryThreshold / 12, uelMonth = R.niUpperEarningsLimit / 12;
    var ni = niOn(normalNiPay, R.niPrimaryThreshold, R.niUpperEarningsLimit);
    if (bonusNiPay > 0) {
      ni += niOn(normalNiPay / 12 + bonusNiPay, ptMonth, uelMonth) - niOn(normalNiPay / 12, ptMonth, uelMonth);
    }

    var loanThreshold = R.loanThresholds[input.loanPlan];
    // Loan repayments are also taken per pay period: 12 normal months, plus the extra in the bonus month
    function repayOn(threshold, rate) {
      var normal = Math.max(0, normalNiPay - threshold) * rate;
      if (bonusNiPay > 0) {
        var month = normalNiPay / 12, t = threshold / 12;
        normal += (Math.max(0, month + bonusNiPay - t) - Math.max(0, month - t)) * rate;
      }
      return normal;
    }
    var studentLoan = loanThreshold ? repayOn(loanThreshold, R.loanRate) : 0;
    var postgradLoan = input.postgrad ? repayOn(R.postgradThreshold, R.postgradRate) : 0;

    // Relief at source: you pay 80% from take-home pay, the provider claims the other 20%
    var pensionRasNet = pensionRas * (1 - R.basicRate);

    var net = taxablePay - incomeTax - ni - studentLoan - postgradLoan - pensionRasNet - netDeductions;

    var band = 'none';
    if (taxable > 0) {
      if (adjustedNetIncome > R.additionalThreshold) band = 'additional';
      else if (adjustedNetIncome > R.taperStart) band = 'taper';
      else if (taxable > basicLimit) band = 'higher';
      else band = 'basic';
    }

    return {
      salary: salary,
      bonus: bonus,
      gross: gross,
      pensionBase: pensionBase,
      pension: pension,
      pensionMethod: method,
      pensionSacrifice: pensionSacrifice,
      pensionNetPay: pensionNetPay,
      pensionRas: pensionRas,
      pensionRasNet: pensionRasNet,
      items: items,
      sacrificeBoth: sacrificeBoth,
      netDeductions: netDeductions,
      sacrificeNiOnly: sacrificeNiOnly,
      totalSacrifice: totalSacrifice,
      niPay: niPay,
      taxablePay: taxablePay,
      bik: bik,
      totalIncome: totalIncome,
      adjustedNetIncome: adjustedNetIncome,
      personalAllowance: personalAllowance,
      marriageAdj: marriageAdj,
      allowance: allowance,
      taxable: taxable,
      basicLimit: basicLimit,
      basicAmount: basicAmount,
      higherAmount: higherAmount,
      additionalAmount: additionalAmount,
      incomeTax: incomeTax,
      ni: ni,
      studentLoan: studentLoan,
      postgradLoan: postgradLoan,
      deductions: incomeTax + ni + studentLoan + postgradLoan,
      net: net,
      band: band
    };
  }

  /*
   * Expected PAYE tax code for one job, from a calculate() result.
   * HMRC starts with the Personal Allowance, takes off benefits and other
   * deductions, then replaces the final digit with a letter.
   */
  function taxCode(result) {
    var R = RATES;
    var freePay = result.allowance - result.bik; // tax-free pay through payroll
    var tapered = result.adjustedNetIncome > R.taperStart;
    var steps = [];

    steps.push({ label: 'Personal Allowance', amount: R.personalAllowance });
    if (tapered) {
      steps.push({
        label: 'Reduced because income is over £100,000',
        amount: -(R.personalAllowance - result.personalAllowance)
      });
    }
    if (result.marriageAdj > 0) steps.push({ label: 'Marriage Allowance received', amount: result.marriageAdj });
    if (result.marriageAdj < 0) steps.push({ label: 'Marriage Allowance transferred', amount: result.marriageAdj });
    if (result.bik > 0) steps.push({ label: 'Taxable benefits', amount: -result.bik });

    var code, kind, meaning;
    if (freePay >= 10) {
      var suffix = 'L';
      meaning = 'You get the standard tax-free Personal Allowance.';
      if (result.marriageAdj > 0) {
        suffix = 'M';
        meaning = 'You have received 10% of your partner\'s Personal Allowance.';
      } else if (result.marriageAdj < 0) {
        suffix = 'N';
        meaning = 'You have transferred 10% of your Personal Allowance to your partner.';
      } else if (tapered) {
        suffix = 'T';
        meaning = 'Your code includes other calculations, here the reduction for income over £100,000.';
      } else if (result.bik > 0) {
        meaning = 'Standard allowance, reduced by your taxable benefits.';
      }
      code = Math.floor(freePay / 10) + suffix;
      kind = 'standard';
    } else if (freePay > -20) {
      code = '0T';
      kind = 'zero';
      meaning = 'Your Personal Allowance has been used up, so all your pay is taxed.';
    } else {
      // K code: deductions are bigger than allowances. Payroll adds (number x 10) + 9 to taxable pay.
      code = 'K' + Math.max(1, Math.floor(-freePay / 10) - 1);
      kind = 'k';
      meaning = 'Your taxable benefits are bigger than your allowance, so the difference is added to your taxable pay.';
    }

    return {
      code: code,
      kind: kind,
      meaning: meaning,
      freePay: freePay,
      freePayMonthly: freePay / 12,
      steps: steps
    };
  }

  /*
   * Compare a code read off a payslip with the expected one.
   * Returns null when there is nothing to compare.
   */
  function compareCode(payslipCode, expected) {
    var raw = String(payslipCode || '').toUpperCase().replace(/\s+/g, '');
    if (!raw) return null;
    var notes = [];
    var code = raw;

    var emergency = /(W1|M1|X|NONCUM)$/.exec(code);
    if (emergency) {
      code = code.slice(0, -emergency[1].length);
      notes.push('The ' + emergency[1] + ' ending means an emergency (non-cumulative) code: tax is worked out on each pay day alone, not on your year so far.');
    }
    if (/^[SC]/.test(code) && code.length > 1) {
      notes.push((code[0] === 'S' ? 'S means Scottish' : 'C means Welsh') + ' income tax rates. This calculator uses England rates.');
      code = code.slice(1);
    }

    var fixed = {
      BR: 'All pay from this job is taxed at 20% with no allowance. Usual for a second job.',
      D0: 'All pay from this job is taxed at 40%. Usual for a second job.',
      D1: 'All pay from this job is taxed at 45%. Usual for a second job.',
      NT: 'No tax is taken from this income.',
      '0T': 'No Personal Allowance is being given. Common when a new employer has no P45 or Starter Checklist.'
    };
    if (fixed[code] && code !== expected.code) {
      notes.push(fixed[code]);
      return { match: false, normalised: code, difference: null, notes: notes };
    }

    var m = /^(K?)(\d+)([A-Z]?)$/.exec(code);
    if (!m) {
      notes.push('That does not look like a standard tax code. Check the spelling on your payslip.');
      return { match: false, normalised: code, difference: null, notes: notes };
    }
    var theirFreePay = m[1] === 'K' ? -(Number(m[2]) * 10 + 9) : Number(m[2]) * 10;
    var expectedFreePay = expected.kind === 'k'
      ? -(Number(expected.code.slice(1)) * 10 + 9)
      : Math.floor(Math.max(0, expected.freePay) / 10) * 10;

    return {
      match: code === expected.code,
      normalised: code,
      difference: theirFreePay - expectedFreePay, // positive = more tax-free pay than expected
      notes: notes
    };
  }

  /*
   * One normal monthly payslip, using payroll's own rounding rules rather than
   * the annual figure divided by 12. This is why a payslip differs by pennies:
   *   - Tax: the code number x 10 + 9 is the yearly tax-free pay (1257L = £12,579),
   *     and taxable pay is rounded down to a whole pound before tax is worked out.
   *   - NI: uses whole-pound monthly thresholds (£1,048 and £4,189).
   *   - Student loan: rounded down to a whole pound each pay day.
   * Bonus is left out, so this is a regular month.
   *
   * extra (optional) = { gross, pensionable }: a one-off amount paid in this month,
   * such as back pay. NI and student loan are worked out on this month alone.
   * Tax codes work on your year so far, so the one-off is taxed at the rate it would
   * get by the end of the year, not at a rate for one big month.
   */
  function payslipMonth(input, extra) {
    var R = RATES;
    var copy = {};
    Object.keys(input).forEach(function (k) { copy[k] = input[k]; });
    copy.bonus = 0;
    var r = calculate(copy);
    var code = taxCode(r);

    var lump = extra ? Math.max(0, num(extra.gross)) : 0;
    var lumpPension = extra && extra.pensionable ? lump * Math.max(0, num(input.pensionPct)) / 100 : 0;
    var lumpNi = lump - (r.pensionMethod === 'sacrifice' ? lumpPension : 0);
    var lumpTax = lumpNi - (r.pensionMethod === 'netpay' ? lumpPension : 0);
    var lumpRasNet = r.pensionMethod === 'ras' ? lumpPension * (1 - R.basicRate) : 0;
    var lumpIncomeTax = 0;
    if (lumpTax > 0) {
      copy.bonus = lumpTax;
      lumpIncomeTax = Math.floor((calculate(copy).incomeTax - r.incomeTax) * 100 + 1e-6) / 100;
      copy.bonus = 0;
    }

    var niPay = r.niPay / 12 + lumpNi;
    var payForTax = r.taxablePay / 12;

    var freePay = 0;
    if (code.kind === 'standard') freePay = (Math.floor(code.freePay / 10) * 10 + 9) / 12;
    else if (code.kind === 'k') freePay = -(Number(code.code.slice(1)) * 10 + 9) / 12;

    var taxable = Math.max(0, Math.floor(payForTax - freePay));
    var basicLimit = R.basicBand / 12;
    var additionalLimit = R.additionalThreshold / 12;
    var tax = Math.min(taxable, basicLimit) * R.basicRate
      + Math.max(0, Math.min(taxable, additionalLimit) - basicLimit) * R.higherRate
      + Math.max(0, taxable - additionalLimit) * R.additionalRate;
    tax = Math.floor(tax * 100 + 1e-6) / 100 + lumpIncomeTax;

    var pt = Math.ceil(R.niPrimaryThreshold / 12);     // £1,048
    var uel = Math.floor(R.niUpperEarningsLimit / 12); // £4,189
    var ni = 0;
    if (niPay > pt) {
      ni = (Math.min(niPay, uel) - pt) * R.niMainRate + Math.max(0, niPay - uel) * R.niUpperRate;
    }
    ni = Math.round(ni * 100 - 1e-6) / 100;

    function loan(threshold, rate) {
      var monthly = Math.floor(threshold / 12 * 100) / 100;
      return Math.max(0, Math.floor((niPay - monthly) * rate + 1e-6));
    }
    var loanThreshold = R.loanThresholds[input.loanPlan];
    var studentLoan = loanThreshold ? loan(loanThreshold, R.loanRate) : 0;
    var postgradLoan = input.postgrad ? loan(R.postgradThreshold, R.postgradRate) : 0;
    var pensionRasNet = r.pensionRasNet / 12 + lumpRasNet;
    var pensionSacrifice = r.pensionSacrifice / 12 + (r.pensionMethod === 'sacrifice' ? lumpPension : 0);
    var pensionNetPay = r.pensionNetPay / 12 + (r.pensionMethod === 'netpay' ? lumpPension : 0);

    return {
      gross: r.salary / 12 + lump,
      lump: lump,
      lumpPension: lumpPension,
      pension: r.pension / 12 + lumpPension,
      pensionSacrifice: pensionSacrifice,
      pensionNetPay: pensionNetPay,
      niPay: niPay,
      netDeductions: r.netDeductions / 12,
      code: code.code,
      freePay: freePay,
      taxable: taxable,
      incomeTax: tax,
      ni: ni,
      studentLoan: studentLoan,
      postgradLoan: postgradLoan,
      pensionRasNet: pensionRasNet,
      net: payForTax + lumpTax - tax - ni - studentLoan - postgradLoan - pensionRasNet - r.netDeductions / 12
    };
  }

  /*
   * Student loan projection: the balance month by month until it is cleared or written off.
   * opts = { balance, ratePct (yearly interest %), months (pay days left until write-off) }
   * Assumes salary, interest rate and repayment threshold all stay as they are today.
   */
  function loanProjection(input, opts) {
    var monthly = payslipMonth(input).studentLoan;
    var start = Math.max(0, num(opts.balance));
    var months = Math.max(0, Math.round(num(opts.months)));
    var mr = Math.pow(1 + Math.max(0, num(opts.ratePct)) / 100, 1 / 12) - 1;
    var balance = start, paid = 0, clearedAfter = null;
    for (var i = 1; i <= months && balance > 0; i++) {
      balance *= 1 + mr;
      var p = Math.min(monthly, balance);
      balance -= p;
      paid += p;
      if (balance <= 0.005) { balance = 0; clearedAfter = i; }
    }
    return {
      monthly: monthly,               // repayment each month
      interestMonthly: start * mr,    // interest added in the first month
      months: months,
      paid: paid,                     // total repaid before clearing or write-off
      clearedAfter: clearedAfter,     // months until cleared, or null if written off first
      writtenOff: balance             // balance left at write-off
    };
  }

  return {
    RATES: RATES, calculate: calculate, taxCode: taxCode, compareCode: compareCode,
    payslipMonth: payslipMonth, loanProjection: loanProjection
  };
});
