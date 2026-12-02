import test from 'node:test';
import assert from 'node:assert/strict';
import { answerHybridQuestion, buildPrivacySafeSnapshot } from '../src/utils/geminiHybridAssistant.js';
import { createConversationState } from '../src/utils/smartFinancialQuery.js';

const baseCtx = {
  transactions: [
    { id: 't1', type: 'expense', amount: 350, categoryId: 'food', paymentMethod: 'csh', date: '2026-11-27', note: 'غداء' },
    { id: 't2', type: 'expense', amount: 250, categoryId: 'transport', paymentMethod: 'cc_ar', date: '2026-11-27', note: 'بنزين' },
  ],
  archivedMonths: [],
  balances: {
    cycleStartDate: '2026-11-20',
    realTotalSpent: 600,
    totalBalance: 5000,
    totalCreditDebt: 250,
    netAvailable: 4750,
    monthlyBudget: 4000,
  },
  allExpenseCategories: [
    { id: 'food', name: 'Food', nameAr: 'أكل ومشروبات' },
    { id: 'transport', name: 'Transport', nameAr: 'مواصلات وبنزين' },
  ],
  allPaymentMethods: [
    { id: 'csh', name: 'Cash', nameAr: 'كاش', accountType: 'cash' },
    { id: 'cc_ar', name: 'Arab Bank CC', nameAr: 'كريدت البنك العربي', accountType: 'credit' },
  ],
  budgetStatus: { budget: 4000, percentage: 15 },
  todayAndYesterdayTotals: { todayTotal: 600, yesterdayTotal: 0 },
  currency: { symbol: 'ج.م' },
  language: 'ar',
  now: new Date('2026-11-27T12:00:00'),
};

test('1. Offline fallback when no API key is set', async () => {
  const res = await answerHybridQuestion('صرفت كام النهارده؟', baseCtx, createConversationState(), {
    apiKey: '',
    enabled: true,
  });
  assert.equal(res.ok, true);
  assert.equal(res.source, 'local');
  assert.equal(res.summaryData.total, 600);
});

test('2. Instant CLOSE_APP works immediately without network call', async () => {
  const res = await answerHybridQuestion('تمام اقفل البرنامج', baseCtx, createConversationState(), {
    apiKey: 'AIzaSyFakeKey',
    enabled: true,
  });
  assert.equal(res.ok, true);
  assert.equal(res.action, 'CLOSE_APP');
  assert.equal(res.source, 'local');
});

test('3. Gemini LOCAL_ENGINE routes colloquial Arabic to exact deterministic local math', async () => {
  const origFetch = global.fetch;
  global.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify({
                  mode: 'LOCAL_ENGINE',
                  canonicalQuestionAr: 'صرفت كام على الأكل الشهر ده؟',
                  replyAr: '',
                  replyEn: '',
                }),
              },
            ],
          },
        },
      ],
    }),
  });

  try {
    const res = await answerHybridQuestion(
      'هو أنا ضيعت كام على الأكل والشرب الشهر ده يا سيدي؟',
      baseCtx,
      createConversationState(),
      { apiKey: 'AIzaSyTestKey', enabled: true }
    );
    assert.equal(res.ok, true);
    assert.equal(res.source, 'gemini+local');
    assert.equal(res.summaryData.total, 350);
    assert.equal(res.nextState.history[0].text, 'هو أنا ضيعت كام على الأكل والشرب الشهر ده يا سيدي؟');
  } finally {
    global.fetch = origFetch;
  }
});

test('4. Gemini DIRECT_REPLY handles open conversational advice smoothly', async () => {
  const origFetch = global.fetch;
  global.fetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify({
                  mode: 'DIRECT_REPLY',
                  canonicalQuestionAr: '',
                  replyAr: 'وضعك ممتاز الشهر ده! صرفت 15% بس من ميزانيتك، كمل على نفس المعدل.',
                  replyEn: 'Great job! You only spent 15% of your budget.',
                }),
              },
            ],
          },
        },
      ],
    }),
  });

  try {
    const res = await answerHybridQuestion(
      'إيه رأيك في مصاريفي الشهر ده بشكل عام؟',
      baseCtx,
      createConversationState(),
      { apiKey: 'AIzaSyTestKey', enabled: true }
    );
    assert.equal(res.ok, true);
    assert.equal(res.source, 'gemini');
    assert.match(res.answerAr, /15%/);
  } finally {
    global.fetch = origFetch;
  }
});

test('5. Graceful offline fallback when Gemini network request fails', async () => {
  const origFetch = global.fetch;
  global.fetch = async () => {
    throw new Error('Network unreachable');
  };

  try {
    const res = await answerHybridQuestion('صرفت كام النهارده؟', baseCtx, createConversationState(), {
      apiKey: 'AIzaSyTestKey',
      enabled: true,
    });
    assert.equal(res.ok, true);
    assert.equal(res.source, 'local_fallback');
    assert.equal(res.summaryData.total, 600);
  } finally {
    global.fetch = origFetch;
  }
});

test('6. buildPrivacySafeSnapshot reads exact ExpenseContext fields including per-card credit & debit details', () => {
  const realExpenseContextMock = {
    ...baseCtx,
    balances: {
      cycleStartDate: '2026-11-20',
      cycleEndDate: '2026-12-20',
      availCsh: 2000,
      availDc: 8000,
      customDebitTotalAvail: 1500,
      ccArDebt: 1200,
      ccArDueThisMonth: 700,
      ccArDueNextMonth: 500,
      ccArPurchases: 1200,
      ccArPaid: 0,
      ccCaDebt: 900,
      ccCaDueThisMonth: 400,
      ccCaDueNextMonth: 500,
      ccCaPurchases: 900,
      ccCaPaid: 0,
      customCreditCardsSummary: [
        { id: 'cc_cib', bankName: 'كريدت CIB', debt: 500, dueThisMonth: 200, dueNextMonth: 300, purchases: 500, paid: 0 },
      ],
      customDebitCardsSummary: [
        { id: 'dc_qnb', bankName: 'حساب QNB', avail: 1500 },
      ],
      totalCcDebt: 2600,
      totalCcDueThisMonth: 1300,
      totalCcDueNextMonth: 1300,
      currentMonthDueDate: '2026-12-25',
      daysUntilCurrentDue: 23,
      netAvailableAfterCards: 8900,
      totalStartedWith: 15000,
      realTotalSpent: 3500,
      daysElapsed: 7,
      daysLeft: 23,
      avgPerDay: 500,
      safeDailySpend: 387,
    },
    allPaymentMethods: [
      { id: 'csh', nameAr: 'كاش', accountType: 'cash' },
      { id: 'dc', nameAr: 'البنك الأهلي', accountType: 'debit' },
      { id: 'cc_ar', nameAr: 'كريدت البنك العربي', accountType: 'credit' },
      { id: 'cc_ca', nameAr: 'كريدت كريدي أجريكول', accountType: 'credit' },
      { id: 'cc_cib', nameAr: 'كريدت CIB', accountType: 'credit' },
    ],
  };

  const snap = buildPrivacySafeSnapshot(realExpenseContextMock);
  assert.equal(snap.cashAvailable, 2000);
  assert.equal(snap.bankDebitAvailable, 9500);
  assert.equal(snap.grossLiquid, 11500);
  assert.equal(snap.creditDebt, 2600);
  assert.equal(snap.netAvailableAfterCards, 8900);
  assert.equal(snap.startingBudget, 15000);
  assert.equal(snap.creditCardsDetails.length, 3);
  assert.equal(snap.creditCardsDetails[0].totalDebt, 1200);
  assert.equal(snap.creditCardsDetails[1].totalDebt, 900);
  assert.equal(snap.creditCardsDetails[2].totalDebt, 500);
  assert.equal(snap.debitAccountsDetails.length, 3);
});
