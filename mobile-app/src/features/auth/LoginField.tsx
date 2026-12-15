import React from 'react';
import { StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/tokens';
import { safeDisplayText } from '../../security/presentation';
import { noOutline, useFieldFocus } from '../../components/ui/fieldFocus';

interface LoginFieldProps extends TextInputProps {
  label: string;
  /** The label is still read out; only its line is left off, as where the screen already says it. */
  hideLabel?: boolean;
  icon?: LucideIcon;
  error?: string;
  suffix?: React.ReactNode;
  /** `sheet`: on the white sign-in sheet, tinted; `page`: on the grey page, white. */
  tone?: 'sheet' | 'page';
}

/** The sign-in screens' taller field: a tinted box with an icon, the app's focus ring and its error line. */
export function LoginField({ label, hideLabel = false, icon: Icon, error, suffix, tone = 'sheet', style, ...props }: LoginFieldProps) {
  const { colors, isDark } = useTheme();
  const focus = useFieldFocus({ error: Boolean(error), onFocus: props.onFocus, onBlur: props.onBlur });
  const passwordField = props.secureTextEntry || /parol|password/i.test(label);
  const shownError = error ? safeDisplayText(error, undefined, passwordField && props.value ? [props.value] : []) : undefined;
  const fill = error ? colors.dangerSurface : tone === 'page' ? colors.surface : isDark ? colors.surfaceSecondary : '#F7F6FA';
  const border = error ? colors.danger : isDark ? colors.border : '#DEDAE7';
  return (
    <View style={styles.wrap}>
      {hideLabel ? null : <Text style={[styles.label, { color: colors.text }]}>{label}</Text>}
      <View style={[styles.box, { backgroundColor: fill, borderColor: border }, focus.ring, suffix ? styles.withSuffix : null]}>
        {Icon ? <Icon size={20} color={focus.focused ? colors.primaryAction : colors.textSecondary} /> : null}
        <TextInput
          accessibilityLabel={label}
          placeholderTextColor={isDark ? '#A59FB8' : '#6B6580'}
          aria-invalid={Boolean(error)}
          style={[styles.input, { color: colors.text }, noOutline, style]}
          {...props}
          onFocus={focus.onFocus}
          onBlur={focus.onBlur}
          accessibilityHint={shownError || props.accessibilityHint}
        />
        {suffix}
      </View>
      {shownError ? (
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.error, { color: colors.danger }]}>{shownError}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  label: { fontSize: 14, lineHeight: 20, fontWeight: typography.weight.semibold },
  box: {
    minHeight: 54,
    borderRadius: 14,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
  },
  withSuffix: { paddingRight: 6 },
  input: { flex: 1, minWidth: 0, minHeight: 52, paddingVertical: 0, fontSize: 16 },
  error: { fontSize: 13, lineHeight: 18 },
});
