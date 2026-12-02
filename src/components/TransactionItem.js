import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Alert, Modal, Image } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { COLORS, SHADOWS } from '../constants/theme';
import { getCategoryById, getPaymentMethodById } from '../constants/categories';
import { useExpense, getGracePeriodStats } from '../context/ExpenseContext';

export const TransactionItem = ({ item, onEdit, onDelete }) => {
  const [receiptPreviewVisible, setReceiptPreviewVisible] = useState(false);
  const {
    deleteTransaction,
    currency,
    formatAmount,
    language,
    isArabic,
    getCategory,
    getAccountById,
    isCreditCardMethod,
    settleCreditCardTransaction,
    unsettleCreditCardTransaction,
    isDarkMode,
    themeColors,
  } = useExpense();
  const category = getCategory ? getCategory(item.categoryId) : getCategoryById(item.categoryId, language);
  const isIncome = item.type === 'income';

  const payment = getAccountById ? getAccountById(item.paymentMethod) : getPaymentMethodById(item.paymentMethod, language);
  const isSwitch = item.type === 'switch' || item.categoryId === 'switch';
  const isCcPaid = item.type === 'cc_pyd' || item.categoryId === 'cc_pyd';
  const isCcPurchase = !isIncome && !isSwitch && !isCcPaid && (isCreditCardMethod ? isCreditCardMethod(item.paymentMethod) : (item.paymentMethod === 'cc_ar' || item.paymentMethod === 'cc_ca'));
  const grace = isCcPurchase ? getGracePeriodStats(item.date, item.dueDate) : null;

  let paymentLabel = payment?.displayName || item.paymentMethod;
  if (isCcPaid) {
    const targetAcc = getAccountById && item.targetCard ? getAccountById(item.targetCard) : null;
    const targetName = targetAcc
      ? targetAcc.displayName
      : item.targetCard === 'cc_ca'
      ? (isArabic ? 'أجريكول (CC CA)' : 'Crédit Agricole')
      : (isArabic ? 'العربي (CC AR)' : 'Arab Bank');
    paymentLabel = `${payment?.displayShort || paymentLabel} ➡️ ${targetName}`;
  } else if (isSwitch) {
    const toAcc = getAccountById && item.toAccount ? getAccountById(item.toAccount) : null;
    const toName = toAcc
      ? toAcc.displayShort
      : item.toAccount === 'csh'
      ? (isArabic ? 'كاش' : 'Cash')
      : (isArabic ? 'DC / بنك' : 'DC Bank');
    paymentLabel = `${payment?.displayShort || paymentLabel} ➡️ ${toName}`;
  }

  const handleSettlePress = () => {
    const cardObj = getAccountById ? getAccountById(item.paymentMethod) : null;
    const cardName = cardObj?.displayName || item.paymentMethod;
    const txTitle = item.note || category.displayName;

    Alert.alert(
      isArabic ? 'سداد معاملة كارت الائتمان 💳' : 'Settle Credit Card Transaction 💳',
      isArabic
        ? `المعاملة: ${txTitle}\nالقيمة: ${formatAmount(item.amount)} ${currency.symbol}\nالكارت: ${cardName}\n\nاختر الحساب المراد خصم مبلغ السداد منه:`
        : `Transaction: ${txTitle}\nAmount: ${formatAmount(item.amount)} ${currency.symbol}\nCard: ${cardName}\n\nSelect source account:`,
      [
        { text: isArabic ? 'إلغاء' : 'Cancel', style: 'cancel' },
        {
          text: isArabic ? 'خصم من البنك (DC) 🏦' : 'Pay from DC Bank 🏦',
          onPress: async () => {
            if (settleCreditCardTransaction) {
              await settleCreditCardTransaction(item, 'dc');
              Alert.alert(
                isArabic ? 'تم السداد بنجاح 🎉' : 'Settled Successfully 🎉',
                isArabic
                  ? `تم تسجيل سداد بقيمة ${formatAmount(item.amount)} ${currency.symbol} مخصومة من البنك (DC) وتخفيض مديونية البطاقة فورياً.`
                  : `Payment of ${formatAmount(item.amount)} ${currency.symbol} recorded from DC Bank.`
              );
            }
          },
        },
        {
          text: isArabic ? 'خصم من الكاش (Cash) 💵' : 'Pay from Cash 💵',
          onPress: async () => {
            if (settleCreditCardTransaction) {
              await settleCreditCardTransaction(item, 'csh');
              Alert.alert(
                isArabic ? 'تم السداد بنجاح 🎉' : 'Settled Successfully 🎉',
                isArabic
                  ? `تم تسجيل سداد بقيمة ${formatAmount(item.amount)} ${currency.symbol} مخصومة من الكاش وتخفيض مديونية البطاقة فورياً.`
                  : `Payment of ${formatAmount(item.amount)} ${currency.symbol} recorded from Cash.`
              );
            }
          },
        },
      ]
    );
  };

  const handleUnsettlePress = () => {
    Alert.alert(
      isArabic ? 'معاملة مسددة ✓' : 'Settled Transaction ✓',
      isArabic
        ? `هذه المعاملة مسددة بالفعل بقيمة ${formatAmount(item.amount)} ${currency.symbol}.\nهل ترغب في إلغاء سدادها وإعادتها كمديونية مستحقة؟`
        : `This transaction is already settled. Would you like to revert its settlement?`,
      [
        { text: isArabic ? 'إغلاق' : 'Close', style: 'cancel' },
        {
          text: isArabic ? 'إلغاء السداد ↩️' : 'Revert Settlement ↩️',
          style: 'destructive',
          onPress: async () => {
            if (unsettleCreditCardTransaction) {
              await unsettleCreditCardTransaction(item);
              Alert.alert(
                isArabic ? 'تم الإلغاء' : 'Reverted',
                isArabic ? 'تم إلغاء سداد المعاملة وإعادتها كمستحق في الكارت.' : 'Settlement has been reverted.'
              );
            }
          },
        },
      ]
    );
  };

  const handleDelete = () => {
    const noteLineAr = item.note ? `\n• الملاحظة: ${item.note}` : '';
    const noteLineEn = item.note ? `\n• Note: ${item.note}` : '';
    Alert.alert(
      isArabic ? '⚠️ تحذير هام قبل حذف المعاملة' : '⚠️ Warning: Delete Transaction',
      isArabic
        ? `أنت على وشك حذف هذه المعاملة نهائياً:\n• البند: ${category.displayName}\n• المبلغ: ${formatAmount(item.amount)} ${currency.symbol}\n• التاريخ: ${item.date || ''}${noteLineAr}\n\n⚠️ سيؤثر الحذف فوراً على أرصدتك المتبقية وتقاريرك الشهرية ولا يمكن التراجع عنه. هل أنت متأكد تماماً؟`
        : `You are about to permanently delete this transaction:\n• Category: ${category.displayName}\n• Amount: ${formatAmount(item.amount)} ${currency.symbol}\n• Date: ${item.date || ''}${noteLineEn}\n\n⚠️ This will immediately alter your balances and reports and cannot be undone. Are you sure?`,
      [
        { text: isArabic ? 'تراجع (إلغاء)' : 'Cancel', style: 'cancel' },
        {
          text: isArabic ? 'نعم، احذف نهائياً' : 'Yes, Delete Permanently',
          style: 'destructive',
          onPress: () => (onDelete ? onDelete(item) : deleteTransaction(item.id)),
        },
      ]
    );
  };

  const formattedTime = (() => {
    if (item.time) return item.time;
    const ts = item.createdAt;
    if (!ts) return '';
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return '';
    let hours = d.getHours();
    const mins = String(d.getMinutes()).padStart(2, '0');
    const isPm = hours >= 12;
    hours = hours % 12 || 12;
    const period = isArabic ? (isPm ? 'م' : 'ص') : (isPm ? 'PM' : 'AM');
    return `${hours}:${mins} ${period}`;
  })();

  const dateTimeText = formattedTime ? `${item.date} • ${formattedTime}` : item.date;

  return (
    <View style={[styles.card, SHADOWS.small, isArabic && { flexDirection: 'row-reverse' }, isDarkMode && { backgroundColor: themeColors.surface, borderColor: themeColors.border }]}>
      {/* Category Icon */}
      <View
        style={[
          styles.iconContainer,
          { backgroundColor: isDarkMode ? themeColors.primaryLight : category.bgColor },
          isDarkMode && { borderWidth: 1, borderColor: themeColors.border },
        ]}
      >
        <MaterialCommunityIcons name={category.icon} size={18} color={isDarkMode ? themeColors.primary : category.color} />
      </View>

      {/* Main Details (Flexible middle column, never overlaps) */}
      <View style={[styles.detailsContainer, isArabic ? { alignItems: 'flex-end', marginRight: 10 } : { alignItems: 'flex-start', marginLeft: 10 }]}>
        <Text style={[styles.categoryName, isDarkMode && { color: themeColors.textPrimary }]} numberOfLines={1} adjustsFontSizeToFit={true} minimumFontScale={0.8}>
          {category.displayName}
        </Text>

        {item.note ? (
          <Text style={[styles.noteText, isDarkMode && { color: themeColors.textSecondary }]} numberOfLines={1} adjustsFontSizeToFit={true} minimumFontScale={0.8}>
            {item.note}
          </Text>
        ) : null}

        <View style={[styles.metaRow, isArabic && { flexDirection: 'row-reverse' }]}>
          <Text style={[styles.dateText, isDarkMode && { color: themeColors.textMuted }]}>{dateTimeText}</Text>
          <View style={[styles.dot, isDarkMode && { backgroundColor: themeColors.border }]} />
          <Text style={[styles.paymentMethodText, isDarkMode && { color: themeColors.textSecondary }]} numberOfLines={1} adjustsFontSizeToFit={true} minimumFontScale={0.75}>{paymentLabel}</Text>
        </View>

        {grace && (
          <Text style={styles.graceText} numberOfLines={1} adjustsFontSizeToFit={true} minimumFontScale={0.75}>
            {isArabic
              ? `سداد ${grace.dueDate} (${grace.remainingGraceDays} يوم متبقي)`
              : `Due ${grace.dueDate} (${grace.remainingGraceDays}d left)`}
          </Text>
        )}

        {item.receiptUri && (
          <TouchableOpacity
            onPress={() => setReceiptPreviewVisible(true)}
            style={{
              flexDirection: isArabic ? 'row-reverse' : 'row',
              alignItems: 'center',
              gap: 4,
              marginTop: 4,
              paddingHorizontal: 8,
              paddingVertical: 3,
              borderRadius: 6,
              backgroundColor: isDarkMode ? themeColors.primaryLight : '#ECFDF5',
              borderWidth: 1,
              borderColor: isDarkMode ? 'rgba(0, 230, 118, 0.35)' : '#6EE7B7',
            }}
          >
            <MaterialCommunityIcons name="receipt" size={12} color={isDarkMode ? themeColors.primary : '#059669'} />
            <Text style={{ fontSize: 10, fontWeight: '800', color: isDarkMode ? themeColors.primary : '#059669' }}>
              {isArabic ? 'عرض صورة الفاتورة 🧾' : 'View Receipt 🧾'}
            </Text>
          </TouchableOpacity>
        )}

        {isCcPurchase && (
          <View style={[styles.settleActionRow, isArabic && { flexDirection: 'row-reverse' }]}>
            {item.isPaid ? (
              <TouchableOpacity
                style={[styles.settledBadge, isDarkMode && { backgroundColor: themeColors.primaryLight, borderColor: 'rgba(0, 230, 118, 0.35)' }, isArabic && { flexDirection: 'row-reverse' }]}
                onPress={handleUnsettlePress}
                activeOpacity={0.7}
              >
                <MaterialCommunityIcons name="check-circle" size={12} color={isDarkMode ? themeColors.primary : '#15803D'} />
                <Text style={[styles.settledBadgeText, isDarkMode && { color: themeColors.primary }]}>
                  {isArabic ? 'مسددة ✓' : 'Settled ✓'}
                </Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={[styles.settleButton, isDarkMode && { backgroundColor: themeColors.surfaceSecondary, borderColor: themeColors.border }, isArabic && { flexDirection: 'row-reverse' }]}
                onPress={handleSettlePress}
                activeOpacity={0.75}
              >
                <MaterialCommunityIcons name="credit-card-check-outline" size={13} color={isDarkMode ? themeColors.primary : '#1D4ED8'} />
                <Text style={[styles.settleButtonText, isDarkMode && { color: themeColors.primary }]}>
                  {isArabic ? 'سداد المعاملة 💳' : 'Settle 💳'}
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>

      {/* Amount and delete button (clean, dedicated column with zero overlapping) */}
      <View style={[styles.rightCol, isArabic ? { alignItems: 'flex-start' } : { alignItems: 'flex-end' }]}>
        <View style={[styles.amountRow, isArabic && { flexDirection: 'row-reverse' }]}>
          <Text
            style={[
              styles.amountText,
              {
                color: isDarkMode
                  ? (isIncome ? themeColors.income : themeColors.expense)
                  : (isIncome ? COLORS.incomeDark : COLORS.expense),
              },
            ]}
          >
            {isIncome ? '+' : '-'} {formatAmount(item.amount)}
          </Text>
          <Text style={[styles.currencySymbol, isDarkMode && { color: themeColors.textMuted }]}>{currency.symbol}</Text>
        </View>

        {/* Action buttons: Edit + Delete */}
        <View style={[styles.actionButtonsRow, isArabic && { flexDirection: 'row-reverse' }]}>
          {onEdit && (
            <TouchableOpacity
              onPress={() => onEdit(item)}
              hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
              style={[styles.editButton, isDarkMode && { backgroundColor: themeColors.infoLight }]}
              activeOpacity={0.6}
            >
              <MaterialCommunityIcons name="pencil-outline" size={14} color={isDarkMode ? themeColors.info : '#2563EB'} />
            </TouchableOpacity>
          )}
          <TouchableOpacity
            onPress={handleDelete}
            hitSlop={{ top: 8, bottom: 8, left: 6, right: 8 }}
            style={[styles.deleteButton, isDarkMode && { backgroundColor: themeColors.expenseLight }]}
            activeOpacity={0.6}
          >
            <MaterialCommunityIcons name="trash-can-outline" size={15} color={isDarkMode ? themeColors.expense : '#DC2626'} />
          </TouchableOpacity>
        </View>
      </View>

      {item.receiptUri && (
        <Modal visible={receiptPreviewVisible} transparent animationType="fade" onRequestClose={() => setReceiptPreviewVisible(false)}>
          <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.85)', justifyContent: 'center', alignItems: 'center', padding: 20 }}>
            <TouchableOpacity
              onPress={() => setReceiptPreviewVisible(false)}
              style={{ position: 'absolute', top: 45, right: 20, backgroundColor: '#FFFFFF', borderRadius: 20, padding: 6 }}
            >
              <MaterialCommunityIcons name="close" size={24} color="#0F172A" />
            </TouchableOpacity>
            <Image
              source={{ uri: item.receiptUri }}
              style={{ width: '95%', height: '75%', borderRadius: 16 }}
              resizeMode="contain"
            />
          </View>
        </Modal>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 14,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#F1F5F9',
    width: '100%',
  },
  iconContainer: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailsContainer: {
    flex: 1,
    justifyContent: 'center',
  },
  categoryName: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  noteText: {
    fontSize: 10.5,
    color: COLORS.textSecondary,
    marginTop: 1,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
    gap: 4,
  },
  dateText: {
    fontSize: 9.5,
    color: COLORS.textMuted,
    fontWeight: '500',
  },
  dot: {
    width: 3,
    height: 3,
    borderRadius: 1.5,
    backgroundColor: '#CBD5E1',
  },
  paymentMethodText: {
    fontSize: 9.5,
    color: COLORS.primaryDark,
    fontWeight: '600',
    flexShrink: 1,
  },
  graceText: {
    fontSize: 9,
    color: '#2563EB',
    fontWeight: '700',
    marginTop: 2,
  },
  rightCol: {
    justifyContent: 'center',
    minWidth: 70,
  },
  amountRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 2,
  },
  amountText: {
    fontSize: 13.5,
    fontWeight: '800',
  },
  currencySymbol: {
    fontSize: 10,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  actionButtonsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  editButton: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#DBEAFE',
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteButton: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: '#FEE2E2',
    alignItems: 'center',
    justifyContent: 'center',
  },
  settleActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 5,
  },
  settleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#EFF6FF',
    borderWidth: 1,
    borderColor: '#93C5FD',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 8,
    gap: 4,
  },
  settleButtonText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  settledBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: 8,
    gap: 4,
  },
  settledBadgeText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: '#15803D',
  },
});
