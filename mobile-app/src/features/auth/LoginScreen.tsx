import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { KeyboardRegion } from '../../components/ui/KeyboardRegion';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import React, { useState, useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Linking from 'expo-linking';
import {
  ArrowRight,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  Headset,
  LockKeyhole,
  Send,
  Server,
  ShieldAlert,
  ShieldCheck,
  UserRound,
  UserRoundPlus,
  type LucideIcon,
} from 'lucide-react-native';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { BottomSheet } from '../../components/ui/BottomSheet';
import { CheckMark } from '../../components/ui/CheckMark';
import { IlbiLogo } from '../../components/brand/IlbiLogo';
import { useAuth } from './AuthContext';
import { useTheme } from '../../theme/ThemeContext';
import { radius, spacing, typography } from '../../theme/tokens';
import { getApiBaseUrl, request, setApiBaseUrl } from '../../api/client';
import { isDesignPreview } from '../../dev/preview';
import { useFormErrors } from '../../hooks/useFormErrors';
import { brandHeaderColors, LoginBrandHeader } from './LoginBrandHeader';
import { LoginField } from './LoginField';
import { AccountGreeting } from './AccountGreeting';
import { safeDisplayText } from '../../security/presentation';
import { peekRememberedLogin, readRememberedLogin, type RememberedLogin } from './rememberedLogin';
import { failureDetails } from '../../api/errors';

// The server marks a wrong login or password with the code invalid_credentials, so its wording can change
// without breaking this check. Servers released before that code answered with an English sentence instead.
function wrongCredentials(err: any): boolean {
  if (err?.status !== 401) return false;
  return err.data?.code === 'invalid_credentials' || /username or password incorrect/i.test(err.message || '');
}

/** A text-only action in the brand colour, at least 44 points tall. */
function TextLink({ label, onPress, disabled = false, alignEnd = false }: { label: string; onPress: () => void; disabled?: boolean; alignEnd?: boolean }) {
  const { colors } = useTheme();
  return (
    <TouchableOpacity accessibilityRole="button" disabled={disabled} onPress={onPress} hitSlop={{ top: 4, bottom: 4, left: 8, right: 8 }} style={[styles.textLink, alignEnd ? styles.textLinkEnd : null]}>
      <Text style={[styles.textLinkText, { color: disabled ? colors.textMuted : colors.primaryAction }]}>{label}</Text>
    </TouchableOpacity>
  );
}

function FooterLink({ icon: Icon, label, accessibilityLabel, onPress }: { icon: LucideIcon; label: string; accessibilityLabel?: string; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress} style={styles.footerLink}>
      <Icon size={18} color={colors.textSecondary} />
      <Text style={[styles.footerText, { color: colors.textSecondary }]}>{label}</Text>
    </TouchableOpacity>
  );
}

/**
 * Sign-in. A login remembered on this phone opens as "Salom, …!" with only the
 * password; otherwise, and for the Telegram and code steps, a brand header over a sheet.
 */
export const LoginScreen: React.FC = () => {
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const { login, sendOtp, verifyOtp, loginStep, loginTicket, phoneHint, checkTelegram, resetLogin, otpResendAt } = useAuth();

  // The remembered login is usually read before this screen opens, so it starts in the right view.
  const [saved, setSaved] = useState<RememberedLogin | null>(() => peekRememberedLogin());
  const [returning, setReturning] = useState(() => Boolean(peekRememberedLogin()?.username));
  const [username, setUsername] = useState(() => peekRememberedLogin()?.username || '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(() => peekRememberedLogin()?.remember ?? true);
  // Once the person types a login or picks another account, a late read changes nothing.
  const typedLogin = useRef(false);
  const [otpCode, setOtpCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const form = useFormErrors();
  const recoveryForm = useFormErrors();
  const authSubmission = useRef(false);
  const lastAutoCode = useRef<string | null>(null);
  const [showServerConfig, setShowServerConfig] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [serverUrl, setServerUrlState] = useState(getApiBaseUrl());

  // Password Reset BottomSheet state
  const [showForgotModal, setShowForgotModal] = useState(false);
  const [forgotStep, setForgotStep] = useState<'request' | 'confirm' | 'old_password'>('request');
  const [forgotIdentifier, setForgotIdentifier] = useState('');
  const [forgotToken, setForgotToken] = useState('');
  const [forgotNewPassword, setForgotNewPassword] = useState('');
  const [forgotOldPassword, setForgotOldPassword] = useState('');
  // Changing the password with the old one also needs the Telegram code.
  // null: not asked for yet; a string: the note shown under the code field.
  const [forgotCode, setForgotCode] = useState('');
  const [forgotCodeNote, setForgotCodeNote] = useState<string | null>(null);
  const [forgotShowNewPass, setForgotShowNewPass] = useState(false);
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotError, setForgotError] = useState<string | null>(null);
  const [forgotSuccess, setForgotSuccess] = useState<string | null>(null);
  const recoveryGeneration = useRef(0);
  const recoveryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A login set by password recovery: another login than the remembered one opens the full form.
  const adoptLogin = (value: string) => {
    typedLogin.current = true;
    if (value !== username) setReturning(false);
    setUsername(value);
  };
  const switchAccount = () => {
    typedLogin.current = true;
    setReturning(false);
    setUsername('');
    setPassword('');
    setShowPassword(false);
    setRemember(true);
    form.clear();
    setError(null);
  };
  const backToSaved = () => {
    if (!saved?.username) return;
    setReturning(true);
    setUsername(saved.username);
    setPassword('');
    setShowPassword(false);
    form.clear();
    setError(null);
  };

  const clearRecoveryTimer = () => {
    if (recoveryTimer.current) clearTimeout(recoveryTimer.current);
    recoveryTimer.current = null;
  };
  const resetRecovery = () => {
    recoveryGeneration.current++;
    clearRecoveryTimer();
    setForgotLoading(false);
    setForgotError(null);
    setForgotSuccess(null);
    setForgotToken('');
    setForgotNewPassword('');
    setForgotOldPassword('');
    setForgotCode('');
    setForgotCodeNote(null);
    setForgotShowNewPass(false);
    recoveryForm.clear();
  };
  const closeRecovery = () => {
    resetRecovery();
    setShowForgotModal(false);
  };
  const changeRecoveryStep = (step: typeof forgotStep) => {
    resetRecovery();
    setForgotStep(step);
  };
  const openRecovery = () => {
    resetRecovery();
    setForgotIdentifier(username.trim());
    setForgotStep('request');
    setShowForgotModal(true);
  };
  useEffect(() => () => {
    recoveryGeneration.current++;
    if (recoveryTimer.current) clearTimeout(recoveryTimer.current);
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    void readRememberedLogin().then(value => {
      if (!active) return;
      setSaved(value);
      setRemember(value.remember);
      // A name the person already started typing is left as it is.
      if (typedLogin.current) return;
      setUsername(value.username);
      setReturning(Boolean(value.username));
    }, () => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (loginStep !== 'telegram' || !loginTicket) return;
    const check = () => { void checkTelegram().catch(error => setError(error.message)); };
    const first = setTimeout(check, 0), timer = setInterval(check, 8000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [loginStep, loginTicket, checkTelegram]);

  const resendSeconds = Math.max(0, Math.ceil((otpResendAt - now) / 1000));

  const handleLogin = async () => {
    if (authSubmission.current) return;
    form.clear();
    if (!username.trim() || !password) {
      form.setErrors({ ...(!username.trim() ? { username: 'Login yoki telefonni kiriting.' } : {}), ...(!password ? { password: 'Parolni kiriting.' } : {}) });
      setError(null);
      return;
    }
    setError(null);
    authSubmission.current = true;
    setLoading(true);
    try {
      // A remembered login stays remembered; the full form asks with its box.
      await login(username.trim(), password, returning || remember);
    } catch (err) {
      const details = failureDetails(err);
      if (wrongCredentials(err)) {
        form.setErrors({ password: 'Login yoki parol noto‘g‘ri' });
        setError(null);
      } else if ([400, 401].includes(details.status)) {
        const msg = details.message || 'Login yoki parol noto‘g‘ri';
        if (details.status === 400) form.capture(err, { password: msg });
        else form.setErrors({ password: msg });
        setError(null);
      } else {
        form.capture(err);
        setError(details.message || 'Kirishda xatolik yuz berdi');
      }
    } finally {
      authSubmission.current = false;
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (code = otpCode) => {
    if (authSubmission.current) return;
    if (!/^\d{6}$/.test(code)) {
      form.setErrors({ verification_code: 'Tasdiqlash kodini to‘liq kiriting' });
      return;
    }
    authSubmission.current = true;
    form.clear();
    setError(null);
    setLoading(true);
    try {
      await verifyOtp(code);
    } catch (err) {
      const details = failureDetails(err);
      if (details.code === 'SESSION_CHANGED') return;
      if (!['NETWORK', 'TIMEOUT'].includes(details.code) && (!details.status || [400, 401, 422].includes(details.status))) form.setErrors({ verification_code: details.message || 'Kod noto‘g‘ri yoki muddati tugagan' });
      else setError(details.message || 'Tasdiqlash bajarilmadi. Qayta urinib ko‘ring.');
    } finally {
      authSubmission.current = false;
      setLoading(false);
    }
  };

  const changeOtpCode = (value: string) => {
    if (authSubmission.current) return;
    const code = value.replace(/\D/g, '').slice(0, 6);
    setOtpCode(code); form.clear('verification_code'); setError(null);
    if (code.length !== 6) lastAutoCode.current = null;
    else if (lastAutoCode.current !== `${loginTicket}:${code}`) {
      lastAutoCode.current = `${loginTicket}:${code}`;
      void handleVerifyOtp(code);
    }
  };

  const handleResendOtp = async () => {
    if (authSubmission.current || resendSeconds > 0) return;
    authSubmission.current = true;
    setError(null);
    setLoading(true);
    try {
      await sendOtp();
      setOtpCode(''); form.clear('verification_code'); lastAutoCode.current = null;
    } catch (err) {
      setError(failureDetails(err).message || 'Kodni yuborib bo‘lmadi');
    } finally {
      authSubmission.current = false;
      setLoading(false);
    }
  };

  // Password Reset: Request magic link / reset code
  const handlePasswordResetRequest = async () => {
    if (forgotLoading || recoveryTimer.current) return;
    if (!forgotIdentifier.trim()) {
      recoveryForm.setErrors({ login: 'Foydalanuvchi nomi yoki emailingizni kiriting' });
      return;
    }
    setForgotError(null);
    recoveryForm.clear();
    setForgotSuccess(null);
    setForgotLoading(true);
    const generation = ++recoveryGeneration.current;
    try {
      const res = await request('/auth/password-reset/request/', {
        method: 'POST',
        body: { login: forgotIdentifier.trim() },
      });
      if (generation !== recoveryGeneration.current) return;
      if (res?.has_email === false) setForgotStep('old_password');
      setForgotSuccess(res?.detail || 'Parolni tiklash havolasi emailingizga yuborildi.');
    } catch (err) {
      if (generation !== recoveryGeneration.current) return;
      recoveryForm.capture(err);
      setForgotError(failureDetails(err).message || 'Tiklash so‘rovini yuborib bo‘lmadi');
    } finally {
      if (generation === recoveryGeneration.current) setForgotLoading(false);
    }
  };

  // Password Reset: Confirm with token
  const handlePasswordResetConfirm = async () => {
    if (forgotLoading || recoveryTimer.current) return;
    if (!forgotToken.trim() || !forgotNewPassword) {
      recoveryForm.setErrors({ ...(!forgotToken.trim() ? { token: 'Tiklash tokenini kiriting.' } : {}), ...(!forgotNewPassword ? { new_password: 'Yangi parolni kiriting.' } : {}) });
      return;
    }
    if (forgotNewPassword.length < 8) {
      recoveryForm.setErrors({ new_password: 'Yangi parol kamida 8 ta belgidan iborat bo‘lishi kerak' });
      return;
    }
    setForgotError(null);
    recoveryForm.clear();
    setForgotSuccess(null);
    setForgotLoading(true);
    const generation = ++recoveryGeneration.current;
    try {
      const res = await request('/auth/password-reset/confirm/', {
        method: 'POST',
        body: { token: forgotToken.trim(), new_password: forgotNewPassword },
      });
      if (generation !== recoveryGeneration.current) return;
      setForgotSuccess(res?.detail || 'Parol yangilandi! Endi yangi parol bilan kiring.');
      if (res?.username) adoptLogin(res.username);
      setPassword('');
      recoveryTimer.current = setTimeout(closeRecovery, 1800);
    } catch (err) {
      if (generation !== recoveryGeneration.current) return;
      recoveryForm.capture(err);
      setForgotError(failureDetails(err).message || 'Parolni yangilashda xatolik yuz berdi');
    } finally {
      if (generation === recoveryGeneration.current) setForgotLoading(false);
    }
  };

  // Password Reset: Change with old password
  const handleChangeWithOld = async () => {
    if (forgotLoading || recoveryTimer.current) return;
    if (!forgotIdentifier.trim() || !forgotOldPassword || !forgotNewPassword) {
      recoveryForm.setErrors({ ...(!forgotIdentifier.trim() ? { login: 'Loginni kiriting.' } : {}), ...(!forgotOldPassword ? { old_password: 'Eski parolni kiriting.' } : {}), ...(!forgotNewPassword ? { new_password: 'Yangi parolni kiriting.' } : {}) });
      return;
    }
    if (forgotNewPassword.length < 8) {
      recoveryForm.setErrors({ new_password: 'Yangi parol kamida 8 ta belgidan iborat bo‘lishi kerak' });
      return;
    }
    const codeAsked = forgotCodeNote !== null;
    if (codeAsked && !/^\d{6}$/.test(forgotCode)) {
      recoveryForm.setErrors({ verification_code: 'Telegramga yuborilgan 6 xonali kodni kiriting.' });
      return;
    }
    setForgotError(null);
    recoveryForm.clear();
    setForgotSuccess(null);
    setForgotLoading(true);
    const generation = ++recoveryGeneration.current;
    try {
      const res = await request('/auth/password-reset/change-with-old/', {
        method: 'POST',
        body: { login: forgotIdentifier.trim(), old_password: forgotOldPassword, new_password: forgotNewPassword, ...(codeAsked ? { verification_code: forgotCode } : {}) },
      });
      if (generation !== recoveryGeneration.current) return;
      setForgotSuccess(res?.detail || 'Parol muvaffaqiyatli almashtirildi!');
      setForgotCode('');
      setForgotCodeNote(null);
      adoptLogin(forgotIdentifier.trim());
      setPassword('');
      recoveryTimer.current = setTimeout(closeRecovery, 1800);
    } catch (err) {
      const details = failureDetails(err);
      if (generation !== recoveryGeneration.current) return;
      if (details.status === 428 && details.data?.error === 'otp_required') {
        // The password was right; nothing has changed yet. The server has
        // sent (or very recently sent) the code this account signs in with.
        const where = typeof details.data.phone_hint === 'string' && details.data.phone_hint ? ' (' + details.data.phone_hint + ')' : '';
        setForgotCode('');
        setForgotCodeNote(details.data.retry_after_seconds
          ? 'Tasdiqlash kodi yaqinda Telegramga yuborilgan' + where + '. O‘sha kodni kiriting.'
          : '6 xonali tasdiqlash kodi Telegramga yuborildi' + where + '.');
        return;
      }
      if (details.data?.error === 'invalid_otp') recoveryForm.setErrors({ verification_code: details.message });
      else recoveryForm.capture(err);
      setForgotError(details.message || 'Parolni almashtirishda xatolik yuz berdi');
    } finally {
      if (generation === recoveryGeneration.current) setForgotLoading(false);
    }
  };

  const greetName = saved?.name || saved?.username || username;
  const greetDetail = [saved?.name ? username : '', saved?.shop || ''].filter(Boolean).join(' · ');
  const brand = !(returning && loginStep === 'credentials');
  const header = brandHeaderColors(isDark);
  const generalMessage = error && !form.errors.password
    ? error
    : returning ? form.errors.username || form.errors.login || null : null;

  const eyeButton = (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={showPassword ? 'Parolni yashirish' : 'Parolni ko‘rsatish'}
      onPress={() => setShowPassword(prev => !prev)}
      style={styles.eyeBtn}
    >
      {showPassword ? <EyeOff size={20} color={colors.textSecondary} /> : <Eye size={20} color={colors.textSecondary} />}
    </TouchableOpacity>
  );
  const passwordField = (tone: 'sheet' | 'page') => (
    <LoginField
      label="Parol"
      hideLabel={tone === 'page'}
      tone={tone}
      icon={LockKeyhole}
      placeholder="Parolingiz"
      value={password}
      onChangeText={value => { setPassword(value); form.clear('password'); setError(null); }}
      secureTextEntry={!showPassword}
      autoComplete="current-password"
      error={form.errors.password}
      editable={!loading}
      returnKeyType="go"
      onSubmitEditing={() => { void handleLogin(); }}
      suffix={eyeButton}
    />
  );
  const generalError = generalMessage
    ? <Text accessibilityRole="alert" style={[styles.error, { color: colors.danger }]}>{safeDisplayText(generalMessage)}</Text>
    : null;
  const demoButton = isDesignPreview ? (
    <Button title="Demo ko‘rinishga kirish" variant="secondary" onPress={() => login('preview', 'preview')} style={styles.previewBtn} />
  ) : null;

  const footer = (
    <View>
      <View style={styles.footer}>
        <FooterLink icon={Headset} label="Yordam" onPress={() => router.push('/support')} />
        {__DEV__ ? (
          <FooterLink icon={Server} label="Server" accessibilityLabel="Server manzilini sozlash" onPress={() => setShowServerConfig(value => !value)} />
        ) : null}
        <FooterLink icon={Download} label="Yangilanish" accessibilityLabel="Yangilanish va yuklab olish" onPress={() => router.push('/downloads')} />
      </View>
      {/* Server URL configuration for local/staging testing */}
      {__DEV__ && showServerConfig ? (
        <View style={[styles.serverBox, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
          <Input
            label="Server API URL"
            value={serverUrl}
            onChangeText={(val) => setServerUrlState(val)}
            autoCapitalize="none"
          />
          <Button
            title="Serverni tanlash"
            onPress={async () => {
              try {
                await setApiBaseUrl(serverUrl);
                setError(null);
              } catch (err) {
                setError(failureDetails(err).message);
              }
            }}
          />
          <Text style={[styles.serverNote, { color: colors.textMuted }]}>
            Hozirgi: {getApiBaseUrl()}
          </Text>
        </View>
      ) : null}
    </View>
  );

  const credentials = (
    <>
      <Text accessibilityRole="header" style={[styles.sheetTitle, { color: colors.text }]}>Tizimga kirish</Text>
      {demoButton}
      <View style={styles.fields}>
        <LoginField
          label="Foydalanuvchi nomi yoki telefon"
          icon={UserRound}
          placeholder="admin yoki +998 90 123 45 67"
          value={username}
          onChangeText={value => { typedLogin.current = true; setUsername(value); form.clear('username'); setError(null); }}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username"
          error={form.errors.username || form.errors.login}
          editable={!loading}
          returnKeyType="next"
        />
        {passwordField('sheet')}
      </View>
      <View style={styles.optionsRow}>
        <TouchableOpacity
          accessibilityRole="checkbox"
          aria-checked={remember}
          aria-disabled={loading}
          accessibilityHint="Login va kirish shu telefonda himoyalangan holda saqlanadi, parol saqlanmaydi."
          disabled={loading}
          onPress={() => setRemember(value => !value)}
          hitSlop={{ top: 4, bottom: 4, left: 4, right: 8 }}
          style={styles.rememberRow}
        >
          <CheckMark checked={remember} />
          <Text style={[styles.rememberText, { color: colors.text }]}>Meni eslab qol</Text>
        </TouchableOpacity>
        <TextLink label="Parolni unutdingizmi?" onPress={openRecovery} />
      </View>
      {generalError}
      <Button title="Kirish" size="lg" loading={loading} onPress={handleLogin} style={styles.submitBtn} fullWidth />
      {saved?.username ? (
        <TextLink label={`${safeDisplayText(greetName, saved.username)} sifatida kirish`} onPress={backToSaved} disabled={loading} />
      ) : null}
      <TextLink label="Taklif orqali hisobni faollashtirish" onPress={() => router.push('/setup-account')} disabled={loading} />
    </>
  );

  const telegramStep = (
    <View style={styles.step}>
      <View style={[styles.stepIcon, { backgroundColor: isDark ? '#2E2142' : '#F1E8FD' }]}>
        <Send size={22} color={colors.primaryAction} />
      </View>
      <Text accessibilityRole="header" style={[styles.stepTitle, { color: colors.text }]}>Telegram botni ulang</Text>
      <Text style={[styles.stepText, { color: colors.textSecondary }]}>
        @ilbi_bot ni oching, /start bosing va {phoneHint || 'o‘z telefon raqamingiz'} kontaktini ulashing. Ulanish tasdiqlangach kod so‘raladi.
      </Text>
      <Button
        title="Telegram botni ochish"
        size="lg"
        icon={<Send size={18} color={colors.primaryActionText} />}
        onPress={() => Linking.openURL('https://t.me/ilbi_bot').catch(() => setError('Telegram ochilmadi. @ilbi_bot ni qo‘lda oching.'))}
        style={styles.stepButton}
        fullWidth
      />
      <Button
        title="Ulanishni tekshirish"
        variant="secondary"
        size="lg"
        onPress={() => checkTelegram().catch(error => setError(error.message))}
        style={styles.stepButton}
        fullWidth
      />
      {error ? <Text accessibilityRole="alert" style={[styles.error, { color: colors.danger }]}>{safeDisplayText(error)}</Text> : null}
      <TextLink label="Login va parolga qaytish" onPress={() => { resetLogin(); setError(null); }} />
    </View>
  );

  const otpStep = (
    <View style={styles.step}>
      <View style={[styles.stepIcon, { backgroundColor: isDark ? '#2E2142' : '#F1E8FD' }]}>
        <ShieldCheck size={22} color={colors.primaryAction} />
      </View>
      <Text accessibilityRole="header" style={[styles.stepTitle, { color: colors.text }]}>Tasdiqlash kodi</Text>
      <Text style={[styles.stepText, { color: colors.textSecondary }]}>
        {phoneHint
          ? `Telegram orqali ${phoneHint} raqamiga yuborilgan 6 xonali kodni kiriting.`
          : 'Telegram bot orqali yuborilgan tasdiqlash kodini kiriting.'}
      </Text>
      <LoginField
        label="Tasdiqlash kodi"
        hideLabel
        placeholder="123456"
        value={otpCode}
        onChangeText={changeOtpCode}
        keyboardType="number-pad"
        maxLength={6}
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        editable={!loading}
        error={form.errors.verification_code}
        style={styles.codeInput}
        onSubmitEditing={() => { void handleVerifyOtp(); }}
      />
      {error ? <Text accessibilityRole="alert" style={[styles.error, { color: colors.danger }]}>{safeDisplayText(error)}</Text> : null}
      <Button
        title="Tasdiqlash"
        size="lg"
        loading={loading}
        onPress={() => { void handleVerifyOtp(); }}
        style={styles.stepButton}
        fullWidth
      />
      <TouchableOpacity
        accessibilityRole="button"
        disabled={loading || resendSeconds > 0}
        onPress={handleResendOtp}
        style={styles.resendBtn}
      >
        <Text style={[styles.resendText, { color: colors.textSecondary }]}>
          {resendSeconds > 0 ? `Qayta yuborish: ${resendSeconds} soniya` : 'Kodni qayta yuborish'}
        </Text>
      </TouchableOpacity>
      <TextLink
        label="Login va parolga qaytish"
        disabled={loading}
        onPress={() => { resetLogin(); form.clear(); setError(null); setOtpCode(''); lastAutoCode.current = null; }}
      />
    </View>
  );

  const returningView = (
    <View style={styles.returning}>
      <View style={styles.returnLogo}>
        <IlbiLogo height={36} />
      </View>
      <View style={styles.grow3} />
      {demoButton}
      <AccountGreeting name={greetName} detail={greetDetail} />
      <Text style={[styles.returnHint, { color: colors.textSecondary }]}>Davom etish uchun parolingizni kiriting</Text>
      <View style={styles.passwordRow}>
        <View style={styles.passwordCell}>{passwordField('page')}</View>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Kirish"
          accessibilityState={{ disabled: loading, busy: loading }}
          disabled={loading}
          onPress={() => { void handleLogin(); }}
          style={[styles.goButton, { backgroundColor: colors.primaryAction }]}
        >
          {loading ? <ActivityIndicator color={colors.primaryActionText} /> : <ArrowRight size={22} color={colors.primaryActionText} />}
        </TouchableOpacity>
      </View>
      {generalError}
      <TextLink label="Parolni unutdingizmi?" onPress={openRecovery} alignEnd />
      <View style={styles.grow2} />
      <Button
        title="Boshqa hisobga kirish"
        variant="secondary"
        size="lg"
        icon={<UserRoundPlus size={18} color={colors.primaryAction} />}
        onPress={switchAccount}
        disabled={loading}
        style={styles.otherAccount}
        fullWidth
      />
      {footer}
    </View>
  );

  return (
    <KeyboardRegion
      style={[styles.container, { backgroundColor: brand ? colors.surface : colors.background, paddingBottom: insets.bottom }]}
    >
      {brand && insets.top > 0 ? (
        <View pointerEvents="none" style={[styles.statusFill, { top: -insets.top, height: insets.top, backgroundColor: header.background }]} />
      ) : null}
      {brand ? <StatusBar style="light" /> : null}
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        bounces={false}
      >
        {brand ? (
          <>
            <LoginBrandHeader compact={loginStep !== 'credentials'} />
            <View style={[styles.sheet, { backgroundColor: colors.surface }]}>
              {loginStep === 'credentials' ? credentials : loginStep === 'telegram' ? telegramStep : otpStep}
              <View style={styles.grow1} />
              {footer}
            </View>
          </>
        ) : returningView}
      </ScrollView>

      {/* Password Recovery BottomSheet */}
      <BottomSheet
        visible={showForgotModal}
        onClose={closeRecovery}
        title="Parolni tiklash"
        scrollable
      >
        <View style={styles.recoveryContainer}>
          {/* Step Selector Tabs */}
          <View style={[styles.tabsRow, { backgroundColor: colors.surfaceSecondary }]}>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => changeRecoveryStep('request')}
              style={[
                styles.tabBtn,
                forgotStep === 'request' && [styles.activeTabBtn, { backgroundColor: colors.surface }],
              ]}
            >
              <Text
                style={[
                  styles.tabText,
                  { color: forgotStep === 'request' ? colors.text : colors.textMuted },
                ]}
              >
                Havola so‘rash
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => changeRecoveryStep('confirm')}
              style={[
                styles.tabBtn,
                forgotStep === 'confirm' && [styles.activeTabBtn, { backgroundColor: colors.surface }],
              ]}
            >
              <Text
                style={[
                  styles.tabText,
                  { color: forgotStep === 'confirm' ? colors.text : colors.textMuted },
                ]}
              >
                Kodni kiritish
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => changeRecoveryStep('old_password')}
              style={[
                styles.tabBtn,
                forgotStep === 'old_password' && [styles.activeTabBtn, { backgroundColor: colors.surface }],
              ]}
            >
              <Text
                style={[
                  styles.tabText,
                  { color: forgotStep === 'old_password' ? colors.text : colors.textMuted },
                ]}
              >
                Eski parol
              </Text>
            </TouchableOpacity>
          </View>

          {forgotSuccess ? (
            <View style={[styles.statusBanner, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
              <CheckCircle2 size={18} color={colors.success} />
              <Text style={[styles.statusSuccessText, { color: colors.text }]}>{forgotSuccess}</Text>
            </View>
          ) : null}

          {forgotError ? (
            <View style={[styles.statusBanner, { backgroundColor: colors.surfaceSecondary, borderColor: colors.danger }]}>
              <ShieldAlert size={18} color={colors.danger} />
              <Text style={[styles.statusErrorText, { color: colors.danger }]}>{forgotError}</Text>
            </View>
          ) : null}

          {forgotStep === 'request' && (
            <View style={styles.tabContent}>
              <Text style={[styles.instructionText, { color: colors.textSecondary }]}>
                Hisobingizga biriktirilgan foydalanuvchi nomi, telefon yoki email manzilini kiriting. Tiklash havolasi yuboriladi.
              </Text>

              <Input
                label="Login, telefon yoki email"
                placeholder="masalan: admin yoki info@ilbi.uz"
                value={forgotIdentifier}
                onChangeText={value => { setForgotIdentifier(value); recoveryForm.clear('login'); }}
                error={recoveryForm.errors.login || recoveryForm.errors.identifier || recoveryForm.errors.email}
                autoCapitalize="none"
              />

              <Button
                title="Tiklash havolasini yuborish"
                loading={forgotLoading}
                onPress={handlePasswordResetRequest}
                fullWidth
                style={{ marginTop: spacing.md }}
              />

              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => changeRecoveryStep('confirm')}
                style={styles.switchStepBtn}
              >
                <Text style={[styles.switchStepText, { color: colors.primaryAction }]}>
                  Kodingiz bormi? Yangi parolni o‘rnatish ›
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {forgotStep === 'confirm' && (
            <View style={styles.tabContent}>
              <Text style={[styles.instructionText, { color: colors.textSecondary }]}>
                Emailingizga kelgan tiklash kodi (yoki havola tokeni) va yangi parolni kiriting.
              </Text>

              <Input
                label="Tiklash kodi / token"
                placeholder="Email orqali kelgan token"
                value={forgotToken}
                onChangeText={value => { setForgotToken(value); recoveryForm.clear('token'); }}
                error={recoveryForm.errors.token}
                autoCapitalize="none"
              />

              <Input
                label="Yangi parol"
                placeholder="Kamida 8 ta belgi"
                value={forgotNewPassword}
                onChangeText={value => { setForgotNewPassword(value); recoveryForm.clear('new_password'); }}
                error={recoveryForm.errors.new_password}
                secureTextEntry={!forgotShowNewPass}
                suffix={
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={() => setForgotShowNewPass(prev => !prev)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    {forgotShowNewPass ? (
                      <EyeOff size={18} color={colors.textSecondary} />
                    ) : (
                      <Eye size={18} color={colors.textSecondary} />
                    )}
                  </TouchableOpacity>
                }
              />

              <Button
                title="Yangi parolni saqlash"
                loading={forgotLoading}
                onPress={handlePasswordResetConfirm}
                fullWidth
                style={{ marginTop: spacing.md }}
              />
            </View>
          )}

          {forgotStep === 'old_password' && (
            <View style={styles.tabContent}>
              <Text style={[styles.instructionText, { color: colors.textSecondary }]}>
                Agar email ulanmagan bo‘lsa, joriy eski parolingiz yordamida yangi parol o‘rnatishingiz mumkin.
              </Text>

              <Input
                label="Login yoki telefon"
                placeholder="Foydalanuvchi nomi"
                value={forgotIdentifier}
                onChangeText={value => { setForgotIdentifier(value); recoveryForm.clear('login'); }}
                error={recoveryForm.errors.login}
                autoCapitalize="none"
              />

              <Input
                label="Eski parol"
                placeholder="Joriy parolingiz"
                value={forgotOldPassword}
                onChangeText={value => { setForgotOldPassword(value); recoveryForm.clear('old_password'); }}
                error={recoveryForm.errors.old_password}
                secureTextEntry
              />

              <Input
                label="Yangi parol"
                placeholder="Kamida 8 ta belgi"
                value={forgotNewPassword}
                onChangeText={value => { setForgotNewPassword(value); recoveryForm.clear('new_password'); }}
                error={recoveryForm.errors.new_password}
                secureTextEntry={!forgotShowNewPass}
                suffix={
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={() => setForgotShowNewPass(prev => !prev)}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    {forgotShowNewPass ? (
                      <EyeOff size={18} color={colors.textSecondary} />
                    ) : (
                      <Eye size={18} color={colors.textSecondary} />
                    )}
                  </TouchableOpacity>
                }
              />

              {forgotCodeNote !== null && (
                <>
                  <Input
                    label="Telegram tasdiqlash kodi"
                    placeholder="000000"
                    value={forgotCode}
                    onChangeText={value => { setForgotCode(value.replace(/\D/g, '').slice(0, 6)); recoveryForm.clear('verification_code'); }}
                    error={recoveryForm.errors.verification_code}
                    keyboardType="number-pad"
                    maxLength={6}
                    autoComplete="one-time-code"
                    textContentType="oneTimeCode"
                    autoFocus
                  />
                  <Text style={[styles.instructionText, { color: colors.textSecondary }]}>
                    {forgotCodeNote} Parol kod tasdiqlangandan keyingina almashadi.
                  </Text>
                </>
              )}

              <Button
                title={forgotCodeNote !== null ? 'Kodni tasdiqlash va almashtirish' : 'Parolni almashtirish'}
                loading={forgotLoading}
                onPress={handleChangeWithOld}
                fullWidth
                style={{ marginTop: spacing.md }}
              />
            </View>
          )}
        </View>
      </BottomSheet>
    </KeyboardRegion>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: '100%',
  },
  statusFill: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    width: '100%',
  },
  sheet: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    marginTop: -28,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 24,
    paddingTop: 28,
    paddingBottom: 12,
  },
  sheetTitle: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '800',
    marginBottom: 20,
  },
  previewBtn: {
    marginBottom: spacing.md,
  },
  fields: {
    gap: 14,
  },
  eyeBtn: {
    width: 44,
    height: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionsRow: {
    marginTop: 8,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: spacing.md,
  },
  rememberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 44,
  },
  rememberText: {
    fontSize: 15,
    lineHeight: 20,
  },
  error: {
    fontSize: typography.size.sm,
    lineHeight: 18,
    marginTop: spacing.sm,
  },
  submitBtn: {
    marginTop: 16,
    minHeight: 56,
    borderRadius: 14,
  },
  textLink: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textLinkEnd: {
    alignSelf: 'flex-end',
  },
  textLinkText: {
    fontSize: 15,
    fontWeight: typography.weight.semibold,
  },
  grow1: { flexGrow: 1, minHeight: 16 },
  grow2: { flexGrow: 2, minHeight: 20 },
  grow3: { flexGrow: 3, minHeight: 20 },
  footer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    columnGap: spacing.sm,
  },
  footerLink: {
    minHeight: 44,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  footerText: {
    fontSize: typography.size.sm,
    fontWeight: typography.weight.semibold,
  },
  serverBox: {
    width: '100%',
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    marginTop: spacing.sm,
    gap: spacing.sm,
  },
  serverNote: {
    fontSize: typography.size.xs,
  },
  step: {
    gap: 12,
  },
  stepIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepTitle: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '800',
  },
  stepText: {
    fontSize: 15,
    lineHeight: 22,
    marginBottom: spacing.xs,
  },
  stepButton: {
    minHeight: 56,
    borderRadius: 14,
  },
  codeInput: {
    fontSize: 26,
    letterSpacing: 8,
    textAlign: 'center',
  },
  resendBtn: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resendText: {
    fontSize: typography.size.sm,
    textDecorationLine: 'underline',
  },
  returning: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    paddingHorizontal: 24,
    paddingTop: 16,
    paddingBottom: 12,
  },
  returnLogo: {
    alignItems: 'center',
    minHeight: 44,
    justifyContent: 'center',
  },
  returnHint: {
    marginTop: 28,
    marginBottom: 12,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  passwordRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  passwordCell: {
    flex: 1,
    minWidth: 0,
  },
  goButton: {
    width: 56,
    height: 56,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  otherAccount: {
    minHeight: 52,
    borderRadius: 14,
    marginBottom: 4,
  },
  recoveryContainer: {
    paddingVertical: spacing.sm,
    gap: spacing.md,
  },
  tabsRow: {
    flexDirection: 'row',
    borderRadius: radius.md,
    padding: 3,
    marginBottom: spacing.xs,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: radius.sm,
  },
  activeTabBtn: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.1,
    shadowRadius: 2,
    elevation: 1,
  },
  tabText: {
    fontSize: typography.size.xs,
    fontWeight: typography.weight.medium,
  },
  instructionText: {
    fontSize: typography.size.sm,
    lineHeight: 20,
    marginBottom: spacing.md,
  },
  tabContent: {
    width: '100%',
  },
  switchStepBtn: {
    marginTop: spacing.md,
    alignItems: 'center',
  },
  switchStepText: {
    fontSize: typography.size.xs,
    fontWeight: typography.weight.medium,
  },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  statusSuccessText: {
    flex: 1,
    fontSize: typography.size.xs,
    lineHeight: 18,
  },
  statusErrorText: {
    flex: 1,
    fontSize: typography.size.xs,
    lineHeight: 18,
  },
});
