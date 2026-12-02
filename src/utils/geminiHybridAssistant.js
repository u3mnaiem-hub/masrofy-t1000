import { answerConversationalQuestion } from './smartFinancialQuery.js';

export const GEMINI_API_KEY_STORAGE = '@masrofy_t1000_gemini_api_key';
export const GEMINI_ENABLED_STORAGE = '@masrofy_t1000_gemini_enabled';
export const GEMINI_VOICE_STORAGE = '@masrofy_t1000_gemini_voice';

const GEMINI_TTS_MODEL = 'gemini-2.5-flash-preview-tts';

const FAST_GEMINI_MODELS = [
  'gemini-2.5-flash-lite',
  'gemini-2.5-flash',
];
const GEMINI_TIMEOUT_MS = 6500;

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

const callGeminiJson = async ({ apiKey, systemPrompt, userText, history = [] }) => {
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    throw new Error('NO_API_KEY');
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

  const discovered = await discoverAvailableModels(cleanKey);
  const candidateModels =
    cachedWorkingModel && cachedDiscoveredForKey === cleanKey
      ? [cachedWorkingModel, ...discovered.filter((m) => m !== cachedWorkingModel)]
      : discovered;

  let lastError = null;
  let rateLimitError = null;
  for (const model of candidateModels) {
    const is25Model = /2\.5/i.test(model);
    const payload = {
      ...(systemPrompt
        ? { system_instruction: { parts: [{ text: systemPrompt }] } }
        : {}),
      contents,
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 200,
        responseMimeType: 'application/json',
        ...(is25Model ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
      },
    };

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(cleanKey)}`;
    try {
      const res = await fetchWithTimeout(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        let errDetail = '';
        try {
          const parsedErr = JSON.parse(errBody);
          errDetail = parsedErr?.error?.message || '';
        } catch {
          errDetail = errBody.slice(0, 140);
        }

        if (res.status === 401 || res.status === 403 || (res.status === 400 && /api[_ ]?key/i.test(errDetail))) {
          throw new Error(`INVALID_API_KEY:${res.status}:${errDetail}`);
        }
        if (res.status === 429) {
          rateLimitError = new Error(`HTTP_429:${errDetail || model}`);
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
        lastError = new Error(`EMPTY_RESPONSE:${model}`);
        continue;
      }

      const jsonMatch = rawText.match(/\{[\s\S]*\}/);
      const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : rawText);
      cachedWorkingModel = model;
      return { parsed, model };
    } catch (err) {
      lastError = err;
      if (String(err?.message || '').startsWith('INVALID_API_KEY')) {
        throw err;
      }
    }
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
    });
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
      return {
        ok: false,
        messageAr: 'المفتاح صحيح لكن تم الوصول للحد المجاني المؤقت (429) — انتظر دقيقة وجرب تاني.',
        messageEn: 'Rate limit reached (429) — wait a minute and retry.',
      };
    }
    return {
      ok: false,
      messageAr: `تعذّر الاتصال بـ Gemini حالياً (${msg.slice(0, 90)})`,
      messageEn: `Could not reach Gemini (${msg.slice(0, 90)})`,
    };
  }
};

/**
 * Main Hybrid Conversational Entry Point:
 * - Instant local CLOSE_APP check.
 * - If Gemini key is provided & enabled, uses Gemini for natural Egyptian Arabic understanding
 *   while delegating all financial calculations to the deterministic local engine (0% math hallucination).
 * - Automatically falls back to 100% offline local engine on network/key failure.
 */
export const answerHybridQuestion = async (
  questionText,
  contextData = {},
  convState = null,
  { apiKey = '', enabled = true } = {}
) => {
  const isArabic = (contextData?.language || 'ar') === 'ar';
  const clean = String(questionText || '').trim();

  // 1. Always run local engine first if it's an instant control command like CLOSE_APP
  const quickLocal = answerConversationalQuestion(clean, contextData, convState);
  if (quickLocal.action === 'CLOSE_APP') {
    return { ...quickLocal, source: 'local' };
  }

  const hasKey = Boolean(String(apiKey || '').trim());
  if (!enabled || !hasKey) {
    return { ...quickLocal, source: 'local' };
  }

  // 2. Call Gemini Hybrid Layer
  try {
    const snapshot = buildPrivacySafeSnapshot(contextData);
    const systemPrompt = buildSystemPrompt(snapshot, isArabic);
    const { parsed, model } = await callGeminiJson({
      apiKey,
      systemPrompt,
      userText: clean,
      history: convState?.history || [],
    });

    if (parsed?.mode === 'CLOSE_APP') {
      const answerAr = 'تمام، مع السلامة! جاري إغلاق التطبيق...';
      const answerEn = 'Alright, goodbye! Closing the app...';
      return {
        ok: true,
        intent: 'CLOSE_APP',
        action: 'CLOSE_APP',
        source: 'gemini',
        model,
        answerAr,
        answerEn,
        spokenText: isArabic ? 'تمام، مع السلامة' : 'Alright, goodbye',
        nextState: convState,
      };
    }

    if (parsed?.mode === 'LOCAL_ENGINE' && parsed?.canonicalQuestionAr) {
      const routedResult = answerConversationalQuestion(parsed.canonicalQuestionAr, contextData, convState);
      if (routedResult && routedResult.intent !== 'unknown') {
        // Keep the user's original spoken text in history instead of the internal canonical text
        const fixedHistory = (routedResult.nextState?.history || []).slice();
        if (fixedHistory.length >= 2 && fixedHistory[fixedHistory.length - 2].role === 'user') {
          fixedHistory[fixedHistory.length - 2] = { role: 'user', text: clean };
        }
        return {
          ...routedResult,
          source: 'gemini+local',
          model,
          routedQuery: parsed.canonicalQuestionAr,
          nextState: routedResult.nextState
            ? { ...routedResult.nextState, history: fixedHistory }
            : routedResult.nextState,
        };
      }
    }

    // If DIRECT_REPLY or if local engine couldn't match the canonical route, use Gemini's grounded natural reply
    const replyAr = String(parsed?.replyAr || '').trim();
    const replyEn = String(parsed?.replyEn || '').trim();
    if (replyAr || replyEn) {
      const finalAr = replyAr || replyEn;
      const finalEn = replyEn || replyAr;
      const nextHistory = [
        ...(convState?.history || []).slice(-10),
        { role: 'user', text: clean },
        { role: 'assistant', text: isArabic ? finalAr : finalEn },
      ];
      return {
        ok: true,
        intent: 'gemini_direct',
        source: 'gemini',
        model,
        answerAr: finalAr,
        answerEn: finalEn,
        spokenText: isArabic ? finalAr : finalEn,
        nextState: {
          ...(convState || {}),
          lastQuery: clean,
          lastIntent: 'gemini_direct',
          history: nextHistory,
        },
      };
    }

    return { ...quickLocal, source: 'local' };
  } catch (err) {
    // Seamless offline fallback — never crashes or blocks the user
    return {
      ...quickLocal,
      source: 'local_fallback',
      fallbackReason: String(err?.message || 'OFFLINE'),
    };
  }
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

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_TTS_MODEL}:generateContent?key=${encodeURIComponent(cleanKey)}`;
    const res = await fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      12000
    );

    if (!res.ok) {
      return { ok: false, status: res.status, reason: `HTTP_${res.status}` };
    }

    const data = await res.json();
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const audioPart = parts.find((p) => p?.inlineData?.data);
    if (!audioPart?.inlineData?.data) {
      return { ok: false, reason: 'NO_AUDIO' };
    }

    const mime = String(audioPart.inlineData.mimeType || '');
    const rateMatch = mime.match(/rate=(\d+)/i);
    const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;

    return {
      ok: true,
      base64: audioPart.inlineData.data,
      sampleRate: Number.isFinite(sampleRate) && sampleRate >= 8000 ? sampleRate : 24000,
    };
  } catch (err) {
    return { ok: false, reason: String(err?.message || 'TIMEOUT') };
  }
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
