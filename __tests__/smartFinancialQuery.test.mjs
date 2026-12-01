import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isRealExpense,
  collectAllTransactions,
  parseDateRangeFromQuestion,
  answerFinancialQuestion,
} from '../src/utils/smartFinancialQuery.js';

const NOW = new Date(2026, 10, 27, 14, 0, 0); // 2026-11-27

const MOCK_TXS = [
  { id: 't1', type: 'expense', amount: 150, categoryId: 'food', note: 'غداء', date: '2026-11-27', paymentMethod: 'csh' },
  { id: 't2', type: 'expense', amount: 250, categoryId: 'trns', note: 'بنزين', date: '2026-11-27', paymentMethod: 'cc_ar' },
  { id: 't3', type: 'switch', amount: 1000, categoryId: 'switch', note: 'سحب كاش', date: '2026-11-27', paymentMethod: 'dc', toAccount: 'csh' },
  { id: 't4', type: 'income', amount: 5000, categoryId: 'incomings', note: 'راتب', date: '2026-11-27', paymentMethod: 'dc' },
  { id: 't5', type: 'cc_pyd', amount: 500, categoryId: 'cc_pyd', note: 'سداد كارت', date: '2026-11-27', paymentMethod: 'dc', targetCard: 'cc_ar' },
  { id: 't6', type: 'expense', amount: 300, categoryId: 'food', note: 'سوبر ماركت', date: '2026-11-26', paymentMethod: 'csh' },
  { id: 't7', type: 'expense', amount: 400, categoryId: 'bills', note: 'إنترنت', date: '2026-11-25', paymentMethod: 'dc' },
  { id: 't8', type: 'expense', amount: 600, categoryId: 'mdsn', note: 'صيدلية', date: '2026-11-22', paymentMethod: 'csh' },
];

const MOCK_ARCHIVES = [
  {
    id: 'arch_1',
    cycleStartDate: '2026-10-22',
    cycleEndDate: '2026-11-21',
    realTotalSpent: 1200,
    transactions: [
      { id: 'a1', type: 'expense', amount: 700, categoryId: 'food', note: 'أكل أكتوبر', date: '2026-11-10', paymentMethod: 'csh' },
      { id: 'a2', type: 'expense', amount: 500, categoryId: 'trns', note: 'بنزين أكتوبر', date: '2026-10-25', paymentMethod: 'dc' },
      // Duplicate id t8 to verify deduplication never double-counts
      { id: 't8', type: 'expense', amount: 600, categoryId: 'mdsn', note: 'صيدلية', date: '2026-11-22', paymentMethod: 'csh' },
    ],
  },
];

const MOCK_BALANCES = {
  cycleStartDate: '2026-11-22',
  cycleEndDate: '2026-12-22',
  daysElapsed: 5,
  daysLeft: 25,
  totalStartedWith: 10000,
  totalOutflow: 1700,
  realTotalSpent: 1700, // 150 + 250 + 300 + 400 + 600
  availCsh: 3000,
  availDc: 5000,
  customDebitTotalAvail: 1000,
  totalCcDebt: 1500,
  netAvailableAfterCards: 7500,
};

const baseCtx = {
  transactions: MOCK_TXS,
  archivedMonths: MOCK_ARCHIVES,
  balances: MOCK_BALANCES,
  currency: { symbol: 'ج.م' },
  language: 'ar',
  now: NOW,
};

test('1. Strict expense filter excludes income, switch transfers, and cc_pyd', () => {
  const real = MOCK_TXS.filter(isRealExpense);
  assert.equal(real.length, 5);
  assert.equal(real.reduce((s, t) => s + t.amount, 0), 1700);
});

test('2. Deduplication across current + archived transactions prevents double-counting', () => {
  const all = collectAllTransactions(MOCK_TXS, MOCK_ARCHIVES);
  const t8Matches = all.filter((t) => t.id === 't8');
  assert.equal(t8Matches.length, 1);
});

test('3. Today expenses ("أنا صرفت كام النهارده؟") equals 400 across 2 transactions', () => {
  const res = answerFinancialQuestion('أنا صرفت كام النهارده؟', baseCtx);
  assert.equal(res.ok, true);
  assert.equal(res.intent, 'total_expenses');
  assert.equal(res.summaryData.total, 400);
  assert.equal(res.summaryData.count, 2);
});

test('4. Yesterday expenses ("صرفت كام امبارح؟") equals 300 across 1 transaction', () => {
  const res = answerFinancialQuestion('صرفت كام امبارح؟', baseCtx);
  assert.equal(res.ok, true);
  assert.equal(res.summaryData.total, 300);
  assert.equal(res.summaryData.count, 1);
});

test('5. Last 3 days ("آخر 3 أيام صرفت كام؟") equals 1100 (Nov 25, 26, 27)', () => {
  const res = answerFinancialQuestion('آخر 3 أيام صرفت كام؟', baseCtx);
  assert.equal(res.ok, true);
  assert.equal(res.summaryData.total, 1100);
  assert.equal(res.summaryData.count, 4);
});

test('6. Current fiscal month ("صرفت كام من أول الشهر؟") matches balances.realTotalSpent (1700)', () => {
  const res = answerFinancialQuestion('صرفت كام من أول الشهر؟', baseCtx);
  assert.equal(res.ok, true);
  assert.equal(res.summaryData.total, 1700);
});

test('7. Last archived month ("إجمالي مصاريف الشهر اللي فات كام؟") reads real archive', () => {
  const res = answerFinancialQuestion('إجمالي مصاريف الشهر اللي فات كام؟', baseCtx);
  assert.equal(res.ok, true);
  assert.equal(res.dateRange.key, 'last_month');
  assert.equal(res.summaryData.total, 1800); // 700 + 500 + 600 inside archive
});

test('8. Missing archive never fabricates data', () => {
  const res = answerFinancialQuestion('إجمالي مصاريف الشهر اللي فات كام؟', {
    ...baseCtx,
    archivedMonths: [],
  });
  assert.equal(res.ok, true);
  assert.equal(res.summaryData.missingArchive, true);
  assert.match(res.answerAr, /لا يوجد شهر مالي سابق/);
});

test('9. Year-to-date ("صرفت كام من أول السنة؟") sums unique current + archived expenses (2900)', () => {
  const res = answerFinancialQuestion('صرفت كام من أول السنة؟', baseCtx);
  assert.equal(res.ok, true);
  assert.equal(res.summaryData.total, 2900); // 1700 current + 700 + 500 unique archived
});

test('10. Today vs Yesterday ("أنا صرفت النهارده أكتر من امبارح؟") detects +100 difference', () => {
  const res = answerFinancialQuestion('أنا صرفت النهارده أكتر من امبارح؟', baseCtx);
  assert.equal(res.ok, true);
  assert.equal(res.intent, 'today_vs_yesterday');
  assert.equal(res.summaryData.diff, 100);
  assert.match(res.answerAr, /نعم/);
});

test('11. Remaining balances ("فاضل معايا كام؟") reports gross liquid (9000), debt (1500), net (7500)', () => {
  const res = answerFinancialQuestion('فاضل معايا كام؟', baseCtx);
  assert.equal(res.ok, true);
  assert.equal(res.intent, 'remaining_balance');
  assert.equal(res.summaryData.grossLiquid, 9000);
  assert.equal(res.summaryData.ccDebt, 1500);
  assert.equal(res.summaryData.netAfterCards, 7500);
});

test('12. Budget consumption % ("أنا استهلكت كام في المية من الميزانية؟") computes 17%', () => {
  const res = answerFinancialQuestion('أنا استهلكت كام في المية من الميزانية؟', baseCtx);
  assert.equal(res.ok, true);
  assert.equal(res.intent, 'budget_percent');
  assert.equal(res.summaryData.pct, 17);
});

test('13. Daily & Weekly averages compute accurately from elapsed fiscal days', () => {
  const daily = answerFinancialQuestion('متوسط مصاريفي اليومية كام؟', baseCtx);
  assert.equal(daily.intent, 'daily_average');
  assert.equal(daily.summaryData.avgDaily, 340); // 1700 / 5

  const weekly = answerFinancialQuestion('متوسط صرفي في الأسبوع كام؟', baseCtx);
  assert.equal(weekly.intent, 'weekly_average');
  assert.equal(weekly.summaryData.avgWeekly, 2380); // 340 * 7
});

test('14. Transaction count ("كام عملية صرف عملت النهارده؟") reports 2', () => {
  const res = answerFinancialQuestion('كام عملية صرف عملت النهارده؟', baseCtx);
  assert.equal(res.intent, 'transaction_count');
  assert.equal(res.summaryData.count, 2);
  assert.equal(res.summaryData.total, 400);
});

// ==========================================
// PHASE 2 TESTS: Categories, Payment Methods, Ambiguity & Historical Transactions
// ==========================================

const MOCK_CATEGORIES = [
  { id: 'food', name: 'Food & Groceries', nameAr: 'طعام وبقالة' },
  { id: 'trns', name: 'Transport', nameAr: 'مواصلات وبنزين' },
  { id: 'bills', name: 'Bills', nameAr: 'فواتير' },
  { id: 'mdsn', name: 'Medical & Pharmacy', nameAr: 'أدوية وصيدلية' },
  { id: 'custom_gym', name: 'Gym', nameAr: 'الجيم والرياضة', isCustom: true },
];

const MOCK_PAYMENT_METHODS = [
  { id: 'csh', name: 'Cash', nameAr: 'كاش', accountType: 'cash' },
  { id: 'dc', name: 'DC Bank', nameAr: 'الحساب البنكي (DC)', accountType: 'debit' },
  { id: 'cc_ar', name: 'Arab Bank CC', nameAr: 'البنك العربي', accountType: 'credit' },
  { id: 'cc_ca', name: 'Crédit Agricole CC', nameAr: 'كريدي أجريكول', accountType: 'credit' },
];

const phase2Ctx = {
  ...baseCtx,
  transactions: [
    ...MOCK_TXS,
    { id: 't9', type: 'expense', amount: 850, categoryId: 'custom_gym', note: 'اشتراك الجيم', date: '2026-11-24', paymentMethod: 'cc_ca' },
  ],
  allExpenseCategories: MOCK_CATEGORIES,
  allPaymentMethods: MOCK_PAYMENT_METHODS,
};

test('15. Phase 2 — Category query ("صرفت كام على الأكل الشهر ده؟") equals 450', () => {
  const res = answerFinancialQuestion('صرفت كام على الأكل الشهر ده؟', phase2Ctx);
  assert.equal(res.ok, true);
  assert.equal(res.categoryFilter.category.id, 'food');
  assert.equal(res.summaryData.total, 450); // 150 + 300
});

test('16. Phase 2 — User-created custom category ("صرفت كام على الجيم الشهر ده؟") equals 850', () => {
  const res = answerFinancialQuestion('صرفت كام على الجيم الشهر ده؟', phase2Ctx);
  assert.equal(res.ok, true);
  assert.equal(res.categoryFilter.category.id, 'custom_gym');
  assert.equal(res.summaryData.total, 850);
});

test('17. Phase 2 — Cash today ("صرفت كام كاش النهارده؟") equals 150', () => {
  const res = answerFinancialQuestion('صرفت كام كاش النهارده؟', phase2Ctx);
  assert.equal(res.ok, true);
  assert.equal(res.summaryData.total, 150);
  assert.equal(res.summaryData.count, 1);
});

test('18. Phase 2 — All Credit Cards ("صرفت كام بالكريدت كارد؟") equals 1100 (250 + 850)', () => {
  const res = answerFinancialQuestion('صرفت كام بالكريدت كارد؟', phase2Ctx);
  assert.equal(res.ok, true);
  assert.equal(res.summaryData.total, 1100);
  assert.equal(res.summaryData.count, 2);
});

test('19. Phase 2 — Ambiguous card ("إجمالي مشترياتي بفيزا البنك كام؟") asks clarification listing real cards', () => {
  const res = answerFinancialQuestion('إجمالي مشترياتي بفيزا البنك كام؟', phase2Ctx);
  assert.equal(res.ok, true);
  assert.equal(res.needsClarification, true);
  assert.equal(res.intent, 'clarify_account');
  assert.match(res.answerAr, /البنك العربي/);
  assert.match(res.answerAr, /كريدي أجريكول/);
});

test('20. Phase 2 — Top & Lowest spending category', () => {
  const top = answerFinancialQuestion('أكتر بند صرفت فيه الشهر ده إيه؟', phase2Ctx);
  assert.equal(top.intent, 'top_category');
  assert.equal(top.summaryData.categoryId, 'custom_gym');
  assert.equal(top.summaryData.total, 850);

  const low = answerFinancialQuestion('إيه أقل بند صرفت فيه الشهر ده؟', phase2Ctx);
  assert.equal(low.intent, 'lowest_category');
  assert.equal(low.summaryData.categoryId, 'trns');
  assert.equal(low.summaryData.total, 250);
});

test('21. Phase 2 — Most used card & breakdown by account', () => {
  const most = answerFinancialQuestion('استخدمت أنهي كارت أكتر الشهر ده؟', phase2Ctx);
  assert.equal(most.intent, 'most_used_card');
  assert.equal(most.summaryData.accountId, 'cc_ca');
  assert.equal(most.summaryData.total, 850);

  const breakdown = answerFinancialQuestion('إجمالي المصاريف من كل حساب كام؟', phase2Ctx);
  assert.equal(breakdown.intent, 'breakdown_by_account');
  assert.equal(breakdown.summaryData.accounts.length, 4);
});

test('22. Phase 2 — Last transaction & last time bought fuel & last CC transaction', () => {
  const lastFuel = answerFinancialQuestion('آخر مرة اشتريت بنزين كانت إمتى وبكام؟', phase2Ctx);
  assert.equal(lastFuel.intent, 'last_transaction');
  assert.equal(lastFuel.summaryData.transaction.id, 't2');
  assert.equal(lastFuel.summaryData.transaction.amount, 250);

  const lastCc = answerFinancialQuestion('آخر عملية بالكريدت كانت إمتى؟', phase2Ctx);
  assert.equal(lastCc.intent, 'last_transaction');
  assert.equal(lastCc.summaryData.transaction.id, 't2');
});

test('23. Phase 2 — Top 3 biggest expenses & threshold check (> 500) & list yesterday transactions', () => {
  const top3 = answerFinancialQuestion('وريني أكبر 3 عمليات صرف الشهر ده', phase2Ctx);
  assert.equal(top3.intent, 'top_expenses');
  assert.equal(top3.summaryData.items.length, 3);
  assert.equal(top3.summaryData.items[0].amount, 850);
  assert.equal(top3.summaryData.items[1].amount, 600);

  const over500 = answerFinancialQuestion('هل صرفت أكتر من 500 جنيه في عملية واحدة الشهر ده؟', phase2Ctx);
  assert.equal(over500.intent, 'threshold_check');
  assert.equal(over500.summaryData.count, 2); // 850 and 600

  const yestList = answerFinancialQuestion('إيه العمليات اللي صرفتها امبارح؟', phase2Ctx);
  assert.equal(yestList.intent, 'list_transactions');
  assert.equal(yestList.summaryData.count, 1);
  assert.equal(yestList.summaryData.total, 300);
});

// ==========================================
// PHASE 3 TESTS: Monthly Comparisons & Financial Analysis
// ==========================================

test('24. Phase 3 — Cash vs Credit Cards comparison ("قارن مصاريف الكاش بالكريدت")', () => {
  const res = answerFinancialQuestion('قارن مصاريف الكاش بالكريدت', phase2Ctx);
  assert.equal(res.ok, true);
  assert.equal(res.intent, 'compare_cash_vs_credit');
  assert.equal(res.summaryData.cashTotal, 1050); // 150 + 300 + 600
  assert.equal(res.summaryData.creditTotal, 1100); // 250 + 850
});

test('25. Phase 3 — Compare two categories ("قارن مصاريف الأكل والبنزين")', () => {
  const res = answerFinancialQuestion('قارن مصاريف الأكل والبنزين', phase2Ctx);
  assert.equal(res.ok, true);
  assert.equal(res.intent, 'compare_categories');
  assert.equal(res.summaryData.catA.total, 450);
  assert.equal(res.summaryData.catB.total, 250);
  assert.equal(res.summaryData.diff, 200);
});

test('26. Phase 3 — Month-over-Month equivalent date range comparison ("قارن الشهر ده بالشهر اللي فات")', () => {
  // Current cycle (daysElapsed=5): 2550 total; Prev archive (start 2026-10-22, +5 days -> cutoff 2026-10-27): a2 (500 on 2026-10-25)
  const res = answerFinancialQuestion('قارن الشهر ده بالشهر اللي فات', phase2Ctx);
  assert.equal(res.ok, true);
  assert.equal(res.intent, 'compare_months');
  assert.equal(res.summaryData.curTotal, 2550);
  assert.equal(res.summaryData.prevTotal, 500);
  assert.equal(res.summaryData.isSaving, false);
});

test('27. Phase 3 — Explicit first 15 days comparison ("قارن أول 15 يوم من الشهر الحالي بنفس الفترة الشهر اللي فات")', () => {
  const res = answerFinancialQuestion('قارن أول 15 يوم من الشهر الحالي بنفس الفترة الشهر اللي فات', phase2Ctx);
  assert.equal(res.ok, true);
  assert.equal(res.intent, 'compare_months');
  assert.equal(res.summaryData.displayDays, 15);
});

test('28. Phase 3 — Biggest category increase & decrease vs previous month', () => {
  const inc = answerFinancialQuestion('إيه أكتر بند زاد؟', phase2Ctx);
  assert.equal(inc.ok, true);
  assert.equal(inc.intent, 'category_biggest_increase');
  assert.equal(inc.summaryData.item.categoryId, 'custom_gym'); // +850

  const dec = answerFinancialQuestion('إيه أكتر بند قل؟', phase2Ctx);
  assert.equal(dec.ok, true);
  assert.equal(dec.intent, 'category_biggest_decrease');
  assert.equal(dec.summaryData.item.categoryId, 'trns'); // 250 vs 500 (-250)
});

test('29. Phase 3 — Budget adherence, Heavy category check & Full Month Analysis', () => {
  const adh = answerFinancialQuestion('أنا ملتزم بميزانيتي ولا لأ؟', {
    ...phase2Ctx,
    budgetStatus: [{ categoryId: 'food', category: { nameAr: 'طعام وبقالة' }, level: 'exceeded', spent: 450, limit: 300 }],
  });
  assert.equal(adh.intent, 'budget_adherence');
  assert.equal(adh.summaryData.exceededCount, 1);

  const heavy = answerFinancialQuestion('هل فيه بند بيستهلك فلوسي بشكل كبير؟', phase2Ctx);
  assert.equal(heavy.intent, 'heavy_category_check');
  assert.equal(heavy.summaryData.top.categoryId, 'custom_gym'); // 850/2550 = 33%

  const analysis = answerFinancialQuestion('اعمللي تحليل لمصاريف الشهر', phase2Ctx);
  assert.equal(analysis.intent, 'month_analysis');
  assert.equal(analysis.summaryData.totalSpent, 2550);
  assert.equal(analysis.summaryData.topCategoryId, 'custom_gym');
});

// ==========================================
// PHASE 4 TESTS: Natural Conversational Follow-Ups & Multi-Turn Context
// ==========================================

import {
  createConversationState,
  answerConversationalQuestion,
} from '../src/utils/smartFinancialQuery.js';

test('30. Phase 4 — Multi-turn category swap + "طب قارن الاتنين"', () => {
  let state = createConversationState();

  const r1 = answerConversationalQuestion('صرفت كام على البنزين الشهر ده؟', phase2Ctx, state);
  assert.equal(r1.summaryData.total, 250);
  state = r1.nextState;

  const r2 = answerConversationalQuestion('والأكل؟', phase2Ctx, state);
  assert.equal(r2.summaryData.total, 450);
  state = r2.nextState;

  const r3 = answerConversationalQuestion('طب قارن الاتنين', phase2Ctx, state);
  assert.equal(r3.intent, 'followup_compare_two');
  assert.equal(r3.summaryData.totalA, 250);
  assert.equal(r3.summaryData.totalB, 450);
  assert.equal(r3.summaryData.diff, -200);
});

test('31. Phase 4 — Elliptical date swap ("طب امبارح؟") + payment swap ("طب بالكاش بس؟")', () => {
  let state = createConversationState();

  const r1 = answerConversationalQuestion('صرفت كام على الأكل الشهر ده؟', phase2Ctx, state);
  assert.equal(r1.summaryData.total, 450);
  state = r1.nextState;

  const r2 = answerConversationalQuestion('طب امبارح؟', phase2Ctx, state);
  assert.equal(r2.summaryData.total, 300); // food on Nov 26
  state = r2.nextState;

  const r3 = answerConversationalQuestion('طب بالكاش بس؟', phase2Ctx, state);
  assert.equal(r3.summaryData.total, 300);
});

test('32. Phase 4 — "استبعد الكريدت" + "طب أكبر عملية فيهم كانت كام؟" + "وضحلي أكتر"', () => {
  let state = createConversationState();

  const r1 = answerConversationalQuestion('صرفت كام الشهر ده؟', phase2Ctx, state);
  assert.equal(r1.summaryData.total, 2550);
  state = r1.nextState;

  const r2 = answerConversationalQuestion('استبعد الكريدت', phase2Ctx, state);
  assert.equal(r2.intent, 'followup_exclude_payment');
  assert.equal(r2.summaryData.total, 1450); // 2550 - (250 + 850) = 1450
  state = r2.nextState;

  const r3 = answerConversationalQuestion('طب أكبر عملية فيهم كانت كام؟', phase2Ctx, state);
  assert.equal(r3.intent, 'followup_biggest');
  assert.equal(r3.summaryData.transaction.amount, 600);
  state = r3.nextState;

  const r4 = answerConversationalQuestion('وضحلي أكتر', phase2Ctx, state);
  assert.equal(r4.intent, 'followup_explain');
  assert.ok(r4.summaryData.items.length > 0);
});

test('33. Phase 4 — Pending ambiguity clarification resolved in next turn ("البنك العربي")', () => {
  let state = createConversationState();

  const r1 = answerConversationalQuestion('إجمالي مشترياتي بفيزا البنك كام؟', phase2Ctx, state);
  assert.equal(r1.needsClarification, true);
  state = r1.nextState;

  const r2 = answerConversationalQuestion('البنك العربي', phase2Ctx, state);
  assert.equal(r2.ok, true);
  assert.equal(r2.summaryData.total, 250);
});

// ==========================================
// PHASE 5 TESTS: Patterns, Savings & Explicitly Labeled Estimates
// ==========================================

test('34. Phase 5 — End-of-month projection is clearly labeled as an estimate', () => {
  const res = answerFinancialQuestion('لو فضلت أصرف بنفس المعدل هيتبقى معايا كام آخر الشهر؟', phase2Ctx);
  assert.equal(res.ok, true);
  assert.equal(res.intent, 'project_end_of_month');
  assert.equal(res.isEstimate, true);
  assert.match(res.answerAr, /تقدير تقريبي/);
});

test('35. Phase 5 — Can I save 2000 target & daily cap calculation', () => {
  const res = answerFinancialQuestion('هل أقدر أوفر 2000 جنيه الشهر ده؟', phase2Ctx);
  assert.equal(res.ok, true);
  assert.equal(res.intent, 'can_i_save_target');
  assert.equal(res.isEstimate, true);
  assert.equal(res.summaryData.canSave, true);
  assert.equal(res.summaryData.allowedSpend, 5500); // 7500 - 2000
  assert.equal(res.summaryData.dailyCap, 220); // 5500 / 25
});

test('36. Phase 5 — Where to cut to save 1000 ("لو عايز أوفر 1000 جنيه أبدأ أقلل إيه؟")', () => {
  const res = answerFinancialQuestion('لو عايز أوفر 1000 جنيه أبدأ أقلل إيه؟', phase2Ctx);
  assert.equal(res.ok, true);
  assert.equal(res.intent, 'savings_cut_advice');
  assert.equal(res.summaryData.topCategories[0].id, 'custom_gym');
});

test('37. Phase 5 — Peak weekday & Peak month period & Next month forecast (labeled estimate)', () => {
  const wd = answerFinancialQuestion('أنهي يوم في الأسبوع بصرف فيه أكتر؟', phase2Ctx);
  assert.equal(wd.intent, 'peak_weekday');
  assert.ok(wd.summaryData.total > 0);

  const mp = answerFinancialQuestion('إيه أكتر فترة في الشهر بصرف فيها؟', phase2Ctx);
  assert.equal(mp.intent, 'peak_month_period');
  assert.equal(mp.summaryData.period, 'late'); // Nov 22-27 are days 22..27

  const fc = answerFinancialQuestion('توقع مصاريف الشهر الجاي بناءً على الشهور السابقة', phase2Ctx);
  assert.equal(fc.intent, 'forecast_next_month');
  assert.equal(fc.isEstimate, true);
  assert.equal(fc.summaryData.forecast, 1200);
  assert.match(fc.answerAr, /تقدير تقريبي/);
});

test('38. Direct App Control — "تمام اقفل البرنامج" returns CLOSE_APP action even mid-conversation', () => {
  const direct = answerFinancialQuestion('تمام اقفل البرنامج', phase2Ctx);
  assert.equal(direct.ok, true);
  assert.equal(direct.intent, 'CLOSE_APP');
  assert.equal(direct.action, 'CLOSE_APP');

  let st = createConversationState();
  const r1 = answerConversationalQuestion('صرفت كام النهارده؟', phase2Ctx, st);
  st = r1.nextState;
  const r2 = answerConversationalQuestion('تمام اقفل البرنامج', phase2Ctx, st);
  assert.equal(r2.ok, true);
  assert.equal(r2.intent, 'CLOSE_APP');
  assert.equal(r2.action, 'CLOSE_APP');
});
