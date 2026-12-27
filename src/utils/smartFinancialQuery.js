/**
 * Masrofy T 1000 — Local Offline Conversational Financial Query Engine (Phase 1 + Phase 2)
 * - 100% local, dependency-free, zero external AI/LLM/cloud APIs.
 * - Strictly read-only over real ExpenseContext data (transactions, archivedMonths, balances,
 *   allExpenseCategories, allPaymentMethods).
 * - Never fabricates amounts, transactions, categories, accounts, balances, or archived history.
 * - Strictly excludes internal transfers ('switch'), credit card payments ('cc_pyd'), and 'income' from expenses.
 * - Respects Masrofy's flexible fiscal month cycle (cycleStartDate -> cycleEndDate).
 */

import {
  normalizeArabicText,
  stripArabicDefiniteArticle,
  extractAmountFromText,
} from './smartVoiceFlow.js';

const pad2 = (n) => String(n).padStart(2, '0');

export const toISODate = (d) => {
  const dt = d instanceof Date ? d : new Date();
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
};

export const addDaysISO = (baseDate, deltaDays) => {
  const dt = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + deltaDays);
  return toISODate(dt);
};

export const formatMoneyLocal = (num) => {
  const val = Math.round(parseFloat(num) || 0);
  return val.toLocaleString('en-US');
};

/**
 * Matches ExpenseContext.js accounting rule:
 * Only real consumer expenses count toward spending (excludes income, switch transfers, and cc_pyd).
 */
export const isRealExpense = (tx) => {
  if (!tx || typeof tx !== 'object') return false;
  if (tx.type === 'income' || tx.categoryId === 'incomings') return false;
  if (tx.type === 'switch' || tx.categoryId === 'switch') return false;
  if (tx.type === 'cc_pyd' || tx.categoryId === 'cc_pyd') return false;
  return (tx.type || 'expense') === 'expense';
};

/**
 * Collects all transactions across current cycle + archivedMonths, deduplicated by id.
 */
export const collectAllTransactions = (currentTransactions = [], archivedMonths = []) => {
  const seen = new Set();
  const merged = [];

  const pushUnique = (tx) => {
    if (!tx || typeof tx !== 'object') return;
    const key = tx.id || `${tx.date}_${tx.amount}_${tx.categoryId}_${tx.note || ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    merged.push(tx);
  };

  (Array.isArray(currentTransactions) ? currentTransactions : []).forEach(pushUnique);
  (Array.isArray(archivedMonths) ? archivedMonths : []).forEach((arch) => {
    if (Array.isArray(arch?.transactions)) {
      arch.transactions.forEach(pushUnique);
    }
  });

  return merged.sort((a, b) => {
    const cmp = (b.date || '').localeCompare(a.date || '');
    if (cmp !== 0) return cmp;
    return (b.createdAt || 0) - (a.createdAt || 0);
  });
};

/**
 * Parses Egyptian Arabic & English date ranges from a natural question.
 */
export const parseDateRangeFromQuestion = (
  rawText = '',
  { balances = {}, archivedMonths = [], now = new Date() } = {}
) => {
  const norm = normalizeArabicText(rawText).toLowerCase();
  const todayStr = toISODate(now);
  const yesterdayStr = addDaysISO(now, -1);

  // 1. Yesterday
  if (/(امبارح|امس|البارحه|البارحة|yesterday)/i.test(norm)) {
    return {
      key: 'yesterday',
      explicit: true,
      startDate: yesterdayStr,
      endDate: yesterdayStr,
      daysCount: 1,
      labelAr: `أمس (${yesterdayStr})`,
      labelEn: `yesterday (${yesterdayStr})`,
      source: 'all',
    };
  }

  // 2. Today
  if (/(النهارده|النهاردة|اليوم|today)/i.test(norm) && !/(متوسط.*يومي|اليوميه|اليومية)/i.test(norm)) {
    return {
      key: 'today',
      explicit: true,
      startDate: todayStr,
      endDate: todayStr,
      daysCount: 1,
      labelAr: `اليوم (${todayStr})`,
      labelEn: `today (${todayStr})`,
      source: 'all',
    };
  }

  // 3. Last N days (e.g., "آخر 3 أيام", "آخر 7 أيام", "آخر 30 يوم", "last 7 days")
  const lastNDaysMatch =
    norm.match(/(?:اخر|خلال)\s+(\d+|تلات|تلاته|ثلاث|ثلاثه|سبع|سبعه|عشر|عشره|تلاتين|ثلاثين)\s*(?:يوم|ايام)/i) ||
    norm.match(/last\s+(\d+)\s*days?/i);
  if (lastNDaysMatch) {
    const rawNum = lastNDaysMatch[1];
    const parsedN = parseInt(rawNum, 10) || extractAmountFromText(rawNum) || 7;
    const n = Math.max(1, Math.min(365, Math.round(parsedN)));
    const startDate = addDaysISO(now, -(n - 1));
    return {
      key: 'last_n_days',
      explicit: true,
      startDate,
      endDate: todayStr,
      daysCount: n,
      labelAr: `آخر ${n} ${n <= 10 && n >= 3 ? 'أيام' : 'يوم'}`,
      labelEn: `the last ${n} days`,
      source: 'all',
    };
  }

  // 4. Last week / This week (7-day window)
  if (/(اخر اسبوع|الاسبوع ده|الاسبوع الحالي|اسبوع ده|this week|last week)/i.test(norm)) {
    const startDate = addDaysISO(now, -6);
    return {
      key: 'this_week',
      explicit: true,
      startDate,
      endDate: todayStr,
      daysCount: 7,
      labelAr: 'آخر 7 أيام (هذا الأسبوع)',
      labelEn: 'this week (last 7 days)',
      source: 'all',
    };
  }

  // 5. Previous archived fiscal month ("الشهر اللي فات", "الشهر السابق", "last month")
  if (/(الشهر اللي فات|الشهر السابق|الشهر الماضي|last month|previous month)/i.test(norm)) {
    const prevArch = Array.isArray(archivedMonths) && archivedMonths.length > 0 ? archivedMonths[0] : null;
    if (!prevArch) {
      return {
        key: 'last_month',
        explicit: true,
        missingArchive: true,
        labelAr: 'الشهر السابق',
        labelEn: 'previous month',
        source: 'archive',
      };
    }
    return {
      key: 'last_month',
      explicit: true,
      startDate: prevArch.cycleStartDate || '',
      endDate: prevArch.cycleEndDate || '',
      archive: prevArch,
      labelAr: `الشهر السابق (${prevArch.cycleStartDate} ← ${prevArch.cycleEndDate})`,
      labelEn: `previous month (${prevArch.cycleStartDate} → ${prevArch.cycleEndDate})`,
      source: 'archive',
    };
  }

  // 6. Year to date ("من أول السنة", "السنة دي", "this year")
  if (/(من اول السنه|اول السنه|السنه دي|العام الحالي|السنه الحاليه|this year|year to date|ytd)/i.test(norm)) {
    const yearStart = `${now.getFullYear()}-01-01`;
    return {
      key: 'this_year',
      explicit: true,
      startDate: yearStart,
      endDate: todayStr,
      labelAr: `من أول سنة ${now.getFullYear()}`,
      labelEn: `year-to-date (${now.getFullYear()})`,
      source: 'all',
    };
  }

  // 7. Current fiscal month (explicit or default)
  const isExplicitMonth = /(من اول الشهر|الشهر ده|الشهر الحالي|هذا الشهر|this month)/i.test(norm);
  return {
    key: 'this_month',
    explicit: isExplicitMonth,
    startDate: balances?.cycleStartDate || todayStr,
    endDate: todayStr,
    daysCount: Math.max(1, balances?.daysElapsed || 1),
    labelAr: balances?.cycleStartDate
      ? `الشهر المالي الحالي (من ${balances.cycleStartDate})`
      : 'الشهر المالي الحالي',
    labelEn: balances?.cycleStartDate
      ? `current fiscal month (since ${balances.cycleStartDate})`
      : 'current fiscal month',
    source: 'current_cycle',
  };
};

/**
 * Selects real expenses for a parsed date range without double-counting.
 */
export const getExpensesForDateRange = (
  range,
  { currentTransactions = [], archivedMonths = [] } = {}
) => {
  if (!range || range.missingArchive) return [];

  if (range.source === 'current_cycle') {
    return (Array.isArray(currentTransactions) ? currentTransactions : []).filter(isRealExpense);
  }

  if (range.source === 'archive' && range.archive) {
    const archTxs = Array.isArray(range.archive.transactions) ? range.archive.transactions : [];
    return archTxs.filter(isRealExpense);
  }

  const allTxs = collectAllTransactions(currentTransactions, archivedMonths);
  return allTxs.filter((tx) => {
    if (!isRealExpense(tx)) return false;
    const d = tx.date || '';
    if (range.startDate && d < range.startDate) return false;
    if (range.endDate && d > range.endDate) return false;
    return true;
  });
};

// Specific note-level Egyptian Arabic keywords (used when user asks about a sub-item like "بنزين" or "سوبر ماركت" or "مطاعم")
const NOTE_KEYWORD_PATTERNS = [
  { key: 'fuel', labelAr: 'البنزين', labelEn: 'fuel/gas', regex: /(بنزين|سولار|تفويل|وقود|محطه|gas|fuel)/i },
  { key: 'supermarket', labelAr: 'السوبر ماركت', labelEn: 'supermarket', regex: /(سوبر\s*ماركت|هايبر|بقاله|كارفور|كازيون|supermarket|grocery)/i },
  { key: 'restaurants', labelAr: 'المطاعم', labelEn: 'restaurants', regex: /(مطعم|مطاعم|كافيه|دليفري|تيك اواي|restaurant|cafe|dining)/i },
  { key: 'pharmacy', labelAr: 'الصيدلية والأدوية', labelEn: 'pharmacy/medicine', regex: /(صيدليه|ادويه|دواء|علاج|pharmacy|medicine)/i },
];

// Whole-word Egyptian Arabic synonyms mapped to standard category IDs (safe against substring false positives like "نت" inside "كانت")
const QUESTION_CATEGORY_SYNONYMS = {
  food: ['اكل', 'طعام', 'مطعم', 'مطاعم', 'غداء', 'غدا', 'عشاء', 'عشا', 'فطار', 'سوبر', 'ماركت', 'بقاله', 'قهوه', 'food', 'groceries', 'restaurant'],
  trns: ['بنزين', 'سولار', 'وقود', 'مواصلات', 'اوبر', 'كريم', 'تاكسي', 'مترو', 'تذكره', 'transport', 'fuel', 'gas', 'uber'],
  bills: ['فواتير', 'فاتوره', 'كهرباء', 'كهربا', 'مياه', 'ميه', 'غاز', 'انترنت', 'نت', 'واي فاي', 'تليفون', 'موبايل', 'فودافون', 'اورانج', 'اتصالات', 'bills', 'internet', 'electricity'],
  mdsn: ['ادويه', 'دواء', 'دوا', 'صيدليه', 'علاج', 'دكتور', 'طبيب', 'كشف', 'تحاليل', 'مستشفي', 'medical', 'pharmacy', 'medicine'],
  mntnns: ['صيانه', 'اصلاح', 'اصلاحات', 'سباك', 'كهربائي', 'نجار', 'ميكانيكي', 'maintenance', 'repair'],
  personal: ['شخصي', 'شخصيه', 'ملابس', 'لبس', 'حلاق', 'كوافير', 'personal', 'clothes'],
  home: ['بيت', 'البيت', 'منزل', 'ايجار', 'شقه', 'اثاث', 'home', 'house', 'rent'],
  misc: ['متفرقات', 'نثريات', 'كافيه', 'فسحه', 'خروجه', 'قعده قهوه', 'اخري', 'هدايا', 'misc', 'other'],
};

const tokenizeArabicQuestion = (rawText = '') => {
  const norm = normalizeArabicText(rawText)
    .toLowerCase()
    .replace(/[؟?!.,،:;()\[\]"'«»]/g, ' ');
  return norm.split(/\s+/).filter(Boolean);
};

/**
 * Extracts a category OR specific note keyword filter from a natural question
 * using ONLY the actual categories configured in the app (built-in + custom).
 * Uses whole-word token matching so words like "كانت" NEVER falsely match "نت" (bills).
 */
export const extractCategoryOrKeywordFilter = (rawText = '', allExpenseCategories = []) => {
  const norm = normalizeArabicText(rawText).toLowerCase();
  const tokens = tokenizeArabicQuestion(rawText);
  const strippedTokens = tokens.map((t) => stripArabicDefiniteArticle(t));
  const tokenSet = new Set([...tokens, ...strippedTokens]);

  // Check if a specific merchant/sub-item keyword is mentioned (e.g. "سوبر ماركت", "مطاعم", "بنزين")
  let noteKeyword = null;
  for (const kw of NOTE_KEYWORD_PATTERNS) {
    if (kw.regex.test(norm)) {
      noteKeyword = kw;
      break;
    }
  }

  const cats = Array.isArray(allExpenseCategories) ? allExpenseCategories : [];
  let matchedCat = null;

  // 1. Direct token match against actual category nameAr / name (covers ALL user-created custom categories!)
  for (const cat of cats) {
    const catWords = [
      ...tokenizeArabicQuestion(cat.nameAr || ''),
      ...tokenizeArabicQuestion(cat.name || ''),
    ]
      .map((w) => stripArabicDefiniteArticle(w))
      .filter((w) => w.length >= 2 && !['و', 'في', 'من', 'على', 'and', 'or', 'of'].includes(w));

    if (catWords.some((cw) => tokenSet.has(cw))) {
      matchedCat = cat;
      break;
    }
  }

  // 2a. Multi-word Egyptian Arabic phrase synonym match first (e.g. "قعده قهوه" -> misc beats single-word "قهوه" -> food)
  if (!matchedCat) {
    for (const cat of cats) {
      const syns = QUESTION_CATEGORY_SYNONYMS[cat.id];
      if (!syns) continue;
      if (syns.some((s) => s.includes(' ') && norm.includes(normalizeArabicText(s).toLowerCase()))) {
        matchedCat = cat;
        break;
      }
    }
  }

  // 2b. Whole-word Egyptian Arabic synonym match against actually configured categories
  if (!matchedCat) {
    for (const cat of cats) {
      const syns = QUESTION_CATEGORY_SYNONYMS[cat.id];
      if (!syns) continue;
      if (syns.some((s) => !s.includes(' ') && tokenSet.has(stripArabicDefiniteArticle(s)))) {
        matchedCat = cat;
        break;
      }
    }
  }

  if (matchedCat) {
    return {
      type: 'category',
      category: matchedCat,
      noteKeyword,
      labelAr: matchedCat.nameAr || matchedCat.displayName || matchedCat.name,
      labelEn: matchedCat.name || matchedCat.displayName || matchedCat.nameAr,
    };
  }

  if (noteKeyword) {
    return {
      type: 'note_keyword',
      category: null,
      noteKeyword,
      labelAr: noteKeyword.labelAr,
      labelEn: noteKeyword.labelEn,
    };
  }

  return null;
};

/**
 * Extracts up to 2 distinct configured categories from a comparison question (e.g. "قارن مصاريف الأكل والبنزين").
 */
export const extractMultipleCategories = (rawText = '', allExpenseCategories = []) => {
  const tokens = tokenizeArabicQuestion(rawText);
  const strippedTokens = tokens.map((t) => stripArabicDefiniteArticle(t));
  const tokenSet = new Set([...tokens, ...strippedTokens]);
  const cats = Array.isArray(allExpenseCategories) ? allExpenseCategories : [];
  const found = [];
  const seen = new Set();

  for (const cat of cats) {
    if (seen.has(cat.id)) continue;
    const catWords = [
      ...tokenizeArabicQuestion(cat.nameAr || ''),
      ...tokenizeArabicQuestion(cat.name || ''),
    ]
      .map((w) => stripArabicDefiniteArticle(w))
      .filter((w) => w.length >= 2 && !['و', 'في', 'من', 'على', 'and', 'or', 'of'].includes(w));

    const syns = QUESTION_CATEGORY_SYNONYMS[cat.id] || [];
    const directHit = catWords.some((cw) => tokenSet.has(cw));
    const synHit = syns.some((s) => tokenSet.has(stripArabicDefiniteArticle(s)));
    if (directHit || synHit) {
      seen.add(cat.id);
      found.push(cat);
    }
  }
  return found;
};

const parseISOLocal = (str) => {
  if (!str || typeof str !== 'string') return null;
  const p = str.split('-').map(Number);
  if (p.length !== 3 || p.some(isNaN)) return null;
  return new Date(p[0], p[1] - 1, p[2]);
};

/**
 * Filters a list of transactions to the first `windowDays` days starting from `cycleStartDate`.
 */
const filterToFirstNDaysOfCycle = (txList = [], cycleStartDate = '', windowDays = 30) => {
  const startObj = parseISOLocal(cycleStartDate);
  if (!startObj) return txList.filter(isRealExpense);
  const cutoff = new Date(startObj.getFullYear(), startObj.getMonth(), startObj.getDate() + Math.max(0, windowDays));
  return txList.filter((tx) => {
    if (!isRealExpense(tx)) return false;
    const txD = parseISOLocal(tx.date);
    return !txD || (txD >= startObj && txD <= cutoff);
  });
};

/**
 * Extracts payment method / account filter from a natural question using ONLY actual configured accounts.
 * Never uses ordinals like "أول" (which belong to "من أول الشهر" / "من أول السنة").
 * Detects ambiguity (e.g., "فيزا البنك" when multiple credit cards exist and none is named).
 */
export const extractPaymentMethodFilter = (rawText = '', allPaymentMethods = []) => {
  const norm = normalizeArabicText(rawText).toLowerCase();
  const tokens = tokenizeArabicQuestion(rawText);
  const strippedTokens = tokens.map((t) => stripArabicDefiniteArticle(t));
  const tokenSet = new Set([...tokens, ...strippedTokens]);
  const methods = Array.isArray(allPaymentMethods) ? allPaymentMethods : [];

  const creditCards = methods.filter(
    (m) => m.accountType === 'credit' || m.id === 'cc_ar' || m.id === 'cc_ca' || String(m.id || '').startsWith('cc_')
  );
  const bankDebits = methods.filter(
    (m) =>
      m.id === 'dc' ||
      m.accountType === 'debit' ||
      String(m.id || '').startsWith('dc_')
  );

  // 1. Specific account match by actual bank/card distinctive name tokens (excluding generic words like "بنك", "كارت", "حساب")
  const genericAccountWords = new Set(['بنك', 'كارت', 'بطاقه', 'حساب', 'كريدت', 'كريديت', 'ديبيت', 'ائتمان', 'فيزا', 'bank', 'card', 'credit', 'debit', 'account', 'cc', 'dc']);
  for (const acc of methods) {
    if (acc.id === 'csh') continue;
    const accTokens = [
      ...tokenizeArabicQuestion(acc.nameAr || ''),
      ...tokenizeArabicQuestion(acc.name || ''),
    ]
      .map((w) => stripArabicDefiniteArticle(w))
      .filter((w) => w.length >= 2 && !genericAccountWords.has(w));

    if (accTokens.length > 0 && accTokens.some((tw) => tokenSet.has(tw))) {
      return {
        type: 'single_account',
        account: acc,
        accountIds: [acc.id],
        labelAr: acc.nameAr || acc.displayName || acc.name,
        labelEn: acc.name || acc.displayName || acc.nameAr,
      };
    }
  }

  // 2. Ambiguous reference to "فيزا البنك" / "الحساب ده" / "الكارت ده" when multiple cards exist
  if (/(فيزا البنك|كارت البنك|البطاقه دي|الكارت ده)/i.test(norm) && creditCards.length > 1) {
    return {
      type: 'ambiguous',
      group: 'credit',
      candidates: creditCards,
    };
  }
  if (/(الحساب ده|حساب البنك ده)/i.test(norm) && bankDebits.length > 1) {
    return {
      type: 'ambiguous',
      group: 'debit',
      candidates: bankDebits,
    };
  }

  // 3. Cash
  if (/(كاش|نقدي|نقدا|المحفظه|cash)/i.test(norm)) {
    return {
      type: 'single_account',
      account: methods.find((m) => m.id === 'csh') || { id: 'csh', nameAr: 'الكاش', name: 'Cash' },
      accountIds: ['csh'],
      labelAr: 'الكاش',
      labelEn: 'Cash',
    };
  }

  // 4. All Credit Cards group
  if (/(كريدت|كريديت|ائتمان|فيزا|بطاقه المشتريات|بطاقات المشتريات|credit card|visa)/i.test(norm)) {
    return {
      type: 'group',
      group: 'credit',
      accountIds: creditCards.map((c) => c.id),
      labelAr: 'بطاقات الائتمان (الكريدت)',
      labelEn: 'Credit Cards',
    };
  }

  // 5. Bank / Debit group
  if (/(حساب بنكي|الحساب البنكي|ديبيت|ديبت|bank account|debit)/i.test(norm)) {
    return {
      type: 'group',
      group: 'debit',
      accountIds: bankDebits.length > 0 ? bankDebits.map((b) => b.id) : ['dc'],
      labelAr: 'الحساب البنكي (DC)',
      labelEn: 'Bank / Debit Account',
    };
  }

  return null;
};

/**
 * Applies category/keyword and payment method filters to an expense list.
 */
export const applyExpenseFilters = (txs = [], { categoryFilter = null, paymentFilter = null } = {}) => {
  return txs.filter((tx) => {
    if (categoryFilter) {
      if (categoryFilter.type === 'category') {
        const catMatch = tx.categoryId === categoryFilter.category.id;
        // If user also asked a specific note keyword (like "بنزين" or "سوبر ماركت" or "مطاعم"),
        // match by note keyword if any tx has that note, otherwise match the category cleanly
        if (categoryFilter.noteKeyword && !catMatch) {
          const noteNorm = normalizeArabicText(tx.note || '').toLowerCase();
          if (!categoryFilter.noteKeyword.regex.test(noteNorm)) return false;
        } else if (!catMatch) {
          return false;
        }
      } else if (categoryFilter.type === 'note_keyword') {
        const noteNorm = normalizeArabicText(tx.note || '').toLowerCase();
        if (!categoryFilter.noteKeyword.regex.test(noteNorm)) return false;
      }
    }

    if (paymentFilter && Array.isArray(paymentFilter.accountIds)) {
      if (!paymentFilter.accountIds.includes(tx.paymentMethod)) return false;
    }

    return true;
  });
};

const getAccountDisplayName = (pmId, allPaymentMethods = [], isArabic = true) => {
  const found = (allPaymentMethods || []).find((m) => m.id === pmId);
  if (found) return isArabic ? (found.nameAr || found.displayName || found.name) : (found.name || found.displayName || found.nameAr);
  if (pmId === 'csh') return isArabic ? 'كاش' : 'Cash';
  if (pmId === 'dc') return isArabic ? 'الحساب البنكي' : 'Bank (DC)';
  if (pmId === 'cc_ar') return isArabic ? 'البنك العربي (CC)' : 'Arab Bank CC';
  if (pmId === 'cc_ca') return isArabic ? 'كريدي أجريكول (CC)' : 'Crédit Agricole CC';
  return pmId || '';
};

const getCategoryDisplayName = (catId, allExpenseCategories = [], isArabic = true) => {
  const found = (allExpenseCategories || []).find((c) => c.id === catId);
  if (found) return isArabic ? (found.nameAr || found.displayName || found.name) : (found.name || found.displayName || found.nameAr);
  return catId || '';
};

/**
 * Detects Phase 1 + Phase 2 read-only financial intent.
 */
export const detectFinancialIntent = (rawText = '') => {
  const norm = normalizeArabicText(rawText).toLowerCase();

  // 1. Today vs Yesterday direct comparison
  if (
    /(النهارده|اليوم|today)/i.test(norm) &&
    /(امبارح|امس|البارحه|yesterday)/i.test(norm) &&
    /(اكتر|اكثر|اقل|مقارن|فرق|more|less|compare|vs)/i.test(norm)
  ) {
    return 'today_vs_yesterday';
  }

  // 2. Phase 3 — Cash vs Credit comparison ("قارن مصاريف الكاش بالكريدت")
  if (
    /(قارن|مقارن|مقابل|compare|vs)/i.test(norm) &&
    /(كاش|نقدي|cash)/i.test(norm) &&
    /(كريدت|كريديت|ائتمان|فيزا|credit)/i.test(norm)
  ) {
    return 'compare_cash_vs_credit';
  }

  // 3. Phase 3 — Biggest category increase / decrease ("إيه أكتر بند زاد؟" / "إيه أكتر بند قل؟")
  if (/(اكتر بند زاد|اكثر بند زاد|اي بند زاد|البنود اللي زادت|اكتر من المعتاد|more than usual|biggest increase)/i.test(norm)) {
    return 'category_biggest_increase';
  }
  if (/(اكتر بند قل|اكثر بند قل|اي بند قل|البنود اللي قلت|biggest decrease)/i.test(norm)) {
    return 'category_biggest_decrease';
  }

  // 4. Phase 3 — Month-over-Month comparison ("قارن الشهر ده بالشهر اللي فات", "مصاريفي زادت ولا قلت", "زادت بنسبة كام", "قارن أول 15 يوم")
  if (
    /(قارن.*الشهر|الشهر ده.*اللي فات|اول\s*\d+\s*يوم.*الشهر|مصاريفي زادت ولا قلت|زادت ولا قلت|زادت بنسبه كام|قلت بنسبه كام|زادت عن الشهر|قلت عن الشهر|مقارنه باللي فات|compare.*month|up or down)/i.test(
      norm
    )
  ) {
    return 'compare_months';
  }

  // 5. Phase 3 — Compare two categories ("قارن مصاريف الأكل والبنزين")
  if (/(قارن|مقارن|compare)/i.test(norm)) {
    return 'compare_categories';
  }

  // 6. Phase 3 — Budget adherence ("أنا ملتزم بميزانيتي ولا لأ؟")
  if (/(ملتزم بميزانيت|ملتزم بالميزان|تجاوزت الميزان|on budget|within budget)/i.test(norm)) {
    return 'budget_adherence';
  }

  // 7. Phase 3 — Heavy spending category alert ("هل فيه بند بيستهلك فلوسي بشكل كبير؟")
  if (/(بند بيستهلك|بيسحب فلوسي|يستهلك فلوسي|drain|heavy category)/i.test(norm)) {
    return 'heavy_category_check';
  }

  // 8. Phase 3 — Full Month Analysis / Financial Summary ("اعمللي تحليل لمصاريف الشهر", "اعمللي ملخص مالي للشهر")
  if (/(تحليل لمصاريف|تحليل مصاريف|ملخص مالي|تقرير الشهر|monthly analysis|financial summary)/i.test(norm)) {
    return 'month_analysis';
  }

  // 9. Phase 5 — End-of-Month Projection ("لو فضلت أصرف بنفس المعدل هيتبقى معايا كام آخر الشهر؟")
  if (/(بنفس المعدل|هيتبقي معايا كام اخر الشهر|هيفضل معايا كام اخر الشهر|نهايه الشهر|end of month|same pace)/i.test(norm)) {
    return 'project_end_of_month';
  }

  // 10. Phase 5 — Next Month Forecast ("توقع مصاريف الشهر الجاي")
  if (/(توقع مصاريف|الشهر الجاي|الشهر القادم|forecast|predict.*next month)/i.test(norm)) {
    return 'forecast_next_month';
  }

  // 11. Phase 5 — Where to cut spending to save X ("لو عايز أوفر 1000 جنيه أبدأ أقلل إيه؟")
  if (/(ابدا اقلل ايه|اقلل ايه|اوفر من ايه|cut.*save|where to cut)/i.test(norm)) {
    return 'savings_cut_advice';
  }

  // 12. Phase 5 — Can I save X / Required daily limit ("هل أقدر أوفر 2000 جنيه الشهر ده؟", "محتاج أقلل مصاريفي اليومية لكام؟")
  if (/(هل اقدر اوفر|اقدر اوفر|محتاج اقلل مصاريفي اليوميه|اقلل مصاريفي اليوميه لكام|can i save|daily limit to save)/i.test(norm)) {
    return 'can_i_save_target';
  }

  // 13. Phase 5 — Monthly average savings ("متوسط التوفير الشهري كام؟")
  if (/(متوسط التوفير|average savings)/i.test(norm)) {
    return 'average_monthly_savings';
  }

  // 14. Phase 5 — Current month savings ("قدرت أوفر كام الشهر ده؟")
  if (/(قدرت اوفر كام|وفرت كام الشهر|how much.*saved this month)/i.test(norm)) {
    return 'current_month_savings';
  }

  // 15. Phase 5 — Spending trend ("هل مصاريفي ثابتة ولا بتزيد؟")
  if (/(مصاريفي ثابته|ثابته ولا بتزيد|بتزيد ولا بتقل|spending trend|increasing or stable)/i.test(norm)) {
    return 'spending_trend';
  }

  // 16. Phase 5 — Peak weekday ("أنهي يوم في الأسبوع بصرف فيه أكتر؟")
  if (/(انهي يوم في الاسبوع|اي يوم في الاسبوع|اكتر يوم في الاسبوع|which day of the week|peak weekday)/i.test(norm)) {
    return 'peak_weekday';
  }

  // 17. Phase 5 — Peak period of the month ("إيه أكتر فترة في الشهر بصرف فيها؟")
  if (/(اكتر فتره في الشهر|اكثر فتره في الشهر|اي فتره في الشهر|peak period of the month)/i.test(norm)) {
    return 'peak_month_period';
  }

  // 2. Last transaction / Last time ("آخر عملية", "آخر مرة")
  if (/(اخر عمليه|اخر معامله|اخر مره|آخر عملية|آخر مرة|last transaction|last time)/i.test(norm)) {
    return 'last_transaction';
  }

  // 3. Top N biggest expenses ("أكبر 5 عمليات", "أكتر عملية صرف كبيرة")
  if (/(اكبر\s*\d*\s*(?:عملي|معامل|مصاريف|مصروف)|اكتر عمليه.*كبير|اعلي عمليه|biggest|largest|top\s*\d+)/i.test(norm)) {
    return 'top_expenses';
  }

  // 4. Threshold check ("هل صرفت أكتر من 500 جنيه في عملية واحدة")
  if (/(هل صرفت اكتر من|اكتر من\s*\d+|اكثر من\s*\d+|فوق\s*\d+|over\s*\d+|more than\s*\d+)/i.test(norm)) {
    return 'threshold_check';
  }

  // 5. List transactions ("إيه العمليات اللي صرفتها امبارح؟")
  if (/(ايه العمليات|ما هي العمليات|اعرض.*عمليات|وريني.*عمليات|list transactions|what transactions)/i.test(norm)) {
    return 'list_transactions';
  }

  // 6. Most used card ("استخدمت أنهي كارت أكتر")
  if (/(استخدمت انهي كارت|اكتر كارت|اكثر كارت|انهي بطاقه.*اكتر|most used card)/i.test(norm)) {
    return 'most_used_card';
  }

  // 7. Spending breakdown by every account / card ("من كل حساب", "من كل بطاقة")
  if (/(من كل حساب|من كل بطاقه|لكل حساب|لكل بطاقه|by account|per card|each card)/i.test(norm)) {
    return 'breakdown_by_account';
  }

  // 8. Highest spending category ("أكتر بند صرفت فيه")
  if (/(اكتر بند|اكثر بند|اعلي بند|top category|highest category)/i.test(norm)) {
    return 'top_category';
  }

  // 9. Lowest spending category ("أقل بند صرفت فيه")
  if (/(اقل بند|أقل بند|lowest category|least category)/i.test(norm)) {
    return 'lowest_category';
  }

  // 10. Budget consumption percentage
  if (/(كام في الميه|في الميه|نسبه الاستهلاك|نسبة الاستهلاك|استهلكت كام|percent|percentage)/i.test(norm)) {
    return 'budget_percent';
  }

  // 11. Remaining balance / Liquidity / Total balances / Card debts
  if (
    /(فاضل معايا|متبقي معايا|الرصيد المتبقي|الميزانيه المتبقيه|اجمالي ارصدتي|ارصدتي|معايا كام|رصيدي كام|رصيد الحساب|سيوله|السيوله|باقي كام|ديون الكروت|مستحق.*كروت|remaining|balance|how much left)/i.test(
      norm
    )
  ) {
    return 'remaining_balance';
  }

  // 12. Weekly average spending
  if (/(متوسط.*اسبوع|المتوسط الاسبوعي|weekly average)/i.test(norm)) {
    return 'weekly_average';
  }

  // 13. Daily average spending
  if (/(متوسط.*يوم|المتوسط اليومي|صرفي اليومي|daily average|burn rate)/i.test(norm)) {
    return 'daily_average';
  }

  // 14. Transaction count ("كام عملية صرف عملت النهارده؟")
  if (/(كام عمليه|كم عمليه|عدد العمليات|عدد المعاملات|how many transactions)/i.test(norm)) {
    return 'transaction_count';
  }

  // 15. General expense total (requires an explicit expense/financial term so general questions like "الساعة كام؟" stay 'unknown')
  if (
    /(صرفت|مصاريف|مصروف|المصروفات|انفقت|دفعت|مشتريات|اشتريت|ضاع مني|ضيعت|سحبت|اتخصم|فلوسي|اجمالي المصاريف|مجموع المصاريف|اجمالي الصرف|spent|expenses|spending)/i.test(
      norm
    )
  ) {
    return 'total_expenses';
  }

  return 'unknown';
};

// Keep Phase 1 export alias for backwards compatibility
export const detectPhase1Intent = detectFinancialIntent;

/**
 * Main Phase 1 + Phase 2 entry point: answers natural Egyptian Arabic or English read-only financial
 * questions strictly from real ExpenseContext data.
 */
export const answerFinancialQuestion = (questionText = '', contextData = {}) => {
  const {
    transactions = [],
    archivedMonths = [],
    balances = {},
    allExpenseCategories = [],
    allPaymentMethods = [],
    budgetStatus = [],
    currency = { symbol: 'ج.م' },
    language = 'ar',
    now = new Date(),
  } = contextData;

  const isArabic = language === 'ar';
  const sym = currency?.symbol || (isArabic ? 'ج.م' : 'EGP');
  const cleanQuery = String(questionText || '').trim();

  if (!cleanQuery) {
    const msgAr = 'اسألني عن مصروفاتك أو بنودك أو بطاقاتك، مثلاً: «صرفت كام على الأكل؟» أو «آخر عملية بالكريدت إمتى؟».';
    const msgEn = 'Ask me about your expenses, categories, or cards, e.g. "How much did I spend on food?" or "Last credit card transaction?".';
    return {
      ok: false,
      intent: 'empty',
      answerAr: msgAr,
      answerEn: msgEn,
      spokenText: isArabic ? msgAr : msgEn,
    };
  }

  // Direct Voice App Control: Close App ("تمام اقفل البرنامج" / "اقفل التطبيق" / "اغلق البرنامج")
  const normClose = normalizeArabicText(cleanQuery).toLowerCase();
  if (
    /^(تمام\s+)?(اقفل|اغلق|قفل|غلق|سكر|اطلع من|اخرج من)\s+(البرنامج|التطبيق|مصروفي|مصروفى|الابليكيشن)$/.test(normClose) ||
    /(تمام\s+(اقفل|اغلق|قفل)\s+(البرنامج|التطبيق|مصروفي|مصروفى))/.test(normClose) ||
    /^(ok\s+|okay\s+)?(close|exit|quit)\s+(the\s+)?(app|application|masrofy)$/.test(normClose)
  ) {
    const answerAr = 'تمام، مع السلامة! جاري إغلاق التطبيق...';
    const answerEn = 'Alright, goodbye! Closing the app...';
    return {
      ok: true,
      intent: 'CLOSE_APP',
      action: 'CLOSE_APP',
      answerAr,
      answerEn,
      spokenText: isArabic ? 'تمام، مع السلامة' : 'Alright, goodbye',
    };
  }

  let intent = detectFinancialIntent(cleanQuery);
  const dateRange = parseDateRangeFromQuestion(cleanQuery, { balances, archivedMonths, now });
  const categoryFilter = extractCategoryOrKeywordFilter(cleanQuery, allExpenseCategories);
  const paymentFilter = extractPaymentMethodFilter(cleanQuery, allPaymentMethods);

  // Promote to 'total_expenses' when user names a known expense category or account + a quantity word (e.g. "الأكل الشهر ده كام؟")
  if (
    intent === 'unknown' &&
    (categoryFilter || paymentFilter) &&
    /(كام|بكام|اجمالي|مجموع|اعرضلي|وريني|اخد|واخد|ساحب|رايح|how much|total)/i.test(normClose)
  ) {
    intent = 'total_expenses';
  }

  // If user said "قارن ..." with zero financial categories and zero financial words (e.g. "قارن بين الآيفون والسامسونج"), treat as general chat ('unknown')
  if (intent === 'compare_categories') {
    const matchedCheck = extractMultipleCategories(cleanQuery, allExpenseCategories);
    if (
      matchedCheck.length === 0 &&
      !/(مصاريف|مصروف|بند|بنود|صرف|فئه|فئات|category|categories|expenses|spending)/i.test(normClose)
    ) {
      intent = 'unknown';
    }
  }

  // Ambiguous account/card clarification (Part 4C — never guess!)
  if (intent !== 'unknown' && paymentFilter && paymentFilter.type === 'ambiguous') {
    const namesAr = paymentFilter.candidates.map((c) => c.nameAr || c.displayName || c.name).join(' أم ');
    const namesEn = paymentFilter.candidates.map((c) => c.name || c.displayName || c.nameAr).join(' or ');
    const answerAr = `عندك أكتر من حساب/بطاقة مسجلة. تقصد أي واحدة بالظبط: ${namesAr}؟`;
    const answerEn = `You have multiple cards/accounts configured. Which one do you mean: ${namesEn}?`;
    return {
      ok: true,
      needsClarification: true,
      intent: 'clarify_account',
      candidates: paymentFilter.candidates,
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr : answerEn,
    };
  }

  // Handle missing archived month cleanly (never fabricate!) — skip for intents that handle missing archive themselves
  const selfHandlesArchive = [
    'compare_months',
    'category_biggest_increase',
    'category_biggest_decrease',
    'month_analysis',
    'forecast_next_month',
    'average_monthly_savings',
    'spending_trend',
  ].includes(intent);
  if (intent !== 'unknown' && dateRange.missingArchive && !selfHandlesArchive) {
    const answerAr = 'لا يوجد شهر مالي سابق محفوظ في «أرشيف الشهور» بعد، لذا لا تتوفر بيانات للشهر اللي فات.';
    const answerEn = 'There is no previous fiscal month saved in your Months Archive yet, so no last-month data is available.';
    return {
      ok: true,
      intent,
      dateRange,
      summaryData: { missingArchive: true },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr : answerEn,
    };
  }

  // ==========================================
  // PHASE 3 INTENTS: Comparisons & Financial Analysis
  // ==========================================

  // Phase 3A: Cash vs Credit Cards Comparison
  if (intent === 'compare_cash_vs_credit') {
    const pool = getExpensesForDateRange(dateRange, { currentTransactions: transactions, archivedMonths });
    const creditIds = new Set(
      (allPaymentMethods || [])
        .filter((m) => m.accountType === 'credit' || m.id === 'cc_ar' || m.id === 'cc_ca' || String(m.id || '').startsWith('cc_'))
        .map((m) => m.id)
    );
    creditIds.add('cc_ar');
    creditIds.add('cc_ca');

    let cashTotal = 0;
    let cashCount = 0;
    let creditTotal = 0;
    let creditCount = 0;

    pool.forEach((tx) => {
      const amt = parseFloat(tx.amount) || 0;
      if (tx.paymentMethod === 'csh') {
        cashTotal += amt;
        cashCount += 1;
      } else if (creditIds.has(tx.paymentMethod)) {
        creditTotal += amt;
        creditCount += 1;
      }
    });

    const diff = cashTotal - creditTotal;
    const higherAr = diff > 0 ? 'الكاش أعلى' : diff < 0 ? 'الكريدت كارد أعلى' : 'الكاش والكريدت متساويان';
    const higherEn = diff > 0 ? 'Cash is higher' : diff < 0 ? 'Credit Cards are higher' : 'Cash and Credit Cards are equal';
    const answerAr = `في ${dateRange.labelAr}: صرفت كاش ${formatMoneyLocal(cashTotal)} ${sym} (${cashCount} عملية) مقابل ${formatMoneyLocal(creditTotal)} ${sym} بالكريدت كارد (${creditCount} عملية) — ${higherAr}${diff !== 0 ? ` بفرق ${formatMoneyLocal(Math.abs(diff))} ${sym}` : ''}.`;
    const answerEn = `In ${dateRange.labelEn}: Cash spending is ${formatMoneyLocal(cashTotal)} ${sym} (${cashCount} txs) vs Credit Cards ${formatMoneyLocal(creditTotal)} ${sym} (${creditCount} txs) — ${higherEn}${diff !== 0 ? ` by ${formatMoneyLocal(Math.abs(diff))} ${sym}` : ''}.`;

    return {
      ok: true,
      intent,
      dateRange,
      summaryData: { cashTotal, cashCount, creditTotal, creditCount, diff },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr : answerEn,
    };
  }

  // Phase 3B: Compare Two Categories ("قارن مصاريف الأكل والبنزين")
  if (intent === 'compare_categories') {
    const matchedCats = extractMultipleCategories(cleanQuery, allExpenseCategories);
    if (matchedCats.length < 2) {
      const answerAr = 'من فضلك اذكر اسم البندين اللي عايز تقارن بينهم، مثلاً: «قارن مصاريف الأكل والبنزين».';
      const answerEn = 'Please mention the two categories you want to compare, e.g. "Compare food and transport".';
      return { ok: true, needsClarification: true, intent, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
    }
    const [catA, catB] = matchedCats;
    const pool = getExpensesForDateRange(dateRange, { currentTransactions: transactions, archivedMonths });
    const totalA = pool.filter((t) => t.categoryId === catA.id).reduce((s, t) => s + (parseFloat(t.amount) || 0), 0);
    const totalB = pool.filter((t) => t.categoryId === catB.id).reduce((s, t) => s + (parseFloat(t.amount) || 0), 0);
    const nameAAr = catA.nameAr || catA.name;
    const nameBAr = catB.nameAr || catB.name;
    const nameAEn = catA.name || catA.nameAr;
    const nameBEn = catB.name || catB.nameAr;
    const diff = totalA - totalB;

    const winnerAr = diff > 0 ? `«${nameAAr}» أعلى بـ ${formatMoneyLocal(diff)} ${sym}` : diff < 0 ? `«${nameBAr}» أعلى بـ ${formatMoneyLocal(Math.abs(diff))} ${sym}` : 'البندان متساويان تماماً';
    const winnerEn = diff > 0 ? `"${nameAEn}" is higher by ${formatMoneyLocal(diff)} ${sym}` : diff < 0 ? `"${nameBEn}" is higher by ${formatMoneyLocal(Math.abs(diff))} ${sym}` : 'Both categories are equal';

    const answerAr = `في ${dateRange.labelAr}: «${nameAAr}» ${formatMoneyLocal(totalA)} ${sym} مقابل «${nameBAr}» ${formatMoneyLocal(totalB)} ${sym} — ${winnerAr}.`;
    const answerEn = `In ${dateRange.labelEn}: "${nameAEn}" is ${formatMoneyLocal(totalA)} ${sym} vs "${nameBEn}" ${formatMoneyLocal(totalB)} ${sym} — ${winnerEn}.`;

    return {
      ok: true,
      intent,
      dateRange,
      summaryData: { catA: { id: catA.id, total: totalA }, catB: { id: catB.id, total: totalB }, diff },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr : answerEn,
    };
  }

  // Phase 3C: Month-over-Month Fair Comparison (equivalent date range: first N days OR current elapsed days)
  if (intent === 'compare_months') {
    const prevArch = Array.isArray(archivedMonths) && archivedMonths.length > 0 ? archivedMonths[0] : null;
    if (!prevArch) {
      const answerAr = 'لا يوجد شهر مالي سابق في «أرشيف الشهور» بعد، لذا لا يمكن عمل مقارنة بين الشهور حالياً.';
      const answerEn = 'There is no archived previous fiscal month yet, so month-over-month comparison is not available yet.';
      return { ok: true, intent, summaryData: { missingArchive: true }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
    }

    const norm = normalizeArabicText(cleanQuery).toLowerCase();
    const firstNMatch = norm.match(/اول\s+(\d+)\s*يوم/i) || norm.match(/first\s+(\d+)\s*days?/i);
    const windowDays = firstNMatch
      ? Math.max(1, parseInt(firstNMatch[1], 10))
      : Math.max(0, parseInt(balances?.daysElapsed, 10) || 0);
    const displayDays = Math.max(1, windowDays);

    const curTxsRaw = firstNMatch
      ? filterToFirstNDaysOfCycle(transactions, balances?.cycleStartDate, windowDays - 1)
      : (Array.isArray(transactions) ? transactions : []).filter(isRealExpense);
    const prevTxsRaw = filterToFirstNDaysOfCycle(
      Array.isArray(prevArch.transactions) ? prevArch.transactions : [],
      prevArch.cycleStartDate,
      firstNMatch ? windowDays - 1 : windowDays
    );

    const curFiltered = applyExpenseFilters(curTxsRaw, { categoryFilter, paymentFilter });
    const prevFiltered = applyExpenseFilters(prevTxsRaw, { categoryFilter, paymentFilter });

    const curTotal = curFiltered.reduce((s, t) => s + (parseFloat(t.amount) || 0), 0);
    const prevTotal = prevFiltered.reduce((s, t) => s + (parseFloat(t.amount) || 0), 0);
    const diff = curTotal - prevTotal;
    const diffPct = prevTotal > 0 ? Math.round((Math.abs(diff) / prevTotal) * 100) : (curTotal > 0 ? 100 : 0);

    const scopeAr = categoryFilter ? `في بند «${categoryFilter.labelAr}» ` : '';
    const scopeEn = categoryFilter ? `for "${categoryFilter.labelEn}" ` : '';
    const statusAr =
      diff < 0
        ? `قلت بنسبة ${diffPct}% (توفير ${formatMoneyLocal(Math.abs(diff))} ${sym})`
        : diff > 0
        ? `زادت بنسبة ${diffPct}% (زيادة ${formatMoneyLocal(diff)} ${sym})`
        : 'متساوية تماماً';
    const statusEn =
      diff < 0
        ? `down ${diffPct}% (saved ${formatMoneyLocal(Math.abs(diff))} ${sym})`
        : diff > 0
        ? `up ${diffPct}% (+${formatMoneyLocal(diff)} ${sym})`
        : 'identical';

    const answerAr = `مقارنة أول ${displayDays} يوم من الشهر الحالي بنفس الفترة من الشهر السابق ${scopeAr}: صرفت هذا الشهر ${formatMoneyLocal(curTotal)} ${sym} مقابل ${formatMoneyLocal(prevTotal)} ${sym} في الشهر السابق — يعني مصاريفك ${statusAr}.`;
    const answerEn = `Comparing the first ${displayDays} days of this fiscal month vs the same period last month ${scopeEn}: ${formatMoneyLocal(curTotal)} ${sym} vs ${formatMoneyLocal(prevTotal)} ${sym} — ${statusEn}.`;

    return {
      ok: true,
      intent,
      summaryData: { curTotal, prevTotal, diff, diffPct, displayDays, isSaving: diff <= 0 },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr : answerEn,
    };
  }

  // Phase 3D: Biggest Category Increase / Decrease vs Previous Archived Month
  if (intent === 'category_biggest_increase' || intent === 'category_biggest_decrease') {
    const prevArch = Array.isArray(archivedMonths) && archivedMonths.length > 0 ? archivedMonths[0] : null;
    if (!prevArch) {
      const answerAr = 'لا يوجد شهر سابق في الأرشيف لمقارنة زيادة أو نقصان البنود بعد.';
      const answerEn = 'No archived previous month is available yet to compare category increases or decreases.';
      return { ok: true, intent, summaryData: { missingArchive: true }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
    }

    const windowDays = Math.max(0, parseInt(balances?.daysElapsed, 10) || 0);
    const curPool = (Array.isArray(transactions) ? transactions : []).filter(isRealExpense);
    const prevPool = filterToFirstNDaysOfCycle(
      Array.isArray(prevArch.transactions) ? prevArch.transactions : [],
      prevArch.cycleStartDate,
      windowDays
    );

    const curMap = {};
    const prevMap = {};
    const allCatIds = new Set();
    curPool.forEach((t) => { const c = t.categoryId || 'misc'; curMap[c] = (curMap[c] || 0) + (parseFloat(t.amount) || 0); allCatIds.add(c); });
    prevPool.forEach((t) => { const c = t.categoryId || 'misc'; prevMap[c] = (prevMap[c] || 0) + (parseFloat(t.amount) || 0); allCatIds.add(c); });

    const deltas = [...allCatIds].map((cid) => ({
      categoryId: cid,
      cur: curMap[cid] || 0,
      prev: prevMap[cid] || 0,
      delta: (curMap[cid] || 0) - (prevMap[cid] || 0),
    }));

    const isInc = intent === 'category_biggest_increase';
    const candidates = deltas
      .filter((d) => (isInc ? d.delta > 0 : d.delta < 0))
      .sort((a, b) => (isInc ? b.delta - a.delta : a.delta - b.delta));

    if (candidates.length === 0) {
      const answerAr = isInc
        ? 'مفيش أي بند زاد عن نفس الفترة في الشهر السابق.'
        : 'مفيش أي بند قل عن نفس الفترة في الشهر السابق.';
      const answerEn = isInc
        ? 'No category increased compared to the same period last month.'
        : 'No category decreased compared to the same period last month.';
      return { ok: true, intent, summaryData: { item: null }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
    }

    const top = candidates[0];
    const nameAr = getCategoryDisplayName(top.categoryId, allExpenseCategories, true);
    const nameEn = getCategoryDisplayName(top.categoryId, allExpenseCategories, false);
    const answerAr = isInc
      ? `أكتر بند زاد عن نفس الفترة في الشهر السابق هو «${nameAr}» بزيادة ${formatMoneyLocal(top.delta)} ${sym} (${formatMoneyLocal(top.cur)} مقابل ${formatMoneyLocal(top.prev)} ${sym}).`
      : `أكتر بند قل عن نفس الفترة في الشهر السابق هو «${nameAr}» بانخفاض ${formatMoneyLocal(Math.abs(top.delta))} ${sym} (${formatMoneyLocal(top.cur)} مقابل ${formatMoneyLocal(top.prev)} ${sym}).`;
    const answerEn = isInc
      ? `The category with the biggest increase vs the same period last month is "${nameEn}" (+${formatMoneyLocal(top.delta)} ${sym}: ${formatMoneyLocal(top.cur)} vs ${formatMoneyLocal(top.prev)} ${sym}).`
      : `The category with the biggest decrease vs the same period last month is "${nameEn}" (-${formatMoneyLocal(Math.abs(top.delta))} ${sym}: ${formatMoneyLocal(top.cur)} vs ${formatMoneyLocal(top.prev)} ${sym}).`;

    return {
      ok: true,
      intent,
      summaryData: { item: top, candidates },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr : answerEn,
    };
  }

  // Phase 3E: Budget Adherence ("أنا ملتزم بميزانيتي ولا لأ؟")
  if (intent === 'budget_adherence') {
    const startBase = parseFloat(balances?.totalStartedWith) || 0;
    const totalOutflow = parseFloat(balances?.totalOutflow) || 0;
    const overallPct = startBase > 0 ? Math.round((totalOutflow / startBase) * 100) : 0;
    const exceededCats = (Array.isArray(budgetStatus) ? budgetStatus : []).filter((b) => b.level === 'exceeded');

    let answerAr = '';
    let answerEn = '';
    if (exceededCats.length > 0) {
      const namesAr = exceededCats.map((b) => b.category?.nameAr || b.category?.name || b.categoryId).join('، ');
      const namesEn = exceededCats.map((b) => b.category?.name || b.categoryId).join(', ');
      answerAr = `تجاوزت الميزانية المحددة في ${exceededCats.length} بند (${namesAr})، وإجمالي استهلاكك الكلي ${overallPct}% من رصيد بداية الشهر.`;
      answerEn = `You exceeded the set budget in ${exceededCats.length} categories (${namesEn}), with overall consumption at ${overallPct}% of your starting base.`;
    } else if (overallPct > 85) {
      answerAr = `خلي بالك: استهلكت ${overallPct}% من رصيد بداية الشهر (${formatMoneyLocal(totalOutflow)} من ${formatMoneyLocal(startBase)} ${sym})، واقتربت من الحد.`;
      answerEn = `Heads up: you have used ${overallPct}% of your starting balance (${formatMoneyLocal(totalOutflow)} of ${formatMoneyLocal(startBase)} ${sym}).`;
    } else {
      answerAr = `نعم، أنت ملتزم بميزانيتك حتى الآن! استهلكت ${overallPct}% من رصيد بداية الشهر بدون أي تجاوز في ميزانيات البنود.`;
      answerEn = `Yes, you are on budget so far! Overall usage is ${overallPct}% of your starting base with no exceeded category budgets.`;
    }

    return {
      ok: true,
      intent,
      summaryData: { overallPct, exceededCount: exceededCats.length, exceededCats },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr : answerEn,
    };
  }

  // Phase 3F: Heavy Category Check ("هل فيه بند بيستهلك فلوسي بشكل كبير؟")
  if (intent === 'heavy_category_check') {
    const pool = getExpensesForDateRange(dateRange, { currentTransactions: transactions, archivedMonths });
    const totalSpent = pool.reduce((s, t) => s + (parseFloat(t.amount) || 0), 0);
    if (totalSpent <= 0) {
      const answerAr = `لا توجد مصروفات مسجلة في ${dateRange.labelAr} لتحليلها.`;
      const answerEn = `No recorded expenses in ${dateRange.labelEn} to analyze.`;
      return { ok: true, intent, summaryData: { heavy: [] }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
    }
    const map = {};
    pool.forEach((t) => { const c = t.categoryId || 'misc'; map[c] = (map[c] || 0) + (parseFloat(t.amount) || 0); });
    const ranked = Object.entries(map)
      .map(([cid, amt]) => ({ categoryId: cid, total: amt, pct: Math.round((amt / totalSpent) * 100) }))
      .sort((a, b) => b.total - a.total);
    const heavy = ranked.filter((r) => r.pct >= 30);
    const top = ranked[0];
    const topAr = getCategoryDisplayName(top.categoryId, allExpenseCategories, true);
    const topEn = getCategoryDisplayName(top.categoryId, allExpenseCategories, false);

    const answerAr =
      heavy.length > 0
        ? `نعم، بند «${topAr}» وحده بيستهلك ${top.pct}% من مصروفاتك (${formatMoneyLocal(top.total)} ${sym} من إجمالي ${formatMoneyLocal(totalSpent)} ${sym}).`
        : `توزيع مصروفاتك متوازن نسبياً؛ أعلى بند هو «${topAr}» بنسبة ${top.pct}% (${formatMoneyLocal(top.total)} ${sym}).`;
    const answerEn =
      heavy.length > 0
        ? `Yes, "${topEn}" alone accounts for ${top.pct}% of your spending (${formatMoneyLocal(top.total)} ${sym} out of ${formatMoneyLocal(totalSpent)} ${sym}).`
        : `Your spending is relatively balanced; the largest category is "${topEn}" at ${top.pct}% (${formatMoneyLocal(top.total)} ${sym}).`;

    return {
      ok: true,
      intent,
      dateRange,
      summaryData: { top, heavy, totalSpent },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr : answerEn,
    };
  }

  // Phase 3G: Full Month Financial Analysis ("اعمللي تحليل لمصاريف الشهر")
  if (intent === 'month_analysis') {
    const pool = (Array.isArray(transactions) ? transactions : []).filter(isRealExpense);
    const totalSpent = pool.reduce((s, t) => s + (parseFloat(t.amount) || 0), 0);
    const startBase = parseFloat(balances?.totalStartedWith) || 0;
    const netLeft = parseFloat(balances?.netAvailableAfterCards) || 0;
    const ccDebt = parseFloat(balances?.totalCcDebt) || 0;
    const pct = startBase > 0 ? Math.round(((parseFloat(balances?.totalOutflow) || totalSpent) / startBase) * 100) : 0;

    const map = {};
    pool.forEach((t) => { const c = t.categoryId || 'misc'; map[c] = (map[c] || 0) + (parseFloat(t.amount) || 0); });
    const ranked = Object.entries(map).sort((a, b) => b[1] - a[1]);
    const topPartAr = ranked.length > 0
      ? `أعلى بند: «${getCategoryDisplayName(ranked[0][0], allExpenseCategories, true)}» (${formatMoneyLocal(ranked[0][1])} ${sym} — ${totalSpent > 0 ? Math.round((ranked[0][1] / totalSpent) * 100) : 0}%).`
      : 'لا توجد بنود مصروفات بعد.';
    const topPartEn = ranked.length > 0
      ? `Top category: "${getCategoryDisplayName(ranked[0][0], allExpenseCategories, false)}" (${formatMoneyLocal(ranked[0][1])} ${sym} — ${totalSpent > 0 ? Math.round((ranked[0][1] / totalSpent) * 100) : 0}%).`
      : 'No expense categories yet.';

    const answerAr =
      `ملخص الشهر المالي الحالي (${pool.length} عملية):\n` +
      `• إجمالي المصروفات: ${formatMoneyLocal(totalSpent)} ${sym} (${pct}% من الميزانية)\n` +
      `• ${topPartAr}\n` +
      `• صافي المتبقي بعد الكروت: ${formatMoneyLocal(netLeft)} ${sym}${ccDebt > 0 ? ` (مديونية الكروت: ${formatMoneyLocal(ccDebt)} ${sym})` : ''}.`;
    const answerEn =
      `Current Fiscal Month Summary (${pool.length} txs):\n` +
      `• Total Expenses: ${formatMoneyLocal(totalSpent)} ${sym} (${pct}% of budget)\n` +
      `• ${topPartEn}\n` +
      `• Net Remaining: ${formatMoneyLocal(netLeft)} ${sym}${ccDebt > 0 ? ` (CC Debt: ${formatMoneyLocal(ccDebt)} ${sym})` : ''}.`;

    return {
      ok: true,
      intent,
      summaryData: { totalSpent, count: pool.length, pct, netLeft, ccDebt, topCategoryId: ranked[0]?.[0] || null },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr.replace(/\n/g, '، ') : answerEn.replace(/\n/g, ', '),
    };
  }

  // ==========================================
  // PHASE 5 INTENTS: Spending Patterns, Savings & Explicitly Labeled Estimates
  // ==========================================

  // Phase 5A: End-of-Month Projection (Explicit Estimate)
  if (intent === 'project_end_of_month') {
    const elapsed = Math.max(1, parseInt(balances?.daysElapsed, 10) || 1);
    const daysLeft = Math.max(0, parseInt(balances?.daysLeft, 10) || 0);
    const totalSpent = parseFloat(balances?.realTotalSpent) || 0;
    const avgDaily = totalSpent / elapsed;
    const netLeft = parseFloat(balances?.netAvailableAfterCards) || 0;
    const projectedAdditional = Math.round(avgDaily * daysLeft);
    const projectedEndBalance = Math.round(netLeft - projectedAdditional);

    const answerAr =
      `تقدير تقريبي (بافتراض استمرار نفس معدل الصرف اليومي الحالي ${formatMoneyLocal(avgDaily)} ${sym}/يوم خلال الـ ${daysLeft} يوم المتبقية): ` +
      (projectedEndBalance >= 0
        ? `من المتوقع أن يتبقى معاك حوالي ${formatMoneyLocal(projectedEndBalance)} ${sym} في نهاية الشهر المالي.`
        : `من المتوقع حدوث عجز تقديري بحوالي ${formatMoneyLocal(Math.abs(projectedEndBalance))} ${sym} قبل نهاية الشهر المالي إذا لم تقلل الصرف.`);
    const answerEn =
      `Estimate (assuming your current daily pace of ${formatMoneyLocal(avgDaily)} ${sym}/day continues for the remaining ${daysLeft} days): ` +
      (projectedEndBalance >= 0
        ? `you are projected to finish the fiscal month with around ${formatMoneyLocal(projectedEndBalance)} ${sym} remaining.`
        : `you may face an estimated shortfall of about ${formatMoneyLocal(Math.abs(projectedEndBalance))} ${sym} before the cycle ends.`);

    return {
      ok: true,
      isEstimate: true,
      intent,
      summaryData: { avgDaily: Math.round(avgDaily), daysLeft, projectedAdditional, projectedEndBalance },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr : answerEn,
    };
  }

  // Phase 5B: Can I Save Target X / Required Daily Cap (Explicit Estimate)
  if (intent === 'can_i_save_target') {
    const targetSave = extractAmountFromText(cleanQuery) || 0;
    const netLeft = parseFloat(balances?.netAvailableAfterCards) || 0;
    const daysLeft = Math.max(1, parseInt(balances?.daysLeft, 10) || 1);

    if (targetSave <= 0) {
      const safeDaily = Math.max(0, Math.round(netLeft / daysLeft));
      const answerAr = `تقدير تقريبي: لتكمل الـ ${daysLeft} يوم المتبقية برصيدك الصافي الحالي (${formatMoneyLocal(netLeft)} ${sym})، الحد اليومي الآمن للصرف هو ${formatMoneyLocal(safeDaily)} ${sym}/يوم.`;
      const answerEn = `Estimate: to stretch your current net balance (${formatMoneyLocal(netLeft)} ${sym}) across the remaining ${daysLeft} days, keep daily spending at or below ${formatMoneyLocal(safeDaily)} ${sym}/day.`;
      return { ok: true, isEstimate: true, intent, summaryData: { safeDaily, netLeft, daysLeft }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
    }

    const allowedSpend = netLeft - targetSave;
    const dailyCap = allowedSpend > 0 ? Math.floor(allowedSpend / daysLeft) : 0;
    const canSave = allowedSpend >= 0;

    const answerAr = canSave
      ? `تقدير تقريبي: نعم، تقدر توفر ${formatMoneyLocal(targetSave)} ${sym} هذا الشهر بشرط ألا يتجاوز صرفك اليومي ${formatMoneyLocal(dailyCap)} ${sym}/يوم خلال الـ ${daysLeft} يوم المتبقية (المتاح للصرف ${formatMoneyLocal(allowedSpend)} ${sym}).`
      : `تقدير تقريبي: صعب توفر ${formatMoneyLocal(targetSave)} ${sym} حالياً لأن صافي المتبقي معاك (${formatMoneyLocal(netLeft)} ${sym}) أقل من مبلغ التوفير المطلوب بفرق ${formatMoneyLocal(Math.abs(allowedSpend))} ${sym}.`;
    const answerEn = canSave
      ? `Estimate: yes, you can save ${formatMoneyLocal(targetSave)} ${sym} this month if you cap daily spending at ${formatMoneyLocal(dailyCap)} ${sym}/day for the remaining ${daysLeft} days.`
      : `Estimate: saving ${formatMoneyLocal(targetSave)} ${sym} is not feasible right now because your net remaining balance (${formatMoneyLocal(netLeft)} ${sym}) is below that target.`;

    return {
      ok: true,
      isEstimate: true,
      intent,
      summaryData: { targetSave, canSave, allowedSpend, dailyCap, daysLeft },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr : answerEn,
    };
  }

  // Phase 5C: Where to cut spending to save X
  if (intent === 'savings_cut_advice') {
    const targetSave = extractAmountFromText(cleanQuery) || 0;
    const pool = (Array.isArray(transactions) ? transactions : []).filter(isRealExpense);
    if (pool.length === 0) {
      const answerAr = 'لا توجد مصروفات مسجلة في الشهر الحالي لتقديم توصية بتقليل البنود.';
      const answerEn = 'No current-month expenses recorded yet to recommend categories to trim.';
      return { ok: true, intent, summaryData: { topCategories: [] }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
    }
    const map = {};
    pool.forEach((t) => { const c = t.categoryId || 'misc'; map[c] = (map[c] || 0) + (parseFloat(t.amount) || 0); });
    const ranked = Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, 3);
    const namesAr = ranked.map(([cid, amt]) => `«${getCategoryDisplayName(cid, allExpenseCategories, true)}» (${formatMoneyLocal(amt)} ${sym})`).join(' ثم ');
    const namesEn = ranked.map(([cid, amt]) => `"${getCategoryDisplayName(cid, allExpenseCategories, false)}" (${formatMoneyLocal(amt)} ${sym})`).join(', then ');

    const goalPartAr = targetSave > 0 ? `لتوفير ${formatMoneyLocal(targetSave)} ${sym}، ` : '';
    const goalPartEn = targetSave > 0 ? `To save ${formatMoneyLocal(targetSave)} ${sym}, ` : '';
    const answerAr = `توصية تقريبية بناءً على أعلى بنود صرفك: ${goalPartAr}ابدأ بتقليل ${namesAr}.`;
    const answerEn = `Estimate based on your highest spending areas: ${goalPartEn}start trimming ${namesEn}.`;
    return {
      ok: true,
      isEstimate: true,
      intent,
      summaryData: { targetSave, topCategories: ranked.map(([id, total]) => ({ id, total })) },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr : answerEn,
    };
  }

  // Phase 5D: Current month savings ("قدرت أوفر كام الشهر ده؟")
  if (intent === 'current_month_savings') {
    const netLeft = parseFloat(balances?.netAvailableAfterCards) || 0;
    const startBase = parseFloat(balances?.totalStartedWith) || 0;
    const answerAr = `صافي المتبقي معاك حالياً في هذا الشهر المالي هو ${formatMoneyLocal(netLeft)} ${sym} (من إجمالي بداية ${formatMoneyLocal(startBase)} ${sym}) — وهو ما يمثل وفرك المتاح حتى الآن قبل نهاية الشهر.`;
    const answerEn = `Your current net remaining balance this fiscal month is ${formatMoneyLocal(netLeft)} ${sym} (out of ${formatMoneyLocal(startBase)} ${sym} starting base) — representing your available savings so far.`;
    return { ok: true, intent, summaryData: { netLeft, startBase }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
  }

  // Phase 5E: Average monthly savings across archived months
  if (intent === 'average_monthly_savings') {
    const archives = Array.isArray(archivedMonths) ? archivedMonths : [];
    if (archives.length === 0) {
      const answerAr = 'لا توجد شهور سابقة مؤرشفة بعد لحساب متوسط التوفير الشهري.';
      const answerEn = 'No archived months yet to calculate average monthly savings.';
      return { ok: true, intent, summaryData: { missingArchive: true }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
    }
    const vals = archives.map((a) => parseFloat(a.netAvailableAfterCards) || 0);
    const avgSave = Math.round(vals.reduce((s, v) => s + v, 0) / vals.length);
    const answerAr = `متوسط التوفير الشهري بناءً على ${archives.length} شهر مؤرشف هو ${formatMoneyLocal(avgSave)} ${sym} شهرياً.`;
    const answerEn = `Your average monthly remaining savings across ${archives.length} archived month(s) is ${formatMoneyLocal(avgSave)} ${sym}/month.`;
    return { ok: true, intent, summaryData: { avgSave, monthsCount: archives.length }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
  }

  // Phase 5F: Spending Trend ("هل مصاريفي ثابتة ولا بتزيد؟")
  if (intent === 'spending_trend') {
    const archives = Array.isArray(archivedMonths) ? archivedMonths : [];
    if (archives.length === 0) {
      const answerAr = 'لا توجد شهور سابقة في الأرشيف بعد لتحديد اتجاه المصاريف (ثابتة أم متزايدة).';
      const answerEn = 'No archived months yet to determine whether your spending trend is stable or increasing.';
      return { ok: true, intent, summaryData: { missingArchive: true }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
    }
    const prevArch = archives[0];
    const prevTotal = prevArch?.balancesSummary?.totalExpense ?? prevArch?.realTotalSpent ?? prevArch?.totalOutflow ?? 0;
    const elapsed = Math.max(1, parseInt(balances?.daysElapsed, 10) || 1);
    const totalCycleDays = Math.max(1, parseInt(balances?.totalCycleDays, 10) || 30);
    const projectedCur = Math.round(((parseFloat(balances?.realTotalSpent) || 0) / elapsed) * totalCycleDays);
    const diffPct = prevTotal > 0 ? Math.round(((projectedCur - prevTotal) / prevTotal) * 100) : 0;

    let trendAr = 'ثابتة تقريباً';
    let trendEn = 'roughly stable';
    if (diffPct >= 10) { trendAr = `في اتجاه زيادة تقديرية بحوالي ${diffPct}%`; trendEn = `trending up by ~${diffPct}%`; }
    else if (diffPct <= -10) { trendAr = `في اتجاه انخفاض تقديري بحوالي ${Math.abs(diffPct)}%`; trendEn = `trending down by ~${Math.abs(diffPct)}%`; }

    const answerAr = `تقدير تقريبي لاتجاه صرفك: مصاريفك ${trendAr} مقارنة بالشهر السابق (المتوقع للشهر الحالي ${formatMoneyLocal(projectedCur)} ${sym} مقابل ${formatMoneyLocal(prevTotal)} ${sym} الشهر السابق).`;
    const answerEn = `Estimated spending trend: your expenses are ${trendEn} vs last month (projected ${formatMoneyLocal(projectedCur)} ${sym} vs ${formatMoneyLocal(prevTotal)} ${sym} last month).`;
    return { ok: true, isEstimate: true, intent, summaryData: { projectedCur, prevTotal, diffPct }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
  }

  // Phase 5G: Peak Weekday ("أنهي يوم في الأسبوع بصرف فيه أكتر؟")
  if (intent === 'peak_weekday') {
    const dayNamesAr = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
    const dayNamesEn = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const pool = getExpensesForDateRange(dateRange, { currentTransactions: transactions, archivedMonths });
    if (pool.length === 0) {
      const answerAr = `لا توجد مصروفات مسجلة في ${dateRange.labelAr} لتحديد أكثر يوم صرفاً.`;
      const answerEn = `No expenses logged in ${dateRange.labelEn} to find your peak spending weekday.`;
      return { ok: true, intent, summaryData: { peakDay: null }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
    }
    const totals = [0, 0, 0, 0, 0, 0, 0];
    pool.forEach((tx) => {
      const d = parseISOLocal(tx.date);
      if (d) totals[d.getDay()] += parseFloat(tx.amount) || 0;
    });
    let bestIdx = 0;
    for (let i = 1; i < 7; i++) if (totals[i] > totals[bestIdx]) bestIdx = i;

    const answerAr = `أكتر يوم في الأسبوع بتصرف فيه خلال ${dateRange.labelAr} هو يوم «${dayNamesAr[bestIdx]}» بإجمالي ${formatMoneyLocal(totals[bestIdx])} ${sym}.`;
    const answerEn = `Your highest spending day of the week in ${dateRange.labelEn} is ${dayNamesEn[bestIdx]} with ${formatMoneyLocal(totals[bestIdx])} ${sym}.`;
    return {
      ok: true,
      intent,
      dateRange,
      summaryData: { dayIndex: bestIdx, dayNameAr: dayNamesAr[bestIdx], dayNameEn: dayNamesEn[bestIdx], total: totals[bestIdx] },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr : answerEn,
    };
  }

  // Phase 5H: Peak Period of Month ("إيه أكتر فترة في الشهر بصرف فيها؟")
  if (intent === 'peak_month_period') {
    const pool = getExpensesForDateRange(dateRange, { currentTransactions: transactions, archivedMonths });
    if (pool.length === 0) {
      const answerAr = `لا توجد مصروفات مسجلة في ${dateRange.labelAr} لتحديد أكثر فترة صرفاً.`;
      const answerEn = `No expenses logged in ${dateRange.labelEn} to determine peak spending period.`;
      return { ok: true, intent, summaryData: { period: null }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
    }
    const buckets = {
      early: { labelAr: 'أول الشهر (أيام 1–10)', labelEn: 'Early month (days 1–10)', total: 0 },
      mid: { labelAr: 'منتصف الشهر (أيام 11–20)', labelEn: 'Mid-month (days 11–20)', total: 0 },
      late: { labelAr: 'آخر الشهر (أيام 21–31)', labelEn: 'Late month (days 21–31)', total: 0 },
    };
    pool.forEach((tx) => {
      const d = parseISOLocal(tx.date);
      if (!d) return;
      const dom = d.getDate();
      const amt = parseFloat(tx.amount) || 0;
      if (dom <= 10) buckets.early.total += amt;
      else if (dom <= 20) buckets.mid.total += amt;
      else buckets.late.total += amt;
    });
    const best = Object.entries(buckets).sort((a, b) => b[1].total - a[1].total)[0];
    const answerAr = `أكتر فترة بتصرف فيها هي «${best[1].labelAr}» بإجمالي ${formatMoneyLocal(best[1].total)} ${sym}.`;
    const answerEn = `Your busiest spending period is "${best[1].labelEn}" with ${formatMoneyLocal(best[1].total)} ${sym}.`;
    return { ok: true, intent, summaryData: { period: best[0], total: best[1].total, buckets }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
  }

  // Phase 5I: Next Month Forecast (Explicit Estimate based on archived months)
  if (intent === 'forecast_next_month') {
    const archives = Array.isArray(archivedMonths) ? archivedMonths : [];
    if (archives.length === 0) {
      const answerAr = 'لا توجد شهور سابقة في الأرشيف بعد لتوقع مصاريف الشهر الجاي.';
      const answerEn = 'No archived months yet to forecast next month’s spending.';
      return { ok: true, intent, summaryData: { missingArchive: true }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
    }
    const totals = archives.map((a) => a?.balancesSummary?.totalExpense ?? a?.realTotalSpent ?? a?.totalOutflow ?? 0);
    const forecast = Math.round(totals.reduce((s, v) => s + v, 0) / totals.length);
    const answerAr = `تقدير تقريبي (وليس رقماً مضموناً) لمصاريف الشهر الجاي بناءً على متوسط آخر ${archives.length} شهر سابق في الأرشيف: حوالي ${formatMoneyLocal(forecast)} ${sym}.`;
    const answerEn = `Approximate estimate (not guaranteed) for next month’s expenses based on the average of your last ${archives.length} archived month(s): around ${formatMoneyLocal(forecast)} ${sym}.`;
    return {
      ok: true,
      isEstimate: true,
      intent,
      summaryData: { forecast, monthsCount: archives.length },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr : answerEn,
    };
  }

  // Intent: Today vs Yesterday
  if (intent === 'today_vs_yesterday') {
    const todayRange = parseDateRangeFromQuestion('النهارده', { balances, archivedMonths, now });
    const yestRange = parseDateRangeFromQuestion('امبارح', { balances, archivedMonths, now });
    const todayTxs = applyExpenseFilters(
      getExpensesForDateRange(todayRange, { currentTransactions: transactions, archivedMonths }),
      { categoryFilter, paymentFilter }
    );
    const yestTxs = applyExpenseFilters(
      getExpensesForDateRange(yestRange, { currentTransactions: transactions, archivedMonths }),
      { categoryFilter, paymentFilter }
    );
    const todaySum = todayTxs.reduce((s, t) => s + (parseFloat(t.amount) || 0), 0);
    const yestSum = yestTxs.reduce((s, t) => s + (parseFloat(t.amount) || 0), 0);
    const diff = todaySum - yestSum;

    let answerAr = '';
    let answerEn = '';
    if (diff > 0) {
      answerAr = `نعم، صرفت النهارده أكتر من امبارح بفرق ${formatMoneyLocal(diff)} ${sym}. النهارده صرفت ${formatMoneyLocal(todaySum)} ${sym} مقابل ${formatMoneyLocal(yestSum)} ${sym} امبارح.`;
      answerEn = `Yes, you spent ${formatMoneyLocal(diff)} ${sym} more today (${formatMoneyLocal(todaySum)} ${sym}) than yesterday (${formatMoneyLocal(yestSum)} ${sym}).`;
    } else if (diff < 0) {
      answerAr = `لا، صرفت النهارده أقل من امبارح بفرق ${formatMoneyLocal(Math.abs(diff))} ${sym}. النهارده صرفت ${formatMoneyLocal(todaySum)} ${sym} مقابل ${formatMoneyLocal(yestSum)} ${sym} امبارح.`;
      answerEn = `No, you spent ${formatMoneyLocal(Math.abs(diff))} ${sym} less today (${formatMoneyLocal(todaySum)} ${sym}) than yesterday (${formatMoneyLocal(yestSum)} ${sym}).`;
    } else {
      answerAr = `صرفك النهارده وامبارح متساوي تماماً: ${formatMoneyLocal(todaySum)} ${sym} في كل يوم.`;
      answerEn = `Your spending today and yesterday is identical: ${formatMoneyLocal(todaySum)} ${sym} each day.`;
    }

    return {
      ok: true,
      intent,
      dateRange: todayRange,
      summaryData: { todaySum, yestSum, diff, todayCount: todayTxs.length, yestCount: yestTxs.length },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr : answerEn,
    };
  }

  // Intent: Last Transaction (searches ALL history current + archived unless dateRange is explicit)
  if (intent === 'last_transaction') {
    const basePool = dateRange.explicit
      ? getExpensesForDateRange(dateRange, { currentTransactions: transactions, archivedMonths })
      : collectAllTransactions(transactions, archivedMonths).filter(isRealExpense);
    const filtered = applyExpenseFilters(basePool, { categoryFilter, paymentFilter });

    if (filtered.length === 0) {
      const scopeAr = categoryFilter ? `في بند ${categoryFilter.labelAr}` : paymentFilter ? `باستخدام ${paymentFilter.labelAr}` : '';
      const scopeEn = categoryFilter ? `for ${categoryFilter.labelEn}` : paymentFilter ? `using ${paymentFilter.labelEn}` : '';
      const answerAr = `لا توجد أي عملية صرف مسجلة ${scopeAr}.`.trim();
      const answerEn = `No recorded expense transaction found ${scopeEn}.`.trim();
      return { ok: true, intent, summaryData: { transaction: null }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
    }

    const lastTx = filtered[0];
    const catNameAr = getCategoryDisplayName(lastTx.categoryId, allExpenseCategories, true);
    const catNameEn = getCategoryDisplayName(lastTx.categoryId, allExpenseCategories, false);
    const pmNameAr = getAccountDisplayName(lastTx.paymentMethod, allPaymentMethods, true);
    const pmNameEn = getAccountDisplayName(lastTx.paymentMethod, allPaymentMethods, false);
    const notePart = lastTx.note ? ` (${lastTx.note})` : '';

    const answerAr = `آخر عملية صرف كانت بتاريخ ${lastTx.date} بقيمة ${formatMoneyLocal(lastTx.amount)} ${sym} في بند ${catNameAr}${notePart} عبر ${pmNameAr}.`;
    const answerEn = `Your last expense was on ${lastTx.date} for ${formatMoneyLocal(lastTx.amount)} ${sym} in ${catNameEn}${notePart} via ${pmNameEn}.`;

    return {
      ok: true,
      intent,
      summaryData: { transaction: lastTx },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr : answerEn,
    };
  }

  // Intent: Top N Biggest Expenses
  if (intent === 'top_expenses') {
    const norm = normalizeArabicText(cleanQuery).toLowerCase();
    const numMatch = norm.match(/(?:اكبر|اعلي|top)\s+(\d+)/i);
    const isSingle = /(اكتر عمليه|اكبر عمليه|اعلي عمليه|largest single|biggest single)/i.test(norm) && !numMatch;
    const limitN = isSingle ? 1 : Math.max(1, Math.min(10, parseInt(numMatch?.[1], 10) || 5));

    const pool = applyExpenseFilters(
      getExpensesForDateRange(dateRange, { currentTransactions: transactions, archivedMonths }),
      { categoryFilter, paymentFilter }
    );
    const sortedTop = [...pool]
      .sort((a, b) => (parseFloat(b.amount) || 0) - (parseFloat(a.amount) || 0))
      .slice(0, limitN);

    if (sortedTop.length === 0) {
      const answerAr = `لا توجد عمليات صرف مسجلة في ${dateRange.labelAr}.`;
      const answerEn = `No expenses recorded in ${dateRange.labelEn}.`;
      return { ok: true, intent, summaryData: { items: [] }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
    }

    if (limitN === 1) {
      const top = sortedTop[0];
      const catAr = getCategoryDisplayName(top.categoryId, allExpenseCategories, true);
      const catEn = getCategoryDisplayName(top.categoryId, allExpenseCategories, false);
      const answerAr = `أكبر عملية صرف في ${dateRange.labelAr} كانت بقيمة ${formatMoneyLocal(top.amount)} ${sym} بتاريخ ${top.date} في بند ${catAr}${top.note ? ` (${top.note})` : ''}.`;
      const answerEn = `Your biggest expense in ${dateRange.labelEn} was ${formatMoneyLocal(top.amount)} ${sym} on ${top.date} in ${catEn}${top.note ? ` (${top.note})` : ''}.`;
      return { ok: true, intent, summaryData: { items: sortedTop }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
    }

    const linesAr = sortedTop.map(
      (t, i) => `${i + 1}) ${formatMoneyLocal(t.amount)} ${sym} — ${t.note || getCategoryDisplayName(t.categoryId, allExpenseCategories, true)} (${t.date})`
    );
    const linesEn = sortedTop.map(
      (t, i) => `${i + 1}) ${formatMoneyLocal(t.amount)} ${sym} — ${t.note || getCategoryDisplayName(t.categoryId, allExpenseCategories, false)} (${t.date})`
    );
    const answerAr = `أكبر ${sortedTop.length} عمليات صرف في ${dateRange.labelAr}:\n${linesAr.join('\n')}`;
    const answerEn = `Top ${sortedTop.length} expenses in ${dateRange.labelEn}:\n${linesEn.join('\n')}`;
    return {
      ok: true,
      intent,
      dateRange,
      summaryData: { items: sortedTop },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr.replace(/\n/g, '، ') : answerEn.replace(/\n/g, ', '),
    };
  }

  // Intent: Threshold check ("هل صرفت أكتر من 500 جنيه في عملية واحدة الشهر ده؟")
  if (intent === 'threshold_check') {
    const threshold = extractAmountFromText(cleanQuery) || 0;
    const pool = applyExpenseFilters(
      getExpensesForDateRange(dateRange, { currentTransactions: transactions, archivedMonths }),
      { categoryFilter, paymentFilter }
    );
    const matches = pool
      .filter((t) => (parseFloat(t.amount) || 0) > threshold)
      .sort((a, b) => (parseFloat(b.amount) || 0) - (parseFloat(a.amount) || 0));

    if (matches.length === 0) {
      const answerAr = `لا، مفيش أي عملية صرف تجاوزت ${formatMoneyLocal(threshold)} ${sym} في ${dateRange.labelAr}.`;
      const answerEn = `No, you have no single expense above ${formatMoneyLocal(threshold)} ${sym} in ${dateRange.labelEn}.`;
      return { ok: true, intent, summaryData: { threshold, count: 0, items: [] }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
    }

    const biggest = matches[0];
    const answerAr = `نعم، عندك ${matches.length} عملية صرف تجاوزت ${formatMoneyLocal(threshold)} ${sym} في ${dateRange.labelAr}، أكبرها ${formatMoneyLocal(biggest.amount)} ${sym} (${biggest.note || getCategoryDisplayName(biggest.categoryId, allExpenseCategories, true)}) بتاريخ ${biggest.date}.`;
    const answerEn = `Yes, you have ${matches.length} expenses over ${formatMoneyLocal(threshold)} ${sym} in ${dateRange.labelEn}, the largest being ${formatMoneyLocal(biggest.amount)} ${sym} on ${biggest.date}.`;
    return {
      ok: true,
      intent,
      dateRange,
      summaryData: { threshold, count: matches.length, items: matches },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr : answerEn,
    };
  }

  // Intent: List transactions ("إيه العمليات اللي صرفتها امبارح؟")
  if (intent === 'list_transactions') {
    const pool = applyExpenseFilters(
      getExpensesForDateRange(dateRange, { currentTransactions: transactions, archivedMonths }),
      { categoryFilter, paymentFilter }
    );
    if (pool.length === 0) {
      const answerAr = `لا توجد أي عمليات صرف مسجلة في ${dateRange.labelAr}.`;
      const answerEn = `No expense transactions logged in ${dateRange.labelEn}.`;
      return { ok: true, intent, summaryData: { items: [], total: 0 }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
    }
    const total = pool.reduce((s, t) => s + (parseFloat(t.amount) || 0), 0);
    const preview = pool.slice(0, 8);
    const linesAr = preview.map(
      (t, i) => `${i + 1}) ${formatMoneyLocal(t.amount)} ${sym} — ${t.note || getCategoryDisplayName(t.categoryId, allExpenseCategories, true)}`
    );
    const linesEn = preview.map(
      (t, i) => `${i + 1}) ${formatMoneyLocal(t.amount)} ${sym} — ${t.note || getCategoryDisplayName(t.categoryId, allExpenseCategories, false)}`
    );
    const answerAr = `العمليات في ${dateRange.labelAr} (${pool.length} عملية بإجمالي ${formatMoneyLocal(total)} ${sym}):\n${linesAr.join('\n')}`;
    const answerEn = `Transactions in ${dateRange.labelEn} (${pool.length} totaling ${formatMoneyLocal(total)} ${sym}):\n${linesEn.join('\n')}`;
    return {
      ok: true,
      intent,
      dateRange,
      summaryData: { items: pool, total, count: pool.length },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr.replace(/\n/g, '، ') : answerEn.replace(/\n/g, ', '),
    };
  }

  // Intent: Top or Lowest Category ("أكتر بند صرفت فيه" / "أقل بند صرفت فيه")
  if (intent === 'top_category' || intent === 'lowest_category') {
    const pool = applyExpenseFilters(
      getExpensesForDateRange(dateRange, { currentTransactions: transactions, archivedMonths }),
      { paymentFilter }
    );
    if (pool.length === 0) {
      const answerAr = `لا توجد مصروفات مسجلة في ${dateRange.labelAr} لتحديد البنود.`;
      const answerEn = `No expenses recorded in ${dateRange.labelEn} to rank categories.`;
      return { ok: true, intent, summaryData: { category: null, total: 0 }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
    }
    const map = {};
    pool.forEach((tx) => {
      const cid = tx.categoryId || 'misc';
      map[cid] = (map[cid] || 0) + (parseFloat(tx.amount) || 0);
    });
    const ranked = Object.entries(map).sort((a, b) => b[1] - a[1]);
    const picked = intent === 'top_category' ? ranked[0] : ranked[ranked.length - 1];
    const [pickedId, pickedTotal] = picked;
    const catAr = getCategoryDisplayName(pickedId, allExpenseCategories, true);
    const catEn = getCategoryDisplayName(pickedId, allExpenseCategories, false);

    const answerAr =
      intent === 'top_category'
        ? `أكتر بند صرفت فيه في ${dateRange.labelAr} هو «${catAr}» بإجمالي ${formatMoneyLocal(pickedTotal)} ${sym}.`
        : `أقل بند صرفت فيه في ${dateRange.labelAr} هو «${catAr}» بإجمالي ${formatMoneyLocal(pickedTotal)} ${sym}.`;
    const answerEn =
      intent === 'top_category'
        ? `Your highest spending category in ${dateRange.labelEn} is "${catEn}" at ${formatMoneyLocal(pickedTotal)} ${sym}.`
        : `Your lowest spending category in ${dateRange.labelEn} is "${catEn}" at ${formatMoneyLocal(pickedTotal)} ${sym}.`;

    return {
      ok: true,
      intent,
      dateRange,
      summaryData: { categoryId: pickedId, categoryNameAr: catAr, categoryNameEn: catEn, total: pickedTotal },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr : answerEn,
    };
  }

  // Intent: Most Used Card ("استخدمت أنهي كارت أكتر الشهر ده؟")
  if (intent === 'most_used_card') {
    const pool = getExpensesForDateRange(dateRange, { currentTransactions: transactions, archivedMonths }).filter(
      (tx) => tx.paymentMethod && tx.paymentMethod !== 'csh'
    );
    if (pool.length === 0) {
      const answerAr = `لم تستخدم أي بطاقة بنكية أو كارت ائتمان في ${dateRange.labelAr}.`;
      const answerEn = `No bank or credit card was used in ${dateRange.labelEn}.`;
      return { ok: true, intent, summaryData: { accountId: null }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
    }
    const byCard = {};
    pool.forEach((tx) => {
      const pm = tx.paymentMethod;
      if (!byCard[pm]) byCard[pm] = { id: pm, total: 0, count: 0 };
      byCard[pm].total += parseFloat(tx.amount) || 0;
      byCard[pm].count += 1;
    });
    const ranked = Object.values(byCard).sort((a, b) => b.total - a.total);
    const top = ranked[0];
    const nameAr = getAccountDisplayName(top.id, allPaymentMethods, true);
    const nameEn = getAccountDisplayName(top.id, allPaymentMethods, false);

    const answerAr = `أكتر بطاقة استخدمتها في ${dateRange.labelAr} هي «${nameAr}» بإجمالي ${formatMoneyLocal(top.total)} ${sym} (${top.count} عملية).`;
    const answerEn = `Your most used card in ${dateRange.labelEn} is "${nameEn}" with ${formatMoneyLocal(top.total)} ${sym} (${top.count} transactions).`;
    return {
      ok: true,
      intent,
      dateRange,
      summaryData: { accountId: top.id, total: top.total, count: top.count, ranked },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr : answerEn,
    };
  }

  // Intent: Breakdown by every account/card ("إجمالي المصاريف من كل حساب كام؟")
  if (intent === 'breakdown_by_account') {
    const pool = applyExpenseFilters(
      getExpensesForDateRange(dateRange, { currentTransactions: transactions, archivedMonths }),
      { categoryFilter }
    );
    if (pool.length === 0) {
      const answerAr = `لا توجد مصروفات مسجلة في ${dateRange.labelAr}.`;
      const answerEn = `No expenses recorded in ${dateRange.labelEn}.`;
      return { ok: true, intent, summaryData: { accounts: [] }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
    }
    const byAcc = {};
    pool.forEach((tx) => {
      const pm = tx.paymentMethod || 'csh';
      if (!byAcc[pm]) byAcc[pm] = { id: pm, total: 0, count: 0 };
      byAcc[pm].total += parseFloat(tx.amount) || 0;
      byAcc[pm].count += 1;
    });
    const sorted = Object.values(byAcc).sort((a, b) => b.total - a.total);
    const linesAr = sorted.map(
      (a) => `• ${getAccountDisplayName(a.id, allPaymentMethods, true)}: ${formatMoneyLocal(a.total)} ${sym} (${a.count} عملية)`
    );
    const linesEn = sorted.map(
      (a) => `• ${getAccountDisplayName(a.id, allPaymentMethods, false)}: ${formatMoneyLocal(a.total)} ${sym} (${a.count} txs)`
    );
    const answerAr = `توزيع المصروفات حسب الحساب/البطاقة في ${dateRange.labelAr}:\n${linesAr.join('\n')}`;
    const answerEn = `Spending breakdown by account/card in ${dateRange.labelEn}:\n${linesEn.join('\n')}`;
    return {
      ok: true,
      intent,
      dateRange,
      summaryData: { accounts: sorted },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr.replace(/\n/g, '، ') : answerEn.replace(/\n/g, ', '),
    };
  }

  // Intent: Budget consumption percentage
  if (intent === 'budget_percent') {
    const startBase = parseFloat(balances?.totalStartedWith) || 0;
    const totalOutflow = parseFloat(balances?.totalOutflow) || 0;
    if (startBase <= 0) {
      const answerAr = 'لم يتم تحديد رصيد بداية للشهر المالي الحالي بعد، لذا لا يمكن حساب نسبة استهلاك الميزانية.';
      const answerEn = 'No starting balance is set for the current fiscal month yet, so budget consumption percentage cannot be calculated.';
      return { ok: true, intent, summaryData: { startBase, totalOutflow, pct: null }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
    }
    const pct = Math.round((totalOutflow / startBase) * 1000) / 10;
    const answerAr = `استهلكت ${pct}% من ميزانية الشهر المالي الحالي (المنصرف ${formatMoneyLocal(totalOutflow)} ${sym} من إجمالي البداية ${formatMoneyLocal(startBase)} ${sym}).`;
    const answerEn = `You have used ${pct}% of your current fiscal month budget (${formatMoneyLocal(totalOutflow)} ${sym} out of ${formatMoneyLocal(startBase)} ${sym}).`;
    return {
      ok: true,
      intent,
      summaryData: { startBase, totalOutflow, pct },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr : answerEn,
    };
  }

  // Intent: Remaining balances & liquidity (supports specific account balance if named!)
  if (intent === 'remaining_balance') {
    if (paymentFilter && paymentFilter.type === 'single_account' && paymentFilter.account) {
      const accId = paymentFilter.account.id;
      let accBal = null;
      let isCredit = false;
      if (accId === 'csh') accBal = parseFloat(balances?.availCsh) || 0;
      else if (accId === 'dc') accBal = parseFloat(balances?.availDc) || 0;
      else if (accId === 'cc_ar') { accBal = parseFloat(balances?.ccArDebt) || 0; isCredit = true; }
      else if (accId === 'cc_ca') { accBal = parseFloat(balances?.ccCaDebt) || 0; isCredit = true; }
      else {
        const dMatch = (balances?.customDebitCardsSummary || []).find((d) => d.id === accId);
        const cMatch = (balances?.customCreditCardsSummary || []).find((c) => c.id === accId);
        if (dMatch) accBal = parseFloat(dMatch.avail) || 0;
        else if (cMatch) { accBal = parseFloat(cMatch.totalDebt) || 0; isCredit = true; }
      }
      if (accBal !== null) {
        const answerAr = isCredit
          ? `مديونية بطاقة «${paymentFilter.labelAr}» الحالية هي ${formatMoneyLocal(accBal)} ${sym}.`
          : `الرصيد المتاح حالياً في «${paymentFilter.labelAr}» هو ${formatMoneyLocal(accBal)} ${sym}.`;
        const answerEn = isCredit
          ? `Current balance due on "${paymentFilter.labelEn}" is ${formatMoneyLocal(accBal)} ${sym}.`
          : `Current available balance in "${paymentFilter.labelEn}" is ${formatMoneyLocal(accBal)} ${sym}.`;
        return { ok: true, intent, summaryData: { accountId: accId, balance: accBal, isCredit }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn };
      }
    }

    const availCsh = parseFloat(balances?.availCsh) || 0;
    const availBank = (parseFloat(balances?.availDc) || 0) + (parseFloat(balances?.customDebitTotalAvail) || 0);
    const grossLiquid = availCsh + availBank;
    const ccDebt = parseFloat(balances?.totalCcDebt) || 0;
    const netAfterCards = parseFloat(balances?.netAvailableAfterCards) ?? (grossLiquid - ccDebt);

    const answerAr =
      `السيولة المتاحة معاك حالياً هي ${formatMoneyLocal(grossLiquid)} ${sym} (كاش ${formatMoneyLocal(availCsh)} + بنكي ${formatMoneyLocal(availBank)}).` +
      (ccDebt > 0
        ? ` وعليك مديونية كروت ائتمان ${formatMoneyLocal(ccDebt)} ${sym}، ليصبح الصافي المتبقي بعد سداد الكروت ${formatMoneyLocal(netAfterCards)} ${sym}.`
        : ` ولا توجد مديونية كروت ائتمان حالياً.`);

    const answerEn =
      `Your current liquid balance is ${formatMoneyLocal(grossLiquid)} ${sym} (Cash ${formatMoneyLocal(availCsh)} + Bank ${formatMoneyLocal(availBank)}).` +
      (ccDebt > 0
        ? ` Credit card debt is ${formatMoneyLocal(ccDebt)} ${sym}, leaving a net balance of ${formatMoneyLocal(netAfterCards)} ${sym}.`
        : ` You have no credit card debt currently.`);

    return {
      ok: true,
      intent,
      summaryData: { availCsh, availBank, grossLiquid, ccDebt, netAfterCards },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr : answerEn,
    };
  }

  // Intent: Daily average
  if (intent === 'daily_average') {
    const elapsed = Math.max(1, parseInt(balances?.daysElapsed, 10) || 1);
    const totalSpent = parseFloat(balances?.realTotalSpent) || 0;
    const avgDaily = Math.round(totalSpent / elapsed);
    const answerAr = `متوسط مصاريفك اليومية في الشهر المالي الحالي هو ${formatMoneyLocal(avgDaily)} ${sym} في اليوم (بناءً على إجمالي ${formatMoneyLocal(totalSpent)} ${sym} خلال ${elapsed} يوم).`;
    const answerEn = `Your daily spending average in the current fiscal month is ${formatMoneyLocal(avgDaily)} ${sym}/day (based on ${formatMoneyLocal(totalSpent)} ${sym} over ${elapsed} days).`;
    return {
      ok: true,
      intent,
      summaryData: { avgDaily, totalSpent, elapsed },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr : answerEn,
    };
  }

  // Intent: Weekly average
  if (intent === 'weekly_average') {
    const elapsed = Math.max(1, parseInt(balances?.daysElapsed, 10) || 1);
    const totalSpent = parseFloat(balances?.realTotalSpent) || 0;
    const avgWeekly = Math.round((totalSpent / elapsed) * 7);
    const answerAr = `متوسط صرفك الأسبوعي في الشهر المالي الحالي هو تقريباً ${formatMoneyLocal(avgWeekly)} ${sym} في الأسبوع (محسوب من متوسطك اليومي خلال ${elapsed} يوم).`;
    const answerEn = `Your estimated weekly spending pace this fiscal month is ${formatMoneyLocal(avgWeekly)} ${sym}/week (derived from your daily average over ${elapsed} days).`;
    return {
      ok: true,
      intent,
      summaryData: { avgWeekly, totalSpent, elapsed },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr : answerEn,
    };
  }

  // Intent: Transaction count or Total expenses (with optional Category + Payment Method + Date Range!)
  if (intent === 'transaction_count' || intent === 'total_expenses') {
    const baseTxs = getExpensesForDateRange(dateRange, { currentTransactions: transactions, archivedMonths });
    const matchingTxs = applyExpenseFilters(baseTxs, { categoryFilter, paymentFilter });
    const total = matchingTxs.reduce((s, t) => s + (parseFloat(t.amount) || 0), 0);
    const count = matchingTxs.length;

    const catTagAr = categoryFilter ? ` على «${categoryFilter.labelAr}»` : '';
    const catTagEn = categoryFilter ? ` on "${categoryFilter.labelEn}"` : '';
    const pmTagAr = paymentFilter ? ` عبر ${paymentFilter.labelAr}` : '';
    const pmTagEn = paymentFilter ? ` via ${paymentFilter.labelEn}` : '';

    if (intent === 'transaction_count') {
      const answerAr =
        count > 0
          ? `عملت ${count} عملية صرف${catTagAr}${pmTagAr} في ${dateRange.labelAr} بإجمالي ${formatMoneyLocal(total)} ${sym}.`
          : `لم تسجل أي عمليات صرف${catTagAr}${pmTagAr} في ${dateRange.labelAr}.`;
      const answerEn =
        count > 0
          ? `You logged ${count} expense transactions${catTagEn}${pmTagEn} in ${dateRange.labelEn}, totaling ${formatMoneyLocal(total)} ${sym}.`
          : `You have 0 expense transactions${catTagEn}${pmTagEn} in ${dateRange.labelEn}.`;
      return {
        ok: true,
        intent,
        dateRange,
        categoryFilter,
        paymentFilter,
        summaryData: { total, count },
        answerAr,
        answerEn,
        spokenText: isArabic ? answerAr : answerEn,
      };
    }

    const answerAr =
      count > 0
        ? `صرفت${catTagAr}${pmTagAr} في ${dateRange.labelAr} إجمالي ${formatMoneyLocal(total)} ${sym} من خلال ${count} معاملة.`
        : `لا توجد مصروفات مسجلة${catTagAr}${pmTagAr} في ${dateRange.labelAr} (0 ${sym}).`;
    const answerEn =
      count > 0
        ? `You spent ${formatMoneyLocal(total)} ${sym}${catTagEn}${pmTagEn} in ${dateRange.labelEn} across ${count} transactions.`
        : `You have no recorded expenses${catTagEn}${pmTagEn} in ${dateRange.labelEn} (0 ${sym}).`;

    return {
      ok: true,
      intent: 'total_expenses',
      dateRange,
      categoryFilter,
      paymentFilter,
      summaryData: { total, count },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr : answerEn,
    };
  }

  // Fallback clarification (never guess!)
  const answerAr =
    'لم أفهم سؤالك بدقة. جرب تسألني مثلاً: «صرفت كام على الأكل الشهر ده؟» أو «صرفت كام بالكريدت كارد؟» أو «أكتر بند صرفت فيه إيه؟» أو «وريني أكبر 5 عمليات صرف».';
  const answerEn =
    'I did not fully understand your question. Try asking: "How much did I spend on food?", "Credit card spending?", "Top category?", or "Top 5 expenses".';
  return {
    ok: false,
    intent: 'unknown',
    dateRange,
    answerAr,
    answerEn,
    spokenText: isArabic ? answerAr : answerEn,
  };
};

// ==========================================
// PHASE 4: CONVERSATIONAL FOLLOW-UPS & MULTI-TURN CONTEXT RETENTION
// ==========================================

export const createConversationState = () => ({
  lastQuery: '',
  lastIntent: null,
  lastCategoryFilter: null,
  previousCategoryFilter: null,
  lastPaymentFilter: null,
  lastExcludePaymentIds: [],
  lastDateRange: null,
  lastResult: null,
  pendingClarification: null,
  history: [],
});

/**
 * Multi-turn conversational wrapper over answerFinancialQuestion.
 * Understands natural Egyptian Arabic follow-ups:
 * - "والأكل؟" (category swap keeping previous date range & payment filter)
 * - "طب قارن الاتنين" (compares previousCategoryFilter vs lastCategoryFilter)
 * - "طب امبارح؟" / "والشهر اللي فات؟" (date range swap keeping previous category/payment)
 * - "طب بالكاش بس؟" (payment filter swap keeping previous category/date)
 * - "استبعد الكريدت" (excludes credit cards from previous scope)
 * - "طب أكبر عملية فيهم كانت كام؟" (biggest single tx inside previous scope)
 * - "وضحلي أكتر" / "كمل" / "وده مقارنة بإيه؟" (details/explanation of previous turn)
 * - Clarification replies (e.g. answering "البنك العربي" after ambiguity prompt)
 */
export const answerConversationalQuestion = (
  questionText = '',
  contextData = {},
  prevState = createConversationState()
) => {
  const state = prevState || createConversationState();
  const {
    transactions = [],
    archivedMonths = [],
    balances = {},
    allExpenseCategories = [],
    allPaymentMethods = [],
    currency = { symbol: 'ج.م' },
    language = 'ar',
    now = new Date(),
  } = contextData;

  const isArabic = language === 'ar';
  const sym = currency?.symbol || (isArabic ? 'ج.م' : 'EGP');
  const clean = String(questionText || '').trim();
  const norm = normalizeArabicText(clean).toLowerCase();

  const finalize = (res, overrides = {}) => {
    const nextCat = overrides.lastCategoryFilter !== undefined
      ? overrides.lastCategoryFilter
      : (res.categoryFilter !== undefined ? res.categoryFilter : state.lastCategoryFilter);

    let prevCat = state.previousCategoryFilter;
    if (
      nextCat &&
      state.lastCategoryFilter &&
      nextCat.labelAr !== state.lastCategoryFilter.labelAr
    ) {
      prevCat = state.lastCategoryFilter;
    }

    const nextState = {
      lastQuery: clean,
      lastIntent: overrides.lastIntent ?? res.intent ?? state.lastIntent,
      lastCategoryFilter: nextCat,
      previousCategoryFilter: overrides.previousCategoryFilter !== undefined ? overrides.previousCategoryFilter : prevCat,
      lastPaymentFilter: overrides.lastPaymentFilter !== undefined
        ? overrides.lastPaymentFilter
        : (res.paymentFilter !== undefined ? res.paymentFilter : state.lastPaymentFilter),
      lastExcludePaymentIds: overrides.lastExcludePaymentIds !== undefined ? overrides.lastExcludePaymentIds : [],
      lastDateRange: overrides.lastDateRange ?? res.dateRange ?? state.lastDateRange,
      lastResult: res,
      pendingClarification: res.needsClarification
        ? { originalQuery: clean, candidates: res.candidates || [] }
        : null,
      history: [
        ...(state.history || []).slice(-10),
        { role: 'user', text: clean },
        { role: 'assistant', text: isArabic ? res.answerAr : res.answerEn },
      ],
    };

    return { ...res, nextState };
  };

  // Direct App Control Command (highest priority — works even mid-conversation)
  if (
    /^(تمام\s+)?(اقفل|اغلق|قفل|غلق|سكر|اطلع من|اخرج من)\s+(البرنامج|التطبيق|مصروفي|مصروفى|الابليكيشن)$/.test(norm) ||
    /(تمام\s+(اقفل|اغلق|قفل)\s+(البرنامج|التطبيق|مصروفي|مصروفى))/.test(norm) ||
    /^(ok\s+|okay\s+)?(close|exit|quit)\s+(the\s+)?(app|application|masrofy)$/.test(norm)
  ) {
    return finalize(answerFinancialQuestion(clean, contextData));
  }

  // 0. Resolve pending clarification (e.g., user answers "البنك العربي" after ambiguity prompt)
  if (state.pendingClarification && state.pendingClarification.originalQuery) {
    const pickedPayment = extractPaymentMethodFilter(clean, allPaymentMethods);
    if (pickedPayment && pickedPayment.type === 'single_account') {
      const combinedQuery = `${state.pendingClarification.originalQuery.replace(/(فيزا البنك|كارت البنك|البطاقه دي|الكارت ده|الحساب ده)/gi, '')} ${pickedPayment.labelAr}`;
      const res = answerFinancialQuestion(combinedQuery, contextData);
      return finalize(res, { lastPaymentFilter: pickedPayment });
    }
  }

  // Helper to get active transactions for carried-over scope
  const getScopedExpenses = ({ dateRange, categoryFilter, paymentFilter, excludeIds = [] }) => {
    const dr = dateRange || parseDateRangeFromQuestion('الشهر ده', { balances, archivedMonths, now });
    const base = getExpensesForDateRange(dr, { currentTransactions: transactions, archivedMonths });
    return applyExpenseFilters(base, { categoryFilter, paymentFilter }).filter(
      (tx) => !excludeIds.includes(tx.paymentMethod)
    );
  };

  // 1. "طب قارن الاتنين" / "قارن بينهم" — compare last 2 categories in conversation
  if (
    /(قارن الاتنين|قارن بينهم|قارنهم|compare both|compare them)/i.test(norm) &&
    state.previousCategoryFilter &&
    state.lastCategoryFilter
  ) {
    const dr = state.lastDateRange || parseDateRangeFromQuestion('الشهر ده', { balances, archivedMonths, now });
    const listA = getScopedExpenses({ dateRange: dr, categoryFilter: state.previousCategoryFilter, paymentFilter: state.lastPaymentFilter, excludeIds: state.lastExcludePaymentIds });
    const listB = getScopedExpenses({ dateRange: dr, categoryFilter: state.lastCategoryFilter, paymentFilter: state.lastPaymentFilter, excludeIds: state.lastExcludePaymentIds });
    const totalA = listA.reduce((s, t) => s + (parseFloat(t.amount) || 0), 0);
    const totalB = listB.reduce((s, t) => s + (parseFloat(t.amount) || 0), 0);
    const diff = totalA - totalB;
    const aAr = state.previousCategoryFilter.labelAr;
    const bAr = state.lastCategoryFilter.labelAr;
    const aEn = state.previousCategoryFilter.labelEn;
    const bEn = state.lastCategoryFilter.labelEn;

    const winnerAr = diff > 0 ? `«${aAr}» أعلى بـ ${formatMoneyLocal(diff)} ${sym}` : diff < 0 ? `«${bAr}» أعلى بـ ${formatMoneyLocal(Math.abs(diff))} ${sym}` : 'الاثنين متساويان تماماً';
    const winnerEn = diff > 0 ? `"${aEn}" is higher by ${formatMoneyLocal(diff)} ${sym}` : diff < 0 ? `"${bEn}" is higher by ${formatMoneyLocal(Math.abs(diff))} ${sym}` : 'Both are equal';

    const answerAr = `مقارنة «${aAr}» و«${bAr}» في ${dr.labelAr}: «${aAr}» ${formatMoneyLocal(totalA)} ${sym} مقابل «${bAr}» ${formatMoneyLocal(totalB)} ${sym} — ${winnerAr}.`;
    const answerEn = `Comparing "${aEn}" vs "${bEn}" in ${dr.labelEn}: "${aEn}" ${formatMoneyLocal(totalA)} ${sym} vs "${bEn}" ${formatMoneyLocal(totalB)} ${sym} — ${winnerEn}.`;

    return finalize(
      {
        ok: true,
        intent: 'followup_compare_two',
        dateRange: dr,
        summaryData: { totalA, totalB, diff },
        answerAr,
        answerEn,
        spokenText: isArabic ? answerAr : answerEn,
      },
      { lastDateRange: dr }
    );
  }

  // 2. "استبعد الكريدت" / "بدون الكريدت" / "من غير الكاش"
  if (/(استبعد|بدون|من غير|exclude|without)/i.test(norm) && state.lastDateRange) {
    const excludeCredit = /(كريدت|كريديت|ائتمان|فيزا|credit)/i.test(norm);
    const excludeCash = /(كاش|نقدي|cash)/i.test(norm);
    if (excludeCredit || excludeCash) {
      const creditIds = (allPaymentMethods || [])
        .filter((m) => m.accountType === 'credit' || m.id === 'cc_ar' || m.id === 'cc_ca' || String(m.id || '').startsWith('cc_'))
        .map((m) => m.id);
      const excludeIds = excludeCredit ? [...new Set(['cc_ar', 'cc_ca', ...creditIds])] : ['csh'];
      const filtered = getScopedExpenses({
        dateRange: state.lastDateRange,
        categoryFilter: state.lastCategoryFilter,
        paymentFilter: null,
        excludeIds,
      });
      const total = filtered.reduce((s, t) => s + (parseFloat(t.amount) || 0), 0);
      const exLabelAr = excludeCredit ? 'بطاقات الائتمان' : 'الكاش';
      const exLabelEn = excludeCredit ? 'credit cards' : 'cash';
      const catTagAr = state.lastCategoryFilter ? ` على «${state.lastCategoryFilter.labelAr}»` : '';
      const catTagEn = state.lastCategoryFilter ? ` on "${state.lastCategoryFilter.labelEn}"` : '';

      const answerAr = `بعد استبعاد ${exLabelAr}: إجمالي المصروف${catTagAr} في ${state.lastDateRange.labelAr} هو ${formatMoneyLocal(total)} ${sym} (${filtered.length} عملية).`;
      const answerEn = `Excluding ${exLabelEn}: total spending${catTagEn} in ${state.lastDateRange.labelEn} is ${formatMoneyLocal(total)} ${sym} (${filtered.length} txs).`;
      return finalize(
        {
          ok: true,
          intent: 'followup_exclude_payment',
          dateRange: state.lastDateRange,
          summaryData: { total, count: filtered.length, excluded: excludeIds },
          answerAr,
          answerEn,
          spokenText: isArabic ? answerAr : answerEn,
        },
        { lastPaymentFilter: null, lastExcludePaymentIds: excludeIds }
      );
    }
  }

  // 3. "طب أكبر عملية فيهم كانت كام؟" — biggest single tx inside previous scope
  if (/(اكبر عمليه فيهم|اعلي عمليه فيهم|اكبر واحده فيهم|biggest one|largest of them)/i.test(norm) && state.lastDateRange) {
    const scoped = getScopedExpenses({
      dateRange: state.lastDateRange,
      categoryFilter: state.lastCategoryFilter,
      paymentFilter: state.lastPaymentFilter,
      excludeIds: state.lastExcludePaymentIds,
    }).sort((a, b) => (parseFloat(b.amount) || 0) - (parseFloat(a.amount) || 0));

    if (scoped.length === 0) {
      const answerAr = 'لا توجد عمليات صرف ضمن النطاق السابق.';
      const answerEn = 'No transactions found in the previous scope.';
      return finalize({ ok: true, intent: 'followup_biggest', summaryData: { transaction: null }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn });
    }
    const top = scoped[0];
    const answerAr = `أكبر عملية فيهم كانت بقيمة ${formatMoneyLocal(top.amount)} ${sym} بتاريخ ${top.date}${top.note ? ` (${top.note})` : ''}.`;
    const answerEn = `The largest transaction among them was ${formatMoneyLocal(top.amount)} ${sym} on ${top.date}${top.note ? ` (${top.note})` : ''}.`;
    return finalize({ ok: true, intent: 'followup_biggest', summaryData: { transaction: top }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn });
  }

  // 4. "وضحلي أكتر" / "كمل" / "وده مقارنة بإيه؟" — elaborate on previous answer
  if (/(وضحلي اكتر|وضح اكتر|تفاصيل اكتر|كمل|وده مقارنه بايه|مقارنه بايه|explain more|details|continue|compared to what)/i.test(norm) && state.lastResult) {
    if (/(مقارنه بايه|compared to what)/i.test(norm) && state.lastResult.intent === 'compare_months') {
      const prevArch = (archivedMonths || [])[0];
      const d = state.lastResult.summaryData?.displayDays || 1;
      const answerAr = prevArch
        ? `المقارنة محسوبة بين أول ${d} يوم من الشهر المالي الحالي (من ${balances?.cycleStartDate || ''}) ونفس أول ${d} يوم من آخر شهر مؤرشف (${prevArch.cycleStartDate} ← ${prevArch.cycleEndDate}).`
        : 'لا يوجد شهر مؤرشف للمقارنة.';
      const answerEn = prevArch
        ? `Compared the first ${d} days of the current fiscal month (since ${balances?.cycleStartDate || ''}) against the same first ${d} days of the last archived month (${prevArch.cycleStartDate} → ${prevArch.cycleEndDate}).`
        : 'No archived month available.';
      return finalize({ ok: true, intent: 'followup_explain', answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn });
    }

    const scoped = getScopedExpenses({
      dateRange: state.lastDateRange,
      categoryFilter: state.lastCategoryFilter,
      paymentFilter: state.lastPaymentFilter,
      excludeIds: state.lastExcludePaymentIds,
    }).slice(0, 5);

    if (scoped.length === 0) {
      const answerAr = 'لا توجد تفاصيل عمليات إضافية في النطاق الحالي.';
      const answerEn = 'No additional transaction details in the current scope.';
      return finalize({ ok: true, intent: 'followup_explain', answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn });
    }
    const linesAr = scoped.map((t, i) => `${i + 1}) ${formatMoneyLocal(t.amount)} ${sym} — ${t.note || t.categoryId} (${t.date})`);
    const linesEn = scoped.map((t, i) => `${i + 1}) ${formatMoneyLocal(t.amount)} ${sym} — ${t.note || t.categoryId} (${t.date})`);
    const answerAr = `أبرز التفاصيل (${scoped.length} عمليات):\n${linesAr.join('\n')}`;
    const answerEn = `Top details (${scoped.length} transactions):\n${linesEn.join('\n')}`;
    return finalize({
      ok: true,
      intent: 'followup_explain',
      summaryData: { items: scoped },
      answerAr,
      answerEn,
      spokenText: isArabic ? answerAr.replace(/\n/g, '، ') : answerEn.replace(/\n/g, ', '),
    });
  }

  // 5. Short elliptical follow-ups (e.g. "والأكل؟", "طب امبارح؟", "والشهر اللي فات؟", "طب بالكاش بس؟")
  const wordsCount = tokenizeArabicQuestion(clean).length;
  const detectedDirectIntent = detectFinancialIntent(clean);
  const newCat = extractCategoryOrKeywordFilter(clean, allExpenseCategories);
  const newPm = extractPaymentMethodFilter(clean, allPaymentMethods);
  const newDate = parseDateRangeFromQuestion(clean, { balances, archivedMonths, now });

  if (
    state.lastDateRange &&
    state.lastIntent &&
    state.lastIntent !== 'unknown' &&
    state.lastIntent !== 'general_chat' &&
    wordsCount <= 5
  ) {
    // 5a. Short category follow-up: "والأكل؟" / "طب والبنزين؟"
    if (newCat && !newDate.explicit && !newPm && detectedDirectIntent === 'unknown') {
      const scoped = getScopedExpenses({
        dateRange: state.lastDateRange,
        categoryFilter: newCat,
        paymentFilter: state.lastPaymentFilter,
        excludeIds: state.lastExcludePaymentIds,
      });
      const total = scoped.reduce((s, t) => s + (parseFloat(t.amount) || 0), 0);
      const answerAr = `صرفت على «${newCat.labelAr}» في ${state.lastDateRange.labelAr} إجمالي ${formatMoneyLocal(total)} ${sym} (${scoped.length} عملية).`;
      const answerEn = `You spent ${formatMoneyLocal(total)} ${sym} on "${newCat.labelEn}" in ${state.lastDateRange.labelEn} (${scoped.length} txs).`;
      return finalize(
        {
          ok: true,
          intent: 'total_expenses',
          dateRange: state.lastDateRange,
          categoryFilter: newCat,
          paymentFilter: state.lastPaymentFilter,
          summaryData: { total, count: scoped.length },
          answerAr,
          answerEn,
          spokenText: isArabic ? answerAr : answerEn,
        },
        { lastCategoryFilter: newCat }
      );
    }

    // 5b. Short date-range follow-up: "طب امبارح؟" / "والشهر اللي فات؟"
    const normFollow = normalizeArabicText(clean).toLowerCase();
    if (
      newDate.explicit &&
      !newCat &&
      !newPm &&
      detectedDirectIntent === 'unknown' &&
      /^(طب|طيب|امال|و|في|خلال|عن)?\s*(امبارح|امس|البارحه|النهارده|اليوم|الشهر|الاسبوع|اخر|السنه|اول)(?=\s|$|[؟?!.,،])/i.test(normFollow)
    ) {
      if (newDate.missingArchive) {
        const answerAr = 'لا يوجد شهر مالي سابق محفوظ في «أرشيف الشهور» بعد.';
        const answerEn = 'No previous fiscal month is saved in your Months Archive yet.';
        return finalize({ ok: true, intent: 'total_expenses', dateRange: newDate, summaryData: { missingArchive: true }, answerAr, answerEn, spokenText: isArabic ? answerAr : answerEn });
      }
      const scoped = getScopedExpenses({
        dateRange: newDate,
        categoryFilter: state.lastCategoryFilter,
        paymentFilter: state.lastPaymentFilter,
        excludeIds: state.lastExcludePaymentIds,
      });
      const total = scoped.reduce((s, t) => s + (parseFloat(t.amount) || 0), 0);
      const catTagAr = state.lastCategoryFilter ? ` على «${state.lastCategoryFilter.labelAr}»` : '';
      const catTagEn = state.lastCategoryFilter ? ` on "${state.lastCategoryFilter.labelEn}"` : '';
      const answerAr = `في ${newDate.labelAr}: صرفت${catTagAr} إجمالي ${formatMoneyLocal(total)} ${sym} (${scoped.length} عملية).`;
      const answerEn = `In ${newDate.labelEn}: you spent ${formatMoneyLocal(total)} ${sym}${catTagEn} (${scoped.length} txs).`;
      return finalize(
        {
          ok: true,
          intent: 'total_expenses',
          dateRange: newDate,
          categoryFilter: state.lastCategoryFilter,
          paymentFilter: state.lastPaymentFilter,
          summaryData: { total, count: scoped.length },
          answerAr,
          answerEn,
          spokenText: isArabic ? answerAr : answerEn,
        },
        { lastDateRange: newDate }
      );
    }

    // 5c. Short payment-method follow-up: "طب بالكاش بس؟" / "بالكريدت؟"
    if (newPm && newPm.type !== 'ambiguous' && !newCat && !newDate.explicit && detectedDirectIntent === 'unknown') {
      const scoped = getScopedExpenses({
        dateRange: state.lastDateRange,
        categoryFilter: state.lastCategoryFilter,
        paymentFilter: newPm,
      });
      const total = scoped.reduce((s, t) => s + (parseFloat(t.amount) || 0), 0);
      const catTagAr = state.lastCategoryFilter ? ` على «${state.lastCategoryFilter.labelAr}»` : '';
      const catTagEn = state.lastCategoryFilter ? ` on "${state.lastCategoryFilter.labelEn}"` : '';
      const answerAr = `عبر ${newPm.labelAr} فقط: صرفت${catTagAr} في ${state.lastDateRange.labelAr} إجمالي ${formatMoneyLocal(total)} ${sym} (${scoped.length} عملية).`;
      const answerEn = `Via ${newPm.labelEn} only: you spent ${formatMoneyLocal(total)} ${sym}${catTagEn} in ${state.lastDateRange.labelEn} (${scoped.length} txs).`;
      return finalize(
        {
          ok: true,
          intent: 'total_expenses',
          dateRange: state.lastDateRange,
          categoryFilter: state.lastCategoryFilter,
          paymentFilter: newPm,
          summaryData: { total, count: scoped.length },
          answerAr,
          answerEn,
          spokenText: isArabic ? answerAr : answerEn,
        },
        { lastPaymentFilter: newPm, lastExcludePaymentIds: [] }
      );
    }
  }

  // Default: run full standalone query and store its state for future follow-ups!
  const res = answerFinancialQuestion(clean, contextData);
  return finalize(res, {
    lastCategoryFilter: res.categoryFilter || null,
    lastPaymentFilter: res.paymentFilter || null,
  });
};
