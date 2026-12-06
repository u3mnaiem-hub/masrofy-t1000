import test from 'node:test';
import assert from 'node:assert/strict';
import {
  answerHybridQuestion,
  areNumbersPreserved,
  buildPrivacySafeSnapshot,
  resetGeminiCooldowns,
} from '../src/utils/geminiHybridAssistant.js';
import { createConversationState, answerConversationalQuestion } from '../src/utils/smartFinancialQuery.js';

const baseCtx = {
  transactions: [
    { id: 't1', type: 'expense', amount: 350, categoryId: 'food', paymentMethod: 'csh', date: '2026-11-27', note: 'غداء' },
    { id: 't2', type: 'expense', amount: 250, categoryId: 'transport', paymentMethod: 'cc_ar', date: '2026-11-27', note: 'بنزين' },
  ],
  archivedMonths: [],
  balances: {
    cycleStartDate: '2026-11-20',
    availCsh: 2000,
    availDc: 3000,
    totalCcDebt: 250,
    netAvailableAfterCards: 4750,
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
    { id: 'dc', name: 'Bank', nameAr: 'الحساب البنكي', accountType: 'debit' },
    { id: 'cc_ar', name: 'Arab Bank CC', nameAr: 'كريدت البنك العربي', accountType: 'credit' },
  ],
  budgetStatus: { budget: 4000, percentage: 15 },
  todayAndYesterdayTotals: { todayTotal: 600, yesterdayTotal: 0 },
  currency: { symbol: 'ج.م' },
  language: 'ar',
  now: new Date('2026-11-27T12:00:00'),
};

test('1. Offline fallback when no API key is set returns exact local answer', async () => {
  resetGeminiCooldowns();
  const res = await answerHybridQuestion('صرفت كام النهارده؟', baseCtx, createConversationState(), {
    apiKey: '',
    enabled: true,
  });
  assert.equal(res.ok, true);
  assert.equal(res.source, 'local');
  assert.equal(res.summaryData.total, 600);
});

test('2. Instant CLOSE_APP works immediately without network call', async () => {
  resetGeminiCooldowns();
  let networkCalled = false;
  const origFetch = global.fetch;
  global.fetch = async () => {
    networkCalled = true;
    throw new Error('Should not be called');
  };
  try {
    const res = await answerHybridQuestion('تمام اقفل البرنامج', baseCtx, createConversationState(), {
      apiKey: 'AIzaSyFakeKey',
      enabled: true,
    });
    assert.equal(res.ok, true);
    assert.equal(res.action, 'CLOSE_APP');
    assert.equal(res.source, 'local');
    assert.equal(networkCalled, false);
  } finally {
    global.fetch = origFetch;
  }
});

test('3. Expense query calculates original reply locally then rephrases in Egyptian Arabic via Gemini preserving all numbers', async () => {
  resetGeminiCooldowns();
  const origFetch = global.fetch;
  let capturedBody = null;
  global.fetch = async (_url, opts) => {
    capturedBody = JSON.parse(opts.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: 'النهارده صرفت 600 جنيه بس على عمليتين، يومك هادي وجميل!',
                },
              ],
            },
          },
        ],
      }),
    };
  };

  try {
    const res = await answerHybridQuestion('صرفت كام النهارده؟', baseCtx, createConversationState(), {
      apiKey: 'AIzaSyTestKey',
      enabled: true,
    });
    assert.equal(res.ok, true);
    assert.equal(res.source, 'gemini_rephrased');
    assert.equal(res.summaryData.total, 600);
    assert.equal(res.spokenText, 'النهارده صرفت 600 جنيه بس على عمليتين، يومك هادي وجميل!');
    assert.equal(res.answerAr, 'النهارده صرفت 600 جنيه بس على عمليتين، يومك هادي وجميل!');
    assert.match(capturedBody.contents[0].parts[0].text, /600/);
  } finally {
    global.fetch = origFetch;
  }
});

test('4. Balance query calculates exact liquidity locally then rephrases warmly without changing any figure', async () => {
  resetGeminiCooldowns();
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
                text: 'معاك سيولة دلوقتي 5,000 جنيه (منهم 2,000 كاش و 3,000 في البنك)، وعليك للكروت 250 جنيه، يعني الصافي بتاعك 4,750 جنيه زي الفل!',
              },
            ],
          },
        },
      ],
    }),
  });

  try {
    const res = await answerHybridQuestion('فاضل معايا كام؟', baseCtx, createConversationState(), {
      apiKey: 'AIzaSyTestKey',
      enabled: true,
    });
    assert.equal(res.ok, true);
    assert.equal(res.source, 'gemini_rephrased');
    assert.match(res.spokenText, /4,750/);
    assert.match(res.spokenText, /5,000/);
  } finally {
    global.fetch = origFetch;
  }
});

test('5. Strict Number Guard rejects Gemini output if ANY number is changed or dropped and speaks original reply as-is', async () => {
  resetGeminiCooldowns();
  const origLocal = answerConversationalQuestion('صرفت كام النهارده؟', baseCtx, createConversationState());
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
                // Wrong amount 650 instead of 600!
                text: 'النهارده صرفت 650 جنيه على عمليتين!',
              },
            ],
          },
        },
      ],
    }),
  });

  try {
    const res = await answerHybridQuestion('صرفت كام النهارده؟', baseCtx, createConversationState(), {
      apiKey: 'AIzaSyTestKey',
      enabled: true,
    });
    assert.equal(res.ok, true);
    assert.equal(res.source, 'local_fallback');
    assert.equal(res.answerAr, origLocal.answerAr);
    assert.equal(res.spokenText, origLocal.spokenText);
  } finally {
    global.fetch = origFetch;
  }
});

test('6. Graceful silent fallback returns exact original reply as-is when Gemini fails or offline', async () => {
  resetGeminiCooldowns();
  const origLocal = answerConversationalQuestion('صرفت كام النهارده؟', baseCtx, createConversationState());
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
    assert.equal(res.answerAr, origLocal.answerAr);
    assert.equal(res.spokenText, origLocal.spokenText);
  } finally {
    global.fetch = origFetch;
  }
});

test('7. Unrecognized colloquial Arabic routes via Gemini LOCAL_ENGINE to deterministic local math', async () => {
  resetGeminiCooldowns();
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
      'الأكل واخد مني حتة قد إيه يا ترى؟',
      baseCtx,
      createConversationState(),
      { apiKey: 'AIzaSyTestKey', enabled: true }
    );
    assert.equal(res.ok, true);
    assert.equal(res.source, 'gemini+local');
    assert.equal(res.summaryData.total, 350);
  } finally {
    global.fetch = origFetch;
  }
});

test('8. areNumbersPreserved unit checks (Arabic-Indic digits, commas, ISO dates, altered/invented numbers)', () => {
  assert.equal(
    areNumbersPreserved(
      'صرفت في اليوم (2026-11-27) إجمالي 4,750 ج.م من خلال 2 معاملة.',
      'النهارده صرفت ٤,٧٥٠ جنيه في معاملتين بس!'
    ),
    true
  );
  assert.equal(
    areNumbersPreserved('رصيدك المتاح 4,750 ج.م.', 'رصيدك دلوقتي 4,800 جنيه.'),
    false
  );
  assert.equal(
    areNumbersPreserved('صرفت 600 ج.م.', 'صرفت جنيه كتير النهارده!'),
    false
  );
  assert.equal(
    areNumbersPreserved('لا يوجد شهر سابق في الأرشيف.', 'وفرت 500 جنيه الشهر اللي فات!'),
    false
  );
});

test('9. buildPrivacySafeSnapshot reads exact ExpenseContext fields including per-card credit & debit details', () => {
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
  assert.equal(snap.debitAccountsDetails.length, 3);
});
