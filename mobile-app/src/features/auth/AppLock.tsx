import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, BackHandler, Keyboard, Modal, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as LocalAuthentication from 'expo-local-authentication';
import { FingerprintPattern, KeyRound, LockKeyhole, ScanFace } from 'lucide-react-native';
import { useAuth } from './AuthContext';
import { activityKnown, idleFor, IDLE_LOCK_MS, markActive, restoreActivity, saveActivity } from './appActivity';
import { AccountGreeting } from './AccountGreeting';
import { Button } from '../../components/ui/Button';
import { IlbiLogo } from '../../components/brand/IlbiLogo';
import { useTheme } from '../../theme/ThemeContext';
import { spacing, typography } from '../../theme/tokens';
import { isDesignPreview } from '../../dev/preview';

type Biometric = 'fingerprint' | 'face' | 'other';

// Only a strong biometric opens the app: a fingerprint, or a face scan the phone
// trusts as much. The phone's own PIN does not, because others in a shop may know it.
async function availableBiometric(): Promise<Biometric | null> {
  if (Platform.OS === 'web') return null;
  try {
    if (await LocalAuthentication.getEnrolledLevelAsync() < LocalAuthentication.SecurityLevel.BIOMETRIC_STRONG) return null;
    const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
    if (types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) return 'fingerprint';
    if (types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)) return 'face';
    return 'other';
  } catch {
    return null;
  }
}

const unlockLabel: Record<Biometric, string> = {
  fingerprint: 'Barmoq izi bilan ochish',
  face: 'Yuz orqali ochish',
  other: 'Biometrika bilan ochish',
};
const unlockHint: Record<Biometric, string> = {
  fingerprint: 'Barmoq izingiz bilan oching yoki parol bilan qayta kiring.',
  face: 'Yuzingiz bilan oching yoki parol bilan qayta kiring.',
  other: 'Barmoq izi yoki yuz bilan oching, yoki parol bilan qayta kiring.',
};
const cancelled = ['user_cancel', 'system_cancel', 'app_cancel'];
const unavailable = ['not_enrolled', 'not_available', 'passcode_not_set'];

function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const { user, activeTenant, logout } = useAuth();
  const { colors, isDark } = useTheme();
  const [biometric, setBiometric] = useState<Biometric | null>(null);
  const [checking, setChecking] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const asked = useRef(false);

  const unlock = useCallback(async () => {
    setChecking(true);
    setMessage(null);
    try {
      const result = await LocalAuthentication.authenticateAsync({
        promptMessage: 'ILBI ilovasini ochish',
        cancelLabel: 'Bekor qilish',
        fallbackLabel: '',
        disableDeviceFallback: true,
        biometricsSecurityLevel: 'strong',
      });
      if (result.success) { onUnlock(); return; }
      if (cancelled.includes(result.error)) return;
      if (unavailable.includes(result.error)) {
        setBiometric(null);
        setMessage('Telefonda barmoq izi yoki yuz tekshiruvi endi sozlanmagan. Parol bilan qayta kiring.');
      } else if (result.error === 'lockout') {
        setMessage('Urinishlar ko‘p bo‘ldi, telefon tekshiruvni vaqtincha to‘xtatdi. Parol bilan qayta kiring.');
      } else {
        setMessage('Tasdiqlanmadi. Qayta urinib ko‘ring yoki parol bilan qayta kiring.');
      }
    } catch {
      setMessage('Tasdiqlanmadi. Qayta urinib ko‘ring yoki parol bilan qayta kiring.');
    } finally {
      setChecking(false);
    }
  }, [onUnlock]);

  useEffect(() => {
    let active = true;
    void availableBiometric().then(kind => {
      if (!active) return;
      setBiometric(kind);
      // The first check opens by itself; after a cancel the person presses the button.
      if (kind && !asked.current) { asked.current = true; void unlock(); }
    });
    return () => { active = false; };
  }, [unlock]);

  const signInAgain = async () => {
    setLeaving(true);
    setMessage(null);
    try { await logout(); }
    catch { setLeaving(false); setMessage('Hisobdan chiqib bo‘lmadi. Qayta urinib ko‘ring.'); }
  };

  const Icon = biometric === 'face' ? ScanFace : FingerprintPattern;
  // Greeted by name, with one large target for the fingerprint, as on the sign-in screen.
  const name = user?.first_name?.trim() || user?.username || '';
  return (
    <SafeAreaView edges={['top', 'bottom']} style={[styles.lock, { backgroundColor: colors.background }]} accessibilityViewIsModal>
      <View style={styles.logoRow}>
        <IlbiLogo height={36} />
      </View>
      <View style={styles.grow3} />
      <View style={[styles.lockedChip, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <LockKeyhole size={14} color={colors.textSecondary} />
        <Text accessibilityRole="header" style={[styles.lockedText, { color: colors.textSecondary }]}>Ilova qulflangan</Text>
      </View>
      <AccountGreeting name={name} detail={activeTenant?.name || ''} />
      <View style={styles.grow2} />
      {biometric ? (
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={unlockLabel[biometric]}
          accessibilityState={{ disabled: leaving, busy: checking }}
          disabled={leaving || checking}
          onPress={() => { void unlock(); }}
          style={styles.biometric}
        >
          <View style={[styles.biometricCircle, { backgroundColor: colors.surface, borderColor: colors.border, boxShadow: isDark ? '0 0 0 8px rgba(194, 155, 255, 0.12)' : '0 0 0 8px rgba(142, 59, 235, 0.08), 0 12px 28px rgba(60, 20, 110, 0.12)' }]}>
            {checking ? <ActivityIndicator color={colors.primaryAction} /> : <Icon size={52} strokeWidth={1.8} color={colors.primaryAction} />}
          </View>
          <Text style={[styles.biometricLabel, { color: colors.text }]}>{unlockLabel[biometric]}</Text>
        </TouchableOpacity>
      ) : null}
      <Text style={[styles.text, { color: colors.textSecondary }]}>
        ILBI 2 soat ishlatilmagani uchun qulflandi.{' '}
        {biometric ? unlockHint[biometric] : 'Davom etish uchun parol bilan qayta kiring.'}
      </Text>
      {message ? <Text accessibilityRole="alert" style={[styles.message, { color: colors.danger }]}>{message}</Text> : null}
      <View style={styles.grow2} />
      <Button
        title="Parol bilan qayta kirish"
        variant={biometric ? 'secondary' : 'primary'}
        size="lg"
        icon={<KeyRound size={18} color={biometric ? colors.primaryAction : colors.primaryActionText} />}
        loading={leaving}
        disabled={checking}
        onPress={() => { void signInAgain(); }}
        style={styles.passwordButton}
        fullWidth
      />
    </SafeAreaView>
  );
}

/**
 * Covers the app after two hours without a touch, in the foreground or not,
 * and also when the app is opened again after being closed for that long.
 * What lies under the cover keeps its place, so an unfinished sale stays open.
 */
export function AppLockGate({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const { colors } = useTheme();
  const signedIn = Boolean(user) && !isDesignPreview;
  // null until decided for this sign-in; nothing of the app is shown before that.
  const [locked, setLocked] = useState<boolean | null>(null);
  const userId = user?.id;

  useEffect(() => { void restoreActivity(); }, []);

  useEffect(() => {
    if (!signedIn) return;
    let active = true;
    void restoreActivity().then(() => {
      if (!active) return;
      // The first start after this update has no last use yet: it begins now.
      if (!activityKnown()) markActive({ save: true });
      setLocked(idleFor() >= IDLE_LOCK_MS);
    });
    // Each sign-in is decided afresh.
    return () => { active = false; setLocked(null); };
  }, [signedIn, userId]);

  useEffect(() => {
    if (!signedIn) return;
    const check = () => setLocked(current => (current === false && idleFor() >= IDLE_LOCK_MS ? true : current));
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') check();
      else saveActivity();
    });
    const timer = setInterval(check, 60 * 1000);
    return () => { subscription.remove(); clearInterval(timer); };
  }, [signedIn]);

  const covered = signedIn && locked !== false;
  useEffect(() => {
    if (!covered) return;
    Keyboard.dismiss();
    // Back must not move through the screens hidden under the lock.
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => subscription.remove();
  }, [covered]);

  const unlock = useCallback(() => { markActive({ save: true }); setLocked(false); }, []);

  // Every touch on the open app counts as use. A touch that comes after two idle
  // hours, before the lock caught up, locks instead of reaching the screen.
  const touched = () => {
    if (!signedIn || locked !== false) return false;
    if (idleFor() >= IDLE_LOCK_MS) { setLocked(true); return true; }
    markActive();
    return false;
  };

  return (
    <View style={styles.fill} onStartShouldSetResponderCapture={touched}>
      <View style={styles.fill} importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'} accessibilityElementsHidden={covered}>
        {children}
      </View>
      {covered ? <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.background }]} /> : null}
      {/* A window of its own, so the lock also covers a bottom sheet left open. */}
      <Modal visible={signedIn && locked === true} animationType="fade" onRequestClose={() => {}}>
        <LockScreen onUnlock={unlock} />
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  lock: {
    flex: 1,
    alignItems: 'center',
    paddingHorizontal: spacing.xxl,
    paddingTop: spacing.lg,
    paddingBottom: spacing.xl,
  },
  logoRow: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  grow2: { flexGrow: 2, minHeight: 20 },
  grow3: { flexGrow: 3, minHeight: 20 },
  lockedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: 20,
  },
  lockedText: { fontSize: typography.size.sm, fontWeight: typography.weight.semibold },
  biometric: { alignItems: 'center', gap: 16, minWidth: 160, paddingVertical: 4 },
  biometricCircle: {
    width: 112,
    height: 112,
    borderRadius: 56,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  biometricLabel: { fontSize: 16, lineHeight: 22, fontWeight: typography.weight.bold },
  text: {
    marginTop: spacing.sm,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    maxWidth: 340,
  },
  message: {
    marginTop: spacing.sm,
    fontSize: typography.size.sm,
    lineHeight: 18,
    textAlign: 'center',
    maxWidth: 340,
  },
  passwordButton: {
    alignSelf: 'stretch',
    maxWidth: 420,
    width: '100%',
    minHeight: 52,
    borderRadius: 14,
  },
});
