import { answerConversationalQuestion } from './smartFinancialQuery.js';

export const GEMINI_API_KEY_STORAGE = '@masrofy_t1000_gemini_api_key';
export const GEMINI_ENABLED_STORAGE = '@masrofy_t1000_gemini_enabled';

const FALLBACK_GEMINI_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash',
  'gemini-1.5-flash',
];
const GEMINI_TIMEOUT_MS = 20000;

let cachedWorkingModel = null;
let cachedDiscoveredModels = null;
let cachedDiscoveredForKey = '';

/**
 * Dynamically queries Google's official /v1beta/models endpoint for the exact models
 * enabled on the user's API key that support generateContent, ranked fastest-first.
 */
const discoverAvailableModels = async (cleanKey) => {
  if (cachedDiscoveredModels && cachedDiscoveredForKey === cleanKey && cachedDiscoveredModels.length > 0) {
    return cachedDiscoveredModels;
  }
  try {
    const listUrl = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(cleanKey)}`;
    const res = await fetchWithTimeout(listUrl, { method: 'GET' }, 10000);
    if (!res.ok) {
      if (res.status === 401 || res.status === 403 || res.status === 400) {
        const errBody = await res.text().catch(() => '');
        if (/api[_ ]?key/i.test(errBody) || res.status === 401 || res.status === 403) {
          throw new Error(`INVALID_API_KEY:${res.status}`);
        }
      }
      return FALLBACK_GEMINI_MODELS;
    }
    const data = await res.json();
    const models = (data?.models || [])
      .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => String(m.name || '').replace(/^models\//, ''))
      .filter((name) => name && /gemini/i.test(name) && !/(embedding|tts|image|vision|audio|live|computer-use|robotics|deep-research)/i.test(name));

    if (models.length === 0) {
      return FALLBACK_GEMINI_MODELS;
    }

    const scoreModel = (name) => {
      const n = name.toLowerCase();
      if (n === 'gemini-2.5-flash') return 100;
      if (n === 'gemini-2.5-flash-lite') return 95;
      if (n.includes('flash') && n.includes('2.5')) return 90;
      if (n.includes('flash') && n.includes('3')) return 88;
      if (n.includes('flash-latest')) return 85;
      if (n.includes('flash') && !n.includes('exp')) return 80;
      if (n.includes('flash')) return 70;
      if (n.includes('pro') && !n.includes('exp')) return 50;
      return 30;
    };

    const ranked = [...new Set(models)].sort((a, b) => scoreModel(b) - scoreModel(a)).slice(0, 6);
    cachedDiscoveredModels = ranked;
    cachedDiscoveredForKey = cleanKey;
    return ranked;
  } catch (err) {
    if (String(err?.message || '').startsWith('INVALID_API_KEY')) {
      throw err;
    }
    return FALLBACK_GEMINI_MODELS;
  }
};

/**
 * Builds a compact, privacy-safe aggregate snapshot (NO transaction notes, NO card/account numbers).
 * Used only to ground Gemini's natural Egyptian Arabic phrasing in real numbers.
 */
const buildPrivacySafeSnapshot = (contextData = {}) => {
  const {
    balances = {},
    allExpenseCategories = [],
    allPaymentMethods = [],
    budgetStatus = {},
    currency = { symbol: 'ج.م' },
    todayAndYesterdayTotals = {},
  } = contextData;

  const categories = (allExpenseCategories || []).map((c) => c.nameAr || c.name).filter(Boolean);
  const accounts = (allPaymentMethods || [])
    .map((m) => `${m.nameAr || m.displayName || m.name} (${m.accountType || 'account'})`)
    .filter(Boolean);

  return {
    currency: currency?.symbol || 'ج.م',
    todayTotal: Number(todayAndYesterdayTotals?.todayTotal || 0),
    yesterdayTotal: Number(todayAndYesterdayTotals?.yesterdayTotal || 0),
    monthSpent: Number(balances?.realTotalSpent || 0),
    grossLiquid: Number(balances?.totalBalance || 0),
    creditDebt: Number(balances?.totalCreditDebt || 0),
    netAvailable: Number(balances?.netAvailable ?? ((balances?.totalBalance || 0) - (balances?.totalCreditDebt || 0))),
    budgetLimit: Number(budgetStatus?.budget || balances?.monthlyBudget || 0),
    budgetUsedPercent: Number(budgetStatus?.percentage || 0),
    categories,
    accounts,
  };
};

const buildSystemPrompt = (snapshot, isArabic) => {
  const langRule = isArabic
    ? 'أجب بالعامية المصرية الطبيعية الودودة والمختصرة (جملتين أو ثلاث كحد أقصى لتكون مريحة عند قراءتها بالصوت).'
    : 'Reply in brief, friendly, natural English (2-3 sentences max, voice-friendly).';

  return [
    'You are the conversational intelligence layer inside "Masrofy T 1000", a personal finance app.',
    langRule,
    'CRITICAL RULES:',
    '1. NEVER invent transactions or fabricate numbers. You only have the aggregate snapshot below.',
    '2. If the user asks a specific financial query that requires querying individual transactions, dates, categories, cards, comparisons, or projections (like "صرفت كام على الأكل؟", "آخر مرة حطيت بنزين إمتى؟", "قارن الشهر ده باللي فات", "أكبر 5 عمليات", "صرفت كام بالكريدت؟", "هل أقدر أوفر 2000 جنيه؟"), set "mode": "LOCAL_ENGINE" and translate their colloquial Egyptian Arabic speech into a clean canonical Egyptian Arabic question in "canonicalQuestionAr" using the user\'s EXACT category/account names from the snapshot.',
    '3. If the user asks to close/exit the app (e.g. "تمام اقفل البرنامج", "اقفل التطبيق", "خلاص اقفل"), set "mode": "CLOSE_APP".',
    '4. If the user asks general financial advice, greets you, chats casually, or asks a broad question answerable directly from the aggregate snapshot (today/yesterday/month total, remaining liquidity, credit debt, budget %), set "mode": "DIRECT_REPLY" and write a warm, concise reply in "replyAr" and "replyEn".',
    '5. Always return STRICT JSON ONLY matching this schema:',
    '{"mode":"LOCAL_ENGINE"|"DIRECT_REPLY"|"CLOSE_APP","canonicalQuestionAr":"string","replyAr":"string","replyEn":"string"}',
    `USER AGGREGATE SNAPSHOT (privacy-safe, no notes): ${JSON.stringify(snapshot)}`,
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
    const payload = {
      ...(systemPrompt
        ? { system_instruction: { parts: [{ text: systemPrompt }] } }
        : {}),
      contents,
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 1024,
        responseMimeType: 'application/json',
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
