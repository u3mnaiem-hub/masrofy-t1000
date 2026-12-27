import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  TextInput,
  ScrollView,
  NativeModules,
  BackHandler,
  Linking,
  ActivityIndicator,
  Animated,
  Switch,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { COLORS, SHADOWS } from '../constants/theme';
import { useExpense } from '../context/ExpenseContext';
import {
  speakText,
  stopSpeech,
  isVoiceInputAvailable,
  startPatientVoiceListening,
  finishNativeVoiceListening,
  stopNativeVoiceListening,
  subscribeVoiceEvents,
  startsWithAmountOrNumber,
  createSmartVoiceDraft,
  processSmartVoiceTurn,
  createDoubleSaveGuard,
} from '../utils/voiceAssistant';
import {
  createConversationState,
} from '../utils/smartFinancialQuery';
import {
  GEMINI_API_KEY_STORAGE,
  GEMINI_ENABLED_STORAGE,
  GEMINI_VOICE_STORAGE,
  GEMINI_SAVER_STORAGE,
  testGeminiApiKey,
  answerHybridQuestion,
  synthesizeGeminiHumanVoice,
  setGeminiStatusListener,
  describeGeminiFailure,
  runGeminiDiagnostics,
  getGeminiUsage,
  resetGeminiCooldowns,
} from '../utils/geminiHybridAssistant';

// Indeterminate progress bar shown while Gemini (text or voice) is working
const IndeterminateBar = ({ active }) => {
  const anim = React.useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!active) {
      anim.setValue(0);
      return undefined;
    }
    const loop = Animated.loop(
      Animated.timing(anim, { toValue: 1, duration: 1100, useNativeDriver: true })
    );
    loop.start();
    return () => loop.stop();
  }, [active, anim]);
  const translateX = anim.interpolate({ inputRange: [0, 1], outputRange: [-140, 420] });
  return (
    <View style={{ height: 5, backgroundColor: '#E0E7FF', borderRadius: 3, overflow: 'hidden' }}>
      {active && (
        <Animated.View
          style={{
            width: 140,
            height: 5,
            borderRadius: 3,
            backgroundColor: '#4F46E5',
            transform: [{ translateX }],
          }}
        />
      )}
    </View>
  );
};

export const VoiceQueryModal = ({ visible, onClose, onOpenAddExpense }) => {
  const {
    transactions,
    archivedMonths,
    balances,
    allExpenseCategories,
    allPaymentMethods,
    budgetStatus,
    todayAndYesterdayTotals,
    currency,
    formatAmount,
    language,
    isArabic,
    addTransaction,
    alertPrefs,
  } = useExpense();
  const [userQuery, setUserQuery] = useState('');
  const [responseMsg, setResponseMsg] = useState('');
  const [convState, setConvState] = useState(() => createConversationState());
  const convStateRef = React.useRef(convState);
  convStateRef.current = convState;
  const expenseDraftRef = React.useRef(createSmartVoiceDraft());
  const expenseSaveGuardRef = React.useRef(createDoubleSaveGuard());
  const [isListening, setIsListening] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [nativeMicReady, setNativeMicReady] = useState(false);
  // Clean 1-shot listening by default (no annoying restart beeps); user can toggle manual-send if desired
  const [patientMode, setPatientMode] = useState(false);
  // Continuous Conversation Mode: auto-reopens mic after assistant finishes speaking
  const [continuousMode, setContinuousMode] = useState(false);

  // Hybrid Gemini API Mode (optional free API key — 100% offline fallback)
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [geminiDraftKey, setGeminiDraftKey] = useState('');
  const [geminiEnabled, setGeminiEnabled] = useState(true);
  const [geminiVoice, setGeminiVoice] = useState('samsung'); // 'samsung' (Samsung TTS default), 'Orus' (Gemini male), 'Kore' (Gemini female), 'device'
  const [showGeminiSetup, setShowGeminiSetup] = useState(false);
  const [showKeyText, setShowKeyText] = useState(false);
  const [geminiStatusMsg, setGeminiStatusMsg] = useState('');
  const [isTestingKey, setIsTestingKey] = useState(false);
  const [isThinking, setIsThinking] = useState(false);
  const [lastAnswerSource, setLastAnswerSource] = useState('');
  const [micErrorMsg, setMicErrorMsg] = useState('');

  // Default OFF so every locally calculated answer is sent to Gemini for Egyptian Arabic rephrasing
  const [saverMode, setSaverMode] = useState(false);
  const saverModeRef = React.useRef(false);
  saverModeRef.current = saverMode;

  // Live Gemini status (progress bar + log) and full diagnostics
  const [liveStatus, setLiveStatus] = useState({ text: '', busy: false, level: 'info' });
  const [statusLog, setStatusLog] = useState([]);
  const [diagLines, setDiagLines] = useState([]);
  const [isDiagRunning, setIsDiagRunning] = useState(false);
  const isArabicRef = React.useRef(isArabic);
  isArabicRef.current = isArabic;

  const geminiApiKeyRef = React.useRef(geminiApiKey);
  geminiApiKeyRef.current = geminiApiKey;
  const geminiEnabledRef = React.useRef(geminiEnabled);
  geminiEnabledRef.current = geminiEnabled;
  const geminiVoiceRef = React.useRef(geminiVoice);
  geminiVoiceRef.current = geminiVoice;
  const speechTokenRef = React.useRef(0);

  const patientModeRef = React.useRef(patientMode);
  patientModeRef.current = patientMode;
  const continuousModeRef = React.useRef(continuousMode);
  continuousModeRef.current = continuousMode;
  const visibleRef = React.useRef(visible);
  visibleRef.current = visible;
  const autoListenTimerRef = React.useRef(null);
  const scrollViewRef = React.useRef(null);
  const handleAskQuestionRef = React.useRef(null);
  const startMicRef = React.useRef(null);

  const { todayTotal, todayCount, yesterdayTotal, yesterdayCount, todayStr, yesterdayStr } =
    todayAndYesterdayTotals || {
      todayTotal: 0,
      todayCount: 0,
      yesterdayTotal: 0,
      yesterdayCount: 0,
      todayStr: '',
      yesterdayStr: '',
    };

  const clearAutoListenTimer = () => {
    if (autoListenTimerRef.current) {
      clearTimeout(autoListenTimerRef.current);
      autoListenTimerRef.current = null;
    }
  };

  const stopAllSpeech = () => {
    speechTokenRef.current += 1;
    stopSpeech();
    try {
      NativeModules.VoiceInputModule?.stopPcmAudio?.();
      NativeModules.VoiceInputModule?.stopSamsungTts?.();
      NativeModules.VoiceInputModule?.stopGoogleTts?.();
    } catch {}
  };

  const speakWithNaturalVoice = async (text, { onDone } = {}) => {
    const clean = String(text || '').trim();
    if (!clean) {
      if (typeof onDone === 'function') onDone();
      return;
    }

    stopAllSpeech();
    const myToken = speechTokenRef.current;
    setIsSpeaking(true);

    const finish = () => {
      if (speechTokenRef.current !== myToken) return;
      setIsSpeaking(false);
      if (typeof onDone === 'function') onDone();
    };

    const canUseSamsung = typeof NativeModules.VoiceInputModule?.speakWithSamsungTts === 'function';
    const canUseGoogle = typeof NativeModules.VoiceInputModule?.speakWithGoogleTts === 'function';

    const speakViaGoogleOrExpo = async (spokenStr) => {
      if (canUseGoogle) {
        try {
          const okGoogle = await NativeModules.VoiceInputModule.speakWithGoogleTts(spokenStr, language, true, 1.1);
          if (speechTokenRef.current !== myToken) return;
          if (okGoogle) {
            finish();
            return;
          }
        } catch {}
      }
      if (speechTokenRef.current !== myToken) return;
      speakText(spokenStr, { language, onDone: finish });
    };

    const speakViaSamsungThenFallback = async (spokenStr) => {
      if (canUseSamsung) {
        try {
          const spoke = await NativeModules.VoiceInputModule.speakWithSamsungTts(spokenStr, language, 1.05);
          if (speechTokenRef.current !== myToken) return;
          if (spoke) {
            finish();
            return;
          }
        } catch {}
      }
      await speakViaGoogleOrExpo(spokenStr);
    };

    // 1. Samsung TTS direct mode (default — instant 0-second clear Samsung voice, silent fallback if absent)
    if (geminiVoiceRef.current === 'samsung') {
      await speakViaSamsungThenFallback(clean);
      return;
    }

    // 2. Optional Gemini Human Voice (Orus / Kore) — silent fallback to Samsung TTS without spoken error notices
    const canUseGeminiVoice =
      Boolean(geminiApiKeyRef.current.trim()) &&
      geminiEnabledRef.current &&
      (geminiVoiceRef.current === 'Orus' || geminiVoiceRef.current === 'Kore') &&
      typeof NativeModules.VoiceInputModule?.playPcmBase64 === 'function';

    if (canUseGeminiVoice) {
      try {
        const tts = await synthesizeGeminiHumanVoice(clean, {
          apiKey: geminiApiKeyRef.current,
          voiceName: geminiVoiceRef.current,
          isArabic,
        });
        if (speechTokenRef.current !== myToken) return;
        if (tts?.ok && tts.base64) {
          setMicErrorMsg('');
          const played = await NativeModules.VoiceInputModule.playPcmBase64(tts.base64, tts.sampleRate || 24000);
          if (speechTokenRef.current !== myToken) return;
          if (played) {
            finish();
            return;
          }
        }
      } catch {}

      await speakViaSamsungThenFallback(clean);
      return;
    }

    // 3. Google TTS (Male) direct mode ('device')
    await speakViaGoogleOrExpo(clean);
  };

  useEffect(() => {
    let unsub = () => {};
    if (visible) {
      setUserQuery('');
      setResponseMsg('');
      setConvState(createConversationState());
      expenseDraftRef.current = createSmartVoiceDraft();
      expenseSaveGuardRef.current.reset();
      setIsListening(false);
      setIsSpeaking(false);
      setIsThinking(false);
      setLastAnswerSource('');
      setGeminiStatusMsg('');
      setLiveStatus({ text: '', busy: false, level: 'info' });
      setStatusLog([]);
      setDiagLines([]);
      setGeminiStatusListener((evt) => {
        const ar = isArabicRef.current;
        const ts = new Date().toTimeString().slice(0, 8);
        let msg = '';
        let busy = false;
        let level = 'info';

        if (evt.stage === 'text' && evt.state === 'start') {
          msg = ar ? `جاري الاتصال بـ ${evt.model}...` : `Connecting to ${evt.model}...`;
          busy = true;
        } else if (evt.stage === 'text' && evt.state === 'ok') {
          msg = ar ? `✅ رد ${evt.model} (${(evt.ms / 1000).toFixed(1)}ث)` : `✅ ${evt.model} replied (${(evt.ms / 1000).toFixed(1)}s)`;
          level = 'ok';
        } else if (evt.stage === 'text' && evt.state === 'error') {
          const why = describeGeminiFailure(evt.daily ? `429 PerDay ${evt.detail}` : `${evt.status} ${evt.detail}`, ar);
          msg = ar ? `❌ ${evt.model}: ${why}` : `❌ ${evt.model}: ${why}`;
          level = 'error';
        } else if (evt.stage === 'text' && evt.state === 'cooldown') {
          msg = ar ? `⏳ إيقاف مؤقت لنص Gemini (${evt.sec}ث)` : `⏳ Gemini text cooldown (${evt.sec}s)`;
          level = 'error';
        } else if (evt.stage === 'tts' && evt.state === 'start') {
          msg = ar ? `🎙️ جاري توليد صوت Gemini (${evt.model || 'TTS'})...` : `🎙️ Generating Gemini voice...`;
          busy = true;
        } else if (evt.stage === 'tts' && evt.state === 'ok') {
          msg = ar ? `🔊 تم توليد صوت Gemini (${(evt.ms / 1000).toFixed(1)}ث)` : `🔊 Gemini audio ready (${(evt.ms / 1000).toFixed(1)}s)`;
          level = 'ok';
        } else if (evt.stage === 'tts' && evt.state === 'error') {
          const why = describeGeminiFailure(evt.daily ? `429 PerDay ${evt.detail}` : `${evt.status} ${evt.detail}`, ar);
          msg = ar ? `❌ صوت Gemini (${evt.status}): ${why}` : `❌ Gemini voice (${evt.status}): ${why}`;
          level = 'error';
        } else if (evt.stage === 'tts' && evt.state === 'cooldown') {
          msg = ar ? `⏳ صوت Gemini في راحة مؤقتة (${evt.sec}ث)` : `⏳ Gemini voice cooldown (${evt.sec}s)`;
          level = 'error';
        } else if (evt.stage === 'route' && evt.state === 'local_saver') {
          msg = ar ? `⚡ إجابة فورية محلياً (توفير الكوتا ✨)` : `⚡ Answered locally (Quota Saver ✨)`;
          level = 'ok';
        }

        if (msg) {
          setLiveStatus({ text: msg, busy, level });
          setStatusLog((prev) => [`${ts} ${msg}`, ...prev].slice(0, 6));
        }
      });

      Promise.all([
        AsyncStorage.getItem(GEMINI_API_KEY_STORAGE),
        AsyncStorage.getItem(GEMINI_ENABLED_STORAGE),
        AsyncStorage.getItem(GEMINI_VOICE_STORAGE),
        AsyncStorage.getItem(GEMINI_SAVER_STORAGE),
      ])
        .then(([savedKey, savedEnabled, savedVoice, savedSaver]) => {
          const k = (savedKey || '').trim();
          setGeminiApiKey(k);
          setGeminiDraftKey(k);
          setGeminiEnabled(savedEnabled === null ? true : savedEnabled === 'true');
          if (savedVoice === 'samsung' || savedVoice === 'Orus' || savedVoice === 'Kore' || savedVoice === 'device') {
            setGeminiVoice(savedVoice);
          } else {
            setGeminiVoice('samsung');
          }
          setSaverMode(savedSaver === 'true');
        })
        .catch(() => {});
      isVoiceInputAvailable().then((avail) => setNativeMicReady(Boolean(avail))).catch(() => setNativeMicReady(false));
      unsub = subscribeVoiceEvents({
        onPartial: (partialText) => {
          if (partialText) {
            setMicErrorMsg('');
            setUserQuery(partialText);
          }
        },
        onResult: (finalText) => {
          setIsListening(false);
          setMicErrorMsg('');
          if (finalText) {
            setUserQuery(finalText);
            if (typeof handleAskQuestionRef.current === 'function') {
              handleAskQuestionRef.current(finalText);
            }
          }
        },
        onError: (err) => {
          setIsListening(false);
          const msg = err?.message || (isArabic ? 'لم يتم التقاط صوت واضح — اضغط المايك وجرب تاني' : 'No clear speech detected — tap mic and retry');
          setMicErrorMsg(msg);
          speakWithNaturalVoice(
            isArabic ? `حصل خطأ في المايك: ${msg}` : `Microphone error: ${msg}`
          );
        },
        onEnd: () => {
          setIsListening(false);
        },
      });
    } else {
      setGeminiStatusListener(null);
      clearAutoListenTimer();
      stopAllSpeech();
      stopNativeVoiceListening();
      setIsListening(false);
      setIsSpeaking(false);
    }
    return () => {
      setGeminiStatusListener(null);
      clearAutoListenTimer();
      unsub();
      stopAllSpeech();
      stopNativeVoiceListening();
    };
  }, [visible]);

  const startMic = async () => {
    try {
      clearAutoListenTimer();
      stopAllSpeech();
      setIsSpeaking(false);
      setUserQuery('');
      setIsListening(true);
      await startPatientVoiceListening(isArabic ? 'ar-EG' : 'en-US', {
        holdUntilManualFinish: patientModeRef.current,
        graceMs: 5000,
      });
    } catch {
      setIsListening(false);
    }
  };
  startMicRef.current = startMic;

  const handleFinishVoiceAndSend = async () => {
    clearAutoListenTimer();
    if (isListening) {
      setIsListening(false);
      const collected = await finishNativeVoiceListening();
      // If VoiceInputResult didn't fire (e.g. only typed text or empty), handle fallback cleanly
      if (!collected && userQuery.trim()) {
        handleAskQuestion(userQuery.trim());
      }
      return;
    }
    if (userQuery.trim()) {
      handleAskQuestion(userQuery.trim());
    }
  };

  const handleCancelVoice = async () => {
    clearAutoListenTimer();
    await stopNativeVoiceListening();
    setIsListening(false);
    setUserQuery('');
  };

  const handleStopSpeaking = () => {
    clearAutoListenTimer();
    stopAllSpeech();
    setIsSpeaking(false);
  };

  const handleToggleMic = async () => {
    if (isListening) {
      // In patient mode, tapping mic again sends what was spoken (or cancels if empty)
      if (userQuery.trim()) {
        await handleFinishVoiceAndSend();
      } else {
        await handleCancelVoice();
      }
      return;
    }
    await startMic();
  };

  const speakToday = () => {
    handleAskQuestion(isArabic ? 'صرفت كام النهارده؟' : 'How much did I spend today?');
  };

  const speakYesterday = () => {
    handleAskQuestion(isArabic ? 'صرفت كام امبارح؟' : 'How much did I spend yesterday?');
  };

  const handleSaveGeminiKey = async () => {
    const trimmed = geminiDraftKey.trim();
    if (!trimmed) {
      setGeminiStatusMsg(isArabic ? 'من فضلك الصق مفتاح Gemini API أولاً.' : 'Please paste your Gemini API key first.');
      return;
    }
    try {
      await AsyncStorage.setItem(GEMINI_API_KEY_STORAGE, trimmed);
      await AsyncStorage.setItem(GEMINI_ENABLED_STORAGE, 'true');
      setGeminiApiKey(trimmed);
      setGeminiEnabled(true);
      setGeminiStatusMsg(isArabic ? 'تم حفظ المفتاح وتفعيل الذكاء الهجين Gemini ✨' : 'Key saved & Gemini Hybrid enabled ✨');
    } catch {
      setGeminiStatusMsg(isArabic ? 'تعذّر حفظ المفتاح.' : 'Failed to save key.');
    }
  };

  const handleToggleSaverMode = async (val) => {
    setSaverMode(val);
    await AsyncStorage.setItem(GEMINI_SAVER_STORAGE, val ? 'true' : 'false').catch(() => {});
  };

  const handleRunDiagnostics = async () => {
    const candidate = geminiDraftKey.trim() || geminiApiKey.trim();
    if (!candidate) {
      setGeminiStatusMsg(isArabic ? 'أدخل مفتاح Gemini أولاً للفحص.' : 'Enter your Gemini key first.');
      return;
    }
    resetGeminiCooldowns();
    setIsDiagRunning(true);
    setLiveStatus({
      text: isArabic ? '🩺 جاري فحص كل نماذج Gemini (المفتاح + النص + الصوت)...' : '🩺 Running full Gemini diagnostics...',
      busy: true,
      level: 'info',
    });
    try {
      const rows = await runGeminiDiagnostics(candidate, { includeTts: true });
      setDiagLines(rows);
      const anyFail = rows.some((r) => !r.ok);
      setLiveStatus({
        text: anyFail
          ? (isArabic ? '⚠️ نتيجة الفحص ظاهرة داخل إعدادات Gemini' : '⚠️ Diagnostics complete — see Gemini panel')
          : (isArabic ? '✅ كل نماذج Gemini (نص وصوت) شغالة بنجاح!' : '✅ All Gemini models (text & voice) healthy!'),
        busy: false,
        level: anyFail ? 'error' : 'ok',
      });
    } finally {
      setIsDiagRunning(false);
    }
  };

  const handleTestGeminiKey = async () => {
    const candidate = geminiDraftKey.trim() || geminiApiKey.trim();
    setIsTestingKey(true);
    setGeminiStatusMsg(isArabic ? 'جاري اختبار المفتاح مع Gemini...' : 'Testing key with Gemini...');
    const res = await testGeminiApiKey(candidate);
    setIsTestingKey(false);
    setGeminiStatusMsg(isArabic ? res.messageAr : res.messageEn);
    if (res.ok && candidate) {
      await AsyncStorage.setItem(GEMINI_API_KEY_STORAGE, candidate).catch(() => {});
      await AsyncStorage.setItem(GEMINI_ENABLED_STORAGE, 'true').catch(() => {});
      setGeminiApiKey(candidate);
      setGeminiEnabled(true);
    }
  };

  const handleToggleGeminiEnabled = async () => {
    const next = !geminiEnabled;
    setGeminiEnabled(next);
    await AsyncStorage.setItem(GEMINI_ENABLED_STORAGE, next ? 'true' : 'false').catch(() => {});
    setGeminiStatusMsg(
      next
        ? (isArabic ? 'تم تشغيل الذكاء الهجين (Gemini ✨)' : 'Gemini Hybrid turned ON ✨')
        : (isArabic ? 'تم الإيقاف مؤقتاً — يعمل الآن أوفلاين 100%' : 'Paused — running 100% offline')
    );
  };

  const handleClearGeminiKey = async () => {
    await AsyncStorage.removeItem(GEMINI_API_KEY_STORAGE).catch(() => {});
    setGeminiApiKey('');
    setGeminiDraftKey('');
    setGeminiStatusMsg(isArabic ? 'تم حذف المفتاح — يعمل الآن أوفلاين 100%.' : 'Key removed — running 100% offline.');
  };

  const isGeminiActive = Boolean(geminiApiKey.trim()) && geminiEnabled;

  const appendConversationTurn = (userText, assistantText, sourceTag = 'local_expense') => {
    setLastAnswerSource(sourceTag);
    setResponseMsg(assistantText);
    setConvState((prev) => {
      const base = prev || createConversationState();
      return {
        ...base,
        lastQuery: userText,
        lastIntent: sourceTag === 'local_expense' ? 'add_expense' : base.lastIntent,
        history: [
          ...(base.history || []).slice(-10),
          { role: 'user', text: userText },
          { role: 'assistant', text: assistantText },
        ],
      };
    });
    setTimeout(() => {
      try {
        scrollViewRef.current?.scrollToEnd({ animated: true });
      } catch {}
    }, 120);
  };

  const handleVoiceExpenseTurn = async (query) => {
    const autoSaveEnabled = alertPrefs?.voiceAutoSaveEnabled !== false;
    const outcome = processSmartVoiceTurn({
      draft: expenseDraftRef.current,
      spokenText: query,
      categories: allExpenseCategories || [],
      paymentMethods: allPaymentMethods || [],
      currencySymbol: currency?.symbol || (isArabic ? 'جنيه' : 'EGP'),
      autoSaveEnabled,
    });

    expenseDraftRef.current = outcome.draft;

    if (outcome.status === 'ask') {
      appendConversationTurn(query, outcome.question, 'local_expense');
      speakWithNaturalVoice(outcome.question, {
        onDone: () => {
          if (visibleRef.current && nativeMicReady) {
            clearAutoListenTimer();
            autoListenTimerRef.current = setTimeout(() => {
              if (visibleRef.current && typeof startMicRef.current === 'function') {
                startMicRef.current();
              }
            }, 450);
          }
        },
      });
      return;
    }

    if (outcome.status === 'cancelled') {
      expenseDraftRef.current = createSmartVoiceDraft();
      expenseSaveGuardRef.current.reset();
      appendConversationTurn(query, outcome.message, 'local_expense');
      speakWithNaturalVoice(outcome.message);
      return;
    }

    // Complete: all 3 slots confirmed -> save new expense (NOT a query)
    if (!expenseSaveGuardRef.current.tryAcquire()) return;
    const { draft, confirmationText } = outcome;
    try {
      await addTransaction({
        type: 'expense',
        amount: draft.amount,
        categoryId: draft.categoryId,
        note: draft.note || (isArabic ? `تسجيل صوتي: ${draft.categoryName}` : `Voice entry: ${draft.categoryName}`),
        date: todayStr || new Date().toISOString().split('T')[0],
        paymentMethod: draft.paymentMethod,
      });
    } finally {
      expenseDraftRef.current = createSmartVoiceDraft();
      expenseSaveGuardRef.current.reset();
    }

    appendConversationTurn(query, confirmationText, 'local_expense');
    speakWithNaturalVoice(confirmationText, {
      onDone: () => {
        if (continuousModeRef.current && visibleRef.current && nativeMicReady) {
          clearAutoListenTimer();
          autoListenTimerRef.current = setTimeout(() => {
            if (continuousModeRef.current && visibleRef.current && typeof startMicRef.current === 'function') {
              startMicRef.current();
            }
          }, 500);
        }
      },
    });
  };

  const handleAskQuestion = async (textToAsk) => {
    const query = (textToAsk !== undefined ? textToAsk : userQuery || '').trim();
    if (!query) return;

    clearAutoListenTimer();
    setUserQuery('');

    // If we are mid-way through recording a voice expense, OR the speech begins with a value/amount/number,
    // treat it as recording a new expense rather than a query.
    if (expenseDraftRef.current?.awaitingSlot || startsWithAmountOrNumber(query)) {
      await handleVoiceExpenseTurn(query);
      return;
    }

    const usingGemini = Boolean(geminiApiKeyRef.current.trim()) && geminiEnabledRef.current;
    if (usingGemini) {
      setIsThinking(true);
    }

    let result;
    try {
      result = await answerHybridQuestion(
        query,
        {
          transactions,
          archivedMonths,
          balances,
          allExpenseCategories,
          allPaymentMethods,
          budgetStatus,
          todayAndYesterdayTotals,
          currency,
          language,
        },
        convStateRef.current,
        {
          apiKey: geminiApiKeyRef.current,
          enabled: geminiEnabledRef.current,
          alwaysUseGemini: !saverModeRef.current,
        }
      );
    } finally {
      setIsThinking(false);
    }

    if (!result) return;
    if (result.nextState) {
      setConvState(result.nextState);
    }
    setLastAnswerSource(result.source || 'local');
    const textOut = isArabic ? result.answerAr : result.answerEn;
    setResponseMsg(textOut);

    if (result.action === 'CLOSE_APP') {
      clearAutoListenTimer();
      stopNativeVoiceListening();
      setIsListening(false);
      let closed = false;
      const closeNow = () => {
        if (closed) return;
        closed = true;
        setIsSpeaking(false);
        try {
          if (NativeModules.VoiceInputModule?.finishAndRemoveTask) {
            NativeModules.VoiceInputModule.finishAndRemoveTask();
          } else {
            BackHandler.exitApp();
          }
        } catch {
          try {
            BackHandler.exitApp();
          } catch {}
        }
      };
      speakWithNaturalVoice(result.spokenText || textOut, {
        onDone: closeNow,
      });
      setTimeout(closeNow, 1800);
      return;
    }

    // Speak the rephrased Egyptian Arabic reply (or the exact original reply if Gemini failed/offline) directly via Samsung TTS!
    speakWithNaturalVoice(result.spokenText || textOut, {
      onDone: () => {
        if (continuousModeRef.current && visibleRef.current && nativeMicReady) {
          clearAutoListenTimer();
          autoListenTimerRef.current = setTimeout(() => {
            if (continuousModeRef.current && visibleRef.current && typeof startMicRef.current === 'function') {
              startMicRef.current();
            }
          }, 500);
        }
      },
    });
    setTimeout(() => {
      try {
        scrollViewRef.current?.scrollToEnd({ animated: true });
      } catch {}
    }, 120);
  };
  handleAskQuestionRef.current = handleAskQuestion;

  return (
    <Modal visible={visible} animationType="slide" transparent={false} onRequestClose={onClose}>
      <SafeAreaView style={styles.safeArea}>
        <View style={styles.container}>
          {/* Header */}
          <View style={[styles.header, isArabic && { flexDirection: 'row-reverse' }]}>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn} activeOpacity={0.7}>
              <MaterialCommunityIcons name="close" size={24} color={COLORS.textPrimary} />
            </TouchableOpacity>
            <View style={{ alignItems: 'center', flex: 1 }}>
              <Text style={styles.headerTitle}>
                {isArabic ? 'المساعد المالي T 1000 🎙️' : 'Masrofy T 1000 Assistant 🎙️'}
              </Text>
              <Text style={styles.headerSubtitle}>
                {isGeminiActive
                  ? (isArabic ? 'وضع Gemini الهجين ✨ + حساب محلي 100%' : 'Gemini Hybrid ✨ + 100% Local Math')
                  : (isArabic ? 'الوضع الأوفلاين — اضغط Gemini ✨ للذكاء الكامل' : 'Offline Mode — Tap Gemini ✨ for full AI')}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => setShowGeminiSetup((prev) => !prev)}
              style={[styles.geminiHeaderPill, isGeminiActive && styles.geminiHeaderPillActive]}
              activeOpacity={0.8}
            >
              <MaterialCommunityIcons
                name="creation"
                size={15}
                color={isGeminiActive ? '#FFFFFF' : '#4F46E5'}
              />
              <Text style={[styles.geminiHeaderPillText, isGeminiActive && { color: '#FFFFFF' }]}>
                {isGeminiActive ? 'Gemini' : 'Gemini ✨'}
              </Text>
            </TouchableOpacity>
          </View>

          <ScrollView ref={scrollViewRef} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
            {/* Gemini Hybrid Setup Card */}
            {showGeminiSetup && (
              <View style={styles.geminiCard}>
                <View style={[styles.geminiCardHeader, isArabic && { flexDirection: 'row-reverse' }]}>
                  <MaterialCommunityIcons name="creation" size={20} color="#4F46E5" />
                  <Text style={[styles.geminiCardTitle, isArabic && { textAlign: 'right' }]}>
                    {isArabic ? 'إعدادات المسار الهجين (Gemini API المجاني)' : 'Hybrid AI Setup (Free Gemini API)'}
                  </Text>
                </View>

                <Text style={[styles.geminiCardDesc, isArabic && { textAlign: 'right' }]}>
                  {isArabic
                    ? 'في أسئلة الرصيد والمصروفات يحسب الرد الأصلي محلياً بدقة 100% ثم يعيد صياغته بالعامية المصرية بدون تغيير أي رقم، وفي أي كلام عام آخر يرد عليك مباشرة بالعامية المصرية الودودة في جملتين تلاتة وبصوت Samsung TTS.'
                    : 'Calculates balance/expense answers locally first then rephrases warmly without changing any number, and answers general non-financial speech directly via Gemini & Samsung TTS.'}
                </Text>

                <TouchableOpacity
                  style={styles.getKeyLinkBtn}
                  onPress={() => Linking.openURL('https://aistudio.google.com/apikey').catch(() => {})}
                  activeOpacity={0.8}
                >
                  <MaterialCommunityIcons name="open-in-new" size={16} color="#1D4ED8" />
                  <Text style={styles.getKeyLinkText}>
                    {isArabic ? 'احصل على مفتاح مجاني من Google AI Studio 🔗' : 'Get a Free Key from Google AI Studio 🔗'}
                  </Text>
                </TouchableOpacity>

                <View style={[styles.keyInputRow, isArabic && { flexDirection: 'row-reverse' }]}>
                  <TextInput
                    style={[styles.keyInput, { textAlign: 'left' }]}
                    placeholder="AIzaSy..."
                    placeholderTextColor="#94A3B8"
                    value={geminiDraftKey}
                    onChangeText={setGeminiDraftKey}
                    secureTextEntry={!showKeyText}
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  <TouchableOpacity
                    style={styles.eyeBtn}
                    onPress={() => setShowKeyText((p) => !p)}
                    activeOpacity={0.7}
                  >
                    <MaterialCommunityIcons name={showKeyText ? 'eye-off' : 'eye'} size={18} color="#475569" />
                  </TouchableOpacity>
                </View>

                <View style={[styles.geminiBtnRow, isArabic && { flexDirection: 'row-reverse' }]}>
                  <TouchableOpacity style={styles.geminiSaveBtn} onPress={handleSaveGeminiKey} activeOpacity={0.8}>
                    <Text style={styles.geminiSaveBtnText}>{isArabic ? 'حفظ وتفعيل ✅' : 'Save & Enable ✅'}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.geminiTestBtn}
                    onPress={handleTestGeminiKey}
                    disabled={isTestingKey}
                    activeOpacity={0.8}
                  >
                    {isTestingKey ? (
                      <ActivityIndicator size="small" color="#4F46E5" />
                    ) : (
                      <Text style={styles.geminiTestBtnText}>{isArabic ? 'اختبار 🔍' : 'Test 🔍'}</Text>
                    )}
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.geminiTestBtn}
                    onPress={handleRunDiagnostics}
                    disabled={isDiagRunning}
                    activeOpacity={0.8}
                  >
                    {isDiagRunning ? (
                      <ActivityIndicator size="small" color="#4F46E5" />
                    ) : (
                      <Text style={styles.geminiTestBtnText}>{isArabic ? 'فحص 🩺' : 'Diag 🩺'}</Text>
                    )}
                  </TouchableOpacity>
                </View>

                <Text style={[styles.geminiStatusTxt, isArabic && { textAlign: 'right' }]}>
                  {isArabic ? '🎙️ اختيار صوت الرد:' : '🎙️ Choose Reply Voice:'}
                </Text>
                <View style={[styles.geminiBtnRow, { flexWrap: 'wrap' }, isArabic && { flexDirection: 'row-reverse' }]}>
                  {[
                    { id: 'samsung', ar: 'Samsung TTS ⚡', en: 'Samsung TTS ⚡' },
                    { id: 'Orus', ar: 'Gemini راجل', en: 'Gemini Male' },
                    { id: 'Kore', ar: 'Gemini ست', en: 'Gemini Female' },
                    { id: 'device', ar: 'Google TTS (راجل)', en: 'Google TTS (Male)' },
                  ].map((v) => {
                    const active = geminiVoice === v.id;
                    return (
                      <TouchableOpacity
                        key={v.id}
                        style={[
                          styles.geminiSecondaryBtn,
                          { flex: 0, paddingHorizontal: 10 },
                          active && { backgroundColor: '#4F46E5', borderColor: '#4338CA' },
                        ]}
                        onPress={() => {
                          setGeminiVoice(v.id);
                          AsyncStorage.setItem(GEMINI_VOICE_STORAGE, v.id).catch(() => {});
                        }}
                        activeOpacity={0.8}
                      >
                        <Text style={[styles.geminiSecondaryBtnText, active && { color: '#FFFFFF' }]}>
                          {isArabic ? v.ar : v.en}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                {/* Quota Saver Switch (saves Gemini free-tier daily quota!) */}
                <View style={{ flexDirection: isArabic ? 'row-reverse' : 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.geminiStatusTxt, isArabic && { textAlign: 'right' }]}>
                      {isArabic ? 'توفير الكوتا ⚡ (0 استهلاك للأسئلة المباشرة)' : 'Quota Saver ⚡ (0 quota on known Qs)'}
                    </Text>
                  </View>
                  <Switch
                    value={saverMode}
                    onValueChange={handleToggleSaverMode}
                    trackColor={{ false: '#64748B', true: '#818CF8' }}
                    thumbColor={saverMode ? '#4F46E5' : '#F8FAFC'}
                  />
                </View>

                {Boolean(geminiApiKey.trim()) && (
                  <View style={[styles.geminiBtnRow, isArabic && { flexDirection: 'row-reverse' }]}>
                    <TouchableOpacity style={styles.geminiSecondaryBtn} onPress={handleToggleGeminiEnabled} activeOpacity={0.8}>
                      <Text style={styles.geminiSecondaryBtnText}>
                        {geminiEnabled
                          ? (isArabic ? 'إيقاف مؤقت (أوفلاين)' : 'Pause (Offline)')
                          : (isArabic ? 'تشغيل Gemini ✨' : 'Turn ON Gemini ✨')}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={styles.geminiDeleteBtn} onPress={handleClearGeminiKey} activeOpacity={0.8}>
                      <Text style={styles.geminiDeleteBtnText}>{isArabic ? 'حذف المفتاح' : 'Remove Key'}</Text>
                    </TouchableOpacity>
                  </View>
                )}

                {Boolean(geminiStatusMsg) && (
                  <Text style={[styles.geminiStatusTxt, isArabic && { textAlign: 'right' }]}>{geminiStatusMsg}</Text>
                )}

                {diagLines.length > 0 && (
                  <View style={{ backgroundColor: '#FFFFFF', borderRadius: 10, padding: 10, borderWidth: 1, borderColor: '#C7D2FE', gap: 4 }}>
                    <Text style={[{ fontSize: 11, fontWeight: '800', color: '#3730A3' }, isArabic && { textAlign: 'right' }]}>
                      {isArabic
                        ? `تقرير الفحص الشامل (طلبات الجلسة: نص ${getGeminiUsage().text} • صوت ${getGeminiUsage().tts} • 429: ${getGeminiUsage().rateLimited})`
                        : `Diagnostics (Session: text ${getGeminiUsage().text} • tts ${getGeminiUsage().tts} • 429: ${getGeminiUsage().rateLimited})`}
                    </Text>
                    {diagLines.map((d, idx) => (
                      <Text key={idx} style={[{ fontSize: 11, fontWeight: '700', color: d.ok ? '#065F46' : '#B91C1C' }, isArabic && { textAlign: 'right' }]}>
                        {d.ok ? '✅' : '❌'} {d.label} ({d.status}): {d.message}
                      </Text>
                    ))}
                  </View>
                )}

                {statusLog.length > 0 && (
                  <View style={{ backgroundColor: '#FFFFFF', borderRadius: 10, padding: 8, borderWidth: 1, borderColor: '#E2E8F0', gap: 2 }}>
                    <Text style={[{ fontSize: 10.5, fontWeight: '800', color: '#475569' }, isArabic && { textAlign: 'right' }]}>
                      {isArabic ? 'سجل الاتصال المباشر:' : 'Live Request Log:'}
                    </Text>
                    {statusLog.map((line, i) => (
                      <Text key={i} style={[{ fontSize: 10, color: '#334155' }, isArabic && { textAlign: 'right' }]}>
                        {line}
                      </Text>
                    ))}
                  </View>
                )}
              </View>
            )}

            {/* Live Progress Bar & Connection Status Banner (Always visible when connecting / reporting errors) */}
            {(isThinking || liveStatus.busy || Boolean(liveStatus.text)) && (
              <View
                style={{
                  backgroundColor: liveStatus.level === 'error' ? '#FEF2F2' : liveStatus.level === 'ok' ? '#ECFDF5' : '#EEF2FF',
                  borderWidth: 1,
                  borderColor: liveStatus.level === 'error' ? '#FCA5A5' : liveStatus.level === 'ok' ? '#A7F3D0' : '#C7D2FE',
                  borderRadius: 12,
                  paddingHorizontal: 12,
                  paddingVertical: 9,
                  gap: 6,
                }}
              >
                <IndeterminateBar active={isThinking || liveStatus.busy} />
                <Text
                  style={[
                    {
                      fontSize: 12,
                      fontWeight: '800',
                      color: liveStatus.level === 'error' ? '#B91C1C' : liveStatus.level === 'ok' ? '#065F46' : '#3730A3',
                    },
                    isArabic && { textAlign: 'right' },
                  ]}
                >
                  {liveStatus.text || (isArabic ? 'جاري الفهم والتحليل بـ Gemini ✨...' : 'Thinking with Gemini ✨...')}
                </Text>
              </View>
            )}
            {/* Compact 1-Line Live Summary Strip */}
            <View style={[styles.compactStrip, isArabic && { flexDirection: 'row-reverse' }]}>
              <TouchableOpacity style={styles.compactMetric} onPress={speakToday} activeOpacity={0.75}>
                <Text style={styles.compactLabel}>{isArabic ? 'اليوم' : 'Today'}</Text>
                <Text style={[styles.compactValue, { color: '#1D4ED8' }]}>
                  {formatAmount(todayTotal)} {currency.symbol}
                </Text>
              </TouchableOpacity>
              <View style={styles.compactDivider} />
              <View style={styles.compactMetric}>
                <Text style={styles.compactLabel}>{isArabic ? 'الشهر' : 'Month'}</Text>
                <Text style={[styles.compactValue, { color: '#7C3AED' }]}>
                  {formatAmount(balances?.realTotalSpent || 0)} {currency.symbol}
                </Text>
              </View>
              <View style={styles.compactDivider} />
              <View style={styles.compactMetric}>
                <Text style={styles.compactLabel}>{isArabic ? 'المتبقي' : 'Left'}</Text>
                <Text style={[styles.compactValue, { color: '#059669' }]}>
                  {formatAmount(balances?.netAvailableAfterCards ?? balances?.netAvailable ?? 0)} {currency.symbol}
                </Text>
              </View>
            </View>

            {/* Multi-turn Gemini Chat Feed */}
            {convState.history && convState.history.length > 0 ? (
              <View style={{ marginBottom: 14, gap: 10 }}>
                <View style={{ flexDirection: isArabic ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ fontSize: 12, fontWeight: '800', color: COLORS.textSecondary }}>
                    {isGeminiActive
                      ? (isArabic ? 'محادثة Gemini الذكية ✨' : 'Gemini Smart Chat ✨')
                      : (isArabic ? 'المحادثة الحالية 💬' : 'Current Conversation 💬')}
                  </Text>
                  <TouchableOpacity
                    onPress={() => {
                      stopSpeech();
                      setIsSpeaking(false);
                      setConvState(createConversationState());
                      setResponseMsg('');
                      setLastAnswerSource('');
                    }}
                    style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8, backgroundColor: '#F1F5F9', borderWidth: 1, borderColor: '#CBD5E1' }}
                  >
                    <Text style={{ fontSize: 11, fontWeight: '700', color: '#475569' }}>
                      {isArabic ? 'محادثة جديدة 🔄' : 'New Chat 🔄'}
                    </Text>
                  </TouchableOpacity>
                </View>
                {convState.history.map((turn, idx) => {
                  const isUser = turn.role === 'user';
                  const isLastAssistant = !isUser && idx === convState.history.length - 1;
                  return (
                    <View
                      key={idx}
                      style={{
                        alignSelf: isUser
                          ? (isArabic ? 'flex-start' : 'flex-end')
                          : (isArabic ? 'flex-end' : 'flex-start'),
                        maxWidth: '92%',
                        paddingHorizontal: 13,
                        paddingVertical: 10,
                        borderRadius: 16,
                        backgroundColor: isUser ? '#1E3A5F' : (isGeminiActive ? '#EEF2FF' : '#ECFDF5'),
                        borderWidth: 1,
                        borderColor: isUser ? '#2C4E7E' : (isGeminiActive ? '#C7D2FE' : '#A7F3D0'),
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 13.5,
                          fontWeight: isUser ? '700' : '700',
                          color: isUser ? '#FFFFFF' : (isGeminiActive ? '#1E1B4B' : '#065F46'),
                          textAlign: isArabic ? 'right' : 'left',
                          lineHeight: 21,
                        }}
                      >
                        {turn.text}
                      </Text>
                      {isLastAssistant && Boolean(lastAnswerSource) && (
                        <Text
                          style={{
                            fontSize: 10,
                            fontWeight: '700',
                            color: lastAnswerSource.startsWith('gemini') ? '#4F46E5' : '#64748B',
                            textAlign: isArabic ? 'right' : 'left',
                            marginTop: 5,
                          }}
                        >
                          {lastAnswerSource === 'local_expense'
                            ? (isArabic ? '🧾 تسجيل مصروف جديد' : '🧾 New Expense Recording')
                            : lastAnswerSource === 'gemini_rephrased'
                              ? (isArabic ? '✨ صياغة Gemini المصرية + حساب محلي 100%' : '✨ Gemini Rephrased + 100% Local Math')
                              : lastAnswerSource === 'gemini_chat'
                                ? (isArabic ? '✨ رد Gemini المباشر بالعامية المصرية' : '✨ Gemini Direct Chat')
                                : lastAnswerSource === 'gemini'
                                  ? '✨ Gemini'
                                  : lastAnswerSource === 'gemini+local'
                                    ? '✨ Gemini + حساب محلي دقيق'
                                    : (isArabic ? '⚡ محلي' : '⚡ Local')}
                        </Text>
                      )}
                    </View>
                  );
                })}
              </View>
            ) : (
              <View style={styles.welcomeBox}>
                <MaterialCommunityIcons name="creation" size={28} color="#4F46E5" />
                <Text style={styles.welcomeTitle}>
                  {isGeminiActive
                    ? (isArabic ? 'أهلاً بك! أنا Gemini مساعدك المالي ✨' : 'Hi! I am Gemini, your Financial Assistant ✨')
                    : (isArabic ? 'أهلاً بك في المساعد المالي T 1000 🎙️' : 'Welcome to T 1000 Assistant 🎙️')}
                </Text>
                <Text style={styles.welcomeSub}>
                  {isArabic
                    ? 'كلمني بطبيعتك بالعامية المصرية عن أي حاجة في مصروفاتك، أو جرب أي سؤال من دول:'
                    : 'Chat naturally about your spending, or tap any prompt below:'}
                </Text>
                <View style={[styles.pillsRow, { flexWrap: 'wrap', justifyContent: 'center' }, isArabic && { flexDirection: 'row-reverse' }]}>
                  {[
                    { ar: 'إيه وضع مصاريفي الشهر ده؟', en: 'How is my spending this month?' },
                    { ar: 'أكتر حاجة بتسحب فلوسي إيه؟', en: 'What drains my money most?' },
                    { ar: 'لو عايز أوفر 2000 جنيه أبدأ بإيه؟', en: 'How can I save 2000 this month?' },
                    { ar: 'قارن مصاريفي الشهر ده باللي فات', en: 'Compare this month to last month' },
                    { ar: 'فاضل معايا كام وهيكفوني؟', en: 'How much is left?' },
                    { ar: 'صرفت كام النهارده؟', en: 'How much today?' },
                  ].map((p, idx) => (
                    <TouchableOpacity
                      key={idx}
                      style={styles.queryPill}
                      onPress={() => handleAskQuestion(isArabic ? p.ar : p.en)}
                      activeOpacity={0.75}
                    >
                      <Text style={styles.queryPillText}>{isArabic ? p.ar : p.en}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
            )}

            {/* Quick Link to Add Expense */}
            {onOpenAddExpense && (
              <TouchableOpacity
                style={styles.addExpenseLink}
                onPress={() => {
                  onClose();
                  onOpenAddExpense();
                }}
                activeOpacity={0.7}
              >
                <MaterialCommunityIcons name="plus-circle" size={18} color={COLORS.primaryDark} />
                <Text style={styles.addExpenseLinkText}>
                  {isArabic ? 'تسجيل مصروف جديد بالصوت 🎙️' : 'Add New Expense by Voice 🎙️'}
                </Text>
              </TouchableOpacity>
            )}
          </ScrollView>

          {/* Pinned Bottom Gemini Chat Composer */}
          <View style={styles.bottomComposer}>
            {isSpeaking && (
              <TouchableOpacity
                style={[styles.stopSpeakingBtn, isArabic && { flexDirection: 'row-reverse' }]}
                onPress={handleStopSpeaking}
                activeOpacity={0.8}
              >
                <MaterialCommunityIcons name="volume-off" size={16} color="#B45309" />
                <Text style={styles.stopSpeakingText}>
                  {isArabic ? 'إيقاف الصوت الآن' : 'Stop Speaking'}
                </Text>
              </TouchableOpacity>
            )}

            {Boolean(micErrorMsg) && !isListening && (
              <Text style={[styles.geminiStatusTxt, { color: '#DC2626', marginBottom: 6 }, isArabic && { textAlign: 'right' }]}>
                ⚠️ {micErrorMsg}
              </Text>
            )}

            {isListening && (
              <View style={styles.listeningBanner}>
                <View style={[styles.listeningHeaderRow, isArabic && { flexDirection: 'row-reverse' }]}>
                  <MaterialCommunityIcons name="microphone" size={18} color="#DC2626" />
                  <Text style={[styles.listeningTitle, isArabic && { textAlign: 'right' }]}>
                    {isArabic ? 'أنا سامعك... اتكلم براحتك' : 'Listening... speak naturally'}
                  </Text>
                </View>
                <View style={[styles.listeningActionsRow, isArabic && { flexDirection: 'row-reverse' }]}>
                  <TouchableOpacity style={styles.finishVoiceBtn} onPress={handleFinishVoiceAndSend} activeOpacity={0.8}>
                    <MaterialCommunityIcons name="send" size={15} color="#FFFFFF" />
                    <Text style={styles.finishVoiceBtnText}>{isArabic ? 'إرسال' : 'Send'}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.cancelVoiceBtn} onPress={handleCancelVoice} activeOpacity={0.8}>
                    <Text style={styles.cancelVoiceBtnText}>{isArabic ? 'إلغاء' : 'Cancel'}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}

            {nativeMicReady && (
              <View style={[styles.modeTogglesRow, isArabic && { flexDirection: 'row-reverse' }]}>
                <TouchableOpacity
                  style={[styles.modeToggleChip, patientMode && styles.modeToggleChipActive]}
                  onPress={() => setPatientMode((prev) => !prev)}
                  activeOpacity={0.75}
                >
                  <MaterialCommunityIcons
                    name={patientMode ? 'timer-sand-complete' : 'microphone-outline'}
                    size={14}
                    color={patientMode ? '#FFFFFF' : '#334155'}
                  />
                  <Text style={[styles.modeToggleText, patientMode && styles.modeToggleTextActive]}>
                    {isArabic
                      ? (patientMode ? 'إرسال يدوي ✓' : 'استماع مباشر (بدون طقطقة)')
                      : (patientMode ? 'Manual Send ✓' : 'Clean 1-Shot Mic')}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[styles.modeToggleChip, continuousMode && styles.modeToggleChipContinuous]}
                  onPress={() => setContinuousMode((prev) => !prev)}
                  activeOpacity={0.75}
                >
                  <MaterialCommunityIcons name="autorenew" size={14} color={continuousMode ? '#FFFFFF' : '#334155'} />
                  <Text style={[styles.modeToggleText, continuousMode && styles.modeToggleTextActive]}>
                    {isArabic
                      ? (continuousMode ? 'محادثة متصلة ✓' : 'محادثة متصلة')
                      : (continuousMode ? 'Continuous ✓' : 'Continuous')}
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            <View style={[styles.inputRow, isArabic && { flexDirection: 'row-reverse' }]}>
              <TextInput
                style={[styles.input, isArabic ? { textAlign: 'right' } : { textAlign: 'left' }]}
                placeholder={isArabic ? 'اسأل Gemini أي سؤال عن مصروفاتك...' : 'Ask Gemini anything about your finances...'}
                placeholderTextColor={COLORS.textMuted}
                value={userQuery}
                onChangeText={setUserQuery}
                onSubmitEditing={() => handleFinishVoiceAndSend()}
              />
              {nativeMicReady && (
                <TouchableOpacity
                  style={[styles.sendBtn, isListening && { backgroundColor: '#DC2626' }]}
                  onPress={handleToggleMic}
                  activeOpacity={0.7}
                >
                  <MaterialCommunityIcons name={isListening ? 'microphone-off' : 'microphone'} size={20} color="#FFFFFF" />
                </TouchableOpacity>
              )}
              <TouchableOpacity
                style={[styles.sendBtn, { backgroundColor: isGeminiActive ? '#4F46E5' : COLORS.primaryDark }]}
                onPress={() => handleFinishVoiceAndSend()}
                activeOpacity={0.7}
              >
                <MaterialCommunityIcons name="send" size={18} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
    backgroundColor: COLORS.surface,
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F8FAFC',
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: COLORS.textPrimary,
  },
  headerSubtitle: {
    fontSize: 10.5,
    color: COLORS.textSecondary,
    marginTop: 2,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 30,
    gap: 14,
  },
  statCard: {
    borderRadius: 16,
    padding: 14,
    borderWidth: 1.5,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  iconCircle: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardPeriodTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: COLORS.textPrimary,
  },
  cardDateSub: {
    fontSize: 10,
    color: COLORS.textMuted,
    marginTop: 2,
    fontWeight: '600',
  },
  speakerBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  amountRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    marginTop: 10,
    gap: 4,
  },
  amountNumber: {
    fontSize: 26,
    fontWeight: '900',
  },
  amountCurrency: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.textMuted,
  },
  txCountBadge: {
    fontSize: 11,
    color: COLORS.textSecondary,
    fontWeight: '600',
    marginLeft: 6,
  },
  responseBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    padding: 12,
    borderRadius: 12,
    gap: 8,
  },
  responseTxt: {
    fontSize: 12,
    color: '#065F46',
    fontWeight: '700',
    flex: 1,
  },
  queryBox: {
    backgroundColor: COLORS.surface,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  queryBoxTitle: {
    fontSize: 12.5,
    fontWeight: '800',
    color: COLORS.textPrimary,
    marginBottom: 8,
  },
  modeTogglesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 10,
  },
  modeToggleChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  modeToggleChipActive: {
    backgroundColor: '#059669',
    borderColor: '#047857',
  },
  modeToggleChipContinuous: {
    backgroundColor: '#2563EB',
    borderColor: '#1D4ED8',
  },
  modeToggleText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#334155',
  },
  modeToggleTextActive: {
    color: '#FFFFFF',
  },
  listeningBanner: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1.5,
    borderColor: '#FCA5A5',
    borderRadius: 12,
    padding: 10,
    marginBottom: 10,
    gap: 8,
  },
  listeningHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  listeningTitle: {
    flex: 1,
    fontSize: 11.5,
    fontWeight: '800',
    color: '#991B1B',
  },
  listeningActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  finishVoiceBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#059669',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  finishVoiceBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  cancelVoiceBtn: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#FCA5A5',
  },
  cancelVoiceBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#991B1B',
  },
  stopSpeakingBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#FCD34D',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
    marginBottom: 10,
  },
  stopSpeakingText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#92400E',
  },
  pillsRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  queryPill: {
    backgroundColor: '#F1F5F9',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  queryPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  input: {
    flex: 1,
    height: 44,
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    paddingHorizontal: 12,
    fontSize: 12,
    color: COLORS.textPrimary,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: COLORS.primaryDark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  readAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.primaryDark,
    borderRadius: 14,
    paddingVertical: 14,
    gap: 8,
  },
  readAllBtnText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  addExpenseLink: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    gap: 6,
  },
  addExpenseLinkText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.primaryDark,
  },
  geminiHeaderPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 12,
    backgroundColor: '#EEF2FF',
    borderWidth: 1,
    borderColor: '#C7D2FE',
  },
  geminiHeaderPillActive: {
    backgroundColor: '#4F46E5',
    borderColor: '#4338CA',
  },
  geminiHeaderPillText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#4F46E5',
  },
  geminiCard: {
    backgroundColor: '#F5F3FF',
    borderWidth: 1.5,
    borderColor: '#C4B5FD',
    borderRadius: 16,
    padding: 14,
    gap: 10,
  },
  geminiCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  geminiCardTitle: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '800',
    color: '#3730A3',
  },
  geminiCardDesc: {
    fontSize: 11.5,
    lineHeight: 18,
    color: '#4C1D95',
    fontWeight: '600',
  },
  getKeyLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#93C5FD',
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  getKeyLinkText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#1D4ED8',
  },
  keyInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  keyInput: {
    flex: 1,
    height: 42,
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    paddingHorizontal: 10,
    fontSize: 12.5,
    color: '#0F172A',
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  eyeBtn: {
    width: 40,
    height: 42,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  geminiBtnRow: {
    flexDirection: 'row',
    gap: 8,
  },
  geminiSaveBtn: {
    flex: 1,
    backgroundColor: '#4F46E5',
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  geminiSaveBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  geminiTestBtn: {
    paddingHorizontal: 16,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#818CF8',
    borderRadius: 10,
    paddingVertical: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  geminiTestBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#4F46E5',
  },
  geminiSecondaryBtn: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingVertical: 8,
    alignItems: 'center',
  },
  geminiSecondaryBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#334155',
  },
  geminiDeleteBtn: {
    paddingHorizontal: 14,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    borderRadius: 10,
    paddingVertical: 8,
    alignItems: 'center',
  },
  geminiDeleteBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#B91C1C',
  },
  geminiStatusTxt: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#3730A3',
  },
  thinkingBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#EEF2FF',
    borderWidth: 1,
    borderColor: '#C7D2FE',
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  thinkingText: {
    fontSize: 12.5,
    fontWeight: '800',
    color: '#4338CA',
  },
  compactStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surface,
    borderRadius: 14,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  compactMetric: {
    flex: 1,
    alignItems: 'center',
  },
  compactLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    color: COLORS.textMuted,
    marginBottom: 2,
  },
  compactValue: {
    fontSize: 13,
    fontWeight: '900',
  },
  compactDivider: {
    width: 1,
    height: 26,
    backgroundColor: '#E2E8F0',
  },
  welcomeBox: {
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 18,
    borderWidth: 1,
    borderColor: '#E0E7FF',
    gap: 8,
  },
  welcomeTitle: {
    fontSize: 15,
    fontWeight: '900',
    color: '#1E1B4B',
    textAlign: 'center',
  },
  welcomeSub: {
    fontSize: 12,
    color: COLORS.textSecondary,
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: 6,
  },
  bottomComposer: {
    backgroundColor: COLORS.surface,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 14,
  },
});
