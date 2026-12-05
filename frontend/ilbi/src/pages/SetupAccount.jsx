import IlbiLoader from '../components/common/IlbiLoader';
import React, { useState, useEffect, useMemo } from 'react';
import { useSearchParams, useNavigate, useLocation, Link } from 'react-router-dom';
import {
  Store,
  Lock,
  User,
  ArrowRight,
  Eye,
  EyeOff,
  AlertTriangle,
  ShieldCheck,
  Sun,
  Moon,
  KeyRound,
  RefreshCw,
  Clock,
  UserCheck,
  Building2,
} from 'lucide-react';
import { authApi } from '../api/client';
import { useAuth } from '../hooks/useAuth';
import { useToast } from '../context/ToastContext';
import { useTheme } from '../context/ThemeContext';
import TelegramConnectionGate from '../components/auth/TelegramConnectionGate';

const OTP_EXPIRY_SECONDS = 180; // 3 daqiqa

export default function SetupAccount() {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const toast = useToast();
  const { loginStep2 } = useAuth();
  const { isDark, toggleTheme } = useTheme();

  const token = searchParams.get('token');

  // Initial purpose detection from URL query params or pathname
  const initialPurpose = useMemo(() => {
    const paramPurpose = searchParams.get('purpose');
    if (paramPurpose) return paramPurpose;
    if (location.pathname.includes('/reset-password')) return 'reset_password';
    return 'new_owner';
  }, [searchParams, location.pathname]);

  // Dynamic context received from backend token verification
  const [purpose, setPurpose] = useState(initialPurpose);
  const [tenantName, setTenantName] = useState('');
  const [position, setPosition] = useState('');
  const [verifiedUserHint, setVerifiedUserHint] = useState('');
  const [verifyingToken, setVerifyingToken] = useState(Boolean(token));
  const [isTokenExpired, setIsTokenExpired] = useState(false);

  // Step 1 = password, Step 2 = Telegram binding, Step 3 = OTP verification.
  const [step, setStep] = useState(1);
  const [username, setUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Telegram and OTP state
  const [accountUsername, setAccountUsername] = useState('');
  const [phoneHint, setPhoneHint] = useState('');
  const [loginTicket, setLoginTicket] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpLoading, setOtpLoading] = useState(false);
  const [otpTimeLeft, setOtpTimeLeft] = useState(OTP_EXPIRY_SECONDS);

  // 1. Verify token on mount (Read-only peek)
  useEffect(() => {
    if (!token) {
      setErrorMsg("Parol o‘rnatish xavfsizlik tokeni topilmadi. Iltimos, emailingizga kelgan to‘liq havoladan foydalaning.");
      setVerifyingToken(false);
      return;
    }

    let isMounted = true;
    setVerifyingToken(true);

    authApi.passwordResetVerify(token)
      .then(async (res) => {
        if (!isMounted) return;
        if (res && res.valid === false) {
          setIsTokenExpired(true);
          setErrorMsg(res.detail || "Ushbu havola eskirgan yoki undan allaqachon foydalanilgan.");
        } else if (res && res.valid) {
          if (res.purpose) setPurpose(res.purpose);
          if (res.tenant_name) setTenantName(res.tenant_name);
          if (res.position) setPosition(res.position);
          if (res.username) {
            setAccountUsername(res.username);
            setVerifiedUserHint(`@${res.username}`);
          } else if (res.phone_hint) {
            setVerifiedUserHint(res.phone_hint);
          } else if (res.email_hint) {
            setVerifiedUserHint(res.email_hint);
          }
          if (res.phone_hint) setPhoneHint(res.phone_hint);
          if (res.phase === 'pending_2fa') {
            const resumed = await authApi.passwordResetResume(token);
            if (!isMounted) return;
            setAccountUsername(resumed.username || res.username || '');
            setPhoneHint(resumed.phone_hint || res.phone_hint || '');
            setLoginTicket(resumed.login_ticket);
            setStep(2);
          }
        }
      })
      .catch((err) => {
        if (!isMounted) return;
        setErrorMsg(err.message || 'Havolani tekshirib bo‘lmadi. Sahifani yangilab ko‘ring.');
        if (err.status === 400 || err.status === 401) setIsTokenExpired(true);
      })
      .finally(() => {
        if (isMounted) setVerifyingToken(false);
      });

    return () => {
      isMounted = false;
    };
  }, [token]);

  // 2. OTP 3-daqiqa ortga sanash taymeri
  useEffect(() => {
    if (step !== 3) return;
    const interval = setInterval(() => {
      setOtpTimeLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [step]);

  const formatTimer = (seconds) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  // 3. Dynamic UI copy tailored to the purpose / service type
  const config = useMemo(() => {
    switch (purpose) {
      case 'reset_password':
        return {
          icon: KeyRound,
          title: 'Parolni Qayta Tiklash',
          subtitle: 'Hisobingiz uchun yangi xavfsiz parol belgilang',
          badgeLabel: 'Hisob:',
          badgeValue: verifiedUserHint || (accountUsername ? `@${accountUsername}` : phoneHint || null),
          showUsernameField: false,
          submitText: 'Parolni yangilash va davom etish',
          step2Title: 'Xavfsizlik Tasdig‘i (Telegram 2FA)',
          step2Subtitle: 'Parolni yangilashni yakunlash uchun Telegram orqali yuborilgan 6 xonali tasdiqlash kodini kiriting',
          step2SuccessMsg: 'Parol muvaffaqiyatli yangilandi! Tizimga xush kelibsiz.',
        };

      case 'new_employee':
        return {
          icon: UserCheck,
          title: 'Jamoaga Xush Kelibsiz!',
          subtitle: tenantName
            ? `"${tenantName}" jamoasiga qo‘shilish uchun shaxsiy parolingizni belgilang`
            : 'ILBI jamoasiga qo‘shilish uchun shaxsiy parolingizni belgilang',
          badgeLabel: 'Lavozim:',
          badgeValue: position ? `${position}${tenantName ? ` • ${tenantName}` : ''}` : (tenantName || null),
          showUsernameField: true,
          usernamePlaceholder: 'masalan: ali_kassir',
          submitText: 'Hisobni faollashtirish (2FA)',
          step2Title: 'Xodim Hisobini Tasdiqlash (2FA)',
          step2Subtitle: 'Ishni boshlash uchun Telegram botingizga yuborilgan 6 xonali tasdiqlash kodini kiriting',
          step2SuccessMsg: 'Xush kelibsiz! Jamoa tizimiga muvaffaqiyatli kirdingiz.',
        };

      case 'transfer_owner':
        return {
          icon: Building2,
          title: 'Do‘kon Boshqaruvini Qabul Qilish',
          subtitle: tenantName
            ? `"${tenantName}" do‘koni egaligi va to‘liq boshqaruvini qabul qilish uchun parolingizni belgilang`
            : 'Do‘kon boshqaruvini qabul qilish uchun shaxsiy parolingizni belgilang',
          badgeLabel: 'Do‘kon:',
          badgeValue: tenantName || null,
          showUsernameField: true,
          usernamePlaceholder: 'masalan: ali_owner',
          submitText: 'Boshqaruvni faollashtirish (2FA)',
          step2Title: 'Boshqaruvni Tasdiqlash (Telegram 2FA)',
          step2Subtitle: 'Do‘kon boshqaruvini qabul qilish uchun Telegram orqali yuborilgan 6 xonali kodni kiriting',
          step2SuccessMsg: 'Do‘kon boshqaruvi muvaffaqiyatli qabul qilindi!',
        };

      case 'new_owner':
      default:
        return {
          icon: Store,
          title: 'Do‘kon Hisobini Faollashtirish',
          subtitle: tenantName
            ? `"${tenantName}" do‘koningizni boshqarish uchun shaxsiy parolingizni belgilang`
            : 'ILBI platformasiga kirish uchun parolingizni belgilang',
          badgeLabel: 'Do‘kon:',
          badgeValue: tenantName || null,
          showUsernameField: true,
          usernamePlaceholder: 'masalan: ali_owner',
          submitText: 'Do‘konni faollashtirish (2FA)',
          step2Title: 'Do‘konni Faollashtirish (Telegram 2FA)',
          step2Subtitle: 'Do‘kon boshqaruv paneliga kirish uchun Telegram orqali yuborilgan 6 xonali tasdiqlash kodini kiriting',
          step2SuccessMsg: 'Do‘koningizga xush kelibsiz! Tizimga muvaffaqiyatli kirdingiz.',
        };
    }
  }, [purpose, tenantName, position, verifiedUserHint, accountUsername, phoneHint]);

  const HeaderIcon = step === 1 ? config.icon : ShieldCheck;

  const renewSetupTicket = async () => {
    const resumed = await authApi.passwordResetResume(token);
    setAccountUsername(resumed.username || accountUsername);
    setPhoneHint(resumed.phone_hint || phoneHint);
    setLoginTicket(resumed.login_ticket);
    setOtpCode('');

    if (resumed.telegram_linked) {
      try {
        const otpRes = await authApi.sendTelegramOtp(resumed.login_ticket);
        if (otpRes?.otp_sent) {
          setOtpTimeLeft(OTP_EXPIRY_SECONDS);
          setStep(3);
          toast.info('Tasdiqlash kodi Telegram orqali yuborildi.');
          return resumed;
        }
      } catch {
        // Fallback to step 2 if send fails
      }
    }

    setStep(2);
    return resumed;
  };

  const recoverExpiredTicket = async () => {
    try {
      await renewSetupTicket();
      toast.warning('Tasdiqlash muddati tugadi. Havola orqali qayta davom eting.');
    } catch {
      toast.warning('Kirish muddati tugagan. Yangi parolingiz bilan qayta kiring.');
      navigate('/login', { replace: true });
    }
  };

  // 4. Submit Step 1
  const handleStep1Submit = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    if (!token) {
      setErrorMsg("Token mavjud emas yoki yaroqsiz.");
      return;
    }

    if (newPassword.length < 8) {
      setErrorMsg("Parol kamida 8 ta belgidan iborat bo‘lishi kerak.");
      return;
    }

    if (newPassword !== confirmPassword) {
      setErrorMsg("Kiritilgan parollar bir-biriga mos kelmadi.");
      return;
    }

    setLoading(true);
    try {
      const res = await authApi.passwordResetConfirm({
        token,
        new_password: newPassword,
        username: config.showUsernameField && username.trim() ? username.trim() : undefined,
      });

      const effectiveUsername = res.username || (config.showUsernameField ? username.trim() : accountUsername);
      if (!res.login_ticket) throw new Error('Hisob yaratildi, ammo kirishni davom ettirib bo‘lmadi. Login sahifasiga o‘ting.');
      setAccountUsername(effectiveUsername);
      setPhoneHint(res.phone_hint || phoneHint);
      setLoginTicket(res.login_ticket);
      setNewPassword('');
      setConfirmPassword('');

      // Agar Telegram botga allaqachon bog'langan bo'lsa, Step 2 (botni ulash) kerak emas!
      if (res.telegram_linked) {
        try {
          const otpRes = await authApi.sendTelegramOtp(res.login_ticket);
          if (otpRes?.otp_sent) {
            setOtpCode('');
            setOtpTimeLeft(OTP_EXPIRY_SECONDS);
            setStep(3);
            toast.success('Parol saqlandi. Tasdiqlash kodi Telegram botingizga yuborildi.');
            return;
          }
        } catch (otpErr) {
          if (otpErr.status === 404 || otpErr.data?.error === 'telegram_contact_not_found') {
            setStep(2);
            return;
          }
          setErrorMsg(otpErr.message || 'Kodni yuborishda xatolik yuz berdi');
        }
      }

      setStep(2);
      toast.success('Parol saqlandi. Endi Telegram botda telefoningizni ulang.');
    } catch (err) {
      if (err.data?.detail === 'setup_already_started') {
        try {
          await renewSetupTicket();
          setNewPassword('');
          setConfirmPassword('');
          return;
        } catch (resumeError) {
          setErrorMsg(resumeError.message || 'Faollashtirishni davom ettirib bo‘lmadi.');
        }
      } else {
        setErrorMsg(err.message || "Parolni o‘rnatishda xatolik yuz berdi. Havola eskirgan bo‘lishi mumkin.");
      }
    } finally {
      setLoading(false);
    }
  };

  // 5. Verify the OTP only after the bot binding and code delivery.
  const handleStep2Verify = async (e) => {
    e.preventDefault();
    if (otpTimeLeft === 0) {
      setErrorMsg("Tasdiqlash kodi muddati tugagan (3 daqiqa o‘tdi). Iltimos, kodni qayta yuboring.");
      return;
    }

    if (!otpCode || otpCode.trim().length !== 6) {
      setErrorMsg("Iltimos, 6 xonali tasdiqlash kodini to‘liq kiriting.");
      return;
    }

    setErrorMsg('');
    setOtpLoading(true);
    try {
      await loginStep2(accountUsername, loginTicket, otpCode.trim());
      toast.success(config.step2SuccessMsg);
      navigate('/dashboard', { replace: true });
    } catch (err) {
      if (err.data?.error === 'invalid_or_expired_login_ticket') {
        await recoverExpiredTicket();
      } else {
        setErrorMsg(err.message || "Tasdiqlash kodi noto‘g‘ri yoki muddati o‘tgan.");
      }
    } finally {
      setOtpLoading(false);
    }
  };

  // 6. Resend OTP
  const handleResendOtp = async () => {
    if (otpTimeLeft > 0 || otpLoading) return;
    setErrorMsg('');
    setOtpLoading(true);
    try {
      await authApi.sendTelegramOtp(loginTicket);
      setOtpCode('');
      setOtpTimeLeft(OTP_EXPIRY_SECONDS);
      toast.info("Yangi tasdiqlash kodi Telegram orqali yuborildi.");
    } catch (err) {
      if (err.data?.error === 'invalid_or_expired_login_ticket') {
        await recoverExpiredTicket();
      } else if (err.status === 404 || err.data?.error === 'telegram_contact_not_found') {
        setStep(2);
        setErrorMsg("Telegram aloqasi uzilgan. Botda telefoningizni qayta ulang.");
      } else {
        setErrorMsg(err.message || "Kodni qayta yuborishda xatolik yuz berdi.");
      }
    } finally {
      setOtpLoading(false);
    }
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'var(--bg-app)',
        position: 'relative',
        padding: 20,
        transition: 'background-color 0.25s ease',
      }}
    >
      {/* Top Bar with Theme Switcher */}
      <div
        style={{
          position: 'absolute',
          top: 24,
          right: 24,
          display: 'flex',
          alignItems: 'center',
          gap: 12,
        }}
      >
        <button
          type="button"
          onClick={toggleTheme}
          style={{
            width: 44,
            height: 44,
            borderRadius: 14,
            background: 'var(--bg-chip)',
            border: '1px solid var(--border-subtle)',
            color: 'var(--text-primary)',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            transition: 'all 0.2s',
          }}
          title={isDark ? 'Kunduzgi rejimga o‘tish' : 'Tungi rejimga o‘tish'}
          aria-label="Mavzuni almashtirish"
        >
          {isDark ? <Sun size={18} color="var(--primary)" /> : <Moon size={18} />}
        </button>
      </div>

      <div
        className="glass-card animate-scale-in"
        style={{
          width: '100%',
          maxWidth: 460,
          padding: '40px 36px',
          borderRadius: 24,
          border: '1px solid var(--border-card)',
          background: 'var(--bg-card)',
          boxShadow: isDark ? '0 24px 60px rgba(0, 0, 0, 0.7)' : 'var(--shadow-lg)',
          position: 'relative',
          zIndex: 10,
        }}
      >
        {/* Token Verification Loading State */}
        {verifyingToken ? (
          <div style={{ textAlign: 'center', padding: '40px 0' }}>

            <p style={{ color: 'var(--text-muted)', fontSize: 13.5, margin: 0, fontWeight: 500 }}>
              <IlbiLoader label="Xavfsizlik havolasi tekshirilmoqda..." />
            </p>
          </div>
        ) : isTokenExpired ? (
          /* Expired / Invalid Token State */
          <div style={{ textAlign: 'center', padding: '10px 0' }}>
            <div
              style={{
                width: 60,
                height: 60,
                borderRadius: 20,
                background: 'rgba(var(--danger-rgb), 0.12)',
                color: 'var(--accent-rose)',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: 16,
                border: '1px solid rgba(var(--danger-rgb), 0.25)',
              }}
            >
              <Clock size={32} />
            </div>
            <h1 style={{ fontSize: 22, fontWeight: 800, letterSpacing: '-0.02em', margin: '0 0 10px 0' }}>
              Havola Muddati Tugagan
            </h1>
            <p style={{ color: 'var(--text-muted)', fontSize: 13.5, lineHeight: 1.6, margin: '0 0 24px 0' }}>
              {errorMsg || (purpose === 'reset_password'
                ? 'Parolni tiklash havolasi 24 soat amal qiladi va parol yangilangach tugaydi.'
                : 'Faollashtirish havolasi 24 soat amal qiladi; hisobingizga Telegram orqali kirganingizdan keyin tugaydi.')}
              {' '}Agar parolni saqlagan bo‘lsangiz, login sahifasida yangi parolingiz bilan davom eting.
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Link
                to="/login"
                className="btn btn-primary"
                style={{ padding: '12px 20px', textDecoration: 'none', display: 'inline-flex', justifyContent: 'center', alignItems: 'center', gap: 8 }}
              >
                <span>Login sahifasiga o‘tish</span>
                <ArrowRight size={16} />
              </Link>
            </div>
          </div>
        ) : (
          /* Normal Active Token Flow */
          <>
            {/* Brand Icon & Heading tailored to Purpose */}
            {step !== 2 && <div style={{ textAlign: 'center', marginBottom: 26 }}>
              <div
                style={{
                  width: 56,
                  height: 56,
                  borderRadius: 18,
                  background: 'var(--primary)',
                  color: 'var(--text-on-primary)',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  boxShadow: isDark ? 'var(--primary-glow)' : 'var(--shadow-md)',
                  marginBottom: 14,
                }}
              >
                <HeaderIcon size={28} />
              </div>

              <h1 style={{ fontSize: 23, fontWeight: 800, letterSpacing: '-0.02em', margin: 0 }}>
                {step === 1 ? config.title : config.step2Title}
              </h1>

              <p style={{ color: 'var(--text-muted)', fontSize: 13.5, marginTop: 6, fontWeight: 500, lineHeight: 1.5 }}>
                {step === 1 ? config.subtitle : config.step2Subtitle}
              </p>

              {/* Dynamic Context Pill (e.g. Account username, position, or store name) */}
              {step === 1 && config.badgeValue && (
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '4px 12px',
                    borderRadius: 20,
                    background: 'var(--bg-chip)',
                    border: '1px solid var(--border-subtle)',
                    fontSize: 12,
                    color: 'var(--text-secondary)',
                    marginTop: 10,
                  }}
                >
                  <span style={{ color: 'var(--text-muted)' }}>{config.badgeLabel}</span>
                  <strong style={{ color: 'var(--primary)', fontWeight: 700 }}>{config.badgeValue}</strong>
                </div>
              )}
            </div>}

            {errorMsg && (
              <div
                style={{
                  background: 'rgba(var(--danger-rgb), 0.12)',
                  border: '1px solid rgba(var(--danger-rgb), 0.3)',
                  borderRadius: 12,
                  padding: '12px 14px',
                  color: 'var(--accent-rose)',
                  fontSize: 13,
                  marginBottom: 20,
                  fontWeight: 500,
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 10,
                }}
              >
                <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
                <div>{errorMsg}</div>
              </div>
            )}

            {step === 1 ? (
              <form onSubmit={handleStep1Submit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                {/* Username field: ONLY shown for onboarding purposes (new_owner, new_employee, transfer_owner), HIDDEN for reset_password! */}
                {config.showUsernameField && (
                  <div>
                    <label htmlFor="username" style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                      Login (ixtiyoriy)
                    </label>
                    <div style={{ position: 'relative' }}>
                      <User
                        size={18}
                        color="var(--text-muted)"
                        style={{ position: 'absolute', left: 14, top: 14 }}
                      />
                      <input
                        id="username"
                        name="username"
                        autoComplete="username"
                        type="text"
                        placeholder={config.usernamePlaceholder || "masalan: ali_owner"}
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        className="input-field"
                        style={{ paddingLeft: 42 }}
                      />
                    </div>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4, display: 'block' }}>
                      Agar kiritmasangiz, telefon raqamingiz yoki emailingiz orqali ham kirishingiz mumkin.
                    </span>
                  </div>
                )}

                <div>
                  <label htmlFor="new-password" style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                    Yangi Parol <span style={{ color: 'var(--accent-rose)' }}>*</span>
                  </label>
                  <div style={{ position: 'relative' }}>
                    <Lock
                      size={18}
                      color="var(--text-muted)"
                      style={{ position: 'absolute', left: 14, top: 14 }}
                    />
                    <input
                      id="new-password"
                      name="new-password"
                      autoComplete="new-password"
                      type={showPassword ? 'text' : 'password'}
                      placeholder="Kamida 8 ta belgi"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      required
                      minLength={8}
                      className="input-field"
                      style={{ paddingLeft: 42, paddingRight: 42 }}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label={showPassword ? 'Parolni yashirish' : 'Parolni ko‘rsatish'}
                      title={showPassword ? 'Parolni yashirish' : 'Parolni ko‘rsatish'}
                      aria-controls="new-password confirm-password"
                      style={{
                        position: 'absolute',
                        right: 14,
                        top: 14,
                        background: 'none',
                        border: 'none',
                        color: 'var(--text-muted)',
                        cursor: 'pointer',
                      }}
                    >
                      {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="confirm-password" style={{ display: 'block', fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>
                    Parolni Qayta Kiriting <span style={{ color: 'var(--accent-rose)' }}>*</span>
                  </label>
                  <div style={{ position: 'relative' }}>
                    <Lock
                      size={18}
                      color="var(--text-muted)"
                      style={{ position: 'absolute', left: 14, top: 14 }}
                    />
                    <input
                      id="confirm-password"
                      name="confirm-password"
                      autoComplete="new-password"
                      type={showPassword ? 'text' : 'password'}
                      placeholder="Parolni qaytadan kiriting"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      required
                      minLength={8}
                      className="input-field"
                      style={{ paddingLeft: 42 }}
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading || !token}
                  className="btn btn-primary"
                  style={{ marginTop: 8, padding: '13px' }}
                >
                  <span>{loading ? 'Saqlanmoqda...' : config.submitText}</span>
                  <ArrowRight size={18} />
                </button>

                <div style={{ textAlign: 'center', marginTop: 8 }}>
                  <Link to="/login" style={{ fontSize: 13, color: 'var(--text-muted)', fontWeight: 500 }}>
                    Login sahifasiga qaytish
                  </Link>
                </div>
              </form>
            ) : step === 2 ? (
              <TelegramConnectionGate
                key={loginTicket}
                loginTicket={loginTicket}
                phoneHint={phoneHint}
                onRenew={renewSetupTicket}
                onOtpSent={() => {
                  setErrorMsg('');
                  setOtpCode('');
                  setOtpTimeLeft(OTP_EXPIRY_SECONDS);
                  setStep(3);
                  toast.success('Tasdiqlash kodi Telegram orqali yuborildi.');
                }}
                onBack={() => navigate('/login')}
                backLabel="Login sahifasiga qaytish"
              />
            ) : (
              /* Step 3: Telegram OTP code input and login */
              <form onSubmit={handleStep2Verify} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div
                  style={{
                    textAlign: 'center',
                    padding: '16px',
                    borderRadius: 14,
                    background: 'var(--primary-light)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <ShieldCheck size={28} color="var(--primary)" style={{ margin: '0 auto 6px' }} />
                  <div style={{ fontSize: 13, color: 'var(--text-primary)', fontWeight: 700 }}>
                    2-Bosqichli Xavfsizlik (2FA)
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                    Telegram botingizga 6 xonali tasdiqlash kodi yuborildi
                  </div>
                  {phoneHint && (
                    <div style={{ fontSize: 12, color: 'var(--primary)', marginTop: 4, fontWeight: 700 }}>
                      Raqam: {phoneHint}
                    </div>
                  )}
                </div>

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <label htmlFor="otp-code" style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)' }}>
                      Telegram Tasdiqlash Kodi (6 xonali) <span style={{ color: 'var(--accent-rose)' }}>*</span>
                    </label>
                    <span style={{ fontSize: 12, fontWeight: 700, color: otpTimeLeft > 30 ? 'var(--primary)' : 'var(--accent-rose)' }}>
                      {formatTimer(otpTimeLeft)}
                    </span>
                  </div>
                  <div style={{ position: 'relative' }}>
                    <KeyRound
                      size={18}
                      color="var(--text-muted)"
                      style={{ position: 'absolute', left: 14, top: 14 }}
                    />
                    <input
                      id="otp-code"
                      name="one-time-code"
                      autoComplete="one-time-code"
                      inputMode="numeric"
                      type="text"
                      placeholder={otpTimeLeft === 0 ? "Muddati tugagan" : "123456"}
                      maxLength={6}
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                      disabled={otpTimeLeft === 0}
                      autoFocus
                      required
                      className="input-field"
                      style={{
                        paddingLeft: 42,
                        fontSize: 20,
                        letterSpacing: '0.25em',
                        fontWeight: 800,
                        textAlign: 'center',
                        opacity: otpTimeLeft === 0 ? 0.6 : 1,
                      }}
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={otpLoading || otpCode.length !== 6 || otpTimeLeft === 0}
                  className="btn btn-primary"
                  style={{ padding: '13px', width: '100%', marginTop: 4 }}
                >
                  <span>{otpLoading ? 'Tekshirilmoqda...' : otpTimeLeft === 0 ? 'Kodni Yangilang' : 'Tasdiqlash va Tizimga Kirish'}</span>
                  <ArrowRight size={18} />
                </button>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, flexWrap: 'wrap', gap: 8 }}>
                  <button
                    type="button"
                    onClick={handleResendOtp}
                    disabled={otpTimeLeft > 0 || otpLoading}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: otpTimeLeft > 0 ? 'var(--text-muted)' : 'var(--primary)',
                      fontSize: 12.5,
                      fontWeight: 600,
                      cursor: otpTimeLeft > 0 ? 'not-allowed' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 6,
                      padding: 0,
                    }}
                  >
                    {otpLoading ? <IlbiLoader size={22} inline decorative /> : <RefreshCw size={14} />}
                    <span>
                      {otpTimeLeft > 0 ? `Kodni qayta yuborish (${formatTimer(otpTimeLeft)})` : 'Kodni qayta yuborish'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => navigate('/login')}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--text-muted)',
                      fontSize: 12.5,
                      cursor: 'pointer',
                      padding: 0,
                    }}
                  >
                    Login sahifasiga qaytish
                  </button>
                </div>
              </form>
            )}
          </>
        )}
      </div>
    </div>
  );
}
