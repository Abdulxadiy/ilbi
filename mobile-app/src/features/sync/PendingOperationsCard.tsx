import { useCallback, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { AlertTriangle, ChevronRight } from 'lucide-react-native';
import { listFinancialIntents } from '../../api/financialIdentity';
import { useAppNavigation } from '../../navigation/useAppNavigation';
import { useTheme } from '../../theme/ThemeContext';
import { useAuth } from '../auth/AuthContext';
import { outboxManager } from './outbox';

/** A sale or payment whose result is not known yet. The journal now lives in Settings, so the home screen points at it. */
export function PendingOperationsCard() {
  const { user, activeTenant } = useAuth(), { colors } = useTheme(), navigation = useAppNavigation();
  const [pending, setPending] = useState({ scope: '', count: 0 });
  const userId = user?.id, tenantId = activeTenant?.id, scope = `${userId}|${tenantId}`;
  useFocusEffect(useCallback(() => {
    let active = true;
    if (userId && tenantId) {
      void Promise.all([listFinancialIntents(userId, tenantId), outboxManager.getQueue()])
        .then(([intents, legacy]) => { if (active) setPending({ scope, count: intents.length + legacy.filter(row => row.status !== 'completed').length }); })
        .catch(() => { if (active) setPending({ scope, count: 0 }); });
    }
    return () => { active = false; };
  }, [userId, tenantId, scope]));
  const count = pending.scope === scope ? pending.count : 0;
  if (!count) return null;
  return <TouchableOpacity accessibilityRole="button" accessibilityLabel={`${count} ta amal natijasi tekshirilmagan. Amallar jurnalini ochish`}
    onPress={() => navigation.navigate('Sync')} style={[styles.card, { borderColor: colors.warning, backgroundColor: colors.warningSurface }]}>
    <AlertTriangle size={20} color={colors.warning} />
    <View style={{ flex: 1 }}>
      <Text style={[styles.title, { color: colors.text }]}>{count} ta amal natijasi tekshirilmagan</Text>
      <Text style={{ color: colors.textSecondary }}>Server javobi kelmagan. Tekshirish uchun bosing.</Text>
    </View>
    <ChevronRight size={18} color={colors.textSecondary} />
  </TouchableOpacity>;
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 14, padding: 14, marginBottom: 16 },
  title: { fontSize: 15, fontWeight: '700' },
});
