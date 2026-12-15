import { useState } from 'react';
import { Platform, type TextInputProps, type TextStyle, type ViewStyle } from 'react-native';
import { useTheme } from '../../theme/ThemeContext';

// React Native's types know only solid/dotted/dashed outlines; react-native-web passes `none` on to CSS.
const webOutline: { outlineStyle: string } = { outlineStyle: 'none' };
/** Browsers draw a square outline around a focused input; the field's own rounded border shows focus instead. */
export const noOutline: TextStyle = Platform.OS === 'web' ? webOutline as TextStyle : {};

/**
 * One focus look for every text field: the rounded box takes the brand colour (red while the field
 * has an error) with a soft halo. Put `ring` last in the box's style and pass the handlers to the input.
 */
export function useFieldFocus({ error = false, onFocus, onBlur }: { error?: boolean; onFocus?: TextInputProps['onFocus']; onBlur?: TextInputProps['onBlur'] } = {}) {
  const { colors, isDark } = useTheme();
  const [focused, setFocused] = useState(false);
  const halo = error ? 'rgba(239, 68, 68, 0.18)' : isDark ? 'rgba(194, 155, 255, 0.24)' : 'rgba(142, 59, 235, 0.16)';
  const ring: ViewStyle | undefined = focused ? { borderColor: error ? colors.danger : colors.primaryAction, boxShadow: `0 0 0 3px ${halo}` } : undefined;
  const handleFocus: NonNullable<TextInputProps['onFocus']> = event => { setFocused(true); onFocus?.(event); };
  const handleBlur: NonNullable<TextInputProps['onBlur']> = event => { setFocused(false); onBlur?.(event); };
  return { focused, ring, onFocus: handleFocus, onBlur: handleBlur };
}
