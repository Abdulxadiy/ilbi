import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePermissions } from '../features/auth/usePermissions';
import React, { useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { DrawerContentComponentProps } from 'expo-router/drawer';
import { Archive, BarChart3, Bell, ClipboardCheck, Clock, Download, FileText, Home, LifeBuoy, LogOut, Moon, Package, Search, Settings, ShoppingCart, Store, Sun, User as UserIcon, Users, Wallet, X } from 'lucide-react-native';
import { useAppNavigation } from './useAppNavigation';
import { IlbiLogo } from '../components/brand/IlbiLogo';
import { searchAppPlaces, scoreText, type AppPlace } from './appSearch';
import { useAuth } from '../features/auth/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import { radius, spacing, typography } from '../theme/tokens';


export const DrawerContent: React.FC<DrawerContentComponentProps> = ({ navigation }) => {
  const { colors, mode, setMode } = useTheme();
  const appNavigation = useAppNavigation();
  const { user, activeTenant, logout } = useAuth();

  const [sectionSearch, setSectionSearch] = useState('');
  const { canOpen } = usePermissions();
  const insets = useSafeAreaInsets();

  const menuItems = [
    ...(user?.role === 'platform_admin' ? [{ id: 'admin', label: 'Platforma boshqaruvi', icon: Home, route: 'Admin', keywords: 'admin hisoblar dokonlar murojaat sotuvchi' }] : []),
    { id: 'bosh', label: 'Bosh sahifa', icon: Home, route: 'Bosh', keywords: 'asosiy ish stoli bugun' },
    { id: 'kassa', label: 'Kassa', icon: ShoppingCart, route: 'Savdo', keywords: 'savdo sotuv savat pos chek' },
    { id: 'smena', label: 'Kassa va smena', icon: Wallet, route: 'Cashbox', keywords: 'smena z hisobot chiqim kirim' },
    { id: 'tovarlar', label: 'Tovarlar', icon: Package, route: 'Tovar', keywords: 'mahsulot katalog narx shtrix kod' },
    { id: 'ombor', label: 'Ombor', icon: Archive, drawerRoute: 'Inventory', keywords: 'qoldiq kirim transfer harakat' },
    { id: 'inventarizatsiya', label: 'Inventarizatsiya', icon: ClipboardCheck, drawerRoute: 'Stocktake', keywords: 'sanash revizia kamomad' },
    { id: 'mijozlar', label: 'Mijozlar', icon: Users, drawerRoute: 'Customers', keywords: 'mijoz kontragent xaridor nasiya' },
    { id: 'xodimlar', label: 'Xodimlar', icon: Users, route: 'Employees', keywords: 'jamoa kassir ruxsat orinbosar' },
    { id: 'qarzlar', label: 'Qarzlar', icon: Clock, route: 'Qarz', keywords: 'nasiya qarz tolov' },
    { id: 'hujjatlar', label: 'Hujjatlar', icon: FileText, drawerRoute: 'Documents', keywords: 'chek faktura pdf' },
    { id: 'hisobotlar', label: 'Hisobotlar', icon: BarChart3, drawerRoute: 'Reports', keywords: 'kunlik davr foyda excel' },
    { id: 'tarix', label: 'Tarix', icon: Clock, route: 'History', keywords: 'amallar faoliyat audit' },
    { id: 'savdolar-tarixi', label: 'Savdolar tarixi', icon: Clock, route: 'SalesHistory', keywords: 'chek sotuv qaytarish' },
    { id: 'b2b', label: 'B2B savdolar', icon: Store, route: 'B2B', keywords: 'hamkor faktura' },
    { id: 'bildirishnomalar', label: 'Bildirishnomalar', icon: Bell, route: 'Notifications', keywords: 'xabar push' },
    { id: 'profil', label: 'Profil', icon: UserIcon, route: 'Profile', keywords: 'parol ism telefon' },
    { id: 'sync', label: 'Amallar va sinxronlash', icon: Archive, route: 'Sync', keywords: 'oflayn navbat sinxron' },
    { id: 'sozlamalar', label: 'Sozlamalar', icon: Settings, drawerRoute: 'Settings', keywords: 'mavzu server kesh' },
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
        <View style={[styles.searchBox, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
          <Search size={16} color={colors.textMuted} />
          <TextInput accessibilityLabel="Ilova bo‘ylab qidirish"
            placeholder="Bo‘lim yoki sozlama qidirish..."
            autoCorrect={false}
            autoCapitalize="none"
            placeholderTextColor={colors.textMuted}
            value={sectionSearch}
            onChangeText={setSectionSearch}
            style={[styles.searchInput, { color: colors.text }]}
          />
          {sectionSearch ? (
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Qidiruvni tozalash" onPress={() => setSectionSearch('')}>
              <X size={14} color={colors.textMuted} />
            </TouchableOpacity>
          ) : null}
        </View>

        {/* Navigation Items */}
        <View style={styles.menuList}>
          {filteredItems.map((item) => {
            const Icon = item.icon;
            return (
              <TouchableOpacity accessibilityRole="button"
                key={item.id}
                onPress={() => handleNavigate(item)}
                style={styles.menuItem}
              >
                <View style={styles.menuIconContainer}>
                  <Icon size={19} color={colors.text} />
                </View>
                <Text style={[styles.menuItemText, { color: colors.text }]}>{item.label}</Text>
              </TouchableOpacity>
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
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Yuklab olish" onPress={() => { navigation.closeDrawer(); appNavigation.navigate('Downloads'); }} style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 }}>
          <Download size={19} color={colors.text} /><Text style={{ color: colors.text, fontSize: typography.size.md, fontWeight: '600' }}>Yuklab olish</Text>
        </TouchableOpacity>
        {canOpen('Support') ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Qo‘llab-quvvatlash" onPress={() => { navigation.closeDrawer(); appNavigation.navigate('Support'); }} style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, marginBottom: 8 }}>
          <LifeBuoy size={19} color={colors.text} /><Text style={{ color: colors.text, fontSize: typography.size.md, fontWeight: '600' }}>Qo‘llab-quvvatlash</Text>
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
