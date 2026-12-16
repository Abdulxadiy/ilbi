import { useEffect } from 'react';
import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { CircleCheck, Download, ExternalLink, RefreshCw, Smartphone, Sparkles } from 'lucide-react-native';
import { IlbiMark } from '../../components/brand/IlbiMark';
import { Banner } from '../../components/ui/Banner';
import { Button } from '../../components/ui/Button';
import { Page } from '../../components/ui/Page';
import { isDesignPreview } from '../../dev/preview';
import { useAppNavigation } from '../../navigation/useAppNavigation';
import { useTheme } from '../../theme/ThemeContext';
import { HERO_DARK, HERO_LIGHT, useTone } from '../../theme/tone';
import { appStatus, checkedLabel, offered, PLATFORMS, releaseMeta, sizeLabel, type AppStatus } from './downloadsView';
import { hasPlatformMark, PlatformMark } from './PlatformMark';
import type { Release, ReleasePlatform } from './releases';
import { useUpdates } from './UpdatesProvider';

const white = (alpha: number) => `rgba(255, 255, 255, ${alpha})`;

/** This phone's app at the top, then every official package, then how to install one. */
export function DownloadsScreen({ tabbed = false }: { tabbed?: boolean }) {
  const updates = useUpdates(), navigation = useAppNavigation();
  const { refresh } = updates;
  useEffect(() => { void refresh(); }, [refresh]);
  const packages = offered(updates.feed);
  return <Page title="Yuklab olish" onBack={navigation.goBack} insetBottom={!tabbed}>
    <AppCard status={appStatus(updates)} />
    {isDesignPreview ? <Banner kind="info" text="Dizayn rejimi: haqiqiy paketlar yuklanmaydi." /> : null}
    {updates.error ? <Banner kind="error" text={updates.error + (updates.feed ? ' Oxirgi tekshirilgan ro‘yxat ko‘rsatilmoqda.' : '')} /> : null}
    {updates.actionMessage ? <Banner kind="info" text={updates.actionMessage} /> : null}
    <SectionTitle title="Barcha ilovalar" hint="Shu hisob bilan kompyuter va boshqa telefonlarda ishlang" />
    {packages.length ? packages.map(row => <PackageCard key={row.platform} platform={row.platform} release={updates.feed![row.platform]!} />)
      : <EmptyPackages loading={updates.loading} onRetry={() => { void updates.refresh(); }} />}
    <InstallSteps />
  </Page>;
}

function AppCard({ status }: { status: AppStatus }) {
  const { isDark } = useTheme(), updates = useUpdates();
  const hero = isDark ? HERO_DARK : HERO_LIGHT, checked = checkedLabel(updates.checkedAt);
  return <View testID="app-update-card" style={[styles.hero, { backgroundColor: hero }]}>
    <View pointerEvents="none" style={[styles.glow, styles.glowTop]} />
    <View pointerEvents="none" style={[styles.glow, styles.glowBottom]} />
    <View style={styles.heroHead}>
      <View style={styles.markTile} accessibilityLabel="ILBI" accessibilityRole="image"><IlbiMark size={30} monochromeColor="#141820" /></View>
      <View style={styles.heroCopy}>
        <Text style={styles.heroTitle}>ILBI telefon ilovasi</Text>
        <Text style={styles.heroSub}>{updates.installed ? 'Sizdagi versiya: ' + updates.installed.version : 'Brauzerda ochilgan'}</Text>
      </View>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Qayta tekshirish" accessibilityState={{ busy: updates.loading }} disabled={updates.loading}
        onPress={() => { void updates.refresh(); }} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }} style={styles.refresh}>
        {updates.loading ? <ActivityIndicator size="small" color="#FFFFFF" /> : <RefreshCw size={18} color="#FFFFFF" />}
      </TouchableOpacity>
    </View>
    <StatusLine status={status} hero={hero} />
    {checked ? <Text style={styles.checked}>Tekshirildi: {checked}</Text> : null}
  </View>;
}

function StatusLine({ status, hero }: { status: AppStatus; hero: string }) {
  const updates = useUpdates();
  if (status.kind === 'update') {
    const size = sizeLabel(status.release.bytes);
    return <>
      <View style={styles.pill}><Sparkles size={15} color="#FFFFFF" /><Text style={styles.pillText}>
        {status.release.version === updates.installed?.version ? 'Yangilangan nusxa mavjud' : 'Yangi versiya: v' + status.release.version}{size ? ' · ' + size : ''}
      </Text></View>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="Yangilash" accessibilityState={{ busy: updates.opening, disabled: updates.opening }} disabled={updates.opening}
        activeOpacity={0.85} onPress={() => { void updates.open(status.release); }} style={[styles.heroButton, updates.opening && { opacity: 0.6 }]}>
        {updates.opening ? <ActivityIndicator size="small" color={hero} /> : <Download size={18} color={hero} />}
        <Text style={[styles.heroButtonText, { color: hero }]}>Yangilash</Text>
      </TouchableOpacity>
      <Text style={styles.heroNote}>Yangilash telefoningizning rasmiy oynasida tugaydi. Eski ilovani o‘chirmang.</Text>
    </>;
  }
  if (status.kind === 'latest') return <View style={styles.pill}><CircleCheck size={15} color="#FFFFFF" /><Text style={styles.pillText}>Eng so‘nggi versiya o‘rnatilgan</Text></View>;
  const text = {
    unconfirmed: 'Yangilanish holatini tasdiqlash uchun qayta tekshiring.',
    checking: 'Yangi versiya tekshirilmoqda…',
    unknown: 'Bu qurilma uchun rasmiy reliz ma’lumoti hali mavjud emas.',
    browser: 'O‘rnatilgan ilova versiyasi Android yoki iOS ilovasida ko‘rsatiladi.',
  }[status.kind];
  return <Text style={styles.heroText}>{text}</Text>;
}

function SectionTitle({ title, hint }: { title: string; hint: string }) {
  const { colors } = useTheme();
  return <View style={styles.section}>
    <Text style={[styles.sectionTitle, { color: colors.text }]} accessibilityRole="header">{title}</Text>
    <Text style={[styles.sectionHint, { color: colors.textSecondary }]}>{hint}</Text>
  </View>;
}

/** Each system's own mark on its own colour; Linux's penguin is drawn in the text colour. */
function markLook(platform: ReleasePlatform, isDark: boolean, ink: string) {
  if (platform === 'android') return { color: isDark ? '#3DDC84' : '#1E9E5A', bg: isDark ? 'rgba(61, 220, 132, 0.14)' : 'rgba(61, 220, 132, 0.16)' };
  if (platform === 'windows') return { color: isDark ? '#4CA8F0' : '#0078D4', bg: isDark ? 'rgba(76, 168, 240, 0.14)' : 'rgba(0, 120, 212, 0.10)' };
  return { color: ink, bg: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(28, 24, 48, 0.06)' };
}

function PackageCard({ platform, release }: { platform: ReleasePlatform; release: Release }) {
  const { colors, isDark } = useTheme(), tone = useTone(), updates = useUpdates();
  const info = PLATFORMS.find(row => row.platform === platform)!, look = markLook(platform, isDark, colors.text);
  const store = release.kind === 'store';
  // The very build this phone runs: same version and, when the feed names one, the same build.
  const mine = updates.installed?.platform === platform && updates.installed.version === release.version && (release.buildNumber === null || release.buildNumber === updates.installed.buildNumber);
  const label = store ? info.name + ' uchun ilovalar do‘konida ochish' : info.name + ' uchun yuklab olish';
  return <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} accessibilityHint={releaseMeta(release, info.file)} accessibilityState={{ disabled: updates.opening }}
    disabled={updates.opening} activeOpacity={0.8} onPress={() => { void updates.open(release); }}
    style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
    <View style={[styles.cardMark, { backgroundColor: look.bg }]}>
      {hasPlatformMark(platform) ? <PlatformMark platform={platform} color={look.color} /> : <Smartphone size={24} color={look.color} />}
    </View>
    <View style={styles.cardCopy}>
      <View style={styles.cardTitleRow}>
        <Text style={[styles.cardTitle, { color: colors.text }]}>{info.name}</Text>
        {mine ? <View style={[styles.tag, { backgroundColor: tone.inBg }]}><Text style={[styles.tagText, { color: tone.inText }]}>Shu telefonda</Text></View> : null}
      </View>
      <Text style={[styles.cardHint, { color: colors.textSecondary }]}>{info.hint}</Text>
      <Text style={[styles.cardMeta, { color: colors.textTertiary }]}>{releaseMeta(release, info.file)}</Text>
    </View>
    <View style={[styles.cardAction, { backgroundColor: tone.tint }]}>
      {store ? <ExternalLink size={18} color={colors.primaryAction} /> : <Download size={18} color={colors.primaryAction} />}
    </View>
  </TouchableOpacity>;
}

function EmptyPackages({ loading, onRetry }: { loading: boolean; onRetry: () => void }) {
  const { colors } = useTheme();
  return <View style={[styles.empty, { backgroundColor: colors.surface, borderColor: colors.border }]}>
    {loading ? <ActivityIndicator color={colors.primaryAction} /> : <Download size={22} color={colors.textTertiary} />}
    <Text style={[styles.emptyText, { color: colors.textSecondary }]}>{loading ? 'Yuklamalar ro‘yxati olinmoqda…' : 'Rasmiy yuklamalar ro‘yxati hali kelmadi.'}</Text>
    {loading ? null : <Button title="Qayta urinish" size="sm" variant="secondary" onPress={onRetry} />}
  </View>;
}

const STEPS = [
  'Kerakli faylni yuklab oling: telefon uchun APK, kompyuter uchun Setup.',
  'Yuklangan faylni oching. Telefon ruxsat so‘rasa, «Ruxsat berish»ni bosing.',
  'Eski ilovani o‘chirmang: yangisi ustidan o‘rnatiladi, ma’lumotlar saqlanadi.',
];

function InstallSteps() {
  const { colors } = useTheme(), tone = useTone();
  return <View style={[styles.steps, { backgroundColor: colors.surface, borderColor: colors.border }]}>
    <Text style={[styles.stepsTitle, { color: colors.text }]} accessibilityRole="header">Qanday o‘rnatiladi?</Text>
    {STEPS.map((step, index) => <View key={step} style={styles.step}>
      <View style={[styles.stepNumber, { backgroundColor: tone.tint }]}><Text style={[styles.stepNumberText, { color: colors.primaryAction }]}>{index + 1}</Text></View>
      <Text style={[styles.stepText, { color: colors.textSecondary }]}>{step}</Text>
    </View>)}
  </View>;
}

const styles = StyleSheet.create({
  hero: { borderRadius: 22, padding: 18, overflow: 'hidden', shadowColor: '#5A189A', shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.25, shadowRadius: 18, elevation: 6 },
  glow: { position: 'absolute', borderRadius: 999, backgroundColor: white(0.07) },
  glowTop: { width: 220, height: 220, top: -110, right: -70 },
  glowBottom: { width: 140, height: 140, bottom: -80, left: -40, backgroundColor: white(0.05) },
  heroHead: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  markTile: { width: 52, height: 52, borderRadius: 16, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  heroCopy: { flex: 1, minWidth: 0 },
  heroTitle: { color: '#FFFFFF', fontSize: 17, fontWeight: '800' },
  heroSub: { color: white(0.82), fontSize: 14, marginTop: 2 },
  refresh: { width: 40, height: 40, borderRadius: 20, backgroundColor: white(0.16), alignItems: 'center', justifyContent: 'center' },
  pill: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: 16, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: white(0.18) },
  pillText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700', flexShrink: 1 },
  heroText: { color: white(0.9), fontSize: 14, lineHeight: 20, marginTop: 16 },
  heroButton: { marginTop: 14, minHeight: 50, borderRadius: 14, backgroundColor: '#FFFFFF', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  heroButtonText: { fontSize: 16, fontWeight: '700' },
  heroNote: { color: white(0.78), fontSize: 13, lineHeight: 18, marginTop: 10 },
  checked: { color: white(0.7), fontSize: 12, marginTop: 14 },
  section: { gap: 2, marginTop: 4 },
  sectionTitle: { fontSize: 18, fontWeight: '800' },
  sectionHint: { fontSize: 13 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 14, borderWidth: 1, borderRadius: 18, padding: 14 },
  cardMark: { width: 52, height: 52, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  cardCopy: { flex: 1, minWidth: 0, gap: 2 },
  cardTitleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  cardTitle: { fontSize: 16, fontWeight: '700' },
  cardHint: { fontSize: 13 },
  cardMeta: { fontSize: 12, fontWeight: '600', marginTop: 2 },
  tag: { borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  tagText: { fontSize: 11, fontWeight: '700' },
  cardAction: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  empty: { borderWidth: 1, borderRadius: 18, padding: 18, alignItems: 'center', gap: 10 },
  emptyText: { fontSize: 14, textAlign: 'center' },
  steps: { borderWidth: 1, borderRadius: 18, padding: 16, gap: 12 },
  stepsTitle: { fontSize: 16, fontWeight: '700' },
  step: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  stepNumber: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  stepNumberText: { fontSize: 13, fontWeight: '800' },
  stepText: { flex: 1, fontSize: 14, lineHeight: 20 },
});
