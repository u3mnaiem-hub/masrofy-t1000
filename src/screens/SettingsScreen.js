// Settings Screen - Masrofy v2.5.0
import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  Share,
  Switch,
  Modal,
  TextInput,
  Image,
  Linking,
  ActivityIndicator,
  useWindowDimensions,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

const ABOUT_AR_PLAQUE = require('../../assets/about-ar-plaque.jpg');
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { COLORS, COLOR_PALETTES, TOOLBAR_COLOR_PRESETS } from '../constants/theme';
import { useExpense } from '../context/ExpenseContext';
import { SetBudgetModal } from '../components/SetBudgetModal';
import { ManageBanksModal } from '../components/ManageBanksModal';
import { RolloverModal } from '../components/RolloverModal';
import { CategoryBudgetsModal } from '../components/CategoryBudgetsModal';
import { ManageCategoriesModal } from '../components/ManageCategoriesModal';
import { CertificatesModal } from '../components/CertificatesModal';
import { HelpAndFeaturesModal } from '../components/HelpAndFeaturesModal';
import {
  saveBackupToChosenFolder,
  shareBackupFile,
  pickAndReadBackupFile,
} from '../utils/backupHelper';
import {
  saveExcelToChosenFolder,
  shareExcelFile,
  buildExcelFileName,
} from '../utils/excelHelper';
import {
  GEMINI_API_KEY_STORAGE,
  GEMINI_ENABLED_STORAGE,
  GEMINI_VOICE_STORAGE,
  testGeminiApiKey,
} from '../utils/geminiHybridAssistant';

export const SettingsScreen = ({ onClose }) => {
  const {
    balances,
    monthlyBudget,
    currency,
    transactions,
    totalIncome,
    totalExpense,
    remainingBalance,
    formatAmount,
    loadSampleData,
    clearAllData,
    language,
    isArabic,
    setLanguage,
    isDarkMode,
    toggleDarkMode,
    customAccounts,
    certificates,
    bkpMoney,
    updateBkpMoney,
    alertPrefs,
    updateAlertPrefs,
    createFullBackupPayload,
    restoreFromBackupPayload,
    zeroOutCreditCardDues,
    archivedMonths,
    themeColors,
    colorPalette,
    setColorPalette,
    appPin,
    setOrUpdateAppPin,
    biometricEnabled,
    biometricHardwareAvailable,
    setBiometricEnabled,
    autoLockAfterMinute,
    setAutoLockAfterMinute,
    unlockAppWithBiometrics,
    lockAppNow,
    allExpenseCategories,
    allPaymentMethods,
  } = useExpense();

  const { width: winWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const [budgetModalVisible, setBudgetModalVisible] = useState(false);
  const [banksModalVisible, setBanksModalVisible] = useState(false);
  const [rolloverModalVisible, setRolloverModalVisible] = useState(false);
  const [categoryBudgetsModalVisible, setCategoryBudgetsModalVisible] = useState(false);
  const [manageCategoriesVisible, setManageCategoriesVisible] = useState(false);
  const [certificatesModalVisible, setCertificatesModalVisible] = useState(false);
  const [helpModalVisible, setHelpModalVisible] = useState(false);
  const [themeModalVisible, setThemeModalVisible] = useState(false);
  const [securityModalVisible, setSecurityModalVisible] = useState(false);
  const [pinInput, setPinInput] = useState(appPin || '');
  const [pinConfirmInput, setPinConfirmInput] = useState('');
  const [secretMode, setSecretMode] = useState('pin'); // 'pin' | 'password'
  const [showSecretChars, setShowSecretChars] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [specialSettingsExpanded, setSpecialSettingsExpanded] = useState(false);

  // Synchronized Gemini & Voice Engine Settings (shared across Voice Query & Voice Expense Entry)
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [geminiDraftKey, setGeminiDraftKey] = useState('');
  const [geminiEnabled, setGeminiEnabled] = useState(true);
  const [geminiVoice, setGeminiVoice] = useState('samsung');
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [geminiStatusMsg, setGeminiStatusMsg] = useState('');
  const [isTestingGeminiKey, setIsTestingGeminiKey] = useState(false);

  useEffect(() => {
    Promise.all([
      AsyncStorage.getItem(GEMINI_API_KEY_STORAGE),
      AsyncStorage.getItem(GEMINI_ENABLED_STORAGE),
      AsyncStorage.getItem(GEMINI_VOICE_STORAGE),
    ])
      .then(([savedKey, savedEnabled, savedVoice]) => {
        const k = (savedKey || '').trim();
        setGeminiApiKey(k);
        setGeminiDraftKey(k);
        setGeminiEnabled(savedEnabled === null ? true : savedEnabled === 'true');
        if (savedVoice === 'samsung' || savedVoice === 'Orus' || savedVoice === 'Kore' || savedVoice === 'device') {
          setGeminiVoice(savedVoice);
        }
      })
      .catch(() => {});
  }, []);

  const handleSettingsSaveGeminiKey = async () => {
    const trimmed = geminiDraftKey.trim();
    if (!trimmed) {
      setGeminiStatusMsg(isArabic ? 'من فضلك الصق مفتاح Gemini API أولاً.' : 'Please paste your Gemini API key first.');
      return;
    }
    await AsyncStorage.setItem(GEMINI_API_KEY_STORAGE, trimmed).catch(() => {});
    await AsyncStorage.setItem(GEMINI_ENABLED_STORAGE, 'true').catch(() => {});
    setGeminiApiKey(trimmed);
    setGeminiEnabled(true);
    setGeminiStatusMsg(isArabic ? 'تم حفظ المفتاح وتفعيله للاستعلام والإدخال الصوتي ✨' : 'Saved & enabled for Voice Query & Expense Entry ✨');
  };

  const handleSettingsTestGeminiKey = async () => {
    const candidate = geminiDraftKey.trim() || geminiApiKey.trim();
    setIsTestingGeminiKey(true);
    setGeminiStatusMsg(isArabic ? 'جاري اختبار المفتاح مع Gemini...' : 'Testing Gemini API key...');
    const res = await testGeminiApiKey(candidate);
    setIsTestingGeminiKey(false);
    setGeminiStatusMsg(isArabic ? res.messageAr : res.messageEn);
    if (res.ok && candidate) {
      await AsyncStorage.setItem(GEMINI_API_KEY_STORAGE, candidate).catch(() => {});
      await AsyncStorage.setItem(GEMINI_ENABLED_STORAGE, 'true').catch(() => {});
      setGeminiApiKey(candidate);
      setGeminiEnabled(true);
    }
  };

  const handleSettingsToggleGemini = async (val) => {
    setGeminiEnabled(val);
    await AsyncStorage.setItem(GEMINI_ENABLED_STORAGE, val ? 'true' : 'false').catch(() => {});
    setGeminiStatusMsg(
      val
        ? (isArabic ? 'تم تشغيل الذكاء الهجين Gemini ✨' : 'Gemini Hybrid ON ✨')
        : (isArabic ? 'تم الإيقاف مؤقتاً — يعمل أوفلاين 100%' : 'Paused — running 100% offline')
    );
  };

  const handleSettingsSelectVoice = async (voiceId) => {
    setGeminiVoice(voiceId);
    await AsyncStorage.setItem(GEMINI_VOICE_STORAGE, voiceId).catch(() => {});
  };

  const handleSettingsClearGeminiKey = async () => {
    await AsyncStorage.removeItem(GEMINI_API_KEY_STORAGE).catch(() => {});
    setGeminiApiKey('');
    setGeminiDraftKey('');
    setGeminiStatusMsg(isArabic ? 'تم حذف المفتاح — يعمل الآن أوفلاين 100%.' : 'Key removed — running 100% offline.');
  };

  // 1. Save Backup to Phone Folder
  const handleSaveBackupToDevice = async () => {
    try {
      setBackupBusy(true);
      const payload = createFullBackupPayload();
      const res = await saveBackupToChosenFolder(payload);
      setBackupBusy(false);
      if (res.ok || res.success) {
        Alert.alert(
          isArabic ? 'تم حفظ النسخة الاحتياطية بنجاح 💾' : 'Backup Saved Successfully 💾',
          isArabic
            ? `تم حفظ ملف النسخة الاحتياطية (${res.fileName}) في المجلد الذي اخترته بنجاح.`
            : `Backup file (${res.fileName}) was successfully saved to your selected folder.`
        );
      } else if (!res.cancelled) {
        // Fallback to share file
        await handleShareBackupFile();
      }
    } catch (e) {
      setBackupBusy(false);
      Alert.alert(
        isArabic ? 'خطأ في الحفظ' : 'Backup Error',
        e?.message || (isArabic ? 'تعذر حفظ النسخة الاحتياطية' : 'Could not save backup')
      );
    }
  };

  // 2. Share Backup File
  const handleShareBackupFile = async () => {
    try {
      setBackupBusy(true);
      const payload = createFullBackupPayload();
      const res = await shareBackupFile(payload);
      setBackupBusy(false);
      if (!res.ok && !res.success && !res.cancelled) {
        Alert.alert(
          isArabic ? 'خطأ' : 'Error',
          res.error || (isArabic ? 'تعذر مشاركة ملف النسخة الاحتياطية' : 'Could not share backup file')
        );
      }
    } catch (e) {
      setBackupBusy(false);
      Alert.alert(
        isArabic ? 'خطأ' : 'Error',
        e?.message || (isArabic ? 'تعذر مشاركة النسخة الاحتياطية' : 'Could not share backup')
      );
    }
  };

  // 3. Restore Backup from Phone
  const handleRestoreBackup = async () => {
    try {
      setBackupBusy(true);
      const pickRes = await pickAndReadBackupFile();
      setBackupBusy(false);

      if (pickRes.cancelled) {
        return;
      }
      if (!pickRes.ok && !pickRes.success) {
        Alert.alert(
          isArabic ? 'خطأ في قراءة الملف' : 'File Error',
          pickRes.error || (isArabic ? 'تعذر قراءة ملف النسخة الاحتياطية' : 'Could not read backup file')
        );
        return;
      }

      const p = pickRes.payload || pickRes.parsed;
      const dataObj = p?.data || p;
      const count = dataObj?.transactions?.length ?? 0;
      const archiveCount = dataObj?.archivedMonths?.length ?? 0;
      const dt = p?.exportedAt ? new Date(p.exportedAt).toLocaleString() : '';

      Alert.alert(
        isArabic ? 'تأكيد استعادة النسخة الاحتياطية 📥' : 'Confirm Backup Restore 📥',
        isArabic
          ? `ملف النسخة الاحتياطية (${pickRes.fileName || ''}) يحتوي على:\n` +
            `• ${count} معاملة\n` +
            `• ${archiveCount} شهور مؤرشفة\n` +
            (dt ? `• تاريخ النسخة: ${dt}\n\n` : '\n') +
            `هل تريد استبدال بيانات التطبيق الحالية بهذه النسخة؟`
          : `This backup (${pickRes.fileName || ''}) contains:\n` +
            `• ${count} transactions\n` +
            `• ${archiveCount} archived months\n` +
            (dt ? `• Date: ${dt}\n\n` : '\n') +
            `Overwrite current app data with this backup?`,
        [
          { text: isArabic ? 'إلغاء' : 'Cancel', style: 'cancel' },
          {
            text: isArabic ? 'نعم، استعادة الآن' : 'Yes, Restore Now',
            onPress: async () => {
              try {
                setBackupBusy(true);
                await restoreFromBackupPayload(p);
                setBackupBusy(false);
                Alert.alert(
                  isArabic ? 'تمت الاستعادة بنجاح 🎉' : 'Restored Successfully 🎉',
                  isArabic
                    ? `تم استعادة ${count} معاملة و ${archiveCount} شهور مؤرشفة وكافة الإعدادات بنجاح.`
                    : `Restored ${count} transactions and ${archiveCount} archived months successfully.`
                );
              } catch (err) {
                setBackupBusy(false);
                Alert.alert(isArabic ? 'فشل الاستعادة' : 'Restore Failed', err?.message || String(err));
              }
            },
          },
        ]
      );
    } catch (e) {
      setBackupBusy(false);
      Alert.alert(isArabic ? 'خطأ' : 'Error', e?.message || 'Failed to restore backup');
    }
  };

  // Zero-out Credit Card Dues Handler
  const handleZeroOutCreditCards = () => {
    const totalDue = balances.totalCcDebt || 0;
    if (totalDue <= 0) {
      Alert.alert(
        isArabic ? 'لا توجد مديونيات مستحقة 💳' : 'No Dues 💳',
        isArabic
          ? 'رصيد مديونية بطاقات الائتمان هو صفر (0) بالفعل.'
          : 'All credit card debts are already zero.'
      );
      return;
    }

    Alert.alert(
      isArabic ? 'تصفير مستحقات بطاقات الائتمان 💳' : 'Zero-Out Credit Card Dues 💳',
      isArabic
        ? `إجمالي المستحق حالياً: ${formatAmount(totalDue)} ${currency.symbol}\n` +
          `• البنك العربي (CC AR): ${formatAmount(balances.ccArDebt)} ${currency.symbol}\n` +
          `• كريدي أجريكول (CC CA): ${formatAmount(balances.ccCaDebt)} ${currency.symbol}\n\n` +
          `اختر البطاقة المراد تصفير مديونيتها:`
        : `Total Due: ${formatAmount(totalDue)} ${currency.symbol}\n` +
          `Select card to zero-out:`,
      [
        { text: isArabic ? 'إلغاء' : 'Cancel', style: 'cancel' },
        {
          text: isArabic ? 'تصفير العربي فقط' : 'Zero Arab Bank only',
          onPress: async () => {
            await zeroOutCreditCardDues('cc_ar');
            Alert.alert(
              isArabic ? 'تم التصفير بنجاح' : 'Success',
              isArabic ? 'تم تصفير مديونية كارت البنك العربي بنجاح وأصبح 0.' : 'Arab Bank dues zeroed out.'
            );
          },
        },
        {
          text: isArabic ? 'تصفير أجريكول فقط' : 'Zero Crédit Agricole only',
          onPress: async () => {
            await zeroOutCreditCardDues('cc_ca');
            Alert.alert(
              isArabic ? 'تم التصفير بنجاح' : 'Success',
              isArabic ? 'تم تصفير مديونية كارت كريدي أجريكول بنجاح وأصبح 0.' : 'Crédit Agricole dues zeroed out.'
            );
          },
        },
        {
          text: isArabic ? 'تصفير جميع الكروت ⚡' : 'Zero All Cards ⚡',
          style: 'destructive',
          onPress: async () => {
            await zeroOutCreditCardDues('all');
            Alert.alert(
              isArabic ? 'تم تصفير كافة البطاقات 🎉' : 'All Cards Zeroed Out 🎉',
              isArabic
                ? 'تم تصفير مستحقات جميع بطاقات الائتمان بالكامل وأصبح رصيد المديونية 0.'
                : 'All credit card debts have been completely zeroed out.'
            );
          },
        },
      ]
    );
  };

  // Export All Records to Real .XLSX Excel File
  const handleExportAllToExcel = () => {
    const defaultName = buildExcelFileName();
    Alert.alert(
      isArabic ? 'تصدير كافة السجلات إلى إكسيل (.xlsx) 📊' : 'Export All Records to Excel (.xlsx) 📊',
      isArabic
        ? `سيتم استخراج كافة معاملات وسجلات التطبيق إلى ملف إكسيل حقيقي (.xlsx) باسم:\n«${defaultName}»\n\nكيف ترغب في تصدير الملف؟`
        : `Export all app records as a real .xlsx Excel file "${defaultName}".\nChoose destination:`,
      [
        { text: isArabic ? 'إلغاء' : 'Cancel', style: 'cancel' },
        {
          text: isArabic ? 'حفظ في مجلد بالموبايل 📁' : 'Save to Phone Folder 📁',
          onPress: async () => {
            try {
              setBackupBusy(true);
              const res = await saveExcelToChosenFolder({
                transactions,
                archivedMonths,
                balances,
                currencySymbol: currency.symbol,
                isArabic,
                allExpenseCategories,
                allPaymentMethods,
              });
              setBackupBusy(false);
              if (res.success) {
                Alert.alert(
                  isArabic ? 'تم الحفظ بنجاح 🎉' : 'Saved Successfully 🎉',
                  isArabic
                    ? `تم حفظ ملف الإكسيل «${res.fileName}» بنجاح في:\n${res.location || 'المجلد المختار'}`
                    : `Saved "${res.fileName}" successfully to ${res.location}`
                );
              } else if (!res.cancelled) {
                Alert.alert(isArabic ? 'خطأ' : 'Error', res.error || (isArabic ? 'تعذر حفظ الملف' : 'Save failed'));
              }
            } catch (err) {
              setBackupBusy(false);
              Alert.alert(isArabic ? 'خطأ' : 'Error', isArabic ? 'حدث خطأ أثناء الحفظ' : 'Error saving file');
            }
          },
        },
        {
          text: isArabic ? 'مشاركة الملف 📤' : 'Share File 📤',
          onPress: async () => {
            try {
              setBackupBusy(true);
              const res = await shareExcelFile({
                transactions,
                archivedMonths,
                balances,
                currencySymbol: currency.symbol,
                isArabic,
                allExpenseCategories,
                allPaymentMethods,
              });
              setBackupBusy(false);
              if (!res.success) {
                Alert.alert(isArabic ? 'خطأ' : 'Error', res.error || (isArabic ? 'تعذر مشاركة الملف' : 'Share failed'));
              }
            } catch (err) {
              setBackupBusy(false);
              Alert.alert(isArabic ? 'خطأ' : 'Error', isArabic ? 'حدث خطأ أثناء المشاركة' : 'Error sharing file');
            }
          },
        },
      ]
    );
  };

  // Share financial summary
  const handleShareSummary = async () => {
    try {
      const summaryText = isArabic
        ? `📊 *U3mXpns - الملخص المالي للدورة*
----------------------------------
💰 إجمالي السيولة الخارجة (Total Outflow): ${formatAmount(balances.totalOutflow)} ${currency.symbol}
🔻 الاستهلاك الفعلي (بدون تحويلات): ${formatAmount(totalExpense)} ${currency.symbol}
💵 صافي المتبقي (بعد CC): ${formatAmount(remainingBalance)} ${currency.symbol}
🎯 رأس مال البداية: ${formatAmount(monthlyBudget)} ${currency.symbol}
💳 مستحق قبل ${balances.currentMonthDueDate}: ${formatAmount(balances.totalCcDueThisMonth)} ${currency.symbol}
💳 مستحق قبل ${balances.nextMonthDueDate}: ${formatAmount(balances.totalCcDueNextMonth)} ${currency.symbol}
📝 عدد المعاملات: ${transactions.length}
----------------------------------
تم التصدير من تطبيق U3mXpns للأندرويد`
        : `📊 *U3mXpns - Monthly Financial Summary*
----------------------------------
💰 Total Outflow: ${formatAmount(balances.totalOutflow)} ${currency.symbol}
🔻 Actual Spent (No Switch): ${formatAmount(totalExpense)} ${currency.symbol}
💵 Net Available (After Cards): ${formatAmount(remainingBalance)} ${currency.symbol}
🎯 Starting Capital Base: ${formatAmount(monthlyBudget)} ${currency.symbol}
💳 Due Before ${balances.currentMonthDueDate}: ${formatAmount(balances.totalCcDueThisMonth)} ${currency.symbol}
💳 Due Before ${balances.nextMonthDueDate}: ${formatAmount(balances.totalCcDueNextMonth)} ${currency.symbol}
📝 Total Transactions: ${transactions.length}
----------------------------------
Generated by U3mXpns for Android`;

      await Share.share({
        message: summaryText,
      });
    } catch (error) {
      console.log('Share error:', error);
    }
  };

  // Reset demo data
  const handleResetSampleData = () => {
    Alert.alert(
      isArabic ? 'تسكين بيانات وهمية لتجربة التطبيق' : 'Load Mock Data for Testing',
      isArabic
        ? 'سيؤدي هذا إلى تحميل معاملات وأرصدة تجريبية لفحص وتجربة التطبيق.'
        : 'This will populate sample transactions and balances for app testing.',
      [
        { text: isArabic ? 'إلغاء' : 'Cancel', style: 'cancel' },
        {
          text: isArabic ? 'نعم، تسكين البيانات' : 'Yes, Load Data',
          onPress: async () => {
            await loadSampleData();
            Alert.alert(
              isArabic ? 'تم التسكين بنجاح' : 'Loaded',
              isArabic ? 'تم تسكين البيانات الوهمية بنجاح.' : 'Sample test data has been populated.'
            );
          },
        },
      ]
    );
  };

  // Clear all data (transactions + starting balances + carry-overs + custom cards + certificates + archive -> full blank reset)
  const handleClearAll = () => {
    Alert.alert(
      isArabic ? 'مسح جميع البيانات والبدء من الصفر' : 'Clear All Data & Reset to Zero',
      isArabic
        ? 'تحذير: سيتم مسح كل المعاملات في السجلات، وكافة المبالغ الأساسية والمتبقية وديون الكروت والكروت المضافة والشهادات والأرشيف نهائياً ليصبح التطبيق فارغاً وجاهزاً لأي مستخدم جديد.'
        : 'Warning: This will permanently wipe all transactions, starting balances, remaining amounts, card debts, custom cards, certificates, and archives so the app starts completely blank.',
      [
        { text: isArabic ? 'إلغاء' : 'Cancel', style: 'cancel' },
        {
          text: isArabic ? 'نعم، مسح الكل' : 'Yes, Clear Everything',
          style: 'destructive',
          onPress: async () => {
            await clearAllData();
            Alert.alert(
              isArabic ? 'تم المسح بالكامل ✅' : 'Cleared Completely ✅',
              isArabic
                ? 'تم مسح جميع المعاملات والأرصدة الأساسية والمتبقية وأصبح التطبيق فارغاً وجاهزاً للاستخدام.'
                : 'All transactions and balances have been wiped. The app is now completely blank.'
            );
          },
        },
      ]
    );
  };

  // Flexible Salary-Cycle Rollover (independent of calendar day 1)
  const handleOpenRollover = () => {
    setRolloverModalVisible(true);
  };

  // تعديل الوان 999 — Clean Executive Banking Light Mode Cards (crisp white surfaces + subtle teal/navy banking accents)
  const BLUE_SHADES = [
    { bg: '#115E59', border: '#0F766E', iconBg: '#0F766E', iconColor: '#CCFBF1', title: '#FFFFFF', sub: '#E6F4F1' }, // 0: Language (Hero Banking Teal)
    { bg: '#FFFFFF', border: '#DCE5E1', iconBg: '#E6F4F1', iconColor: '#0F766E', title: '#0F172A', sub: '#475569' }, // 1: Dark Mode / Display
    { bg: '#FFFFFF', border: '#DCE5E1', iconBg: '#E6F4F1', iconColor: '#0F766E', title: '#0F172A', sub: '#475569' }, // 2: Security / Categories / Banks
    { bg: '#FFFFFF', border: '#DCE5E1', iconBg: '#EEF2F6', iconColor: '#1E3A5F', title: '#0F172A', sub: '#475569' }, // 3: Startup CC Alert
    { bg: '#FFFFFF', border: '#DCE5E1', iconBg: '#EEF2F6', iconColor: '#1E3A5F', title: '#0F172A', sub: '#475569' }, // 4: Notifications
    { bg: '#FFFFFF', border: '#DCE5E1', iconBg: '#FDF2F2', iconColor: '#C81E1E', title: '#0F172A', sub: '#475569' }, // 5: Zero Out CC
    { bg: '#FFFFFF', border: '#DCE5E1', iconBg: '#E6F4F1', iconColor: '#0F766E', title: '#0F172A', sub: '#475569' }, // 6: Edit Cycle
    { bg: '#FFFFFF', border: '#DCE5E1', iconBg: '#E6F4F1', iconColor: '#0F766E', title: '#0F172A', sub: '#475569' }, // 7: Certificates
    { bg: '#FFFFFF', border: '#DCE5E1', iconBg: '#E6F4F1', iconColor: '#0F766E', title: '#0F172A', sub: '#475569' }, // 8: Category Budgets
    { bg: '#F0FAF8', border: '#99D5C9', iconBg: '#0F766E', iconColor: '#FFFFFF', title: '#115E59', sub: '#334155' }, // 9: Rollover Month
    { bg: '#FFFFFF', border: '#DCE5E1', iconBg: '#EEF2F6', iconColor: '#1E3A5F', title: '#0F172A', sub: '#475569' }, // 10: Save Backup
    { bg: '#FFFFFF', border: '#DCE5E1', iconBg: '#EEF2F6', iconColor: '#1E3A5F', title: '#0F172A', sub: '#475569' }, // 11: Share Backup
    { bg: '#FFFFFF', border: '#DCE5E1', iconBg: '#E6F4F1', iconColor: '#047857', title: '#0F172A', sub: '#475569' }, // 12: Export Excel
    { bg: '#FFFFFF', border: '#DCE5E1', iconBg: '#EEF2F6', iconColor: '#1E3A5F', title: '#0F172A', sub: '#475569' }, // 13: Restore Backup
    { bg: '#FFFFFF', border: '#DCE5E1', iconBg: '#EEF2F6', iconColor: '#1E3A5F', title: '#0F172A', sub: '#475569' }, // 14: Share Summary
    { bg: '#FFFFFF', border: '#DCE5E1', iconBg: '#FEF9EC', iconColor: '#B45309', title: '#0F172A', sub: '#475569' }, // 15: Sample Data
    { bg: '#FDF2F2', border: '#F8B4B4', iconBg: '#C81E1E', iconColor: '#FFFFFF', title: '#9B1C1C', sub: '#7F1D1D' }, // 16: Clear Data
  ];

  const cardTheme = (idx) => {
    if (isDarkMode) {
      return {
        cardStyle: { backgroundColor: themeColors.surface, borderColor: themeColors.border, borderWidth: 1 },
        iconBoxStyle: { backgroundColor: themeColors.surfaceSecondary, borderWidth: 1, borderColor: themeColors.border },
        iconColor: themeColors.primary,
        titleStyle: { color: themeColors.textPrimary, fontWeight: '800' },
        subStyle: { color: themeColors.textSecondary },
      };
    }
    const s = BLUE_SHADES[Math.min(idx, BLUE_SHADES.length - 1)];
    return {
      cardStyle: { backgroundColor: s.bg, borderColor: s.border, borderWidth: 1.5 },
      iconBoxStyle: { backgroundColor: s.iconBg },
      iconColor: s.iconColor,
      titleStyle: { color: s.title, fontWeight: '800' },
      subStyle: { color: s.sub },
    };
  };

  return (
    <SafeAreaView style={[styles.safeArea, isDarkMode && { backgroundColor: themeColors.background }]}>
      <View
        style={[
          styles.header,
          {
            flexDirection: isArabic ? 'row-reverse' : 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
          },
          isDarkMode && { backgroundColor: themeColors.surface, borderBottomColor: themeColors.border },
        ]}
      >
        <View style={{ width: 36 }} />
        <Text style={[styles.headerTitle, { textAlign: 'center', flex: 1 }, isDarkMode && { color: themeColors.textPrimary }]}>
          {isArabic ? 'الإعدادات والبيانات' : 'Settings & Data'}
        </Text>
        {onClose ? (
          <TouchableOpacity
            onPress={onClose}
            activeOpacity={0.75}
            style={{
              width: 36,
              height: 36,
              borderRadius: 11,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: isDarkMode ? themeColors.surfaceSecondary : '#F1F5F9',
              borderWidth: 1,
              borderColor: isDarkMode ? themeColors.border : '#E2E8F0',
            }}
          >
            <MaterialCommunityIcons name="close" size={21} color={isDarkMode ? themeColors.textPrimary : COLORS.textPrimary} />
          </TouchableOpacity>
        ) : (
          <View style={{ width: 36 }} />
        )}
      </View>

      <ScrollView
        showsVerticalScrollIndicator={true}
        contentContainerStyle={styles.scrollContent}
      >
        <View style={{ width: '100%' }}>
            {/* App Language Section (English <-> Arabic) */}
            <Text style={[styles.sectionHeader, isArabic && { textAlign: 'right' }]}>
              {isArabic ? 'لغة التطبيق / App Language 🌐' : 'App Language / لغة التطبيق 🌐'}
            </Text>

            <View style={[styles.languageCard, cardTheme(0).cardStyle]}>
              <View style={[styles.langButtonsRow, isArabic && { flexDirection: 'row-reverse' }]}>
                <TouchableOpacity
                  style={[
                    styles.langBtn,
                    language === 'en' && styles.langBtnActive,
                  ]}
                  onPress={() => setLanguage('en')}
                  activeOpacity={0.8}
                >
                  <MaterialCommunityIcons
                    name="alphabet-latin"
                    size={20}
                    color={language === 'en' ? '#0A2647' : '#E0F2FE'}
                  />
                  <Text style={[styles.langBtnText, language === 'en' && styles.langBtnTextActive]}>
                    English (LTR)
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.langBtn,
                    language === 'ar' && styles.langBtnActive,
                  ]}
                  onPress={() => setLanguage('ar')}
                  activeOpacity={0.8}
                >
                  <MaterialCommunityIcons
                    name="abjad-arabic"
                    size={20}
                    color={language === 'ar' ? '#0A2647' : '#E0F2FE'}
                  />
                  <Text style={[styles.langBtnText, language === 'ar' && styles.langBtnTextActive]}>
                    العربية (RTL)
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* 1. Dark Mode Switch */}
            <View style={[styles.settingItem, cardTheme(1).cardStyle, isArabic && { flexDirection: 'row-reverse' }]}>
              <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                <View style={[styles.iconBox, cardTheme(1).iconBoxStyle]}>
                  <MaterialCommunityIcons
                    name={isDarkMode ? 'weather-sunny' : 'weather-night'}
                    size={20}
                    color={cardTheme(1).iconColor}
                  />
                </View>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.settingTitle, cardTheme(1).titleStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic ? 'الوضع المظلم (Dark Mode) 🌙' : 'Dark Mode (الوضع المظلم) 🌙'}
                  </Text>
                  <Text style={[styles.settingSubtitle, cardTheme(1).subStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'التبديل بين الثيم الداكن للراحة البصرية والثيم الفاتح'
                      : 'Toggle between dark theme for eye comfort and light theme'}
                  </Text>
                </View>
              </View>
              <Switch
                value={isDarkMode}
                onValueChange={toggleDarkMode}
                trackColor={isDarkMode ? { false: themeColors.border, true: themeColors.primaryDark } : { false: '#64748B', true: '#7DD3FC' }}
                thumbColor={isDarkMode ? themeColors.primary : '#F8FAFC'}
              />
            </View>

            {/* 1.0A Optional 1980s Olive Monochrome Computer Screen Dark Mode Style */}
            <View style={[styles.settingItem, cardTheme(1).cardStyle, isArabic && { flexDirection: 'row-reverse' }]}>
              <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                <View style={[styles.iconBox, cardTheme(1).iconBoxStyle]}>
                  <MaterialCommunityIcons
                    name="monitor"
                    size={20}
                    color={cardTheme(1).iconColor}
                  />
                </View>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.settingTitle, cardTheme(1).titleStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic ? 'وضع ليلي مونوكروم زيتوني (كمبيوتر الثمانينات 🫒🖥️)' : '80s Olive Monochrome Dark Mode 🫒🖥️'}
                  </Text>
                  <Text style={[styles.settingSubtitle, cardTheme(1).subStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'تلوين كافة شاشات الوضع الليلي والتحليلات بدرجات الزيتوني المونوكروم الكلاسيكي'
                      : 'Classic 1980s olive monochrome CRT look across all Dark Mode screens & Insights'}
                  </Text>
                </View>
              </View>
              <Switch
                value={alertPrefs?.darkModeStyle === 'olive80s'}
                onValueChange={(val) => {
                  updateAlertPrefs({ darkModeStyle: val ? 'olive80s' : 'soft' });
                  if (val && !isDarkMode) {
                    toggleDarkMode();
                  }
                }}
                trackColor={isDarkMode ? { false: themeColors.border, true: themeColors.primaryDark } : { false: '#64748B', true: '#84A955' }}
                thumbColor={alertPrefs?.darkModeStyle === 'olive80s' ? (isDarkMode ? themeColors.primary : '#556B2F') : '#F8FAFC'}
              />
            </View>

            {/* 1.0B Top Action Bar Buttons Color Picker */}
            <View style={[styles.settingItem, cardTheme(1).cardStyle, { flexDirection: 'column', alignItems: 'stretch', gap: 10 }]}>
              <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                <View style={[styles.iconBox, cardTheme(1).iconBoxStyle]}>
                  <MaterialCommunityIcons name="format-color-fill" size={20} color={cardTheme(1).iconColor} />
                </View>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.settingTitle, cardTheme(1).titleStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic ? 'لون أزرار الشريط المتحرك أعلى الشاشة 🎨' : 'Top Action Bar Buttons Color 🎨'}
                  </Text>
                  <Text style={[styles.settingSubtitle, cardTheme(1).subStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'اختر لون أزرار الشريط المتحرك في الصفحة الرئيسية (الافتراضي: أزرق غامق)'
                      : 'Customize the scrolling toolbar button color on the Home screen (Default: Dark Navy)'}
                  </Text>
                </View>
              </View>
              <View style={{ flexDirection: isArabic ? 'row-reverse' : 'row', flexWrap: 'wrap', gap: 8 }}>
                {Object.values(TOOLBAR_COLOR_PRESETS).map((preset) => {
                  const selected = (alertPrefs?.toolbarColor || 'navy') === preset.id;
                  return (
                    <TouchableOpacity
                      key={preset.id}
                      onPress={() => updateAlertPrefs({ toolbarColor: preset.id })}
                      activeOpacity={0.8}
                      style={{
                        flexDirection: isArabic ? 'row-reverse' : 'row',
                        alignItems: 'center',
                        gap: 6,
                        paddingHorizontal: 10,
                        paddingVertical: 7,
                        borderRadius: 10,
                        backgroundColor: preset.bg,
                        borderWidth: selected ? 2.5 : 1,
                        borderColor: selected ? '#F5E6C8' : preset.border,
                      }}
                    >
                      {selected && <MaterialCommunityIcons name="check-circle" size={14} color={preset.text} />}
                      <Text style={{ color: preset.text, fontSize: 11.5, fontWeight: '800' }}>
                        {isArabic ? preset.nameAr.replace(' (افتراضي)', '') : preset.nameEn.replace(' (Default)', '')}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* 0.99 Floating Mic Button Color & Transparency Customization (Masrofy T 1000) */}
            <View
              style={[
                styles.settingItem,
                cardTheme(1).cardStyle,
                { flexDirection: 'column', alignItems: 'stretch', gap: 10 },
              ]}
            >
              <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                <View
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 22,
                    backgroundColor: alertPrefs?.micFabColor || '#4F46E5',
                    opacity: typeof alertPrefs?.micFabOpacity === 'number' ? alertPrefs.micFabOpacity : 0.72,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderWidth: 2,
                    borderColor: 'rgba(255,255,255,0.85)',
                  }}
                >
                  <MaterialCommunityIcons name="microphone" size={22} color="#FFFFFF" />
                </View>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.settingTitle, cardTheme(1).titleStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic ? 'تخصيص زر المايك العائم (لون، حجم، شفافية، وميض) 🎙️' : 'Floating Mic Button (Color, Size, Opacity, Blink) 🎙️'}
                  </Text>
                  <Text style={[styles.settingSubtitle, cardTheme(1).subStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'تحكم كامل في شكل وحجم وشفافية ووميض زر المساعد الصوتي على الشاشة الرئيسية'
                      : 'Customize color, size, transparency, and blinking of the floating voice button'}
                  </Text>
                </View>
              </View>

              {/* Color Presets */}
              <View style={{ flexDirection: isArabic ? 'row-reverse' : 'row', flexWrap: 'wrap', gap: 8 }}>
                {[
                  { hex: '#4F46E5', ar: 'نيلي', en: 'Indigo' },
                  { hex: '#059669', ar: 'زمردي', en: 'Emerald' },
                  { hex: '#DC2626', ar: 'أحمر', en: 'Red' },
                  { hex: '#D97706', ar: 'كهرماني', en: 'Amber' },
                  { hex: '#0D9488', ar: 'فيروزي', en: 'Teal' },
                  { hex: '#1E3A5F', ar: 'كحلي', en: 'Navy' },
                  { hex: '#7C3AED', ar: 'بنفسجي', en: 'Purple' },
                  { hex: '#334155', ar: 'رمادي', en: 'Slate' },
                ].map((c) => {
                  const selected = (alertPrefs?.micFabColor || '#4F46E5') === c.hex;
                  return (
                    <TouchableOpacity
                      key={c.hex}
                      onPress={() => updateAlertPrefs({ micFabColor: c.hex })}
                      activeOpacity={0.8}
                      style={{
                        flexDirection: isArabic ? 'row-reverse' : 'row',
                        alignItems: 'center',
                        gap: 5,
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 10,
                        backgroundColor: c.hex,
                        borderWidth: selected ? 2.5 : 1,
                        borderColor: selected ? '#F8FAFC' : 'rgba(255,255,255,0.25)',
                      }}
                    >
                      {selected && <MaterialCommunityIcons name="check-circle" size={14} color="#FFFFFF" />}
                      <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '800' }}>
                        {isArabic ? c.ar : c.en}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              {/* Transparency / Opacity Presets */}
              <View style={{ gap: 6 }}>
                <Text
                  style={[
                    styles.settingSubtitle,
                    cardTheme(1).subStyle,
                    { fontWeight: '800' },
                    isArabic && { textAlign: 'right' },
                  ]}
                >
                  {isArabic ? 'درجة الشفافية (الوضوح):' : 'Transparency / Opacity:'}
                </Text>
                <View style={{ flexDirection: isArabic ? 'row-reverse' : 'row', flexWrap: 'wrap', gap: 8 }}>
                  {[
                    { val: 0.3, label: '30%' },
                    { val: 0.5, label: '50%' },
                    { val: 0.72, label: '70%' },
                    { val: 0.85, label: '85%' },
                    { val: 1.0, label: '100%' },
                  ].map((opt) => {
                    const currentOp = typeof alertPrefs?.micFabOpacity === 'number' ? alertPrefs.micFabOpacity : 0.72;
                    const selected = Math.abs(currentOp - opt.val) < 0.05;
                    return (
                      <TouchableOpacity
                        key={opt.label}
                        onPress={() => updateAlertPrefs({ micFabOpacity: opt.val })}
                        activeOpacity={0.8}
                        style={{
                          paddingHorizontal: 12,
                          paddingVertical: 6,
                          borderRadius: 10,
                          backgroundColor: selected ? (alertPrefs?.micFabColor || '#4F46E5') : (isDarkMode ? '#1E293B' : '#F1F5F9'),
                          borderWidth: 1,
                          borderColor: selected ? '#FFFFFF' : (isDarkMode ? '#334155' : '#CBD5E1'),
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 11.5,
                            fontWeight: '800',
                            color: selected ? '#FFFFFF' : (isDarkMode ? '#E2E8F0' : '#334155'),
                          }}
                        >
                          {opt.label}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              {/* Size Presets */}
              <View style={{ gap: 6 }}>
                <Text
                  style={[
                    styles.settingSubtitle,
                    cardTheme(1).subStyle,
                    { fontWeight: '800' },
                    isArabic && { textAlign: 'right' },
                  ]}
                >
                  {isArabic ? 'حجم زر المايك:' : 'Mic Button Size:'}
                </Text>
                <View style={{ flexDirection: isArabic ? 'row-reverse' : 'row', flexWrap: 'wrap', gap: 8 }}>
                  {[
                    { val: 58, ar: 'صغير', en: 'Small' },
                    { val: 72, ar: 'متوسط', en: 'Medium' },
                    { val: 86, ar: 'كبير', en: 'Large' },
                    { val: 98, ar: 'ضخم', en: 'XL' },
                  ].map((sz) => {
                    const currentSize = typeof alertPrefs?.micFabSize === 'number' ? alertPrefs.micFabSize : 72;
                    const selected = currentSize === sz.val;
                    return (
                      <TouchableOpacity
                        key={sz.val}
                        onPress={() => updateAlertPrefs({ micFabSize: sz.val })}
                        activeOpacity={0.8}
                        style={{
                          paddingHorizontal: 12,
                          paddingVertical: 6,
                          borderRadius: 10,
                          backgroundColor: selected ? (alertPrefs?.micFabColor || '#4F46E5') : (isDarkMode ? '#1E293B' : '#F1F5F9'),
                          borderWidth: 1,
                          borderColor: selected ? '#FFFFFF' : (isDarkMode ? '#334155' : '#CBD5E1'),
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 11.5,
                            fontWeight: '800',
                            color: selected ? '#FFFFFF' : (isDarkMode ? '#E2E8F0' : '#334155'),
                          }}
                        >
                          {isArabic ? sz.ar : sz.en}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              {/* Blinking Toggle */}
              <View style={{ flexDirection: isArabic ? 'row-reverse' : 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 2 }}>
                <Text style={[styles.settingSubtitle, cardTheme(1).subStyle, { fontWeight: '800' }]}>
                  {isArabic ? 'وميض زر المايك العائم ✨' : 'Blinking Mic Button ✨'}
                </Text>
                <Switch
                  value={alertPrefs?.micFabBlink !== false}
                  onValueChange={(val) => updateAlertPrefs({ micFabBlink: val })}
                  trackColor={{ false: '#64748B', true: '#818CF8' }}
                  thumbColor={alertPrefs?.micFabBlink !== false ? (alertPrefs?.micFabColor || '#4F46E5') : '#F8FAFC'}
                />
              </View>
            </View>

            {/* 0.99b Synchronized Voice Engines & Gemini Hybrid Settings (Applies to both Voice Query & Voice Expense Entry) */}
            <View
              style={[
                styles.settingItem,
                cardTheme(1).cardStyle,
                { flexDirection: 'column', alignItems: 'stretch', gap: 10 },
              ]}
            >
              <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                <View style={[styles.iconBox, { backgroundColor: '#EEF2FF' }]}>
                  <MaterialCommunityIcons name="creation" size={22} color="#4F46E5" />
                </View>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.settingTitle, cardTheme(1).titleStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic ? 'إعدادات الأصوات والمساعد الذكي Gemini ✨' : 'Voice Engines & Gemini AI Settings ✨'}
                  </Text>
                  <Text style={[styles.settingSubtitle, cardTheme(1).subStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'متزامنة تلقائياً مع مساعد الاستعلام ومساعد الإدخال الصوتي للمصروفات'
                      : 'Synced automatically with both Voice Query & Voice Expense Entry'}
                  </Text>
                </View>
              </View>

              {/* 4 Voice Engine Choices */}
              <View style={{ gap: 6 }}>
                <Text
                  style={[
                    styles.settingSubtitle,
                    cardTheme(1).subStyle,
                    { fontWeight: '800' },
                    isArabic && { textAlign: 'right' },
                  ]}
                >
                  {isArabic ? '🎙️ اختيار محرك وصوت الرد:' : '🎙️ Choose Reply Voice Engine:'}
                </Text>
                <View style={{ flexDirection: isArabic ? 'row-reverse' : 'row', flexWrap: 'wrap', gap: 8 }}>
                  {[
                    { id: 'samsung', ar: 'Samsung TTS ⚡', en: 'Samsung TTS ⚡' },
                    { id: 'Orus', ar: 'Gemini راجل', en: 'Gemini Male' },
                    { id: 'Kore', ar: 'Gemini ست', en: 'Gemini Female' },
                    { id: 'device', ar: 'Google TTS (راجل)', en: 'Google TTS (Male)' },
                  ].map((v) => {
                    const selected = geminiVoice === v.id;
                    return (
                      <TouchableOpacity
                        key={v.id}
                        onPress={() => handleSettingsSelectVoice(v.id)}
                        activeOpacity={0.8}
                        style={{
                          paddingHorizontal: 11,
                          paddingVertical: 7,
                          borderRadius: 10,
                          backgroundColor: selected ? '#4F46E5' : (isDarkMode ? '#1E293B' : '#F1F5F9'),
                          borderWidth: 1,
                          borderColor: selected ? '#4338CA' : (isDarkMode ? '#334155' : '#CBD5E1'),
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 11.5,
                            fontWeight: '800',
                            color: selected ? '#FFFFFF' : (isDarkMode ? '#E2E8F0' : '#334155'),
                          }}
                        >
                          {isArabic ? v.ar : v.en}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              {/* Gemini Hybrid Toggle */}
              {Boolean(geminiApiKey.trim()) && (
                <View style={{ flexDirection: isArabic ? 'row-reverse' : 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text style={[styles.settingSubtitle, cardTheme(1).subStyle, { fontWeight: '800' }]}>
                    {isArabic ? 'تفعيل ذكاء Gemini الهجين' : 'Enable Gemini Hybrid AI'}
                  </Text>
                  <Switch
                    value={geminiEnabled}
                    onValueChange={handleSettingsToggleGemini}
                    trackColor={{ false: '#64748B', true: '#818CF8' }}
                    thumbColor={geminiEnabled ? '#4F46E5' : '#F8FAFC'}
                  />
                </View>
              )}

              {/* API Key Input + Save / Test / Link */}
              <View style={{ flexDirection: isArabic ? 'row-reverse' : 'row', alignItems: 'center', gap: 6 }}>
                <TextInput
                  style={{
                    flex: 1,
                    height: 40,
                    backgroundColor: isDarkMode ? '#0F172A' : '#FFFFFF',
                    color: isDarkMode ? '#F8FAFC' : '#0F172A',
                    borderRadius: 10,
                    paddingHorizontal: 10,
                    fontSize: 12,
                    borderWidth: 1,
                    borderColor: isDarkMode ? '#334155' : '#CBD5E1',
                    textAlign: 'left',
                  }}
                  placeholder="AIzaSy... (Gemini API Key)"
                  placeholderTextColor="#94A3B8"
                  value={geminiDraftKey}
                  onChangeText={setGeminiDraftKey}
                  secureTextEntry={!showGeminiKey}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <TouchableOpacity
                  onPress={() => setShowGeminiKey((p) => !p)}
                  style={{
                    width: 38,
                    height: 40,
                    borderRadius: 10,
                    backgroundColor: isDarkMode ? '#1E293B' : '#F1F5F9',
                    borderWidth: 1,
                    borderColor: isDarkMode ? '#334155' : '#CBD5E1',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <MaterialCommunityIcons name={showGeminiKey ? 'eye-off' : 'eye'} size={18} color={isDarkMode ? '#CBD5E1' : '#475569'} />
                </TouchableOpacity>
              </View>

              <View style={{ flexDirection: isArabic ? 'row-reverse' : 'row', flexWrap: 'wrap', gap: 8 }}>
                <TouchableOpacity
                  onPress={handleSettingsSaveGeminiKey}
                  activeOpacity={0.8}
                  style={{
                    flex: 1,
                    backgroundColor: '#4F46E5',
                    borderRadius: 10,
                    paddingVertical: 8,
                    alignItems: 'center',
                  }}
                >
                  <Text style={{ color: '#FFFFFF', fontSize: 11.5, fontWeight: '800' }}>
                    {isArabic ? 'حفظ وتفعيل ✅' : 'Save ✅'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={handleSettingsTestGeminiKey}
                  disabled={isTestingGeminiKey}
                  activeOpacity={0.8}
                  style={{
                    paddingHorizontal: 14,
                    backgroundColor: isDarkMode ? '#1E293B' : '#FFFFFF',
                    borderWidth: 1,
                    borderColor: '#818CF8',
                    borderRadius: 10,
                    paddingVertical: 8,
                    alignItems: 'center',
                  }}
                >
                  {isTestingGeminiKey ? (
                    <ActivityIndicator size="small" color="#4F46E5" />
                  ) : (
                    <Text style={{ color: '#4F46E5', fontSize: 11.5, fontWeight: '800' }}>
                      {isArabic ? 'اختبار 🔍' : 'Test 🔍'}
                    </Text>
                  )}
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => Linking.openURL('https://aistudio.google.com/apikey').catch(() => {})}
                  activeOpacity={0.8}
                  style={{
                    paddingHorizontal: 10,
                    backgroundColor: '#EFF6FF',
                    borderWidth: 1,
                    borderColor: '#93C5FD',
                    borderRadius: 10,
                    paddingVertical: 8,
                    alignItems: 'center',
                  }}
                >
                  <Text style={{ color: '#1D4ED8', fontSize: 11, fontWeight: '800' }}>
                    {isArabic ? 'مفتاح مجاني 🔗' : 'Free Key 🔗'}
                  </Text>
                </TouchableOpacity>
                {Boolean(geminiApiKey.trim()) && (
                  <TouchableOpacity
                    onPress={handleSettingsClearGeminiKey}
                    activeOpacity={0.8}
                    style={{
                      paddingHorizontal: 10,
                      backgroundColor: '#FEF2F2',
                      borderWidth: 1,
                      borderColor: '#FCA5A5',
                      borderRadius: 10,
                      paddingVertical: 8,
                      alignItems: 'center',
                    }}
                  >
                    <Text style={{ color: '#B91C1C', fontSize: 11, fontWeight: '800' }}>
                      {isArabic ? 'حذف' : 'Clear'}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>

              {Boolean(geminiStatusMsg) && (
                <Text style={[styles.settingSubtitle, { color: '#4F46E5', fontWeight: '800' }, isArabic && { textAlign: 'right' }]}>
                  {geminiStatusMsg}
                </Text>
              )}
            </View>

            {/* 1.0 Lock / Pin Action Bar Auto-Scroll Switch */}
            <View style={[styles.settingItem, cardTheme(1).cardStyle, isArabic && { flexDirection: 'row-reverse' }]}>
              <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                <View style={[styles.iconBox, cardTheme(1).iconBoxStyle]}>
                  <MaterialCommunityIcons
                    name={alertPrefs?.toolbarScrollLocked ? 'pin' : 'gesture-swipe-horizontal'}
                    size={20}
                    color={cardTheme(1).iconColor}
                  />
                </View>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.settingTitle, cardTheme(1).titleStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic ? 'تثبيت حركة شريط الأزرار 📌' : 'Lock Action Bar Scrolling 📌'}
                  </Text>
                  <Text style={[styles.settingSubtitle, cardTheme(1).subStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'إيقاف الحركة التلقائية البطيئة لشريط الأزرار أسفل عنوان التطبيق'
                      : 'Stop the slow auto-scroll of the top action bar on the home screen'}
                  </Text>
                </View>
              </View>
              <Switch
                value={alertPrefs?.toolbarScrollLocked === true}
                onValueChange={(val) => updateAlertPrefs({ toolbarScrollLocked: val })}
                trackColor={isDarkMode ? { false: themeColors.border, true: themeColors.primaryDark } : { false: '#64748B', true: '#7DD3FC' }}
                thumbColor={alertPrefs?.toolbarScrollLocked ? '#0284C7' : '#F8FAFC'}
              />
            </View>

            {/* 1.A Dedicated App Color Theme Selection Option */}
            <TouchableOpacity
              style={[
                styles.settingItem,
                isDarkMode
                  ? { backgroundColor: themeColors.surface, borderColor: themeColors.border, borderWidth: 1 }
                  : { backgroundColor: themeColors.primaryDark, borderColor: themeColors.primary, borderWidth: 1.5 },
                isArabic && { flexDirection: 'row-reverse' },
              ]}
              onPress={() => setThemeModalVisible(true)}
              activeOpacity={0.8}
            >
              <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                <View style={[styles.iconBox, isDarkMode ? { backgroundColor: themeColors.surfaceSecondary, borderWidth: 1, borderColor: themeColors.border } : { backgroundColor: themeColors.primary }]}>
                  <MaterialCommunityIcons name="palette-outline" size={20} color={isDarkMode ? themeColors.primary : '#FFFFFF'} />
                </View>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.settingTitle, { color: '#FFFFFF', fontWeight: '800' }, isArabic && { textAlign: 'right' }]}>
                    {isArabic ? 'ثيم وألوان التطبيق (App Theme) 🎨' : 'App Color Theme 🎨'}
                  </Text>
                  <Text style={[styles.settingSubtitle, { color: isDarkMode ? themeColors.textSecondary : '#F1F5F9' }, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? `الثيم الحالي: ${COLOR_PALETTES[colorPalette]?.nameAr || 'الأخضر الزمردي'} • اضغط لتغيير ألوان البرنامج بالكامل`
                      : `Current Theme: ${COLOR_PALETTES[colorPalette]?.nameEn || 'Emerald'} • Tap to customize app colors`}
                  </Text>
                </View>
              </View>
              <MaterialCommunityIcons
                name={isArabic ? 'chevron-left' : 'chevron-right'}
                size={20}
                color={isDarkMode ? themeColors.primary : '#FFFFFF'}
              />
            </TouchableOpacity>

            {/* 1.B Dedicated App Security Lock (Fingerprint + Auto-Lock 1 min + PIN) Option */}
            <TouchableOpacity
              style={[
                styles.settingItem,
                cardTheme(2).cardStyle,
                isArabic && { flexDirection: 'row-reverse' },
              ]}
              onPress={() => {
                setPinInput(appPin || '');
                setPinConfirmInput(appPin || '');
                setSecretMode(appPin && !/^\d+$/.test(appPin) ? 'password' : 'pin');
                setShowSecretChars(false);
                setSecurityModalVisible(true);
              }}
              activeOpacity={0.8}
            >
              <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                <View style={[styles.iconBox, cardTheme(2).iconBoxStyle]}>
                  <MaterialCommunityIcons name="fingerprint" size={22} color={cardTheme(2).iconColor} />
                </View>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.settingTitle, cardTheme(2).titleStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic ? 'تأمين وقفل التطبيق بالبصمة والرقم السري 🔒' : 'Biometric Fingerprint & PIN Lock 🔒'}
                  </Text>
                  <Text style={[styles.settingSubtitle, cardTheme(2).subStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? `الدخول بالبصمة (${biometricEnabled ? 'مفعل' : 'متوقف'}) • قفل تلقائي بعد دقيقة بالخلفية (${autoLockAfterMinute ? 'مفعل' : 'متوقف'}) • رقم سري (${appPin ? 'مفعل' : 'غير محدد'})`
                      : `Fingerprint (${biometricEnabled ? 'On' : 'Off'}) • 1-Min Background Auto-Lock (${autoLockAfterMinute ? 'On' : 'Off'}) • PIN (${appPin ? 'Set' : 'None'})`}
                  </Text>
                </View>
              </View>
              <MaterialCommunityIcons
                name={isArabic ? 'chevron-left' : 'chevron-right'}
                size={20}
                color={cardTheme(2).iconColor}
              />
            </TouchableOpacity>

            {/* 2. Manage & Delete Categories Option */}
            <TouchableOpacity
              style={[
                styles.settingItem,
                cardTheme(2).cardStyle,
                isArabic && { flexDirection: 'row-reverse' },
              ]}
              onPress={() => setManageCategoriesVisible(true)}
              activeOpacity={0.7}
            >
              <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                <View style={[styles.iconBox, cardTheme(2).iconBoxStyle]}>
                  <MaterialCommunityIcons name="shape-outline" size={20} color={cardTheme(2).iconColor} />
                </View>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.settingTitle, cardTheme(2).titleStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic ? 'إدارة وحذف بنود المصروفات 🏷️' : 'Manage & Delete Categories 🏷️'}
                  </Text>
                  <Text style={[styles.settingSubtitle, cardTheme(2).subStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'حذف أي بند (افتراضي أو مخصص) أو استعادة البنود الافتراضية'
                      : 'Delete any category (built-in or custom) or restore defaults'}
                  </Text>
                </View>
              </View>
              <MaterialCommunityIcons
                name={isArabic ? 'chevron-left' : 'chevron-right'}
                size={20}
                color={cardTheme(2).iconColor}
              />
            </TouchableOpacity>

            {/* 2b. Add & Manage Primary Banks & Cards (Directly below Manage Categories) */}
            <TouchableOpacity
              style={[
                styles.settingItem,
                cardTheme(2).cardStyle,
                isArabic && { flexDirection: 'row-reverse' },
              ]}
              onPress={() => setBanksModalVisible(true)}
              activeOpacity={0.7}
            >
              <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                <View style={[styles.iconBox, cardTheme(2).iconBoxStyle]}>
                  <MaterialCommunityIcons name="bank-plus" size={20} color={cardTheme(2).iconColor} />
                </View>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.settingTitle, cardTheme(2).titleStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'إضافة وحذف البنوك والكروت الأساسية 🏦'
                      : 'Add & Delete Primary Banks & Cards 🏦'}
                  </Text>
                  <Text style={[styles.settingSubtitle, cardTheme(2).subStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'إنشاء أو حذف كروت ديبيت/كريديت (جاري، توفير، ميزة، ائتمان) بما فيها الكروت الأساسية'
                      : 'Create or delete Debit/Credit cards (Current, Savings, Meeza, Credit) including defaults'}
                  </Text>
                </View>
              </View>
              <MaterialCommunityIcons
                name={isArabic ? 'chevron-left' : 'chevron-right'}
                size={20}
                color={cardTheme(2).iconColor}
              />
            </TouchableOpacity>

            {/* Credit Card Reminders & Notifications Controls */}
            <Text style={[styles.sectionHeader, isArabic && { textAlign: 'right' }]}>
              {isArabic ? 'إعدادات تنبيهات سداد الكروت 🔔' : 'Credit Card Due Reminders 🔔'}
            </Text>

            {/* 3. Startup Alert */}
            <View style={[styles.settingItem, cardTheme(3).cardStyle, isArabic && { flexDirection: 'row-reverse' }]}>
              <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                <View style={[styles.iconBox, cardTheme(3).iconBoxStyle]}>
                  <MaterialCommunityIcons name="bell-alert-outline" size={20} color={cardTheme(3).iconColor} />
                </View>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.settingTitle, cardTheme(3).titleStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'تنبيه سداد الكروت عند فتح التطبيق'
                      : 'Startup Credit Card Due Alert'}
                  </Text>
                  <Text style={[styles.settingSubtitle, cardTheme(3).subStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'إظهار نافذة التذكير بمستحقات الكروت تلقائياً عند بداية تشغيل التطبيق'
                      : 'Automatically show due card amounts popup when opening the app'}
                  </Text>
                </View>
              </View>
              <Switch
                value={alertPrefs?.startupAlertEnabled !== false}
                onValueChange={(val) => updateAlertPrefs({ startupAlertEnabled: val })}
                trackColor={isDarkMode ? { false: themeColors.border, true: themeColors.primaryDark } : { false: '#64748B', true: '#7DD3FC' }}
                thumbColor={alertPrefs?.startupAlertEnabled !== false ? '#0284C7' : '#F8FAFC'}
              />
            </View>

            {/* 4. Phone Notifications */}
            <View style={[styles.settingItem, cardTheme(4).cardStyle, isArabic && { flexDirection: 'row-reverse' }]}>
              <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                <View style={[styles.iconBox, cardTheme(4).iconBoxStyle]}>
                  <MaterialCommunityIcons name="cellphone-message" size={20} color={cardTheme(4).iconColor} />
                </View>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.settingTitle, cardTheme(4).titleStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'إشعارات الهاتف من يوم 20 إلى 25 بالشهر'
                      : 'Phone Notifications (20th to 25th of Month)'}
                  </Text>
                  <Text style={[styles.settingSubtitle, cardTheme(4).subStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'إرسال تذكير يومي الساعة 12:00 ظهراً من يوم 20 حتى 25 بمستحقات الكروت'
                      : 'Daily phone notification at 12:00 PM from the 20th to 25th'}
                  </Text>
                </View>
              </View>
              <Switch
                value={alertPrefs?.phoneNotificationsEnabled !== false}
                onValueChange={(val) => updateAlertPrefs({ phoneNotificationsEnabled: val })}
                trackColor={isDarkMode ? { false: themeColors.border, true: themeColors.primaryDark } : { false: '#64748B', true: '#7DD3FC' }}
                thumbColor={alertPrefs?.phoneNotificationsEnabled !== false ? '#0284C7' : '#F8FAFC'}
              />
            </View>

            {/* 4a. Daily 11:00 PM Expense Logging Reminder */}
            <View style={[styles.settingItem, cardTheme(4).cardStyle, isArabic && { flexDirection: 'row-reverse' }]}>
              <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                <View style={[styles.iconBox, cardTheme(4).iconBoxStyle]}>
                  <MaterialCommunityIcons name="bell-ring-outline" size={20} color={cardTheme(4).iconColor} />
                </View>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.settingTitle, cardTheme(4).titleStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'تنبيه يومي الساعة 11 مساءً لتسجيل المصروفات 🕚'
                      : 'Daily 11:00 PM Expense Reminder 🕚'}
                  </Text>
                  <Text style={[styles.settingSubtitle, cardTheme(4).subStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'إشعار يومي الساعة 11:00 مساءً لتذكيرك بإدخال مصروفات اليوم'
                      : 'Daily phone notification at 11:00 PM reminding you to log today’s expenses'}
                  </Text>
                </View>
              </View>
              <Switch
                value={alertPrefs?.dailyExpenseReminderEnabled !== false}
                onValueChange={(val) => updateAlertPrefs({ dailyExpenseReminderEnabled: val })}
                trackColor={isDarkMode ? { false: themeColors.border, true: themeColors.primaryDark } : { false: '#64748B', true: '#7DD3FC' }}
                thumbColor={alertPrefs?.dailyExpenseReminderEnabled !== false ? '#0284C7' : '#F8FAFC'}
              />
            </View>

            {/* 4b. Smart Voice Auto-Save Setting (حفظ تلقائي) */}
            <View style={[styles.settingItem, cardTheme(4).cardStyle, isArabic && { flexDirection: 'row-reverse' }]}>
              <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                <View style={[styles.iconBox, cardTheme(4).iconBoxStyle]}>
                  <MaterialCommunityIcons name="microphone-check" size={20} color={cardTheme(4).iconColor} />
                </View>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.settingTitle, cardTheme(4).titleStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'حفظ تلقائي للمساعد الصوتي الذكي'
                      : 'Smart Voice Auto-Save (حفظ تلقائي)'}
                  </Text>
                  <Text style={[styles.settingSubtitle, cardTheme(4).subStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'حفظ المصروف تلقائياً بعد نطق التأكيد والرجوع للرئيسية (أوقفه للتأكيد اليدوي)'
                      : 'Automatically save and return home after voice readback (turn off for manual confirmation)'}
                  </Text>
                </View>
              </View>
              <Switch
                value={alertPrefs?.voiceAutoSaveEnabled !== false}
                onValueChange={(val) => updateAlertPrefs({ voiceAutoSaveEnabled: val })}
                trackColor={isDarkMode ? { false: themeColors.border, true: themeColors.primaryDark } : { false: '#64748B', true: '#7DD3FC' }}
                thumbColor={alertPrefs?.voiceAutoSaveEnabled !== false ? '#0284C7' : '#F8FAFC'}
              />
            </View>

            {/* Preference Settings Section */}
            <Text style={[styles.sectionHeader, isArabic && { textAlign: 'right' }]}>
              {isArabic ? 'التفضيلات المالية والبنوك والشهر الجديد' : 'Financial Preferences, Banks & New Month'}
            </Text>

            {/* 7b. Bank Certificates & Deposits (Auto-credit Interest to Income + Notification) */}
            <TouchableOpacity
              style={[styles.settingItem, cardTheme(7).cardStyle, isArabic && { flexDirection: 'row-reverse' }]}
              onPress={() => setCertificatesModalVisible(true)}
              activeOpacity={0.7}
            >
              <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                <View style={[styles.iconBox, cardTheme(7).iconBoxStyle]}>
                  <MaterialCommunityIcons name="certificate-outline" size={20} color={cardTheme(7).iconColor} />
                </View>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.settingTitle, cardTheme(7).titleStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'الشهادات والودائع البنكية (عائد تلقائي للوارد) 📜'
                      : 'Bank Certificates & Deposits (Auto Yield) 📜'}
                  </Text>
                  <Text style={[styles.settingSubtitle, cardTheme(7).subStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? `فائدة ثابتة/متغيرة، عائد يومي أو شهري (1/3/6/12 شهر) يُضاف تلقائياً للوارد مع إشعار (${(certificates || []).length} مسجل)`
                      : `Fixed/variable rate, daily or 1/3/6/12m yield auto-credited to Income (${(certificates || []).length} saved)`}
                  </Text>
                </View>
              </View>
              <MaterialCommunityIcons
                name={isArabic ? 'chevron-left' : 'chevron-right'}
                size={20}
                color={cardTheme(7).iconColor}
              />
            </TouchableOpacity>

            {/* 8. Category Budgets & Overspending Alerts */}
            <TouchableOpacity
              style={[
                styles.settingItem,
                cardTheme(8).cardStyle,
                isArabic && { flexDirection: 'row-reverse' },
              ]}
              onPress={() => setCategoryBudgetsModalVisible(true)}
              activeOpacity={0.7}
            >
              <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                <View style={[styles.iconBox, cardTheme(8).iconBoxStyle]}>
                  <MaterialCommunityIcons name="target" size={20} color={cardTheme(8).iconColor} />
                </View>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.settingTitle, cardTheme(8).titleStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic ? 'ميزانيات البنود وتنبيهات التجاوز 🎯' : 'Category Budgets & Alerts 🎯'}
                  </Text>
                  <Text style={[styles.settingSubtitle, cardTheme(8).subStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'حدد حداً أقصى للمصاريف (طعام، فواتير، مواصلات، إلخ) مع تنبيه فوري عند التجاوز'
                      : 'Set monthly limits per category with instant warning alerts upon overspending'}
                  </Text>
                </View>
              </View>
              <MaterialCommunityIcons
                name={isArabic ? 'chevron-left' : 'chevron-right'}
                size={20}
                color={cardTheme(8).iconColor}
              />
            </TouchableOpacity>

            {/* 9. Dedicated Rollover & Open New Month Button */}
            <TouchableOpacity
              style={[
                styles.settingItem,
                cardTheme(9).cardStyle,
                isArabic && { flexDirection: 'row-reverse' },
              ]}
              onPress={handleOpenRollover}
              activeOpacity={0.8}
            >
              <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                <View style={[styles.iconBox, cardTheme(9).iconBoxStyle]}>
                  <MaterialCommunityIcons name="calendar-sync" size={20} color={cardTheme(9).iconColor} />
                </View>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.settingTitle, cardTheme(9).titleStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic ? 'ترحيل وفتح شهر جديد 🗓️' : 'Rollover & Open New Month 🗓️'}
                  </Text>
                  <Text style={[styles.settingSubtitle, cardTheme(9).subStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'حفظ معاملات الشهر في أرشيف الشهور وتصفير السجلات وترحيل الكاش ومستحقات الكروت'
                      : 'Archive past month to history, reset logs, and roll over cash & CC dues'}
                  </Text>
                </View>
              </View>
              <MaterialCommunityIcons
                name={isArabic ? 'chevron-left' : 'chevron-right'}
                size={20}
                color={cardTheme(9).titleStyle.color}
              />
            </TouchableOpacity>

            {/* Full App Backup & Restore Section */}
            <Text style={[styles.sectionHeader, isArabic && { textAlign: 'right' }]}>
              {isArabic ? 'النسخ الاحتياطي والاستعادة 💾' : 'Backup & Restore 💾'}
            </Text>

            {/* 10. Save Backup to Device / Mobile Folder */}
            <TouchableOpacity
              style={[styles.settingItem, cardTheme(10).cardStyle, isArabic && { flexDirection: 'row-reverse' }]}
              onPress={handleSaveBackupToDevice}
              disabled={backupBusy}
              activeOpacity={0.7}
            >
              <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                <View style={[styles.iconBox, cardTheme(10).iconBoxStyle]}>
                  <MaterialCommunityIcons name="folder-download" size={20} color={cardTheme(10).iconColor} />
                </View>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.settingTitle, cardTheme(10).titleStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic ? 'حفظ نسخة احتياطية على الموبايل 💾' : 'Save Backup to Phone Folder 💾'}
                  </Text>
                  <Text style={[styles.settingSubtitle, cardTheme(10).subStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'اختر مجلداً في ذاكرة الموبايل أو بطاقة الذاكرة لحفظ ملف النسخة الاحتياطية'
                      : 'Choose any folder on device or SD card to save the backup file'}
                  </Text>
                </View>
              </View>
              <MaterialCommunityIcons
                name={isArabic ? 'chevron-left' : 'chevron-right'}
                size={20}
                color={cardTheme(10).titleStyle.color}
              />
            </TouchableOpacity>

            {/* 11. Share Backup File */}
            <TouchableOpacity
              style={[styles.settingItem, cardTheme(11).cardStyle, isArabic && { flexDirection: 'row-reverse' }]}
              onPress={handleShareBackupFile}
              disabled={backupBusy}
              activeOpacity={0.7}
            >
              <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                <View style={[styles.iconBox, cardTheme(11).iconBoxStyle]}>
                  <MaterialCommunityIcons name="share-variant" size={20} color={cardTheme(11).iconColor} />
                </View>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.settingTitle, cardTheme(11).titleStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic ? 'مشاركة / إرسال ملف النسخة الاحتياطية 📤' : 'Share / Export Backup File 📤'}
                  </Text>
                  <Text style={[styles.settingSubtitle, cardTheme(11).subStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'إرسال ملف النسخة (.json) عبر واتساب أو جوجل درايف أو البريد'
                      : 'Send .json backup file via WhatsApp, Drive, or Email'}
                  </Text>
                </View>
              </View>
              <MaterialCommunityIcons
                name={isArabic ? 'chevron-left' : 'chevron-right'}
                size={20}
                color={cardTheme(11).titleStyle.color}
              />
            </TouchableOpacity>

            {/* 12. Export All Records to Excel (.xlsx) */}
            <TouchableOpacity
              style={[
                styles.settingItem,
                cardTheme(12).cardStyle,
                isArabic && { flexDirection: 'row-reverse' },
              ]}
              onPress={handleExportAllToExcel}
              disabled={backupBusy}
              activeOpacity={0.8}
            >
              <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                <View style={[styles.iconBox, cardTheme(12).iconBoxStyle]}>
                  <MaterialCommunityIcons name="file-excel-outline" size={20} color={cardTheme(12).iconColor} />
                </View>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.settingTitle, cardTheme(12).titleStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic ? 'تصدير كافة السجلات إلى إكسيل (.xlsx) 📊' : 'Export All Records to Excel (.xlsx) 📊'}
                  </Text>
                  <Text style={[styles.settingSubtitle, cardTheme(12).subStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'إنشاء ملف إكسيل حقيقي باسم "مصروفاتي_[تاريخ_اليوم].xlsx" وحفظه أو مشاركته'
                      : 'Generate true .xlsx file "مصروفاتي_[date].xlsx" and save to folder or share'}
                  </Text>
                </View>
              </View>
              <MaterialCommunityIcons
                name={isArabic ? 'chevron-left' : 'chevron-right'}
                size={20}
                color={cardTheme(12).titleStyle.color}
              />
            </TouchableOpacity>

            {/* 13. Restore Backup */}
            <TouchableOpacity
              style={[styles.settingItem, cardTheme(13).cardStyle, isArabic && { flexDirection: 'row-reverse' }]}
              onPress={handleRestoreBackup}
              disabled={backupBusy}
              activeOpacity={0.7}
            >
              <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                <View style={[styles.iconBox, cardTheme(13).iconBoxStyle]}>
                  <MaterialCommunityIcons name="file-upload" size={20} color={cardTheme(13).iconColor} />
                </View>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.settingTitle, cardTheme(13).titleStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic ? 'استعادة نسخة احتياطية من الهاتف 📥' : 'Restore Backup from File 📥'}
                  </Text>
                  <Text style={[styles.settingSubtitle, cardTheme(13).subStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'حدد ملف النسخة الاحتياطية (.json) لاستعادة كافة المعاملات وأرشيف الشهور'
                      : 'Pick a .json backup file to restore all transactions and history'}
                  </Text>
                </View>
              </View>
              <MaterialCommunityIcons
                name={isArabic ? 'chevron-left' : 'chevron-right'}
                size={20}
                color={cardTheme(13).titleStyle.color}
              />
            </TouchableOpacity>

            {/* Data Tools Section */}
            <Text style={[styles.sectionHeader, isArabic && { textAlign: 'right' }]}>
              {isArabic ? 'البيانات والتقارير' : 'Data & Reports'}
            </Text>

            {/* 14. Share Summary */}
            <TouchableOpacity
              style={[styles.settingItem, cardTheme(14).cardStyle, isArabic && { flexDirection: 'row-reverse' }]}
              onPress={handleShareSummary}
              activeOpacity={0.7}
            >
              <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                <View style={[styles.iconBox, cardTheme(14).iconBoxStyle]}>
                  <MaterialCommunityIcons name="share-variant-outline" size={20} color={cardTheme(14).iconColor} />
                </View>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.settingTitle, cardTheme(14).titleStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic ? 'مشاركة الملخص المالي' : 'Share Financial Summary'}
                  </Text>
                  <Text style={[styles.settingSubtitle, cardTheme(14).subStyle, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'إرسال التقرير الشهري عبر واتساب أو نسخه كنص'
                      : 'Export monthly summary via WhatsApp or copy text'}
                  </Text>
                </View>
              </View>
              <MaterialCommunityIcons
                name={isArabic ? 'chevron-left' : 'chevron-right'}
                size={20}
                color={cardTheme(14).titleStyle.color}
              />
            </TouchableOpacity>

            {/* Dedicated Special / Advanced Settings Collapsible Section (Protects sensitive actions) */}
            <TouchableOpacity
              style={[
                styles.settingItem,
                {
                  backgroundColor: isDarkMode ? '#1E293B' : '#FEF2F2',
                  borderColor: isDarkMode ? '#475569' : '#FECACA',
                  borderWidth: 1.5,
                  marginTop: 10,
                },
                isArabic && { flexDirection: 'row-reverse' },
              ]}
              onPress={() => setSpecialSettingsExpanded((prev) => !prev)}
              activeOpacity={0.8}
            >
              <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                <View style={[styles.iconBox, { backgroundColor: isDarkMode ? '#334155' : '#FEE2E2' }]}>
                  <MaterialCommunityIcons
                    name="shield-alert-outline"
                    size={22}
                    color={isDarkMode ? '#F87171' : '#DC2626'}
                  />
                </View>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text
                    style={[
                      styles.settingTitle,
                      { color: isDarkMode ? '#FCA5A5' : '#991B1B', fontWeight: '900' },
                      isArabic && { textAlign: 'right' },
                    ]}
                  >
                    {isArabic ? 'إعدادات خاصة ومتقدمة ⚙️🔐' : 'Special & Advanced Settings ⚙️🔐'}
                  </Text>
                  <Text
                    style={[
                      styles.settingSubtitle,
                      { color: isDarkMode ? '#CBD5E1' : '#B91C1C' },
                      isArabic && { textAlign: 'right' },
                    ]}
                  >
                    {isArabic
                      ? 'تعديل تواريخ الشهور • تصفير الكروت • بيانات وهمية • مسح جميع البيانات'
                      : 'Cycle dates • Zero credit cards • Mock data • Wipe all data'}
                  </Text>
                </View>
              </View>
              <MaterialCommunityIcons
                name={specialSettingsExpanded ? 'chevron-up' : 'chevron-down'}
                size={22}
                color={isDarkMode ? '#FCA5A5' : '#DC2626'}
              />
            </TouchableOpacity>

            {specialSettingsExpanded && (
              <View
                style={{
                  backgroundColor: isDarkMode ? 'rgba(30, 41, 59, 0.55)' : '#FFF7F7',
                  borderWidth: 1,
                  borderColor: isDarkMode ? '#334155' : '#FECACA',
                  borderRadius: 14,
                  padding: 8,
                  marginBottom: 8,
                  gap: 6,
                }}
              >
                {/* Special 1: Edit Current Cycle Starting Balances & Dates */}
                <TouchableOpacity
                  style={[styles.settingItem, cardTheme(6).cardStyle, isArabic && { flexDirection: 'row-reverse' }]}
                  onPress={() => setBudgetModalVisible(true)}
                  activeOpacity={0.7}
                >
                  <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                    <View style={[styles.iconBox, cardTheme(6).iconBoxStyle]}>
                      <MaterialCommunityIcons name="calendar-edit" size={20} color={cardTheme(6).iconColor} />
                    </View>
                    <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                      <Text style={[styles.settingTitle, cardTheme(6).titleStyle, isArabic && { textAlign: 'right' }]}>
                        {isArabic ? 'تعديل أرصدة البداية وتواريخ بداية ونهاية الشهور' : 'Edit Cycle Start/End Dates & Balances'}
                      </Text>
                      <Text style={[styles.settingSubtitle, cardTheme(6).subStyle, isArabic && { textAlign: 'right' }]}>
                        {isArabic
                          ? `تعديل يدوي لأرصدة بداية الدورة الحالية (${balances?.cycleStartDate} إلى ${balances?.cycleEndDate})`
                          : `Manually edit current cycle starting balances & dates (${balances?.cycleStartDate} to ${balances?.cycleEndDate})`}
                      </Text>
                    </View>
                  </View>
                  <MaterialCommunityIcons
                    name={isArabic ? 'chevron-left' : 'chevron-right'}
                    size={20}
                    color={cardTheme(6).iconColor}
                  />
                </TouchableOpacity>

                {/* Special 2: Zero-Out Credit Card Dues */}
                <TouchableOpacity
                  style={[styles.settingItem, cardTheme(5).cardStyle, isArabic && { flexDirection: 'row-reverse' }]}
                  onPress={handleZeroOutCreditCards}
                  activeOpacity={0.8}
                >
                  <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                    <View style={[styles.iconBox, cardTheme(5).iconBoxStyle]}>
                      <MaterialCommunityIcons name="credit-card-refund-outline" size={20} color={cardTheme(5).iconColor} />
                    </View>
                    <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                      <Text style={[styles.settingTitle, cardTheme(5).titleStyle, isArabic && { textAlign: 'right' }]}>
                        {isArabic ? 'تصفير مستحقات بطاقات الائتمان 💳' : 'Zero-Out Credit Card Dues 💳'}
                      </Text>
                      <Text style={[styles.settingSubtitle, cardTheme(5).subStyle, isArabic && { textAlign: 'right' }]}>
                        {isArabic
                          ? `إجمالي المستحق حالياً: ${formatAmount(balances.totalCcDebt)} ${currency.symbol} • اضغط لتصفير مديونية الكروت`
                          : `Current Dues: ${formatAmount(balances.totalCcDebt)} ${currency.symbol} • Tap to zero out card debts`}
                      </Text>
                    </View>
                  </View>
                  <MaterialCommunityIcons
                    name={isArabic ? 'chevron-left' : 'chevron-right'}
                    size={20}
                    color={cardTheme(5).iconColor}
                  />
                </TouchableOpacity>

                {/* Special 3: Load Mock / Sample Data */}
                <TouchableOpacity
                  style={[styles.settingItem, cardTheme(15).cardStyle, isArabic && { flexDirection: 'row-reverse' }]}
                  onPress={handleResetSampleData}
                  activeOpacity={0.7}
                >
                  <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                    <View style={[styles.iconBox, cardTheme(15).iconBoxStyle]}>
                      <MaterialCommunityIcons name="database-refresh-outline" size={20} color={cardTheme(15).iconColor} />
                    </View>
                    <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                      <Text style={[styles.settingTitle, cardTheme(15).titleStyle, isArabic && { textAlign: 'right' }]}>
                        {isArabic ? 'تسكين بيانات وهمية لتجربة التطبيق' : 'Load Mock Data for Testing'}
                      </Text>
                      <Text style={[styles.settingSubtitle, cardTheme(15).subStyle, isArabic && { textAlign: 'right' }]}>
                        {isArabic
                          ? 'تحميل معاملات وأرصدة تجريبية لاختبار شاشات وميزات التطبيق'
                          : 'Populate sample transactions and balances for app testing'}
                      </Text>
                    </View>
                  </View>
                  <MaterialCommunityIcons
                    name={isArabic ? 'chevron-left' : 'chevron-right'}
                    size={20}
                    color={cardTheme(15).titleStyle.color}
                  />
                </TouchableOpacity>

                {/* Special 4: Clear All Data */}
                <TouchableOpacity
                  style={[styles.settingItem, cardTheme(16).cardStyle, isArabic && { flexDirection: 'row-reverse' }]}
                  onPress={handleClearAll}
                  activeOpacity={0.7}
                >
                  <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                    <View style={[styles.iconBox, cardTheme(16).iconBoxStyle]}>
                      <MaterialCommunityIcons name="trash-can-outline" size={20} color={cardTheme(16).iconColor} />
                    </View>
                    <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                      <Text style={[styles.settingTitle, cardTheme(16).titleStyle, isArabic && { textAlign: 'right' }]}>
                        {isArabic ? 'مسح جميع البيانات' : 'Clear All Data'}
                      </Text>
                      <Text style={[styles.settingSubtitle, cardTheme(16).subStyle, isArabic && { textAlign: 'right' }]}>
                        {isArabic
                          ? 'مسح كل المعاملات والأرصدة الأساسية والمتبقية والبدء من الصفر لأي مستخدم'
                          : 'Wipe all transactions, starting balances & dues to start completely blank'}
                      </Text>
                    </View>
                  </View>
                  <MaterialCommunityIcons
                    name={isArabic ? 'chevron-left' : 'chevron-right'}
                    size={20}
                    color={cardTheme(16).titleStyle.color}
                  />
                </TouchableOpacity>
              </View>
            )}

            {/* Classic Vintage Nightstand Drawer ("درج الشرابات" / "cookie jar") — Saved in Backup, independent of balance math */}
            <View
              style={{
                marginTop: 14,
                marginBottom: 8,
                borderRadius: 14,
                backgroundColor: isDarkMode ? '#3B2314' : '#6B3E26',
                borderWidth: 2.5,
                borderColor: isDarkMode ? '#5C3A21' : '#4A2816',
                padding: 8,
                shadowColor: '#2B1508',
                shadowOffset: { width: 0, height: 4 },
                shadowOpacity: 0.3,
                shadowRadius: 6,
                elevation: 5,
              }}
            >
              {/* Classic Carved Inner Wood Panel */}
              <View
                style={{
                  borderRadius: 10,
                  borderWidth: 1.5,
                  borderColor: isDarkMode ? '#8B5A2B' : '#A46B3C',
                  backgroundColor: isDarkMode ? '#4A2C1A' : '#7C4A2D',
                  paddingHorizontal: 12,
                  paddingTop: 10,
                  paddingBottom: 12,
                }}
              >
                {/* Top Vintage Brass Drawer Knob & Label */}
                <View style={{ alignItems: 'center', marginBottom: 8 }}>
                  {/* Antique Brass Backplate & Knob */}
                  <View
                    style={{
                      width: 44,
                      height: 16,
                      borderRadius: 8,
                      backgroundColor: '#8C6226',
                      borderWidth: 1,
                      borderColor: '#E6C26B',
                      alignItems: 'center',
                      justifyContent: 'center',
                      marginBottom: 6,
                    }}
                  >
                    <View
                      style={{
                        width: 14,
                        height: 14,
                        borderRadius: 7,
                        backgroundColor: '#E5BE5E',
                        borderWidth: 1.5,
                        borderColor: '#FFF3C4',
                        shadowColor: '#000',
                        shadowOffset: { width: 0, height: 1 },
                        shadowOpacity: 0.45,
                        shadowRadius: 2,
                        elevation: 3,
                      }}
                    />
                  </View>
                  <Text
                    style={{
                      fontSize: 16,
                      fontWeight: '900',
                      color: '#FDE8C8',
                      letterSpacing: 0.4,
                      textAlign: 'center',
                    }}
                  >
                    {isArabic ? '🧦 درج الشرابات' : '🍪 cookie jar'}
                  </Text>
                </View>

                {/* Recessed Inner Drawer Paper / Note Area */}
                <View
                  style={{
                    borderRadius: 9,
                    backgroundColor: isDarkMode ? '#26170E' : '#FDF6E9',
                    borderWidth: 1.5,
                    borderColor: isDarkMode ? '#6B4423' : '#C89D6C',
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                  }}
                >
                  <TextInput
                    value={bkpMoney}
                    onChangeText={updateBkpMoney}
                    multiline
                    placeholder={
                      isArabic
                        ? 'اكتب هنا مبالغ الطوارئ أو ملاحظات درج الشرابات...'
                        : 'Write your emergency cash or cookie jar notes here...'
                    }
                    placeholderTextColor={isDarkMode ? '#A68A6D' : '#8C6D4F'}
                    style={{
                      fontSize: 15.5,
                      fontWeight: '700',
                      lineHeight: 23,
                      color: isDarkMode ? '#FBEAD3' : '#3B2314',
                      paddingVertical: 4,
                      minHeight: 62,
                      textAlign: isArabic ? 'right' : 'left',
                      textAlignVertical: 'top',
                    }}
                  />
                </View>
              </View>
            </View>

            {/* Help & Full Features Guide Button */}
            <TouchableOpacity
              style={[
                styles.settingItem,
                isDarkMode
                  ? { backgroundColor: themeColors.surface, borderColor: 'rgba(0, 230, 118, 0.35)', borderWidth: 1, marginTop: 8 }
                  : { backgroundColor: '#1E3A5F', borderColor: '#334E73', borderWidth: 1.5, marginTop: 8 },
                isArabic && { flexDirection: 'row-reverse' },
              ]}
              onPress={() => setHelpModalVisible(true)}
              activeOpacity={0.8}
            >
              <View style={[styles.settingRight, isArabic && { flexDirection: 'row-reverse' }]}>
                <View style={[styles.iconBox, isDarkMode ? { backgroundColor: themeColors.primaryLight } : { backgroundColor: '#0F766E' }]}>
                  <MaterialCommunityIcons name="help-circle-outline" size={22} color={isDarkMode ? themeColors.primary : '#FFFFFF'} />
                </View>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.settingTitle, { color: '#FFFFFF', fontWeight: '800' }, isArabic && { textAlign: 'right' }]}>
                    {isArabic ? 'المساعدة ودليل الاستخدام ومميزات التطبيق ❓✨' : 'Help Guide & All App Features ❓✨'}
                  </Text>
                  <Text style={[styles.settingSubtitle, { color: isDarkMode ? themeColors.textSecondary : '#DBEAFE' }, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'شرح مبسط خطوة بخطوة للمستخدم الجديد + استعراض كافة إمكانيات ومميزات مصروفي'
                      : 'Step-by-step beginner guide + complete showcase of all Masrofy features'}
                  </Text>
                </View>
              </View>
              <MaterialCommunityIcons
                name={isArabic ? 'chevron-left' : 'chevron-right'}
                size={20}
                color={isDarkMode ? themeColors.primary : '#FFFFFF'}
              />
            </TouchableOpacity>

            {/* About App Section */}
            <Text style={[styles.sectionHeader, isArabic && { textAlign: 'right' }, isDarkMode && { color: themeColors.textSecondary }]}>
              {isArabic ? 'عن التطبيق' : 'About App'}
            </Text>
            {isArabic ? (
              <View
                style={{
                  alignSelf: 'center',
                  width: Math.min(winWidth - 44, 300),
                  aspectRatio: 545 / 773,
                  borderRadius: 16,
                  overflow: 'hidden',
                  backgroundColor: 'transparent',
                  shadowColor: '#000',
                  shadowOffset: { width: 0, height: 3 },
                  shadowOpacity: 0.2,
                  shadowRadius: 6,
                  elevation: 4,
                }}
              >
                <Image
                  source={ABOUT_AR_PLAQUE}
                  style={{ width: '100%', height: '100%' }}
                  resizeMode="contain"
                />
              </View>
            ) : (
              <View style={[styles.aboutCard, isDarkMode && { backgroundColor: themeColors.surface, borderColor: themeColors.border, borderWidth: 1 }]}>
                <View style={styles.aboutHeader}>
                  <View style={[styles.aboutLogo, isDarkMode && { backgroundColor: themeColors.primaryLight, borderWidth: 1, borderColor: 'rgba(0, 230, 118, 0.35)' }]}>
                    <MaterialCommunityIcons name="wallet" size={28} color={isDarkMode ? themeColors.primary : '#9F1239'} />
                  </View>
                  <View style={{ flex: 1, alignItems: 'flex-start', marginLeft: 12 }}>
                    <Text style={styles.aboutName}>
                      U3Xpnss - Masrofy Expense & Card Tracker
                    </Text>
                    <Text style={[styles.aboutVersion, isDarkMode && { color: themeColors.textSecondary }]}>
                      Version 2.5.0 for Android (EN / AR)
                    </Text>
                    <Text style={{ fontSize: 12.5, fontWeight: '800', color: isDarkMode ? themeColors.primary : '#38BDF8', marginTop: 4 }}>
                      Developed by Yousry Mahmoud Naiem
                    </Text>
                  </View>
                </View>
                <View style={[styles.aboutDivider, isDarkMode && { backgroundColor: themeColors.border }]} />
                <Text style={[styles.aboutDesc, { textAlign: 'left' }]}>
                  A 100% offline personal tracker for monthly expenses, remaining liquidity, top spending, and credit card due reminders to avoid late fees. It is NOT a banking/payment app like InstaPay, never connects online, and NEVER asks for card numbers, account numbers, or confidential credentials.
                </Text>
              </View>
            )}

            <View style={{ height: 40 }} />
          </View>
        </ScrollView>

      {/* Set Budget Modal */}
      <SetBudgetModal
        visible={budgetModalVisible}
        onClose={() => setBudgetModalVisible(false)}
      />

      {/* Manage Custom Banks & Cards Modal */}
      <ManageBanksModal
        visible={banksModalVisible}
        onClose={() => setBanksModalVisible(false)}
      />

      {/* Rollover & Open New Month Modal */}
      <RolloverModal
        visible={rolloverModalVisible}
        onClose={() => setRolloverModalVisible(false)}
      />

      {/* Category Budgets & Overspending Alerts Modal */}
      <CategoryBudgetsModal
        visible={categoryBudgetsModalVisible}
        onClose={() => setCategoryBudgetsModalVisible(false)}
      />

      {/* Manage & Delete Categories Modal */}
      <ManageCategoriesModal
        visible={manageCategoriesVisible}
        onClose={() => setManageCategoriesVisible(false)}
      />

      {/* Bank Certificates & Deposits Modal */}
      <CertificatesModal
        visible={certificatesModalVisible}
        onClose={() => setCertificatesModalVisible(false)}
      />

      {/* Help & All Features Modal */}
      <HelpAndFeaturesModal
        visible={helpModalVisible}
        onClose={() => setHelpModalVisible(false)}
      />

      {/* Dedicated App Color Theme Selection Modal */}
      <Modal
        visible={themeModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setThemeModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View
            style={[
              styles.modalSheet,
              isDarkMode && { backgroundColor: themeColors.surface },
              { paddingBottom: Math.max(insets.bottom, 16) + 12 },
            ]}
          >
            <View style={[styles.modalHeader, isArabic && { flexDirection: 'row-reverse' }, isDarkMode && { borderBottomColor: themeColors.border }]}>
              <Text style={[styles.modalTitle, isDarkMode && { color: themeColors.textPrimary }]}>
                {isArabic ? '🎨 اختيار ثيم وألوان التطبيق' : '🎨 Choose App Color Theme'}
              </Text>
              <TouchableOpacity onPress={() => setThemeModalVisible(false)} style={{ padding: 4 }}>
                <MaterialCommunityIcons name="close" size={22} color={isDarkMode ? themeColors.textPrimary : COLORS.textPrimary} />
              </TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={{ padding: 16 }}>
              <Text style={{ fontSize: 12, color: '#64748B', marginBottom: 12, textAlign: isArabic ? 'right' : 'left' }}>
                {isArabic
                  ? 'اختر الثيم المفضل لديك لتغيير ألوان الهيدر، الأزرار، وشريط التنقل في كافة شاشات التطبيق فوراً:'
                  : 'Select your preferred color palette to immediately update headers, buttons, and tabs across the app:'}
              </Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                {Object.values(COLOR_PALETTES).map((pal) => {
                  const selected = colorPalette === pal.id;
                  return (
                    <TouchableOpacity
                      key={pal.id}
                      onPress={() => setColorPalette(pal.id)}
                      activeOpacity={0.8}
                      style={{
                        width: '48%',
                        padding: 14,
                        borderRadius: 14,
                        borderWidth: selected ? 2.5 : 1.5,
                        borderColor: selected ? pal.primary : '#CBD5E1',
                        backgroundColor: pal.primaryUltraLight,
                        flexDirection: isArabic ? 'row-reverse' : 'row',
                        alignItems: 'center',
                        gap: 8,
                      }}
                    >
                      <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: pal.primary }} />
                      <Text style={{ fontWeight: '900', fontSize: 12.5, color: '#0F172A', flex: 1, textAlign: isArabic ? 'right' : 'left' }}>
                        {isArabic ? pal.nameAr : pal.nameEn}
                      </Text>
                      {selected && <MaterialCommunityIcons name="check-circle" size={20} color={pal.primary} />}
                    </TouchableOpacity>
                  );
                })}
              </View>
              <TouchableOpacity
                style={[styles.modalPrimaryBtn, { backgroundColor: themeColors.primary, marginTop: 18 }]}
                onPress={() => setThemeModalVisible(false)}
              >
                <Text style={styles.modalPrimaryBtnText}>{isArabic ? 'تم وتطبيق الثيم ✓' : 'Done & Apply ✓'}</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Dedicated Security & Biometric Fingerprint Lock Modal */}
      <Modal
        visible={securityModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setSecurityModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View
            style={[
              styles.modalSheet,
              isDarkMode && { backgroundColor: themeColors.surface },
              { paddingBottom: Math.max(insets.bottom, 16) + 12 },
            ]}
          >
            <View style={[styles.modalHeader, isArabic && { flexDirection: 'row-reverse' }, isDarkMode && { borderBottomColor: themeColors.border }]}>
              <Text style={[styles.modalTitle, isDarkMode && { color: themeColors.textPrimary }]}>
                {isArabic ? '🔒 تأمين التطبيق بالبصمة والرقم السري' : '🔒 Fingerprint & PIN Security Lock'}
              </Text>
              <TouchableOpacity onPress={() => setSecurityModalVisible(false)} style={{ padding: 4 }}>
                <MaterialCommunityIcons name="close" size={22} color={isDarkMode ? themeColors.textPrimary : COLORS.textPrimary} />
              </TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={{ padding: 16 }}>
              {/* 1. Fingerprint / Biometric Login Toggle */}
              <View style={[styles.securityRowCard, isArabic && { flexDirection: 'row-reverse' }, isDarkMode && { backgroundColor: themeColors.surfaceSecondary, borderColor: themeColors.border }]}>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.securityRowTitle, isDarkMode && { color: themeColors.textPrimary }, isArabic && { textAlign: 'right' }]}>
                    {isArabic ? '👆 الدخول ببصمة الإصبع (Fingerprint)' : '👆 Fingerprint / Biometric Login'}
                  </Text>
                  <Text style={[styles.securityRowSub, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'طلب بصمة الإصبع عند فتح تطبيق مصروفي لحماية بياناتك المالية'
                      : 'Require fingerprint authentication when opening Masrofy'}
                  </Text>
                </View>
                <Switch
                  value={biometricEnabled}
                  onValueChange={(v) => setBiometricEnabled(v)}
                  trackColor={{ false: '#64748B', true: themeColors.primaryLight }}
                  thumbColor={biometricEnabled ? themeColors.primary : '#F8FAFC'}
                />
              </View>

              {/* 2. 1-Minute Background Auto-Lock Toggle */}
              <View style={[styles.securityRowCard, isArabic && { flexDirection: 'row-reverse' }, isDarkMode && { backgroundColor: themeColors.surfaceSecondary, borderColor: themeColors.border }]}>
                <View style={[{ flex: 1 }, isArabic && { alignItems: 'flex-end' }]}>
                  <Text style={[styles.securityRowTitle, isDarkMode && { color: themeColors.textPrimary }, isArabic && { textAlign: 'right' }]}>
                    {isArabic ? '⏱️ خروج وقفل تلقائي بعد دقيقة في الخلفية' : '⏱️ Auto-Lock After 1 Minute in Background'}
                  </Text>
                  <Text style={[styles.securityRowSub, isArabic && { textAlign: 'right' }]}>
                    {isArabic
                      ? 'إغلاق التطبيق وقفل الشاشة تلقائياً عند تركه في الخلفية لمدة دقيقة واحدة (60 ثانية)'
                      : 'Automatically lock the app if left in the background for 1 minute (60s)'}
                  </Text>
                </View>
                <Switch
                  value={autoLockAfterMinute}
                  onValueChange={(v) => setAutoLockAfterMinute(v)}
                  trackColor={{ false: '#64748B', true: themeColors.primaryLight }}
                  thumbColor={autoLockAfterMinute ? themeColors.primary : '#F8FAFC'}
                />
              </View>

              {/* 3. Test Fingerprint / Lock App Now Button */}
              {biometricHardwareAvailable && (
                <TouchableOpacity
                  style={[styles.modalPrimaryBtn, { backgroundColor: '#0284C7', marginBottom: 14, flexDirection: isArabic ? 'row-reverse' : 'row' }]}
                  onPress={async () => {
                    const ok = await unlockAppWithBiometrics();
                    Alert.alert(
                      ok ? (isArabic ? 'تم التحقق بالبصمة بنجاح ✅' : 'Fingerprint Verified ✅') : (isArabic ? 'لم يكتمل التحقق' : 'Not Verified'),
                      ok
                        ? (isArabic ? 'مستشعر البصمة يعمل بنجاح لتأمين تطبيق مصروفي.' : 'Fingerprint authentication is working properly.')
                        : (isArabic ? 'تم إلغاء البصمة أو لم يتم التعرف عليها.' : 'Fingerprint scan was cancelled or not recognized.')
                    );
                  }}
                >
                  <MaterialCommunityIcons name="fingerprint" size={20} color="#FFFFFF" />
                  <Text style={styles.modalPrimaryBtnText}>
                    {isArabic ? 'فحص وتجربة البصمة الآن 👆' : 'Test Fingerprint Sensor Now 👆'}
                  </Text>
                </TouchableOpacity>
              )}

              {/* 4. Custom App Password / PIN Code (Independent from Device Unlock PIN, alongside Fingerprint) */}
              <Text style={[styles.securityRowTitle, { marginTop: 6, marginBottom: 4 }, isDarkMode && { color: themeColors.textPrimary }, isArabic && { textAlign: 'right' }]}>
                {isArabic ? '🔑 كلمة سر أو PIN خاص بمصروفي (مستقل عن قفل الجهاز)' : '🔑 Custom Masrofy Password or PIN (Independent of Device Lock)'}
              </Text>
              <Text style={[styles.securityRowSub, { marginBottom: 8 }, isArabic && { textAlign: 'right' }]}>
                {isArabic
                  ? 'عيّن رمز PIN أو كلمة سر خاصة بالتطبيق فقط ومختلفة عن رمز فتح الهاتف (تظل البصمة تعمل كالمعتاد):'
                  : 'Set a custom PIN or password exclusively for Masrofy, separate from your phone lock (Fingerprint stays active):'}
              </Text>

              {/* Mode Switcher: PIN vs Password */}
              <View style={{ flexDirection: isArabic ? 'row-reverse' : 'row', gap: 8, marginBottom: 10 }}>
                <TouchableOpacity
                  style={{
                    flex: 1,
                    paddingVertical: 8,
                    borderRadius: 10,
                    alignItems: 'center',
                    backgroundColor: secretMode === 'pin' ? themeColors.primary : (isDarkMode ? themeColors.surfaceSecondary : '#F1F5F9'),
                    borderWidth: 1,
                    borderColor: secretMode === 'pin' ? themeColors.primaryDark : (isDarkMode ? themeColors.border : '#CBD5E1'),
                  }}
                  onPress={() => setSecretMode('pin')}
                >
                  <Text style={{ fontSize: 12, fontWeight: '800', color: secretMode === 'pin' ? '#FFFFFF' : (isDarkMode ? themeColors.textSecondary : '#475569') }}>
                    {isArabic ? '🔢 رمز PIN (أرقام)' : '🔢 PIN Code (Digits)'}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={{
                    flex: 1,
                    paddingVertical: 8,
                    borderRadius: 10,
                    alignItems: 'center',
                    backgroundColor: secretMode === 'password' ? themeColors.primary : (isDarkMode ? themeColors.surfaceSecondary : '#F1F5F9'),
                    borderWidth: 1,
                    borderColor: secretMode === 'password' ? themeColors.primaryDark : (isDarkMode ? themeColors.border : '#CBD5E1'),
                  }}
                  onPress={() => setSecretMode('password')}
                >
                  <Text style={{ fontSize: 12, fontWeight: '800', color: secretMode === 'password' ? '#FFFFFF' : (isDarkMode ? themeColors.textSecondary : '#475569') }}>
                    {isArabic ? '🔤 كلمة سر (حروف وأرقام)' : '🔤 Password (Letters & Digits)'}
                  </Text>
                </TouchableOpacity>
              </View>

              <View style={{ position: 'relative' }}>
                <TextInput
                  style={[
                    styles.pinInputBox,
                    { paddingLeft: isArabic ? 40 : 12, paddingRight: isArabic ? 12 : 40 },
                    isArabic && { textAlign: 'right' },
                    isDarkMode && { color: themeColors.textPrimary, borderColor: themeColors.border, backgroundColor: themeColors.surfaceSecondary },
                  ]}
                  placeholder={
                    secretMode === 'pin'
                      ? (isArabic ? 'أدخل رمز PIN (4 إلى 12 رقم)' : 'Enter PIN (4 to 12 digits)')
                      : (isArabic ? 'أدخل كلمة السر الخاصة بمصروفي (4 أحرف فأكثر)' : 'Enter custom password (4+ chars)')
                  }
                  placeholderTextColor={COLORS.textMuted}
                  keyboardType={secretMode === 'pin' ? 'numeric' : 'default'}
                  maxLength={secretMode === 'pin' ? 12 : 32}
                  secureTextEntry={!showSecretChars}
                  autoCapitalize="none"
                  value={pinInput}
                  onChangeText={setPinInput}
                />
                <TouchableOpacity
                  onPress={() => setShowSecretChars((v) => !v)}
                  style={{ position: 'absolute', top: 10, [isArabic ? 'left' : 'right']: 10, padding: 2 }}
                >
                  <MaterialCommunityIcons
                    name={showSecretChars ? 'eye-off-outline' : 'eye-outline'}
                    size={20}
                    color={isDarkMode ? themeColors.textSecondary : '#64748B'}
                  />
                </TouchableOpacity>
              </View>

              <TextInput
                style={[
                  styles.pinInputBox,
                  isArabic && { textAlign: 'right' },
                  isDarkMode && { color: themeColors.textPrimary, borderColor: themeColors.border, backgroundColor: themeColors.surfaceSecondary },
                ]}
                placeholder={
                  secretMode === 'pin'
                    ? (isArabic ? 'تأكيد رمز الـ PIN' : 'Confirm PIN')
                    : (isArabic ? 'تأكيد كلمة السر' : 'Confirm Password')
                }
                placeholderTextColor={COLORS.textMuted}
                keyboardType={secretMode === 'pin' ? 'numeric' : 'default'}
                maxLength={secretMode === 'pin' ? 12 : 32}
                secureTextEntry={!showSecretChars}
                autoCapitalize="none"
                value={pinConfirmInput}
                onChangeText={setPinConfirmInput}
              />

              <View style={{ flexDirection: isArabic ? 'row-reverse' : 'row', gap: 8 }}>
                <TouchableOpacity
                  style={[styles.modalPrimaryBtn, { flex: 1, backgroundColor: themeColors.primary }]}
                  onPress={async () => {
                    const clean = (pinInput || '').trim();
                    const confirmClean = (pinConfirmInput || '').trim();
                    if (clean) {
                      if (clean.length < 4) {
                        Alert.alert(
                          isArabic ? 'تنبيه' : 'Alert',
                          isArabic ? 'يجب أن لا تقل كلمة السر أو الرمز عن 4 خانات' : 'PIN / Password must be at least 4 characters'
                        );
                        return;
                      }
                      if (secretMode === 'pin' && !/^\d+$/.test(clean)) {
                        Alert.alert(
                          isArabic ? 'تنبيه' : 'Alert',
                          isArabic ? 'رمز الـ PIN يجب أن يحتوي على أرقام فقط (أو اختر وضع «كلمة سر»)' : 'PIN must contain digits only (or switch to Password mode)'
                        );
                        return;
                      }
                      if (clean !== confirmClean) {
                        Alert.alert(
                          isArabic ? 'عدم تطابق' : 'Mismatch',
                          isArabic ? 'كلمة السر / الرمز غير متطابق مع خانة التأكيد، يرجى المراجعة.' : 'PIN / Password and confirmation do not match.'
                        );
                        return;
                      }
                    }
                    await setOrUpdateAppPin(clean);
                    Alert.alert(
                      isArabic ? 'تم الحفظ بنجاح 🔒' : 'Saved Successfully 🔒',
                      clean
                        ? (isArabic
                            ? 'تم حفظ كلمة السر / الرمز الخاص بتطبيق مصروفي (مستقل عن رمز الهاتف) مع استمرار عمل البصمة.'
                            : 'Custom Masrofy PIN/Password saved (independent of your phone lock) while keeping Fingerprint active.')
                        : (isArabic ? 'تم إزالة كلمة السر الخاصة والاكتفاء بالبصمة / قفل الهاتف.' : 'Custom password removed.')
                    );
                  }}
                >
                  <MaterialCommunityIcons name="lock-check-outline" size={18} color="#FFFFFF" />
                  <Text style={styles.modalPrimaryBtnText}>{isArabic ? 'حفظ كلمة السر / PIN' : 'Save PIN / Password'}</Text>
                </TouchableOpacity>

                {(appPin || (biometricEnabled && biometricHardwareAvailable)) && (
                  <TouchableOpacity
                    style={[styles.modalPrimaryBtn, { backgroundColor: '#334155', paddingHorizontal: 14 }]}
                    onPress={() => {
                      setSecurityModalVisible(false);
                      lockAppNow();
                    }}
                  >
                    <MaterialCommunityIcons name="lock" size={18} color="#FFFFFF" />
                    <Text style={styles.modalPrimaryBtnText}>{isArabic ? 'قفل الآن' : 'Lock Now'}</Text>
                  </TouchableOpacity>
                )}
              </View>

              {!!appPin && (
                <TouchableOpacity
                  style={{ marginTop: 10, alignItems: 'center', paddingVertical: 6 }}
                  onPress={async () => {
                    await setOrUpdateAppPin('');
                    setPinInput('');
                    setPinConfirmInput('');
                    Alert.alert(
                      isArabic ? 'تم الإلغاء' : 'Removed',
                      isArabic ? 'تم حذف كلمة السر الخاصة بمصروفي.' : 'Custom Masrofy password has been removed.'
                    );
                  }}
                >
                  <Text style={{ color: '#DC2626', fontSize: 12, fontWeight: '800' }}>
                    {isArabic ? '🗑️ حذف كلمة السر الخاصة بمصروفي' : '🗑️ Remove Custom Masrofy Password'}
                  </Text>
                </TouchableOpacity>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#E2E8F0', // Light gray background instead of white
  },
  header: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 14,
    backgroundColor: '#CBD5E1',
    borderBottomWidth: 1,
    borderBottomColor: '#94A3B8',
    alignItems: 'center',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
  },
  scrollContent: {
    padding: 16,
    backgroundColor: '#E2E8F0',
  },
  sectionHeader: {
    fontSize: 13,
    fontWeight: '800',
    color: '#334155',
    marginBottom: 10,
    marginTop: 14,
    textAlign: 'left',
  },
  languageCard: {
    minHeight: 74,
    justifyContent: 'center',
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 16,
    marginBottom: 10,
    borderWidth: 1.5,
  },
  langButtonsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  langBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: '#144272',
    borderWidth: 1.5,
    borderColor: '#1E5696',
  },
  langBtnActive: {
    backgroundColor: '#FFFFFF',
    borderColor: '#7DD3FC',
  },
  langBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#E0F2FE',
  },
  langBtnTextActive: {
    color: '#0A2647',
    fontWeight: '900',
  },
  settingItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 78,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 16,
    marginBottom: 10,
    borderWidth: 1.5,
  },
  dangerItem: {
    borderColor: '#93C5FD',
  },
  settingRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  iconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  settingTitle: {
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '800',
    flexShrink: 1,
  },
  settingSubtitle: {
    fontSize: 10.5,
    lineHeight: 15.5,
    marginTop: 3,
    flexShrink: 1,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.6)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '88%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  modalTitle: {
    fontSize: 15.5,
    fontWeight: '900',
    color: '#0F172A',
  },
  modalPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: 12,
  },
  modalPrimaryBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 13,
  },
  securityRowCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    padding: 12,
    borderRadius: 14,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    marginBottom: 10,
  },
  securityRowTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
  },
  securityRowSub: {
    fontSize: 11,
    lineHeight: 16,
    color: '#64748B',
    marginTop: 2,
  },
  pinInputBox: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    marginBottom: 10,
    backgroundColor: '#FFFFFF',
  },
  aboutCard: {
    backgroundColor: '#9F1239',
    borderRadius: 22,
    padding: 22,
    minHeight: 185,
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#FB7185',
    width: '100%',
  },
  aboutHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
    width: '100%',
  },
  aboutLogo: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  aboutName: {
    fontSize: 15.5,
    fontWeight: '900',
    color: '#FFFFFF',
    lineHeight: 22,
  },
  aboutVersion: {
    fontSize: 12,
    color: '#E2E8F0',
    marginTop: 3,
    fontWeight: '700',
  },
  aboutDivider: {
    height: 1,
    backgroundColor: '#BE123C',
    marginVertical: 12,
    width: '100%',
  },
  aboutDesc: {
    fontSize: 12.5,
    lineHeight: 20,
    color: '#FFFFFF',
    fontWeight: '600',
  },
});
