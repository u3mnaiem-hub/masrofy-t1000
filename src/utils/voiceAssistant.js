import { NativeModules, NativeEventEmitter, PermissionsAndroid, Platform } from 'react-native';
import {
  BUDGET_BLINK_THRESHOLD_PERCENT,
  BUDGET_BLINK_DURATION_MS,
  shouldBlinkBudgetPercentage,
  isBudgetPercentageAboveThreshold,
  VOICE_RECOGNITION_CONFIG,
  normalizeArabicText,
  extractAmountFromText,
  parseSpokenExpense,
  matchCategoryFromText,
  getSelectableExpenseCategories,
  createSmartVoiceDraft,
  processSmartVoiceTurn,
  handleSmartVoiceSilence,
  buildSmartVoiceConfirmation,
  buildQuestionForSlot,
  createDoubleSaveGuard,
  getCreditCardsList,
  getBankAccountsList,
  matchCreditCardFromText,
  matchBankAccountFromText,
} from './smartVoiceFlow';

let Speech = null;
try {
  Speech = require('expo-speech');
} catch (e) {
  console.log('expo-speech not available in current environment:', e);
}

const VoiceInputNative = NativeModules.VoiceInputModule || null;
const voiceEmitter = VoiceInputNative ? new NativeEventEmitter(VoiceInputNative) : null;

export {
  BUDGET_BLINK_THRESHOLD_PERCENT,
  BUDGET_BLINK_DURATION_MS,
  shouldBlinkBudgetPercentage,
  isBudgetPercentageAboveThreshold,
  VOICE_RECOGNITION_CONFIG,
  normalizeArabicText,
  extractAmountFromText,
  parseSpokenExpense,
  matchCategoryFromText,
  getSelectableExpenseCategories,
  createSmartVoiceDraft,
  processSmartVoiceTurn,
  handleSmartVoiceSilence,
  buildSmartVoiceConfirmation,
  buildQuestionForSlot,
  createDoubleSaveGuard,
  getCreditCardsList,
  getBankAccountsList,
  matchCreditCardFromText,
  matchBankAccountFromText,
};

/**
 * Checks if native Android speech recognition is available.
 */
export const isVoiceInputAvailable = async () => {
  if (Platform.OS !== 'android' || !VoiceInputNative) return false;
  try {
    return await VoiceInputNative.isAvailable();
  } catch {
    return false;
  }
};

/**
 * Requests RECORD_AUDIO permission and starts native SpeechRecognizer.
 */
export const startNativeVoiceListening = async (languageCode = VOICE_RECOGNITION_CONFIG.LOCALE_PRIMARY) => {
  if (Platform.OS !== 'android' || !VoiceInputNative) {
    throw new Error('Native voice input is only supported on Android builds');
  }

  const granted = await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
    {
      title: 'صلاحية الميكروفون',
      message: 'يحتاج تطبيق مصروفي إلى الميكروفون للاستماع إلى أوامر إدخال المصروفات بالصوت.',
      buttonPositive: 'سماح',
      buttonNegative: 'إلغاء',
    }
  );

  if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
    throw new Error('تم رفض صلاحية الميكروفون');
  }

  return await VoiceInputNative.startListening(languageCode);
};

/**
 * Starts native SpeechRecognizer in patient conversational mode:
 * - holdUntilManualFinish = true: keeps mic open across pauses until finishNativeVoiceListening() is called.
 * - holdUntilManualFinish = false: auto-finalizes after a generous graceMs silence window (default 5000ms).
 */
export const startPatientVoiceListening = async (
  languageCode = VOICE_RECOGNITION_CONFIG.LOCALE_PRIMARY,
  { holdUntilManualFinish = true, graceMs = 5000 } = {}
) => {
  if (Platform.OS !== 'android' || !VoiceInputNative) {
    throw new Error('Native voice input is only supported on Android builds');
  }

  const granted = await PermissionsAndroid.request(
    PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
    {
      title: 'صلاحية الميكروفون',
      message: 'يحتاج تطبيق مصروفي إلى الميكروفون للاستماع إلى أسئلتك الصوتية.',
      buttonPositive: 'سماح',
      buttonNegative: 'إلغاء',
    }
  );

  if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
    throw new Error('تم رفض صلاحية الميكروفون');
  }

  if (typeof VoiceInputNative.startPatientListening === 'function') {
    return await VoiceInputNative.startPatientListening(
      languageCode,
      Boolean(holdUntilManualFinish),
      Number(graceMs) || 5000
    );
  }
  return await VoiceInputNative.startListening(languageCode);
};

export const stopNativeVoiceListening = async () => {
  if (!VoiceInputNative) return false;
  try {
    return await VoiceInputNative.stopListening();
  } catch {
    return false;
  }
};

export const finishNativeVoiceListening = async () => {
  if (!VoiceInputNative) return '';
  try {
    if (typeof VoiceInputNative.finishListening === 'function') {
      return await VoiceInputNative.finishListening();
    }
    await VoiceInputNative.stopListening();
    return '';
  } catch {
    return '';
  }
};

/**
 * Subscribes to native voice events: onReady, onPartial, onResult, onError, onEnd.
 * Returns an unsubscribe function.
 */
export const subscribeVoiceEvents = ({ onReady, onPartial, onResult, onError, onEnd } = {}) => {
  if (!voiceEmitter) return () => {};
  const subs = [];
  if (onReady) subs.push(voiceEmitter.addListener('VoiceInputReady', onReady));
  if (onPartial) subs.push(voiceEmitter.addListener('VoiceInputPartial', (e) => onPartial(e?.text || '')));
  if (onResult) subs.push(voiceEmitter.addListener('VoiceInputResult', (e) => onResult(e?.text || '')));
  if (onError) subs.push(voiceEmitter.addListener('VoiceInputError', (e) => onError(e || {})));
  if (onEnd) subs.push(voiceEmitter.addListener('VoiceInputEnd', onEnd));
  return () => {
    subs.forEach((s) => s.remove());
  };
};

let cachedArabicMaleVoice = null;
let voicesLoaded = false;

const preloadPreferredArabicVoice = async () => {
  if (voicesLoaded || !Speech || typeof Speech.getAvailableVoicesAsync !== 'function') return;
  voicesLoaded = true;
  try {
    const voices = await Speech.getAvailableVoicesAsync();
    if (!Array.isArray(voices) || voices.length === 0) return;

    const arVoices = voices.filter((v) =>
      String(v?.language || '').toLowerCase().startsWith('ar')
    );
    if (arVoices.length === 0) return;

    // Score Arabic voices: prefer Google's crisp male Arabic voices (ard / are / male) and local low-latency voices
    const scoreVoice = (v) => {
      const id = String(v?.identifier || '').toLowerCase();
      const name = String(v?.name || '').toLowerCase();
      let score = 0;
      if (/(ard|are|male|man|rajul|رجل)/i.test(id) || /(ard|are|male|man)/i.test(name)) score += 100;
      if (id.includes('local')) score += 20;
      if (String(v?.quality || '').toLowerCase() === 'enhanced') score += 15;
      if (String(v?.language || '').toLowerCase().includes('eg')) score += 10;
      return score;
    };

    arVoices.sort((a, b) => scoreVoice(b) - scoreVoice(a));
    if (arVoices[0]?.identifier) {
      cachedArabicMaleVoice = arVoices[0].identifier;
    }
  } catch {}
};

// Warm up voice list eagerly on module load
preloadPreferredArabicVoice();

/**
 * Speaks text using the device's native TTS engine (auto-selecting the clearest installed Arabic male voice at 1.15x speed).
 */
export const speakText = (text, { language = 'ar', rate = 1.15, pitch = 1.0, onDone } = {}) => {
  if (!Speech || !Speech.speak) {
    console.log('[VoiceAssistant] Speech engine not available:', text);
    if (typeof onDone === 'function') onDone();
    return;
  }
  try {
    if (!voicesLoaded) preloadPreferredArabicVoice();
    Speech.stop();
    let doneCalled = false;
    const triggerDone = () => {
      if (!doneCalled) {
        doneCalled = true;
        if (typeof onDone === 'function') onDone();
      }
    };
    Speech.speak(text, {
      language: language === 'ar' ? 'ar-EG' : 'en-US',
      ...(language === 'ar' && cachedArabicMaleVoice ? { voice: cachedArabicMaleVoice } : {}),
      rate,
      pitch,
      onDone: triggerDone,
      onStopped: triggerDone,
      onError: triggerDone,
    });
  } catch (err) {
    console.warn('[VoiceAssistant] speak error:', err);
    if (typeof onDone === 'function') onDone();
  }
};

export const stopSpeech = () => {
  if (Speech && Speech.stop) {
    try {
      Speech.stop();
    } catch {}
  }
};
