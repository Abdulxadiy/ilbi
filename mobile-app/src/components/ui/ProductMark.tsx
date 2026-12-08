import React from 'react';
import { StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { useTheme } from '../../theme/ThemeContext';

// A product without a photo shows the first letters of its name on a colour of its own.
// The same name always gets the same colour (as on the web till), so cashiers learn them.

export function productInitials(name: unknown): string {
  const clean = (word: string) => word.replace(/^[^\p{L}\p{N}]+/u, '');
  const words = String(name ?? '').trim().split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word));
  if (!words.length) return '?';
  const letters = words.length > 1
    ? ([...clean(words[0])][0] || '') + ([...clean(words[1])][0] || '')
    : [...clean(words[0])].slice(0, 2).join('');
  return letters.toLocaleUpperCase('uz') || '?';
}

export function productHue(name: unknown): number {
  let hash = 0;
  for (const char of String(name ?? '')) hash = (hash * 31 + (char.codePointAt(0) || 0)) >>> 0;
  return hash % 360;
}

export const ProductMark: React.FC<{ name: string; style?: StyleProp<ViewStyle>; fontSize?: number }> = ({ name, style, fontSize = 15 }) => {
  const { isDark } = useTheme();
  const hue = productHue(name);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.box, style, { backgroundColor: isDark ? `hsl(${hue}, 32%, 22%)` : `hsl(${hue}, 72%, 93%)` }]}
    >
      <Text style={[styles.text, { fontSize, color: isDark ? `hsl(${hue}, 85%, 84%)` : `hsl(${hue}, 60%, 27%)` }]}>
        {productInitials(name)}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center' },
  text: { fontWeight: '800', letterSpacing: 0.3 },
});
