import { answerConversationalQuestion } from './smartFinancialQuery.js';

export const GEMINI_API_KEY_STORAGE = '@masrofy_t1000_gemini_api_key';
export const GEMINI_ENABLED_STORAGE = '@masrofy_t1000_gemini_enabled';
export const GEMINI_VOICE_STORAGE = '@masrofy_t1000_voice_engine_v2';
export const GEMINI_SAVER_STORAGE = '@masrofy_t1000_gemini_quota_saver_v2';

const GEMINI_TTS_MODEL = 'gemini-2.5-flash-preview-tts';
const GEMINI_TTS_MODELS = [
  'gemini-2.5-flash-preview-tts',
  'gemini-3.1-flash-tts-preview',
];
let cachedWorkingTtsModel = GEMINI_TTS_MODEL;

const FAST_GEMINI_MODELS = [
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
];
const GEMINI_TIMEOUT_MS = 4200;
const REPHRASE_TIMEOUT_MS = 3800;

let cachedWorkingModel = null;
let cachedDiscoveredModels = null;
let cachedDiscoveredForKey = '';

/**
 * Uses fastest Flash-Lite models directly (zero extra /models discovery round-trip delay!),
 * only calling /v1beta/models if both fast defaults fail with 404.
 */
const discoverAvailableModels = async (cleanKey, forceDiscovery = false) => {
  if (!forceDiscovery) {
    return FAST_GEMINI_MODELS;
  }
  if (cachedDiscoveredModels && cachedDiscoveredForKey === cleanKey && cachedDiscoveredModels.length > 0) {
    return cachedDiscoveredModels;
  }
  try {
    const listUrl = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(cleanKey)}`;
    const res = await fetchWithTimeout(listUrl, { method: 'GET' }, 5000);
    if (!res.ok) {
      if (res.status === 401 || res.status === 403 || res.status === 400) {
        const errBody = await res.text().catch(() => '');
        if (/api[_ ]?key/i.test(errBody) || res.status === 401 || res.status === 403) {
          throw new Error(`INVALID_API_KEY:${res.status}`);
        }
      }
      return FAST_GEMINI_MODELS;
    }
    const data = await res.json();
    const models = (data?.models || [])
      .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter((name) => name && /gemini/i.test(name) && !/(embedding|tts|image|vision|audio|live|computer-use|robotics|deep-research)/i.test(name));

    if (models.length === 0) {
      return FAST_GEMINI_MODELS;
    }

    const scoreModel = (name) => {
      const n = name.toLowerCase();
      // Prioritize fastest low-latency Flash models first
      if (n === 'gemini-2.5-flash-lite') return 100;
      if (n === 'gemini-2.5-flash') return 95;
      if (n.includes('flash-lite') && n.includes('2.5')) return 92;
      if (n.includes('flash') && n.includes('2.5')) return 88;
      if (n.includes('flash') && n.includes('3')) return 85;
      if (n.includes('flash-latest')) return 82;
      if (n.includes('flash') && !n.includes('exp')) return 78;
      if (n.includes('flash')) return 70;
      if (n.includes('pro') && !n.includes('exp')) return 50;
      return 30;
    };

    const ranked = [...new Set(models)].sort((a, b) => scoreModel(b) - scoreModel(a)).slice(0, 3);
    cachedDiscoveredModels = ranked;
    cachedDiscoveredForKey = cleanKey;
    return ranked;
  } catch (err) {
    if (String(err?.message || '').startsWith('INVALID_API_KEY')) {
      throw err;
    }
    return FAST_GEMINI_MODELS;
  }
};

/**
 * Builds a rich, privacy-safe pre-computed financial summary (NO transaction notes, NO card/account numbers).
 * Every number is calculated deterministically on-device so Gemini can converse freely in natural
 * Egyptian Arabic with 100% accurate real figures and zero math hallucination.
 */
export const buildPrivacySafeSnapshot = (contextData = {}) => {
  const {
    transactions = [],
    archivedMonths = [],
    balances = {},
    allExpenseCategories = [],
    allPaymentMethods = [],
    budgetStatus = {},
    currency = { symbol: 'ج.م' },
    todayAndYesterdayTotals = {},
  } = contextData;

  const catMap = {};
  (allExpenseCategories || []).forEach((c) => {
    catMap[c.id] = c.nameAr || c.name || c.id;
  });

  const pmMap = {};
  (allPaymentMethods || []).forEach((m) => {
    pmMap[m.id] = m.nameAr || m.displayName || m.name || m.id;
  });

  const isRealExpense = (t) =>
    t &&
    t.type === 'expense' &&
    t.categoryId !== 'switch' &&
    t.categoryId !== 'cc_pyd' &&
    t.categoryId !== 'transfer';

  const expenses = (transactions || []).filter(isRealExpense);

  // Category totals (this fiscal cycle)
  const catTotals = {};
  const pmTotals = {};
  const nowDate = new Date();
  const sevenDaysAgo = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate() - 6);
  let last7DaysTotal = 0;

  expenses.forEach((t) => {
    const amt = parseFloat(t.amount) || 0;
    const catName = catMap[t.categoryId] || t.categoryId || 'أخرى';
    if (!catTotals[catName]) catTotals[catName] = { total: 0, count: 0 };
    catTotals[catName].total += amt;
    catTotals[catName].count += 1;

    const pmName = pmMap[t.paymentMethod] || t.paymentMethod || 'كاش';
    if (!pmTotals[pmName]) pmTotals[pmName] = { total: 0, count: 0 };
    pmTotals[pmName].total += amt;
    pmTotals[pmName].count += 1;

    if (t.date) {
      const d = new Date(`${t.date}T12:00:00`);
      if (!Number.isNaN(d.getTime()) && d >= sevenDaysAgo) {
        last7DaysTotal += amt;
      }
    }
  });

  const categoryBreakdown = Object.entries(catTotals)
    .map(([name, info]) => ({ name, total: Math.round(info.total), count: info.count }))
    .sort((a, b) => b.total - a.total);

  const accountBreakdown = Object.entries(pmTotals)
    .map(([name, info]) => ({ name, total: Math.round(info.total), count: info.count }))
    .sort((a, b) => b.total - a.total);

  const top5Expenses = [...expenses]
    .sort((a, b) => (parseFloat(b.amount) || 0) - (parseFloat(a.amount) || 0))
    .slice(0, 5)
    .map((t) => ({
      amount: Math.round(parseFloat(t.amount) || 0),
      category: catMap[t.categoryId] || t.categoryId,
      account: pmMap[t.paymentMethod] || t.paymentMethod,
      date: t.date,
    }));

  const lastArchive = (archivedMonths || [])[0] || null;
  let lastMonthTotal = null;
  if (lastArchive) {
    if (typeof lastArchive.realTotalSpent === 'number') {
      lastMonthTotal = Math.round(lastArchive.realTotalSpent);
    } else if (typeof lastArchive.totalSpent === 'number') {
      lastMonthTotal = Math.round(lastArchive.totalSpent);
    } else if (Array.isArray(lastArchive.transactions)) {
      lastMonthTotal = Math.round(
        lastArchive.transactions.filter(isRealExpense).reduce((s, t) => s + (parseFloat(t.amount) || 0), 0)
      );
    }
  }

  const categories = (allExpenseCategories || []).map((c) => c.nameAr || c.name).filter(Boolean);
  const accounts = (allPaymentMethods || [])
    .map((m) => `${m.nameAr || m.displayName || m.name} (${m.accountType || 'account'})`)
    .filter(Boolean);

  // Per-credit-card exact breakdown (only active configured cards)
  const pmById = {};
  (allPaymentMethods || []).forEach((m) => {
    pmById[m.id] = m;
  });

  const creditCardsDetails = [];
  if (pmById.cc_ar || Number(balances?.ccArDebt || 0) > 0) {
    creditCardsDetails.push({
      id: 'cc_ar',
      name: pmById.cc_ar?.nameAr || pmById.cc_ar?.displayName || 'كريدت البنك العربي (CC AR)',
      totalDebt: Math.round(Number(balances?.ccArDebt || 0)),
      dueThisMonth: Math.round(Number(balances?.ccArDueThisMonth || 0)),
      dueNextMonth: Math.round(Number(balances?.ccArDueNextMonth || 0)),
      purchasesThisCycle: Math.round(Number(balances?.ccArPurchases || 0)),
      paidThisCycle: Math.round(Number(balances?.ccArPaid || 0)),
    });
  }
  if (pmById.cc_ca || Number(balances?.ccCaDebt || 0) > 0) {
    creditCardsDetails.push({
      id: 'cc_ca',
      name: pmById.cc_ca?.nameAr || pmById.cc_ca?.displayName || 'كريدت كريدي أجريكول (CC CA)',
      totalDebt: Math.round(Number(balances?.ccCaDebt || 0)),
      dueThisMonth: Math.round(Number(balances?.ccCaDueThisMonth || 0)),
      dueNextMonth: Math.round(Number(balances?.ccCaDueNextMonth || 0)),
      purchasesThisCycle: Math.round(Number(balances?.ccCaPurchases || 0)),
      paidThisCycle: Math.round(Number(balances?.ccCaPaid || 0)),
    });
  }
  (balances?.customCreditCardsSummary || []).forEach((c) => {
    creditCardsDetails.push({
      id: c.id,
      name: c.bankName || pmById[c.id]?.nameAr || c.id,
      totalDebt: Math.round(Number(c.debt || 0)),
      dueThisMonth: Math.round(Number(c.dueThisMonth || 0)),
      dueNextMonth: Math.round(Number(c.dueNextMonth || 0)),
      purchasesThisCycle: Math.round(Number(c.purchases || 0)),
      paidThisCycle: Math.round(Number(c.paid || 0)),
    });
  });

  // Per-debit/cash account exact balances
  const debitAccountsDetails = [
    {
      id: 'csh',
      name: pmById.csh?.nameAr || 'كاش (نقدي)',
      availableBalance: Math.round(Number(balances?.availCsh ?? 0)),
    },
  ];
  if (pmById.dc || Number(balances?.availDc || 0) !== 0) {
    debitAccountsDetails.push({
      id: 'dc',
      name: pmById.dc?.nameAr || pmById.dc?.displayName || 'الحساب البنكي / ميزة',
      availableBalance: Math.round(Number(balances?.availDc ?? 0)),
    });
  }
  (balances?.customDebitCardsSummary || []).forEach((d) => {
    debitAccountsDetails.push({
      id: d.id,
      name: d.bankName || pmById[d.id]?.nameAr || d.id,
      availableBalance: Math.round(Number(d.avail ?? 0)),
    });
  });

  const archivedMonthsSummary = (archivedMonths || []).slice(0, 6).map((m) => ({
    cycleStartDate: m.cycleStartDate || '',
    cycleEndDate: m.cycleEndDate || '',
    realTotalSpent: Math.round(Number(m.realTotalSpent ?? m.totalSpent ?? 0)),
    netAvailableAfterCards: Math.round(Number(m.netAvailableAfterCards ?? 0)),
  }));

  // EXACT field names from ExpenseContext.js (with fallbacks for unit-test mocks)
  const cashAvailable = Math.round(Number(balances?.availCsh ?? 0));
  const bankDebitAvailable = Math.round(Number(balances?.availDc ?? 0) + Number(balances?.customDebitTotalAvail ?? 0));
  const grossLiquid = Math.round(
    balances?.availCsh !== undefined || balances?.availDc !== undefined
      ? cashAvailable + bankDebitAvailable
      : Number(balances?.totalBalance || 0)
  );
  const creditDebt = Math.round(Number(balances?.totalCcDebt ?? balances?.totalCreditDebt ?? 0));
  const netAvailable = Math.round(
    Number(balances?.netAvailableAfterCards ?? balances?.netAvailable ?? (grossLiquid - creditDebt))
  );
  const startingBudget = Math.round(
    Number(balances?.totalStartedWith ?? budgetStatus?.budget ?? balances?.monthlyBudget ?? 0)
  );
  const monthSpent = Math.round(Number(balances?.realTotalSpent || 0));
  const budgetUsedPercent =
    startingBudget > 0
      ? Math.round((monthSpent / startingBudget) * 100)
      : Math.round(Number(budgetStatus?.percentage || 0));

  return {
    currency: currency?.symbol || 'ج.م',
    cycleStartDate: balances?.cycleStartDate || '',
    cycleEndDate: balances?.cycleEndDate || '',
    daysElapsed: Number(balances?.daysElapsed || 0),
    daysLeft: Number(balances?.daysLeft || 0),
    avgPerDay: Math.round(Number(balances?.avgPerDay || 0)),
    safeDailySpend: Math.round(Number(balances?.safeDailySpend || 0)),
    todayTotal: Math.round(Number(todayAndYesterdayTotals?.todayTotal || 0)),
    todayCount: Number(todayAndYesterdayTotals?.todayCount || 0),
    yesterdayTotal: Math.round(Number(todayAndYesterdayTotals?.yesterdayTotal || 0)),
    last7DaysTotal: Math.round(last7DaysTotal),
    monthSpent,
    monthExpenseCount: expenses.length,
    lastArchivedMonthSpent: lastMonthTotal,
    archivedMonthsSummary,
    cashAvailable,
    bankDebitAvailable,
    grossLiquid,
    creditDebt,
    creditDueThisMonth: Math.round(Number(balances?.totalCcDueThisMonth || 0)),
    creditDueNextMonth: Math.round(Number(balances?.totalCcDueNextMonth || 0)),
    currentMonthDueDate: balances?.currentMonthDueDate || '',
    daysUntilCurrentDue: Number(balances?.daysUntilCurrentDue || 0),
    creditCardsDetails,
    debitAccountsDetails,
    netAvailableAfterCards: netAvailable,
    startingBudget,
    budgetUsedPercent,
    categoryBreakdown,
    accountBreakdown,
    top5Expenses,
    allCategories: categories,
    allAccounts: accounts,
  };
};

const buildSystemPrompt = (snapshot, isArabic) => {
  const langRule = isArabic
    ? 'تحدث بالعامية المصرية الطبيعية الودودة. اجعل ردك قصيراً جداً ومباشراً في جملة واحدة فقط (بحد أقصى 15 كلمة) ليتم نطقه صوتياً بأقصى سرعة.'
    : 'Speak in warm, natural English in ONE ultra-short sentence (max 15 words) for fastest voice playback.';

  return [
    'You are Gemini, the intelligent conversational financial assistant inside "Masrofy T 1000".',
    langRule,
    'CRITICAL RULES:',
    '1. NEVER invent or guess numbers. Read ONLY the EXACT pre-computed figures in USER FINANCIAL SNAPSHOT below:',
    '   - Total spent this month = monthSpent',
    '   - Net remaining available liquidity after credit cards = netAvailableAfterCards (Gross liquid = grossLiquid, Cash = cashAvailable, Bank/Debit = bankDebitAvailable)',
    '   - Credit card total debt = creditDebt (Due this month = creditDueThisMonth before currentMonthDueDate, Due next month = creditDueNextMonth)',
    '   - Per-credit-card exact details = creditCardsDetails (each card has name, totalDebt, dueThisMonth, dueNextMonth, purchasesThisCycle, paidThisCycle)',
    '   - Per-debit/cash account balances = debitAccountsDetails (each account has name, availableBalance)',
    '   - Starting monthly budget = startingBudget (Used % = budgetUsedPercent)',
    '   - Today = todayTotal, Yesterday = yesterdayTotal, Last 7 days = last7DaysTotal',
    '   - Category spending = categoryBreakdown, Account spending = accountBreakdown, Top 5 = top5Expenses, Archived months = archivedMonthsSummary',
    '2. AMBIGUOUS CARD/ACCOUNT CLARIFICATION RULE (VERY IMPORTANT):',
    '   - If the user asks about "الكارت" / "الفيزا" / "ديون الكارت" / "مستحق الكارت" / "رصيد الحساب" WITHOUT naming which specific card/account, AND there are multiple cards in creditCardsDetails (length > 1) or multiple bank accounts in debitAccountsDetails:',
    '     ASK FIRST which specific card/account they mean, listing the EXACT real names from creditCardsDetails / debitAccountsDetails (e.g. "تقصد أنهي كارت بالظبط: البنك العربي ولا كريدي أجريكول؟ ولا عايز إجمالي الكروت كلها؟").',
    '   - When the user names a specific card/account (or replies in the next turn with its name), give that exact card\'s totalDebt, dueThisMonth, dueNextMonth, and due date!',
    '   - Only give the combined total across all cards if the user explicitly says "كل الكروت" / "إجمالي الكروت" / "الكل".',
    '3. DEFAULT TO "mode": "DIRECT_REPLY" for almost all questions and write a super clear, accurate, natural Egyptian Arabic answer in "replyAr" (and "replyEn") using those exact numbers.',
    '4. ONLY use "mode": "LOCAL_ENGINE" if the user asks for a specific historical lookup NOT in the snapshot (e.g. "آخر مرة اشتريت X كانت إمتى؟" or "عمليات امبارح بالتفصيل").',
    '5. If the user asks to close/exit the app ("تمام اقفل البرنامج", "اقفل التطبيق"), set "mode": "CLOSE_APP".',
    '6. Always return STRICT JSON ONLY:',
    '{"mode":"DIRECT_REPLY"|"LOCAL_ENGINE"|"CLOSE_APP","canonicalQuestionAr":"string","replyAr":"string","replyEn":"string"}',
    `USER FINANCIAL SNAPSHOT: ${JSON.stringify(snapshot)}`,
  ].join('\n');
};

// =====================================================================
// Live status events, usage counters, quota parsing & friendly failure text
// =====================================================================
let statusListener = null;
export const setGeminiStatusListener = (fn) => {
  statusListener = typeof fn === 'function' ? fn : null;
};
const emitStatus = (evt) => {
  if (!statusListener) return;
  try {
    statusListener({ ts: Date.now(), ...evt });
  } catch {}
};

const usage = { text: 0, tts: 0, rateLimited: 0 };
export const getGeminiUsage = () => ({ ...usage });

let ttsCooldownUntil = 0;
let ttsCooldownReason = '';
export const getGeminiTtsCooldownSec = () => Math.max(0, Math.ceil((ttsCooldownUntil - Date.now()) / 1000));
let textCooldownUntil = 0;
let textCooldownReason = '';
export const getGeminiTextCooldownSec = () => Math.max(0, Math.ceil((textCooldownUntil - Date.now()) / 1000));
export const resetGeminiCooldowns = () => {
  ttsCooldownUntil = 0;
  textCooldownUntil = 0;
  ttsCooldownReason = '';
  textCooldownReason = '';
};

/**
 * Reads Google's REAL error body (message, quota metric, retry delay) so the user sees the true reason.
 */
const parseGeminiErrorResponse = async (res) => {
  const body = await res.text().catch(() => '');
  let message = String(body || '').slice(0, 220);
  let quotaId = '';
  let retrySec = 0;
  try {
    const j = JSON.parse(body);
    message = j?.error?.message || message;
    for (const d of j?.error?.details || []) {
      if (Array.isArray(d?.violations)) {
        for (const v of d.violations) {
          quotaId = quotaId || v?.quotaId || v?.quotaMetric || '';
        }
      }
      if (d?.retryDelay) {
        const m = String(d.retryDelay).match(/([\d.]+)s/);
        if (m) retrySec = Math.ceil(Number(m[1]));
      }
    }
  } catch {}
  const daily = /PerDay/i.test(quotaId) || /per day|daily/i.test(message);
  return { message: String(message).slice(0, 220), quotaId, retrySec, daily };
};

export const describeGeminiFailure = (reason, isArabic = true) => {
  const r = String(reason || '');
  if (/429/.test(r)) {
    const daily = /PerDay|per day|daily|DAILY/i.test(r);
    return isArabic
      ? daily
        ? 'خلص الحد اليومي المجاني من جوجل لهذا النموذج (429)'
        : 'وصلت لحد الطلبات في الدقيقة على الباقة المجانية (429)'
      : daily
        ? 'Free daily quota exhausted for this model (429)'
        : 'Free-tier per-minute limit reached (429)';
  }
  if (/INVALID_API_KEY|401|403/.test(r)) return isArabic ? 'مفتاح Gemini غير صالح أو غير مفعّل' : 'Invalid Gemini API key';
  if (/abort|timeout|TIMEOUT/i.test(r)) return isArabic ? 'انتهت مهلة الانتظار (النت بطيء أو سيرفر جوجل مشغول)' : 'Request timed out';
  if (/404/.test(r)) return isArabic ? 'النموذج غير متاح على مفتاحك (404)' : 'Model not available on this key (404)';
  if (/400/.test(r)) return isArabic ? 'جوجل رفضت الطلب (400)' : 'Request rejected (400)';
  if (/50\d/.test(r)) return isArabic ? 'ضغط على سيرفرات جوجل (5xx)' : 'Google servers busy (5xx)';
  if (/network|fetch|OFFLINE|failed/i.test(r)) return isArabic ? 'مفيش اتصال بالإنترنت' : 'No internet connection';
  return isArabic ? `سبب تقني: ${r.slice(0, 70) || 'غير معروف'}` : `Technical reason: ${r.slice(0, 70) || 'unknown'}`;
};

const fetchWithTimeout = async (url, options, timeoutMs = GEMINI_TIMEOUT_MS) => {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, {
      ...options,
      ...(controller ? { signal: controller.signal } : {}),
    });
    return res;
  } finally {
    if (timer) clearTimeout(timer);
  }
};

const callGeminiJson = async ({ apiKey, systemPrompt, userText, history = [], bypassCooldown = false, modelsOverride = null }) => {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    throw new Error('NO_API_KEY');
  }

  if (!bypassCooldown && Date.now() < textCooldownUntil) {
    emitStatus({
      stage: 'text',
      state: 'cooldown',
      sec: Math.ceil((textCooldownUntil - Date.now()) / 1000),
      detail: textCooldownReason,
    });
    throw new Error(`HTTP_429:COOLDOWN ${textCooldownReason}`);
  }

  const contents = [];
  const recentHistory = (history || []).slice(-4);
  for (const turn of recentHistory) {
    if (!turn?.text) continue;
    contents.push({
      role: turn.role === 'user' ? 'user' : 'model',
      parts: [{ text: String(turn.text) }],
    });
  }
  contents.push({
    role: 'user',
    parts: [{ text: String(userText) }],
  });

  const discovered = modelsOverride && modelsOverride.length ? modelsOverride : await discoverAvailableModels(cleanKey);
  const candidateModels =
    !modelsOverride && cachedWorkingModel && cachedDiscoveredForKey === cleanKey
      ? [cachedWorkingModel, ...discovered.filter((m) => m !== cachedWorkingModel)]
      : discovered;

  let lastError = null;
  let rateLimitError = null;
  let lastRateInfo = null;
  for (const model of candidateModels) {
    const is25Model = /2\.5/i.test(model);
    const payload = {
      ...(systemPrompt
        ? { system_instruction: { parts: [{ text: systemPrompt }] } }
        : {}),
      contents,
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 400,
        responseMimeType: 'application/json',
        ...(is25Model ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
      },
    };

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(cleanKey)}`;
    const startedAt = Date.now();
    emitStatus({ stage: 'text', state: 'start', model });
    usage.text += 1;
    try {
      const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const info = await parseGeminiErrorResponse(res);
        const errDetail = info.message;
        const tag = `${info.daily ? 'DAILY ' : ''}${info.quotaId || ''}`.trim();
        emitStatus({
          stage: 'text',
          state: 'error',
          model,
          status: res.status,
          detail: errDetail,
          daily: info.daily,
          retrySec: info.retrySec,
        });

        if (res.status === 401 || res.status === 403 || (res.status === 400 && /api[_ ]?key/i.test(errDetail))) {
          throw new Error(`INVALID_API_KEY:${res.status}:${errDetail}`);
        }
        if (res.status === 429) {
          usage.rateLimited += 1;
          lastRateInfo = info;
          rateLimitError = new Error(`HTTP_429:${tag} ${errDetail || model}`.trim());
          lastError = rateLimitError;
          continue;
        }
        if (res.status === 404 || res.status === 400 || res.status === 500 || res.status === 503) {
          lastError = new Error(`HTTP_${res.status}:${errDetail || model}`);
          continue;
        }
        throw new Error(`HTTP_${res.status}:${errDetail}`);
      }

      const data = await res.json();
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const rawText = parts.map((p) => p?.text || '').join('').trim();
      if (!rawText) {
        emitStatus({ stage: 'text', state: 'error', model, status: 200, detail: 'EMPTY_RESPONSE' });
        lastError = new Error(`EMPTY_RESPONSE:${model}`);
        continue;
      }

      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : rawText);
      cachedWorkingModel = model;
      emitStatus({ stage: 'text', state: 'ok', model, ms: Date.now() - startedAt });
      return { parsed, model };
    } catch (err) {
      lastError = err;
      if (String(err?.message || '').startsWith('INVALID_API_KEY')) {
        throw err;
      }
      if (!/^HTTP_|^EMPTY_/.test(String(err?.message || ''))) {
        emitStatus({
          stage: 'text',
          state: 'error',
          model,
          status: 0,
          detail: String(err?.name === 'AbortError' ? 'TIMEOUT' : err?.message || 'NETWORK'),
        });
      }
    }
  }

  // If fast defaults failed with 429/404 and we didn't override models, discover other models on the key (e.g. gemini-3-flash / gemini-2.5-pro)
  if (!modelsOverride && (rateLimitError || (lastError && /HTTP_404/.test(String(lastError?.message || ''))))) {
    try {
      const moreModels = await discoverAvailableModels(cleanKey, true);
      const untried = moreModels.filter((m) => !candidateModels.includes(m));
      if (untried.length > 0) {
        return await callGeminiJson({
          apiKey: cleanKey,
          systemPrompt,
          userText,
          history,
          bypassCooldown: true,
          modelsOverride: untried,
        });
      }
    } catch (fallbackErr) {
      if (String(fallbackErr?.message || '').startsWith('INVALID_API_KEY')) {
        throw fallbackErr;
      }
      lastError = fallbackErr;
    }
  }

  if (rateLimitError && !bypassCooldown) {
    const coolSec = lastRateInfo?.daily ? 30 * 60 : Math.max(20, lastRateInfo?.retrySec || 60);
    textCooldownUntil = Date.now() + coolSec * 1000;
    textCooldownReason = `${lastRateInfo?.daily ? 'DAILY ' : ''}${lastRateInfo?.quotaId || ''}`.trim();
  }

  throw rateLimitError || lastError || new Error('GEMINI_FAILED');
};

/**
 * Tests a Gemini API key with a tiny ping request and reports clear diagnostic feedback.
 */
export const testGeminiApiKey = async (apiKey) => {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    return { ok: false, messageAr: 'من فضلك أدخل مفتاح Gemini API أولاً.', messageEn: 'Please enter a Gemini API key first.' };
  }
  try {
    const { model } = await callGeminiJson({
      apiKey: cleanKey,
      systemPrompt: '',
      userText: 'Reply with strict JSON only: {"ok":true}',
      bypassCooldown: true,
    });
    textCooldownUntil = 0;
    return {
      ok: true,
      model,
      messageAr: `المفتاح شغال بنجاح! (${model}) ✨`,
      messageEn: `API Key works! (${model}) ✨`,
    };
  } catch (err) {
    const msg = String(err?.message || 'Unknown error');
    if (msg.startsWith('INVALID_API_KEY')) {
      return {
        ok: false,
        messageAr: 'المفتاح غير صحيح أو غير مفعّل. تأكد من نسخه بالكامل من Google AI Studio بدون مسافات.',
        messageEn: 'Invalid API key. Please check it in Google AI Studio.',
      };
    }
    if (msg.startsWith('HTTP_429')) {
      const whyAr = describeGeminiFailure(msg, true);
      const whyEn = describeGeminiFailure(msg, false);
      return {
        ok: false,
        messageAr: `المفتاح صحيح لكن: ${whyAr}. رد جوجل الأصلي: ${msg.replace(/^HTTP_429:/, '').slice(0, 160)}`,
        messageEn: `Key is valid but: ${whyEn}. Google said: ${msg.replace(/^HTTP_429:/, '').slice(0, 160)}`,
      };
    }
    return {
      ok: false,
      messageAr: `تعذّر الاتصال بـ Gemini: ${describeGeminiFailure(msg, true)}`,
      messageEn: `Could not reach Gemini: ${describeGeminiFailure(msg, false)}`,
    };
  }
};

/**
 * Full step-by-step diagnostics — shows the REAL HTTP status + Google's own message for:
 *  (1) key validity / model list, (2) text model, (3) voice (TTS) model.
 * Never blocked by local cooldowns so you always see the true current state.
 */
export const runGeminiDiagnostics = async (apiKey, { includeTts = true } = {}) => {
  const cleanKey = String(apiKey || '').trim();
  const lines = [];
  if (!cleanKey) {
    return [{ label: 'المفتاح', ok: false, status: 0, message: 'لا يوجد مفتاح محفوظ' }];
  }

  // 1. Models list (validates the key without spending generation quota)
  try {
    const res = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(cleanKey)}`,
      { method: 'GET' },
      8000
    );
    if (res.ok) {
      const data = await res.json();
      const count = (data?.models || []).length;
      lines.push({ label: 'المفتاح', ok: true, status: 200, message: `صالح — ${count} نموذج متاح` });
    } else {
      const info = await parseGeminiErrorResponse(res);
      lines.push({ label: 'المفتاح', ok: false, status: res.status, message: info.message });
    }
  } catch (e) {
    lines.push({ label: 'المفتاح', ok: false, status: 0, message: describeGeminiFailure(e?.name === 'AbortError' ? 'TIMEOUT' : e?.message, true) });
  }

  // 2. Each fast text model separately (each has its own free quota)
  for (const model of FAST_GEMINI_MODELS) {
    const t0 = Date.now();
    try {
      const res = await fetchWithTimeout(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(cleanKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: 'قل: تمام' }] }],
            generationConfig: {
              maxOutputTokens: 8,
              ...(/2\.5/.test(model) ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
            },
          }),
        },
        8000
      );
      if (res.ok) {
        lines.push({ label: `نص: ${model}`, ok: true, status: 200, message: `شغال (${((Date.now() - t0) / 1000).toFixed(1)} ثانية)` });
      } else {
        const info = await parseGeminiErrorResponse(res);
        lines.push({
          label: `نص: ${model}`,
          ok: false,
          status: res.status,
          message: `${info.daily ? '[حد يومي] ' : ''}${info.message}`,
        });
      }
    } catch (e) {
      lines.push({ label: `نص: ${model}`, ok: false, status: 0, message: describeGeminiFailure(e?.name === 'AbortError' ? 'TIMEOUT' : e?.message, true) });
    }
  }

  // 3. Voice model
  if (includeTts) {
    const t0 = Date.now();
    try {
      const res = await fetchWithTimeout(
        `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_TTS_MODEL}:generateContent?key=${encodeURIComponent(cleanKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: 'Say naturally: ok' }] }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Orus' } } },
            },
          }),
        },
        12000
      );
      if (res.ok) {
        lines.push({ label: 'صوت Gemini', ok: true, status: 200, message: `شغال (${((Date.now() - t0) / 1000).toFixed(1)} ثانية)` });
        ttsCooldownUntil = 0;
      } else {
        const info = await parseGeminiErrorResponse(res);
        lines.push({
          label: 'صوت Gemini',
          ok: false,
          status: res.status,
          message: `${info.daily ? '[حد يومي] ' : ''}${info.message}`,
        });
      }
    } catch (e) {
      lines.push({ label: 'صوت Gemini', ok: false, status: 0, message: describeGeminiFailure(e?.name === 'AbortError' ? 'TIMEOUT' : e?.message, true) });
    }
  }

  return lines;
};

/**
 * Normalizes Arabic-Indic digits (٠-٩ / ۰-۹) and thousands separators (, / ٬)
 * so we can strictly verify that Gemini did NOT alter, omit, round, or invent any number.
 */
const toAsciiDigitsAndNormalize = (str = '') => {
  let s = String(str || '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.');
  while (/(\d)[,٬](\d{3}(?:\D|$))/.test(s)) {
    s = s.replace(/(\d)[,٬](\d{3}(?:\D|$))/g, '$1$2');
  }
  return s;
};

/**
 * Verifies 100% mathematical integrity between the locally calculated original reply
 * and Gemini's Egyptian Arabic rephrased reply:
 * - Every financial figure, balance, percentage, and count in originalText MUST be preserved.
 * - Zero invented or modified numbers are allowed in rephrasedText.
 * - Parenthetical ISO dates like (2026-12-06) may naturally become "النهارده"/"امبارح",
 *   while their date parts remain allowed if mentioned.
 */
export const areNumbersPreserved = (originalText = '', rephrasedText = '') => {
  const origNorm = toAsciiDigitsAndNormalize(originalText);
  const rephNorm = toAsciiDigitsAndNormalize(rephrasedText);
  if (!rephNorm.trim()) return false;

  const optionalDateNums = new Set();
  const isoMatches = origNorm.match(/\b\d{4}-\d{2}-\d{2}\b/g) || [];
  for (const iso of isoMatches) {
    for (const part of iso.split('-')) {
      const n = Number(part);
      if (Number.isFinite(n)) optionalDateNums.add(String(n));
    }
  }

  const origNoIso = origNorm.replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ');
  const rephNoIso = rephNorm.replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ');

  const extractNums = (txt) =>
    (txt.match(/\d+(?:\.\d+)?/g) || [])
      .map((raw) => Number(raw))
      .filter((n) => Number.isFinite(n))
      .map((n) => String(n));

  const requiredNums = extractNums(origNoIso);
  const rephrasedNums = extractNums(rephNoIso);

  const allowedSet = new Set([...requiredNums, ...optionalDateNums]);
  // 1. Reject immediately if Gemini invented or altered ANY number
  for (const num of rephrasedNums) {
    if (!allowedSet.has(num)) {
      return false;
    }
  }

  // 2. Ensure every required number from the local calculation is still present
  const rephrasedSet = new Set(rephrasedNums);
  const allowWordCount = requiredNums.length > 1;
  for (const req of requiredNums) {
    if (rephrasedSet.has(req)) continue;
    if (allowWordCount && req === '1' && /(واحد|واحده|واحدة|مره|مرة|عمليه|عملية|معامله|معاملة|one|single)/i.test(rephNorm)) {
      continue;
    }
    if (
      allowWordCount &&
      req === '2' &&
      /(عمليتين|معاملتين|مرتين|بندين|كارتين|بطاقتين|يومين|شهرين|حسابين|اتنين|اثنين|two)/i.test(rephNorm)
    ) {
      continue;
    }
    return false;
  }

  return true;
};

/**
 * Fast, lightweight Egyptian Arabic rephraser:
 * Takes ONLY the locally calculated original reply (~20-40 tokens) and asks Gemini Flash-Lite
 * (thinkingBudget: 0) to rephrase it warmly & concisely in natural Egyptian Arabic WITHOUT
 * changing any number. Falls back cleanly on timeout, 429, network failure, or number mismatch.
 */
export const rephraseAnswerWithGemini = async (
  originalAnswer,
  userQuestion = '',
  { apiKey = '', enabled = true, isArabic = true, timeoutMs = REPHRASE_TIMEOUT_MS } = {}
) => {
  const cleanKey = String(apiKey || '').trim();
  const cleanOriginal = String(originalAnswer || '').trim();
  if (!enabled || !cleanKey || !cleanOriginal) {
    return { ok: false, text: cleanOriginal, reason: 'DISABLED' };
  }

  if (Date.now() < textCooldownUntil) {
    emitStatus({
      stage: 'text',
      state: 'cooldown',
      sec: Math.ceil((textCooldownUntil - Date.now()) / 1000),
      detail: textCooldownReason,
    });
    return { ok: false, text: cleanOriginal, reason: `HTTP_429:COOLDOWN ${textCooldownReason}`.trim() };
  }

  const systemPrompt = isArabic
    ? [
        'أنت مساعد مالي مصري ودود وسريع داخل تطبيق "مصروفي T 1000".',
        'أعد صياغة الرد المالي المحسوب التالي بالعامية المصرية الطبيعية بأسلوب ودود ومختصر جداً ومناسب للنطق الصوتي المباشر (جملة أو جملتين قصيرتين فقط).',
        'قاعدة صارمة لا استثناء فيها: ممنوع تماماً تغيير أو حذف أو تقريب أو اختراع أي رقم مالي أو رصيد أو نسبة مئوية أو عدد عمليات موجود في الرد الأصلي — احتفظ بكل الأرقام الحسابية كما هي بالضبط.',
        'اكتب الرد المعاد صياغته فقط بدون أي مقدمات أو علامات تنصيص أو نجوم.',
      ].join('\n')
    : [
        'You are a warm, concise voice financial assistant inside "Masrofy T 1000".',
        'Rephrase the following pre-calculated financial answer into friendly, natural spoken English (1-2 short sentences).',
        'STRICT RULE: NEVER change, drop, round, or invent ANY number. Keep every numeric value identical to the original reply.',
        'Output ONLY the rephrased sentence with no quotes or markdown.',
      ].join('\n');

  const promptText = isArabic
    ? `سؤال المستخدم: ${String(userQuestion || '').trim()}\nالرد الأصلي المحسوب: ${cleanOriginal}`
    : `User question: ${String(userQuestion || '').trim()}\nCalculated original reply: ${cleanOriginal}`;

  const candidateModels =
    cachedWorkingModel && FAST_GEMINI_MODELS.includes(cachedWorkingModel)
      ? [cachedWorkingModel, ...FAST_GEMINI_MODELS.filter((m) => m !== cachedWorkingModel)]
      : FAST_GEMINI_MODELS;

  let lastReason = 'OFFLINE';
  let lastRateInfo = null;
  let saw429 = false;

  for (const model of candidateModels) {
    const is25Model = /2\.5/i.test(model);
    const payload = {
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: 'user', parts: [{ text: promptText }] }],
      generationConfig: {
        temperature: 0.35,
        maxOutputTokens: 200,
        ...(is25Model ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
      },
    };

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(cleanKey)}`;
    const startedAt = Date.now();
    emitStatus({ stage: 'text', state: 'start', model });
    usage.text += 1;

    try {
      const res = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        timeoutMs
      );

      if (!res.ok) {
        const info = await parseGeminiErrorResponse(res);
        emitStatus({
          stage: 'text',
          state: 'error',
          model,
          status: res.status,
          detail: info.message,
          daily: info.daily,
          retrySec: info.retrySec,
        });
        if (res.status === 429) {
          usage.rateLimited += 1;
          saw429 = true;
          lastRateInfo = info;
          lastReason = `HTTP_429:${info.daily ? 'DAILY ' : ''}${info.message}`;
          continue;
        }
        if (res.status === 401 || res.status === 403) {
          return { ok: false, text: cleanOriginal, reason: `INVALID_API_KEY:${res.status}` };
        }
        lastReason = `HTTP_${res.status}:${info.message}`;
        continue;
      }

      const data = await res.json();
      const parts = data?.candidates?.[0]?.content?.parts || [];
      let rawReply = parts.map((p) => p?.text || '').join('').trim();

      // If a mock or model returned JSON {"replyAr":"..."}, unwrap cleanly
      if (rawReply.startsWith('{') && rawReply.endsWith('}')) {
        try {
          const j = JSON.parse(rawReply);
          rawReply = String((isArabic ? j.replyAr || j.text : j.replyEn || j.text) || rawReply).trim();
        } catch {}
      }

      const cleanedReply = rawReply
        .replace(/^["'«»]+|["'«»]+$/g, '')
        .replace(/[*_`#]/g, '')
        .replace(/\s+/g, ' ')
        .trim();

      if (!cleanedReply) {
        lastReason = `EMPTY_RESPONSE:${model}`;
        continue;
      }

      if (!areNumbersPreserved(cleanOriginal, cleanedReply)) {
        emitStatus({ stage: 'text', state: 'error', model, status: 200, detail: 'NUMBER_GUARD_FALLBACK' });
        return { ok: false, text: cleanOriginal, reason: 'NUMBER_GUARD_FALLBACK' };
      }

      cachedWorkingModel = model;
      emitStatus({ stage: 'text', state: 'ok', model, ms: Date.now() - startedAt });
      return { ok: true, text: cleanedReply, model };
    } catch (err) {
      const why = String(err?.name === 'AbortError' ? 'TIMEOUT' : err?.message || 'NETWORK');
      emitStatus({ stage: 'text', state: 'error', model, status: 0, detail: why });
      lastReason = why;
    }
  }

  if (saw429 && lastRateInfo) {
    const coolSec = lastRateInfo.daily ? 30 * 60 : Math.max(20, lastRateInfo.retrySec || 60);
    textCooldownUntil = Date.now() + coolSec * 1000;
    textCooldownReason = `${lastRateInfo.daily ? 'DAILY ' : ''}${lastRateInfo.quotaId || ''}`.trim();
  }

  return { ok: false, text: cleanOriginal, reason: lastReason };
};

export const GENERAL_CHAT_FALLBACK_AR = 'معلش، مش قادر أرد دلوقتي.';
export const GENERAL_CHAT_FALLBACK_EN = 'Sorry, I cannot reply right now.';

/**
 * Direct General Conversational Handler (for any speech that is NOT an expense/balance/app command):
 * Sends the user's message directly to Gemini Flash-Lite (thinkingBudget: 0, zero snapshot bloat)
 * to reply in warm, natural Egyptian Arabic in at most 2-3 short sentences.
 * On any failure or offline state, returns: "معلش، مش قادر أرد دلوقتي."
 */
export const answerGeneralWithGemini = async (
  userText,
  { apiKey = '', enabled = true, isArabic = true, history = [], timeoutMs = GEMINI_TIMEOUT_MS } = {}
) => {
  const cleanKey = String(apiKey || '').trim();
  const cleanText = String(userText || '').trim();
  const fallbackText = isArabic ? GENERAL_CHAT_FALLBACK_AR : GENERAL_CHAT_FALLBACK_EN;

  if (!enabled || !cleanKey || !cleanText) {
    return { ok: false, text: fallbackText, reason: 'DISABLED' };
  }

  if (Date.now() < textCooldownUntil) {
    emitStatus({
      stage: 'text',
      state: 'cooldown',
      sec: Math.ceil((textCooldownUntil - Date.now()) / 1000),
      detail: textCooldownReason,
    });
    return { ok: false, text: fallbackText, reason: `HTTP_429:COOLDOWN ${textCooldownReason}`.trim() };
  }

  const systemPrompt = isArabic
    ? [
        'أنت مساعد صوتي ذكي مصري ودود ولطيف داخل تطبيق "مصروفي T 1000".',
        'رد على كلام المستخدم مباشرة بالعامية المصرية الطبيعية بأسلوب ودود ومختصر جداً ومناسب للنطق الصوتي، في جملتين أو تلاتة بالكتير.',
        'اكتب الرد الصافي فقط بدون أي نجوم أو عناوين أو قوائم نقطية أو علامات تنصيص.',
      ].join('\n')
    : [
        'You are a warm, friendly voice assistant inside "Masrofy T 1000".',
        'Reply warmly and concisely in natural spoken English in at most 2-3 short sentences suitable for TTS speech, with no markdown or bullet points.',
      ].join('\n');

  const contents = [];
  const recentHistory = (history || []).slice(-4);
  for (const turn of recentHistory) {
    if (!turn?.text) continue;
    contents.push({
      role: turn.role === 'user' ? 'user' : 'model',
      parts: [{ text: String(turn.text) }],
    });
  }
  contents.push({
    role: 'user',
    parts: [{ text: cleanText }],
  });

  const candidateModels =
    cachedWorkingModel && FAST_GEMINI_MODELS.includes(cachedWorkingModel)
      ? [cachedWorkingModel, ...FAST_GEMINI_MODELS.filter((m) => m !== cachedWorkingModel)]
      : FAST_GEMINI_MODELS;

  let lastReason = 'OFFLINE';
  let lastRateInfo = null;
  let saw429 = false;

  for (const model of candidateModels) {
    const is25Model = /2\.5/i.test(model);
    const payload = {
      system_instruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: {
        temperature: 0.6,
        maxOutputTokens: 220,
        ...(is25Model ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
      },
    };

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(cleanKey)}`;
    const startedAt = Date.now();
    emitStatus({ stage: 'text', state: 'start', model });
    usage.text += 1;

    try {
      const res = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        timeoutMs
      );

      if (!res.ok) {
        const info = await parseGeminiErrorResponse(res);
        emitStatus({
          stage: 'text',
          state: 'error',
          model,
          status: res.status,
          detail: info.message,
          daily: info.daily,
          retrySec: info.retrySec,
        });
        if (res.status === 429) {
          usage.rateLimited += 1;
          saw429 = true;
          lastRateInfo = info;
          lastReason = `HTTP_429:${info.daily ? 'DAILY ' : ''}${info.message}`;
          continue;
        }
        if (res.status === 401 || res.status === 403) {
          return { ok: false, text: fallbackText, reason: `INVALID_API_KEY:${res.status}` };
        }
        lastReason = `HTTP_${res.status}:${info.message}`;
        continue;
      }

      const data = await res.json();
      const parts = data?.candidates?.[0]?.content?.parts || [];
      let rawReply = parts.map((p) => p?.text || '').join('').trim();

      if (rawReply.startsWith('{') && rawReply.endsWith('}')) {
        try {
          const j = JSON.parse(rawReply);
          rawReply = String((isArabic ? j.replyAr || j.text : j.replyEn || j.text) || rawReply).trim();
        } catch {}
      }

      const cleanedReply = rawReply
        .replace(/^["'«»]+|["'«»]+$/g, '')
        .replace(/[*_`#]/g, '')
        .replace(/\s+/g, ' ')
        .trim();

      if (!cleanedReply) {
        lastReason = `EMPTY_RESPONSE:${model}`;
        continue;
      }

      cachedWorkingModel = model;
      emitStatus({ stage: 'text', state: 'ok', model, ms: Date.now() - startedAt });
      return { ok: true, text: cleanedReply, model };
    } catch (err) {
      const why = String(err?.name === 'AbortError' ? 'TIMEOUT' : err?.message || 'NETWORK');
      emitStatus({ stage: 'text', state: 'error', model, status: 0, detail: why });
      lastReason = why;
    }
  }

  if (saw429 && lastRateInfo) {
    const coolSec = lastRateInfo.daily ? 30 * 60 : Math.max(20, lastRateInfo.retrySec || 60);
    textCooldownUntil = Date.now() + coolSec * 1000;
    textCooldownReason = `${lastRateInfo.daily ? 'DAILY ' : ''}${lastRateInfo.quotaId || ''}`.trim();
  }

  return { ok: false, text: fallbackText, reason: lastReason };
};

/**
 * Main Hybrid Conversational Entry Point:
 * 1. Local engine checks app commands (CLOSE_APP) and calculates exact financial replies (balances/expenses).
 * 2. For financial replies: sends the calculated reply to Gemini to rephrase warmly & concisely in Egyptian Arabic
 *    WITHOUT changing any number; if Gemini fails/offline, speaks the original reply as-is.
 * 3. For non-financial speech (not about expenses or balance): sends directly to Gemini to reply in warm,
 *    concise Egyptian Arabic (2-3 sentences max); if Gemini fails/offline, says "معلش، مش قادر أرد دلوقتي."
 */
export const answerHybridQuestion = async (
  questionText,
  contextData = {},
  convState = null,
  { apiKey = '', enabled = true, alwaysUseGemini = true } = {}
) => {
  const isArabic = (contextData?.language || 'ar') === 'ar';
  const clean = String(questionText || '').trim();

  // 1. Always compute the deterministic local reply FIRST
  const quickLocal = answerConversationalQuestion(clean, contextData, convState);
  if (quickLocal.action === 'CLOSE_APP' || quickLocal.intent === 'empty') {
    return { ...quickLocal, source: 'local' };
  }

  const cleanKey = String(apiKey || '').trim();
  const isFinancialCommand = Boolean(quickLocal.ok && quickLocal.intent && quickLocal.intent !== 'unknown');

  // 2A. Speech IS an expense or balance query:
  if (isFinancialCommand) {
    if (!enabled || !cleanKey) {
      return { ...quickLocal, source: 'local' };
    }
    if (alwaysUseGemini === false) {
      emitStatus({ stage: 'route', state: 'local_saver', detail: quickLocal.intent });
      return { ...quickLocal, source: 'local_saver' };
    }

    const originalReply = isArabic ? quickLocal.answerAr : quickLocal.answerEn;
    const rephrased = await rephraseAnswerWithGemini(originalReply, clean, {
      apiKey: cleanKey,
      enabled,
      isArabic,
    });

    if (rephrased.ok && rephrased.text) {
      const updatedHistory = (quickLocal.nextState?.history || []).slice();
      if (updatedHistory.length > 0 && updatedHistory[updatedHistory.length - 1].role === 'assistant') {
        updatedHistory[updatedHistory.length - 1] = {
          ...updatedHistory[updatedHistory.length - 1],
          text: rephrased.text,
        };
      }
      return {
        ...quickLocal,
        originalAnswerAr: quickLocal.answerAr,
        originalAnswerEn: quickLocal.answerEn,
        answerAr: isArabic ? rephrased.text : quickLocal.answerAr,
        answerEn: isArabic ? quickLocal.answerEn : rephrased.text,
        spokenText: rephrased.text,
        source: 'gemini_rephrased',
        model: rephrased.model,
        nextState: quickLocal.nextState
          ? { ...quickLocal.nextState, history: updatedHistory }
          : quickLocal.nextState,
      };
    }

    // Gemini failed, offline, or number guard triggered -> return original local answer as-is!
    return {
      ...quickLocal,
      source: 'local_fallback',
      fallbackReason: rephrased.reason || 'OFFLINE',
    };
  }

  // 2B. Speech is NOT an expense or balance command -> send directly to Gemini for a friendly 2-3 sentence Egyptian Arabic reply!
  // If Gemini fails, is disabled, or there is no internet, say: "معلش، مش قادر أرد دلوقتي."
  const chatRes = await answerGeneralWithGemini(clean, {
    apiKey: cleanKey,
    enabled,
    isArabic,
    history: convState?.history || [],
  });

  const finalText = chatRes.ok && chatRes.text
    ? chatRes.text
    : (isArabic ? GENERAL_CHAT_FALLBACK_AR : GENERAL_CHAT_FALLBACK_EN);

  const nextHistory = [
    ...(convState?.history || []).slice(-10),
    { role: 'user', text: clean },
    { role: 'assistant', text: finalText },
  ];

  return {
    ok: chatRes.ok,
    intent: 'general_chat',
    source: chatRes.ok ? 'gemini_chat' : 'local_fallback',
    model: chatRes.model || undefined,
    fallbackReason: chatRes.ok ? undefined : (chatRes.reason || 'OFFLINE'),
    answerAr: isArabic ? finalText : (chatRes.ok ? finalText : GENERAL_CHAT_FALLBACK_AR),
    answerEn: isArabic ? (chatRes.ok ? finalText : GENERAL_CHAT_FALLBACK_EN) : finalText,
    spokenText: finalText,
    nextState: {
      ...(convState || {}),
      lastQuery: clean,
      lastIntent: 'general_chat',
      history: nextHistory,
    },
  };
};

/**
 * Generates natural human-sounding speech (raw 16-bit PCM 24kHz mono base64)
 * using Gemini's native TTS model (gemini-2.5-flash-preview-tts).
 * Supported voices: 'Orus' (warm natural male), 'Kore' (warm natural female).
 */
export const synthesizeGeminiHumanVoice = async (
  text,
  { apiKey = '', voiceName = 'Orus', isArabic = true } = {}
) => {
  const cleanKey = String(apiKey || '').trim();
  const cleanText = String(text || '').replace(/[*_`#✨🎙️🔄✅🔍⚡]/g, '').trim();
  if (!cleanKey || !cleanText || voiceName === 'device') {
    return { ok: false };
  }

  // Skip the network entirely while Google's voice quota is exhausted (saves quota & avoids long waits)
  if (Date.now() < ttsCooldownUntil) {
    const sec = Math.ceil((ttsCooldownUntil - Date.now()) / 1000);
    emitStatus({ stage: 'tts', state: 'cooldown', sec, detail: ttsCooldownReason });
    return { ok: false, status: 429, reason: `HTTP_429:COOLDOWN ${ttsCooldownReason}`.trim(), cooldownSec: sec };
  }

  // Short TTS framing prefix is REQUIRED by gemini-2.5-flash-preview-tts so it reads questions/statements aloud instead of rejecting with HTTP 400
  const ttsPrompt = isArabic ? `اقرأ التالي بصوت طبيعي: ${cleanText}` : `Say naturally: ${cleanText}`;
  const payload = {
    contents: [{ parts: [{ text: ttsPrompt }] }],
    generationConfig: {
      responseModalities: ['AUDIO'],
      speechConfig: {
        voiceConfig: {
          prebuiltVoiceConfig: {
            voiceName: voiceName === 'Kore' ? 'Kore' : 'Orus',
          },
        },
      },
    },
  };

  const ttsCandidates = [
    cachedWorkingTtsModel,
    ...GEMINI_TTS_MODELS.filter((m) => m !== cachedWorkingTtsModel),
  ];

  let lastFail = { ok: false, reason: 'UNAVAILABLE' };
  let lastRateInfo = null;

  for (const ttsModel of ttsCandidates) {
    const startedAt = Date.now();
    emitStatus({ stage: 'tts', state: 'start', model: ttsModel });
    usage.tts += 1;
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${ttsModel}:generateContent?key=${encodeURIComponent(cleanKey)}`;
      const res = await fetchWithTimeout(
        url,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        10000
      );

      if (!res.ok) {
        const info = await parseGeminiErrorResponse(res);
        emitStatus({
          stage: 'tts',
          state: 'error',
          model: ttsModel,
          status: res.status,
          detail: info.message,
          daily: info.daily,
          retrySec: info.retrySec,
        });
        if (res.status === 429) {
          usage.rateLimited += 1;
          lastRateInfo = info;
        }
        lastFail = {
          ok: false,
          status: res.status,
          reason: `HTTP_${res.status}:${info.daily ? 'DAILY ' : ''}${info.message}`,
          detail: info.message,
          daily: info.daily,
        };
        if (res.status === 404 || res.status === 429 || res.status === 500 || res.status === 503) {
          continue;
        }
        return lastFail;
      }

      const data = await res.json();
      const parts = data?.candidates?.[0]?.content?.parts || [];
      const audioPart = parts.find((p) => p?.inlineData?.data);
      if (!audioPart?.inlineData?.data) {
        emitStatus({ stage: 'tts', state: 'error', model: ttsModel, status: 200, detail: 'NO_AUDIO' });
        lastFail = { ok: false, reason: 'NO_AUDIO' };
        continue;
      }

      const mime = String(audioPart.inlineData.mimeType || '');
      const rateMatch = mime.match(/rate=(\d+)/i);
      const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;

      cachedWorkingTtsModel = ttsModel;
      emitStatus({ stage: 'tts', state: 'ok', model: ttsModel, ms: Date.now() - startedAt });
      return {
        ok: true,
        model: ttsModel,
        base64: audioPart.inlineData.data,
        sampleRate: Number.isFinite(sampleRate) && sampleRate >= 8000 ? sampleRate : 24000,
      };
    } catch (err) {
      const why = String(err?.name === 'AbortError' ? 'TIMEOUT' : err?.message || 'NETWORK');
      emitStatus({ stage: 'tts', state: 'error', model: ttsModel, status: 0, detail: why });
      lastFail = { ok: false, reason: why };
    }
  }

  if (lastFail?.status === 429 && lastRateInfo) {
    const coolSec = lastRateInfo.daily ? 30 * 60 : Math.max(20, lastRateInfo.retrySec || 60);
    ttsCooldownUntil = Date.now() + coolSec * 1000;
    ttsCooldownReason = `${lastRateInfo.daily ? 'DAILY ' : ''}${lastRateInfo.quotaId || ''}`.trim();
  }

  return lastFail;
};

/**
 * Uses Gemini (fast flash-lite / thinkingBudget=0) to extract structured expense fields
 * from free-form Egyptian Arabic or English voice dictation.
 * Strictly validates IDs against real app categories & payment methods and NEVER guesses cash.
 */
export const parseExpenseWithGemini = async (
  spokenText,
  {
    currentDraft = {},
    categories = [],
    paymentMethods = [],
    apiKey = '',
    enabled = true,
    isArabic = true,
    todayStr = '',
    yesterdayStr = '',
  } = {}
) => {
  const cleanKey = String(apiKey || '').trim();
  const cleanText = String(spokenText || '').trim();
  if (!enabled || !cleanKey || !cleanText) {
    return { ok: false };
  }

  const catList = (categories || [])
    .filter((c) => c && c.id && c.id !== 'switch' && c.id !== 'cc_pyd')
    .map((c) => ({ id: c.id, nameAr: c.nameAr || c.name, nameEn: c.name || c.nameAr }));

  const pmList = (paymentMethods || [])
    .filter((m) => m && m.id)
    .map((m) => ({
      id: m.id,
      nameAr: m.nameAr || m.displayName || m.name,
      accountType: m.accountType || 'account',
    }));

  const systemPrompt = [
    'You are an expense dictation parser for "Masrofy T 1000" (Egyptian Arabic & English).',
    'Extract ONLY explicitly mentioned fields from the user\'s speech and merge with CURRENT_DRAFT.',
    'STRICT RULES:',
    '1. amount: positive number or null.',
    '2. categoryId: MUST be an exact "id" from CATEGORIES below, or null if unclear.',
    '3. paymentMethodId: MUST be an exact "id" from PAYMENT_METHODS below, or null if not explicitly mentioned. NEVER guess "csh" (cash) if the user did not say cash/كاش/نقدي! If the user said "كريدت" or "فيزا" without specifying which card AND there are multiple credit cards in PAYMENT_METHODS, return null for paymentMethodId.',
    `4. date: "${yesterdayStr}" if user said امبارح/أمس/yesterday, otherwise "${todayStr}" or null.`,
    '5. note: short clean Arabic description of what was bought (without repeating the amount or card name), or null.',
    '6. Return STRICT JSON ONLY:',
    '{"amount":number|null,"categoryId":string|null,"paymentMethodId":string|null,"date":string|null,"note":string|null}',
    `CURRENT_DRAFT: ${JSON.stringify({
      amount: currentDraft?.amount || null,
      categoryId: currentDraft?.categoryId || null,
      paymentMethodId: currentDraft?.paymentMethod || null,
    })}`,
    `CATEGORIES: ${JSON.stringify(catList)}`,
    `PAYMENT_METHODS: ${JSON.stringify(pmList)}`,
  ].join('\n');

  try {
    const { parsed, model } = await callGeminiJson({
      apiKey: cleanKey,
      systemPrompt,
      userText: cleanText,
    });

    const validCatIds = new Set(catList.map((c) => c.id));
    const validPmIds = new Set(pmList.map((m) => m.id));

    const amount = Number(parsed?.amount);
    const validAmount = Number.isFinite(amount) && amount > 0 ? amount : null;
    const validCatId = parsed?.categoryId && validCatIds.has(parsed.categoryId) ? parsed.categoryId : null;
    const validPmId = parsed?.paymentMethodId && validPmIds.has(parsed.paymentMethodId) ? parsed.paymentMethodId : null;
    const validDate =
      typeof parsed?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date.trim())
        ? parsed.date.trim()
        : null;
    const validNote = typeof parsed?.note === 'string' && parsed.note.trim() ? parsed.note.trim() : null;

    if (!validAmount && !validCatId && !validPmId && !validNote) {
      return { ok: false };
    }

    return {
      ok: true,
      model,
      amount: validAmount,
      categoryId: validCatId,
      paymentMethodId: validPmId,
      date: validDate,
      note: validNote,
    };
  } catch {
    return { ok: false };
  }
};
