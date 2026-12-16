import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type GestureResponderEvent, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import { ShoppingCart } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';

type Props = Omit<PressableProps, 'style' | 'children' | 'onPress' | 'onLongPress'> & {
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  onPress?: ((event: GestureResponderEvent) => void) | null;
  onLongPress?: ((event: GestureResponderEvent) => void) | null;
  'aria-selected'?: boolean;
  /** The tab bar's web link; dropped, or the browser would reload the page on top of the tab change. */
  href?: string;
  /** Goods in the cart; the circle shows how many. */
  count: number;
};

/** "12", "1.5" or "99+": what the cart holds, on the circle's corner. */
export const cartCount = (count: number) => count > 99 ? '99+' : String(Number(count.toFixed(2)));

/**
 * The till in the middle of the bottom bar: a raised circle in the brand colour, so selling is always
 * the one obvious tap. It stays a tab (role, name "Savdo", selected state) like its neighbours.
 */
export function CartTabButton({ count, style, children: _children, href: _href, onPress, onLongPress, ...props }: Props) {
  const { colors, isDark } = useTheme();
  const focused = props['aria-selected'] === true;
  return <Pressable {...props} onPress={onPress ?? undefined} onLongPress={onLongPress ?? undefined} style={[style, styles.item]}>
    {({ pressed }) => <>
      <View style={[styles.circle, {
        backgroundColor: colors.primaryAction, borderColor: colors.surface,
        boxShadow: isDark ? '0 6px 16px rgba(0, 0, 0, 0.5)' : '0 8px 18px rgba(122, 42, 214, 0.38)',
      }, pressed && styles.pressed]}>
        <ShoppingCart size={24} color={colors.primaryActionText} strokeWidth={2.2} />
        {count > 0 ? <View style={[styles.badge, { backgroundColor: colors.text, borderColor: colors.surface }]}>
          <Text style={[styles.badgeText, { color: colors.surface }]} numberOfLines={1}>{cartCount(count)}</Text>
        </View> : null}
      </View>
      <Text style={[styles.label, { color: focused ? colors.primaryAction : colors.textSecondary }]} numberOfLines={1}>Savdo</Text>
    </>}
  </Pressable>;
}

const styles = StyleSheet.create({
  // Bottom-aligned like the other labels; the circle rises out of the bar, its centre on the bar's edge.
  item: { alignItems: 'center', justifyContent: 'flex-end', overflow: 'visible' },
  circle: { width: 58, height: 58, borderRadius: 29, borderWidth: 4, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  pressed: { transform: [{ scale: 0.95 }] },
  badge: { position: 'absolute', top: -4, right: -6, minWidth: 22, height: 22, borderRadius: 11, borderWidth: 2, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontSize: 11, fontWeight: '800' },
  // Taller than the bar: nothing may shrink, the overflow goes up.
  label: { fontSize: 11, lineHeight: 12, fontWeight: '700', marginTop: 2, flexShrink: 0 },
});
