import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { ChevronRight, Headset, MessageSquarePlus, MessagesSquare, Phone, Send } from 'lucide-react-native';
import { Button } from '../../components/ui/Button';
import { useTheme } from '../../theme/ThemeContext';
import type { Conversation } from './model';

export const statusLabel = { waiting: 'Javob kutilmoqda', active: 'Operator bilan', closed: 'Yopilgan' };

/** The brand colour, faint: the support corner's own background. */
export function useSupportTint() {
  const { isDark } = useTheme();
  return { tint: isDark ? 'rgba(194, 155, 255, 0.12)' : 'rgba(142, 59, 235, 0.08)', edge: isDark ? 'rgba(194, 155, 255, 0.28)' : 'rgba(142, 59, 235, 0.22)' };
}

/** The help desk's front: who answers, how to start, and the shop's other ways to reach it. */
export function SupportIntro({ onNew, phone, telegram, onContact }: { onNew: () => void; phone: string | null; telegram: string | null; onContact: (uri: string) => void }) {
  const { colors } = useTheme(), { tint, edge } = useSupportTint();
  return <View style={[styles.intro, { backgroundColor: tint, borderColor: edge }]}>
    <View style={styles.introRow}>
      <View style={[styles.introIcon, { backgroundColor: colors.primaryAction }]}><Headset size={24} color={colors.primaryActionText} /></View>
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={[styles.introTitle, { color: colors.text }]}>Yordam markazi</Text>
        <Text style={{ color: colors.textSecondary, lineHeight: 20 }}>Savol yoki muammo bo‘lsa, yozing: operator shu yerda javob beradi. Yozishmalar saqlanadi.</Text>
      </View>
    </View>
    <Button title="Yangi murojaat" icon={<MessageSquarePlus size={18} color={colors.primaryActionText} />} onPress={onNew} />
    {phone || telegram ? <View style={styles.contacts}>
      {phone ? <View style={{ flex: 1 }}><Button title="Telefon" size="sm" variant="secondary" icon={<Phone size={16} color={colors.text} />} onPress={() => onContact('tel:' + phone)} /></View> : null}
      {telegram ? <View style={{ flex: 1 }}><Button title="Telegram" size="sm" variant="secondary" icon={<Send size={16} color={colors.text} />} onPress={() => onContact('https://t.me/' + telegram)} /></View> : null}
    </View> : null}
  </View>;
}

function StatusPill({ status }: { status: Conversation['status'] }) {
  const { colors, isDark } = useTheme();
  // On the light pastel surfaces the plain amber and green are too faint to read, so their darker shades are used.
  const tone = status === 'waiting' ? { bg: colors.warningSurface, fg: isDark ? colors.warning : '#B45309' }
    : status === 'active' ? { bg: colors.successSurface, fg: isDark ? colors.success : '#047857' } : { bg: colors.surfaceSecondary, fg: colors.textSecondary };
  return <View style={[styles.pill, { backgroundColor: tone.bg }]}><Text style={[styles.pillText, { color: tone.fg }]}>{statusLabel[status]}</Text></View>;
}

const updatedAt = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tashkent' });
};

/** One conversation: its subject, where it stands, when it last moved, and how many replies are unread. */
export function ConversationRow({ item, operator, onOpen }: { item: Conversation; operator: boolean; onOpen: () => void }) {
  const { colors } = useTheme(), { tint } = useSupportTint();
  return <TouchableOpacity accessibilityRole="button" accessibilityLabel={item.subject + ': yozishmalarni ochish'} onPress={onOpen} activeOpacity={0.8}
    style={[styles.row, { borderColor: item.unread_count ? colors.primaryAction : colors.border, backgroundColor: colors.surface }]}>
    <View style={[styles.rowIcon, { backgroundColor: tint }]}><MessagesSquare size={18} color={colors.primaryAction} /></View>
    <View style={{ flex: 1, gap: 6 }}>
      <Text numberOfLines={1} style={[styles.rowTitle, { color: colors.text }]}>{item.subject}</Text>
      <View style={styles.rowMeta}>
        <StatusPill status={item.status} />
        <Text style={[styles.rowTime, { color: colors.textMuted }]}>{updatedAt(item.updated_at)}</Text>
      </View>
      {operator ? <Text style={{ color: colors.textSecondary }}>{item.name} · {item.language.toUpperCase()}</Text> : null}
    </View>
    {item.unread_count ? <View accessibilityLabel={item.unread_count + ' ta yangi javob'} style={[styles.badge, { backgroundColor: colors.primaryAction }]}>
      <Text style={[styles.badgeText, { color: colors.primaryActionText }]}>{item.unread_count}</Text>
    </View> : <ChevronRight size={18} color={colors.textMuted} />}
  </TouchableOpacity>;
}

const styles = StyleSheet.create({
  intro: { borderWidth: 1, borderRadius: 16, padding: 16, gap: 14 },
  introRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  introIcon: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  introTitle: { fontSize: 18, fontWeight: '700' },
  contacts: { flexDirection: 'row', gap: 10 },
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  pillText: { fontSize: 12, fontWeight: '600' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 14, padding: 14 },
  rowIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  rowTitle: { fontSize: 16, fontWeight: '700' },
  rowMeta: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  rowTime: { fontSize: 12 },
  badge: { minWidth: 24, height: 24, borderRadius: 12, paddingHorizontal: 7, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 12, fontWeight: '700' },
});
