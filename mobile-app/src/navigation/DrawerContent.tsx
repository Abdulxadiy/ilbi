import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePermissions } from '../features/auth/usePermissions';
import React, { useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { DrawerContentComponentProps } from 'expo-router/drawer';
import { Archive, ArrowLeftRight, BarChart3, Bell, ChevronRight, ClipboardCheck, Clock, Headset, Home, LogOut, Moon, Package, Search, Settings, Store, Sun, User as UserIcon, Users, Wallet, X } from 'lucide-react-native';
import { useAppNavigation } from './useAppNavigation';
import { IlbiLogo } from '../components/brand/IlbiLogo';
import { searchAppPlaces, scoreText, type AppPlace } from './appSearch';
import { useAuth } from '../features/auth/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import { useScopedQuery } from '../hooks/useScopedQuery';
import { noOutline, useFieldFocus } from '../components/ui/fieldFocus';
import { offersTransfers } from '../features/inventory/transfers';
import { radius, spacing, typography } from '../theme/tokens';

/** Count of a paged list (`count`, or the length of a plain array). */
function countOf(value: unknown): number {
  if (Array.isArray(value)) return value.length;
  const count = value && typeof value === 'object' ? (value as { count?: unknown }).count : 0;
  return typeof count === 'number' ? count : 0;
}

export const DrawerContent: React.FC<DrawerContentComponentProps> = ({ navigation }) => {
  const { colors, mode, setMode, isDark } = useTheme();
  const appNavigation = useAppNavigation();
  const { user, activeTenant, logout } = useAuth();

  const [sectionSearch, setSectionSearch] = useState('');
  const searchFocus = useFieldFocus();
  const { canOpen } = usePermissions();
  const insets = useSafeAreaInsets();
  // B2B is listed only for a shop that has B2B documents; a partner's new document also arrives as a notification.
  const b2bAllowed = canOpen('B2B');
  const b2bIncoming = useScopedQuery(b2bAllowed ? '/sales/b2b/inbox/?all_statuses=true&page=1&page_size=1' : null, countOf);
  const b2bOutgoing = useScopedQuery(b2bAllowed ? '/sales/b2b/outgoing/?all_statuses=true&page=1&page_size=1' : null, countOf);
  const b2bInUse = (b2bIncoming.data ?? 0) > 0 || (b2bOutgoing.data ?? 0) > 0;

  // Grouped like the work itself; the bottom bar already holds Bosh, Tovar, Savdo and Cheklar.
  const menuItems = [
    ...(user?.role === 'platform_admin' ? [{ id: 'admin', group: '', label: 'Platforma boshqaruvi', icon: Home, route: 'Admin', keywords: 'admin hisoblar dokonlar murojaat sotuvchi' }] : []),
    { id: 'bosh', group: '', label: 'Bosh sahifa', icon: Home, route: 'Bosh', keywords: 'asosiy ish stoli bugun' },
    { id: 'smena', group: 'Savdo', label: 'Kassa va smena', icon: Wallet, route: 'Cashbox', keywords: 'kassa smena yopish z hisobot chiqim kirim' },
    { id: 'mijozlar', group: 'Savdo', label: 'Mijozlar', icon: Users, drawerRoute: 'Customers', keywords: 'mijoz kontragent xaridor nasiya' },
    { id: 'qarzlar', group: 'Savdo', label: 'Qarzlar', icon: Clock, route: 'Qarz', keywords: 'nasiya qarz tolov' },
    ...(b2bInUse ? [{ id: 'b2b', group: 'Savdo', label: 'B2B savdolar', icon: Store, route: 'B2B', keywords: 'hamkor faktura' }] : []),
    { id: 'tovarlar', group: 'Ombor', label: 'Tovarlar', icon: Package, route: 'Tovar', keywords: 'mahsulot katalog narx shtrix kod' },
    { id: 'ombor', group: 'Ombor', label: 'Ombor', icon: Archive, drawerRoute: 'Inventory', keywords: 'qoldiq kirim harakat' },
    ...(offersTransfers(user, canOpen('Transfers')) ? [{ id: 'otkazma', group: 'Ombor', label: 'Filialga o‘tkazish', icon: ArrowLeftRight, route: 'Transfers', keywords: 'filial dokon transfer otkazma jonatish qabul kochirish' }] : []),
    { id: 'inventarizatsiya', group: 'Ombor', label: 'Inventarizatsiya', icon: ClipboardCheck, drawerRoute: 'Stocktake', keywords: 'sanash revizia kamomad' },
    { id: 'hisobotlar', group: 'Hisobot', label: 'Hisobotlar', icon: BarChart3, drawerRoute: 'Reports', keywords: 'kunlik davr foyda excel z hisobot' },
    { id: 'tarix', group: 'Hisobot', label: 'Tarix', icon: Clock, route: 'History', keywords: 'amallar faoliyat audit' },
    { id: 'xodimlar', group: 'Boshqaruv', label: 'Xodimlar', icon: Users, route: 'Employees', keywords: 'jamoa kassir ruxsat orinbosar' },
    { id: 'bildirishnomalar', group: 'Boshqaruv', label: 'Bildirishnomalar', icon: Bell, route: 'Notifications', keywords: 'xabar push' },
    { id: 'sozlamalar', group: 'Boshqaruv', label: 'Sozlamalar', icon: Settings, drawerRoute: 'Settings', keywords: 'mavzu profil yangilanish amallar jurnali sinxron' },
  ];

  // The box finds sections by name or keyword in any spelling (Cyrillic, o‘/o, x/h) and, below
  // them, the screens and settings inside the app that this person may open.
  const searching = sectionSearch.trim() !== '';
  const filteredItems = menuItems.filter((item) =>
    canOpen(item.route || item.drawerRoute || '') && (!searching
      || scoreText(sectionSearch, item.label, item.keywords) > 0
      || item.label.toLowerCase().includes(sectionSearch.trim().toLowerCase()))
  );
  const places = searching ? searchAppPlaces(sectionSearch, canOpen, user?.role === 'platform_admin') : [];
  const openPlace = (place: AppPlace) => {
    navigation.closeDrawer();
    setSectionSearch('');
    appNavigation.navigate(place.route, place.params);
  };

  const handleNavigate = (item: (typeof menuItems)[0]) => {
    navigation.closeDrawer();
    if (item.route) {
      appNavigation.navigate(item.route);
    } else if (item.drawerRoute) {
      appNavigation.navigate(item.drawerRoute);
    }
  };

  const displayName = user ? `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.username : 'Foydalanuvchi';
  const roleName = user?.role === 'owner' ? "Do'kon egasi" : user?.role === 'staff' ? (activeTenant?.is_deputy ? `O‘rinbosar · ${activeTenant.deputy_owner_name || "do'kon egasi"} nomidan` : 'Xodim') : 'Administrator';

  return (
    <View style={[styles.container, { backgroundColor: colors.surface }]}>
      {/* Top Header */}
      <View style={[styles.header, { borderBottomColor: colors.borderSubtle }]}>
        <IlbiLogo height={24} />
        <TouchableOpacity accessibilityRole="button"
          accessibilityLabel="Menyuni yopish"
          onPress={() => navigation.closeDrawer()}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          style={styles.closeBtn}
        >
          <X size={20} color={colors.text} />
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scrollBody} keyboardShouldPersistTaps="handled">
        {/* User Card */}
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Profilni ochish" onPress={() => { navigation.closeDrawer(); appNavigation.navigate('Profile'); }} style={styles.userSection}>
          <View style={[styles.avatarCircle, { backgroundColor: colors.surfaceSecondary }]}>
            {user?.avatar_url ? (
              <Image source={{ uri: user.avatar_url }} style={styles.avatarImg} accessibilityLabel="Profil rasmi" />
            ) : (
              <UserIcon size={20} color={colors.text} />
            )}
          </View>
          <View style={styles.userInfo}>
            <Text style={[styles.userName, { color: colors.text }]} numberOfLines={1}>
              {displayName}
            </Text>
            <Text style={[styles.userRole, { color: colors.textSecondary }]}>{roleName}</Text>
          </View>
        </TouchableOpacity>

        {/* Store Selector Button */}
        <TouchableOpacity accessibilityRole="button"
          activeOpacity={0.7}
          onPress={() => { navigation.closeDrawer(); appNavigation.navigate('Stores'); }}
          style={[styles.storeButton, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}
        >
          <Store size={18} color={colors.text} />
          <Text style={[styles.storeName, { color: colors.text }]} numberOfLines={1}>
            {activeTenant?.name || "Do'kon tanlanmagan"}
          </Text>
          <Text style={[styles.chevron, { color: colors.textMuted }]}>›</Text>
        </TouchableOpacity>

        {/* Section Search */}
        <View style={[styles.searchBox, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }, searchFocus.ring]}>
          <Search size={16} color={colors.textMuted} />
          <TextInput accessibilityLabel="Ilova bo‘ylab qidirish"
            placeholder="Bo‘lim yoki sozlama qidirish..."
            autoCorrect={false}
            autoCapitalize="none"
            placeholderTextColor={colors.textMuted}
            value={sectionSearch}
            onChangeText={setSectionSearch}
            onFocus={searchFocus.onFocus}
            onBlur={searchFocus.onBlur}
            style={[styles.searchInput, { color: colors.text }, noOutline]}
          />
          {sectionSearch ? (
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Qidiruvni tozalash" onPress={() => setSectionSearch('')}>
              <X size={14} color={colors.textMuted} />
            </TouchableOpacity>
          ) : null}
        </View>

        {/* Navigation Items */}
        <View style={styles.menuList}>
          {filteredItems.map((item, index) => {
            const Icon = item.icon;
            const heading = !searching && item.group && item.group !== filteredItems[index - 1]?.group ? item.group : '';
            return (
              <React.Fragment key={item.id}>
              {heading ? <Text style={[styles.groupLabel, { color: colors.textMuted }]}>{heading.toUpperCase()}</Text> : null}
              <TouchableOpacity accessibilityRole="button"
                onPress={() => handleNavigate(item)}
                style={styles.menuItem}
              >
                <View style={styles.menuIconContainer}>
                  <Icon size={19} color={colors.text} />
                </View>
                <Text style={[styles.menuItemText, { color: colors.text }]}>{item.label}</Text>
              </TouchableOpacity>
              </React.Fragment>
            );
          })}
          {places.length > 0 ? (
            <View accessibilityLabel="Ilova ichida topilganlar">
              <Text style={[styles.groupLabel, { color: colors.textMuted }]}>ILOVA ICHIDA</Text>
              {places.map((place) => (
                <TouchableOpacity accessibilityRole="button" accessibilityLabel={`${place.title}, ${place.where}`}
                  key={place.id} onPress={() => openPlace(place)} style={styles.menuItem}>
                  <View style={styles.menuIconContainer}>
                    <Search size={17} color={colors.textMuted} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.menuItemText, { color: colors.text }]} numberOfLines={1}>{place.title}</Text>
                    <Text style={[styles.placeWhere, { color: colors.textMuted }]} numberOfLines={1}>{place.where}</Text>
                  </View>
                </TouchableOpacity>
              ))}
            </View>
          ) : null}
          {searching && !filteredItems.length && !places.length ? (
            <Text style={[styles.placeWhere, { color: colors.textMuted, paddingVertical: spacing.md }]}>Hech narsa topilmadi</Text>
          ) : null}
        </View>

        {/* Logout Action */}
        <TouchableOpacity accessibilityRole="button" onPress={logout} style={styles.logoutButton}>
          <LogOut size={18} color={colors.danger} />
          <Text style={[styles.logoutText, { color: colors.danger }]}>Chiqish</Text>
        </TouchableOpacity>
      </ScrollView>

      {/* Bottom Theme Selector (Ko'rinish: Tizim, Kunduz, Tun) */}
      <View style={[styles.themeFooter, { borderTopColor: colors.borderSubtle, paddingBottom: Math.max(spacing.md, insets.bottom) }]}>
        {canOpen('Support') ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Qo‘llab-quvvatlash" activeOpacity={0.8}
          onPress={() => { navigation.closeDrawer(); appNavigation.navigate('Support'); }}
          style={[styles.supportCard, { backgroundColor: isDark ? 'rgba(194, 155, 255, 0.12)' : 'rgba(142, 59, 235, 0.08)', borderColor: isDark ? 'rgba(194, 155, 255, 0.28)' : 'rgba(142, 59, 235, 0.22)' }]}>
          <View style={[styles.supportIcon, { backgroundColor: colors.primaryAction }]}>
            <Headset size={19} color={colors.primaryActionText} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.supportTitle, { color: colors.text }]}>Qo‘llab-quvvatlash</Text>
            <Text style={[styles.supportHint, { color: colors.textSecondary }]} numberOfLines={1}>Savol bo‘lsa, operatorga yozing</Text>
          </View>
          <ChevronRight size={18} color={colors.primaryAction} />
        </TouchableOpacity> : null}
        <Text style={[styles.themeLabel, { color: colors.textSecondary }]}>Mavzu</Text>
        <View style={[styles.themeSegments, { backgroundColor: colors.surfaceSecondary }]}>
          <TouchableOpacity accessibilityRole="button"
            onPress={() => setMode('light')}
            style={[
              styles.themeSegmentBtn,
              mode === 'light' && { backgroundColor: colors.surface, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.1, shadowRadius: 2, elevation: 1 },
            ]}
          >
            <Sun size={15} color={mode === 'light' ? colors.text : colors.textMuted} />
            <Text
              style={[
                styles.themeSegmentText,
                { color: mode === 'light' ? colors.text : colors.textMuted },
                mode === 'light' && { fontWeight: '600' },
              ]}
            >
              Kunduz
            </Text>
          </TouchableOpacity>

          <TouchableOpacity accessibilityRole="button"
            onPress={() => setMode('dark')}
            style={[
              styles.themeSegmentBtn,
              mode === 'dark' && { backgroundColor: colors.surface, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.1, shadowRadius: 2, elevation: 1 },
            ]}
          >
            <Moon size={15} color={mode === 'dark' ? colors.text : colors.textMuted} />
            <Text
              style={[
                styles.themeSegmentText,
                { color: mode === 'dark' ? colors.text : colors.textMuted },
                mode === 'dark' && { fontWeight: '600' },
              ]}
            >
              Tun
            </Text>
          </TouchableOpacity>
        </View>
      </View>


    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.xxl,
    paddingBottom: spacing.md,
    borderBottomWidth: 1,
  },
  closeBtn: {
    padding: spacing.xs,
  },
  scrollBody: {
    padding: spacing.lg,
  },
  userSection: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.md,
  },
  avatarCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.md,
    overflow: 'hidden',
  },
  avatarImg: {
    width: 40,
    height: 40,
    borderRadius: 20,
  },
  userInfo: {
    flex: 1,
  },
  userName: {
    fontSize: typography.size.md,
    fontWeight: typography.weight.bold,
  },
  userRole: {
    fontSize: typography.size.xs,
    marginTop: 2,
  },
  storeButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    marginBottom: spacing.md,
  },
  storeName: {
    flex: 1,
    marginLeft: spacing.sm,
    fontSize: typography.size.sm,
    fontWeight: typography.weight.semibold,
  },
  chevron: {
    fontSize: typography.size.lg,
    marginLeft: spacing.xs,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    height: 38,
    marginBottom: spacing.lg,
  },
  searchInput: {
    flex: 1,
    marginLeft: spacing.sm,
    fontSize: typography.size.sm,
    paddingVertical: 0,
  },
  menuList: {
    marginBottom: spacing.lg,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.md,
    borderRadius: radius.md,
  },
  menuIconContainer: {
    width: 28,
    alignItems: 'center',
    marginRight: spacing.md,
  },
  menuItemText: {
    fontSize: typography.size.md,
    fontWeight: typography.weight.medium,
  },
  groupLabel: {
    fontSize: typography.size.xs,
    fontWeight: typography.weight.semibold,
    letterSpacing: 0.6,
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
  },
  placeWhere: {
    fontSize: typography.size.xs,
    marginTop: 2,
  },
  logoutButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.md,
    marginTop: spacing.sm,
  },
  logoutText: {
    marginLeft: spacing.md,
    fontSize: typography.size.md,
    fontWeight: typography.weight.semibold,
  },
  themeFooter: {
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderTopWidth: 1,
  },
  supportCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderWidth: 1,
    borderRadius: radius.lg,
    marginBottom: spacing.md,
  },
  supportIcon: {
    width: 38,
    height: 38,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  supportTitle: {
    fontSize: typography.size.md,
    fontWeight: typography.weight.semibold,
  },
  supportHint: {
    fontSize: typography.size.xs,
    marginTop: 2,
  },
  themeLabel: {
    fontSize: typography.size.xs,
    fontWeight: typography.weight.medium,
    marginBottom: spacing.xs,
  },
  themeSegments: {
    flexDirection: 'row',
    borderRadius: radius.md,
    padding: 3,
  },
  themeSegmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    borderRadius: radius.sm,
  },
  themeSegmentText: {
    fontSize: typography.size.xs,
    fontWeight: typography.weight.medium,
    marginLeft: 4,
  },
  storePickerList: {
    paddingVertical: spacing.md,
  },
  storePickerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    marginBottom: spacing.sm,
  },
  storePickerItemText: {
    flex: 1,
    marginLeft: spacing.md,
    fontSize: typography.size.md,
    fontWeight: typography.weight.medium,
  },
  activeCheck: {
    fontSize: typography.size.md,
    fontWeight: typography.weight.bold,
  },
  emptyStores: {
    textAlign: 'center',
    padding: spacing.lg,
  },
});
