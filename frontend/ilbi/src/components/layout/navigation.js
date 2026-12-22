import {
  LayoutDashboard,
  ShoppingCart,
  Package,
  Boxes,
  Receipt,
  BookUser,
  Building2,
  Coins,
  ShieldCheck,
  Store,
  Users,
  User,
  BookOpen,
  Headphones,
  Sliders,
  History,
  Download,
  FileStack,
  Truck,
  ClipboardCheck,
  FileChartColumn,
  ChartNoAxesCombined,
  Tags,
  Gift,
  Sparkles,
  PackageOpen,
  Archive,
  ArrowRightLeft,
  Wallet,
  HandCoins,
  PackagePlus,
} from 'lucide-react';


/** Menu sections, in the order the side menu shows them. "main" and "help" have no heading. */
export const NAV_GROUPS = [
  { id: 'main' },
  { id: 'platform', label: 'Platforma' },
  { id: 'sales', label: 'Savdo' },
  { id: 'catalog', label: 'Katalog' },
  { id: 'stock', label: 'Ombor' },
  { id: 'reports', label: 'Hisobot va nazorat' },
  { id: 'manage', label: 'Boshqaruv' },
  { id: 'help' },
];

/**
 * The tabs above the side menu: each shows its own sections, so the menu stays short however
 * many pages a shop has. "main" (Ish stoli) and "help" are not in a tab and always show.
 * A tab with no page for this person is not shown.
 */
export const NAV_TABS = [
  { id: 'platform', label: 'Platforma', icon: ShieldCheck, groups: ['platform'] },
  { id: 'sales', label: 'Savdo', icon: Store, groups: ['sales'] },
  { id: 'stock', label: 'Ombor va katalog', icon: Boxes, groups: ['catalog', 'stock'] },
  { id: 'reports', label: 'Hisobot va nazorat', icon: ChartNoAxesCombined, groups: ['reports'] },
  { id: 'manage', label: 'Boshqaruv', icon: Sliders, groups: ['manage'] },
];

/** The tab a menu group sits in, or null for the groups that always show. */
export const tabOfGroup = group => NAV_TABS.find(tab => tab.groups.includes(group || 'main'))?.id || null;

/** `isOwner` is true for the owner and for the owner's deputy (o‘rinbosar) in the open shop;
 * `isDeputy` keeps the owner's own account pages (their list of shops) for the owner. */
export function getNavigation({ user, isOwner, isAdmin, isDeputy = false }) {
  const userPerms = user?.permissions || [];
  const canAccessDashboard =
    !user ||
    isAdmin ||
    isOwner ||
    userPerms.includes('*') ||
    userPerms.includes('analytics.view_dashboard');
  // The day-by-day report shows cost and profit, so it also needs the cost permission.
  const canSeeReports =
    isOwner ||
    userPerms.includes('*') ||
    (userPerms.includes('analytics.view_dashboard') && userPerms.includes('catalog.view_cost_price'));
  // Prices: the history needs "Mahsulotlarni ko‘rish", revaluation "Mahsulotni tahrirlash".
  const canSeePrices =
    isOwner ||
    userPerms.includes('*') ||
    userPerms.includes('catalog.view_product') ||
    userPerms.includes('catalog.change_product');
  // Bundles (F-12): a bundle is a product, so its recipe goes with the product permissions.
  const canSeeBundles = canSeePrices;
  // Promotions (F-11): the till applies them for everyone; managing them is a permission of its own.
  const canManagePromotions = isOwner || userPerms.includes('*') || userPerms.includes('sales.manage_promotions');
  // Bonus points (F-10): the tiers and the customers' cards are their own permission; paying
  // with points at the till is another one.
  const canManageBonus = isOwner || userPerms.includes('*') || userPerms.includes('sales.manage_bonus');
  // The previous program's receipts (read-only archive) follow the sales history permission.
  const canSeeSales = isOwner || userPerms.includes('*') || userPerms.includes('sales.view_sale');
  // Sending goods to another shop of the same owner ("Filialga o‘tkazish") needs the transfer
  // permission. An owner with one shop has nowhere to send, so the row comes with the second
  // shop, as in the phone app; staff see it by the permission alone.
  // Staff pay is private: the owner, the deputy and whoever holds "Xodimlar oyligini ko‘rish".
  const canSeePayroll = isOwner || userPerms.includes('*') || userPerms.includes('payroll.view_payroll') || userPerms.includes('payroll.pay_salary');
  // «Tovar qabul qilish» (v2.2.1): the fast receiving sheet follows the intake permission.
  const canReceive = isOwner || userPerms.includes('*') || userPerms.includes('inventory.add_stock_intake');
  const canTransfer =
    (isOwner || userPerms.includes('*') || userPerms.includes('inventory.transfer_stock')) &&
    (user?.role !== 'owner' || (user?.tenants?.length || 0) > 1);

  // Role-based Nav Items (Clean, readable, no overlapping static badges)
  return [
    ...(canAccessDashboard
      ? [
          {
            to: '/dashboard', group: 'main',
            label: isAdmin ? 'Boshqaruv paneli' : 'Ish stoli',
            icon: LayoutDashboard,
          },
        ]
      : []),
    ...(isAdmin
      ? [
          { to: '/accounts', group: 'platform', label: 'Hisoblar va kirish', icon: Users, keywords: 'login telegram' },
          {
            to: '/tenants', group: 'platform',
            label: 'Do‘konlar',
            icon: Store,
          },
          {
            to: '/seller-profiles/review', group: 'platform',
            label: 'Sotuvchi tekshiruvi',
            keywords: 'ytt mchj profil',
            icon: ShieldCheck,
          },
        ]
      : []),
    ...(!isAdmin
      ? [
          {
            to: '/pos', group: 'sales',
            label: 'Kassa (POS)',
            icon: ShoppingCart,
          },
          {
            to: '/catalog', group: 'catalog',
            label: 'Katalog',
            keywords: 'tovar mahsulot narx',
            icon: Package,
          },
          ...(canSeePrices
            ? [{ to: '/catalog/prices', group: 'catalog', label: 'Narxlar', keywords: 'qayta baholash narx tarixi ustama foiz yangi narx', icon: Tags }]
            : []),
          ...(canSeeBundles
            ? [{ to: '/catalog/bundles', group: 'catalog', label: 'To‘plamlar', keywords: 'toplam komplekt nabor sovga yigish ajratish tarkib', icon: PackageOpen }]
            : []),
          ...(canManagePromotions
            ? [{ to: '/sales/promotions', group: 'sales', label: 'Aksiyalar', keywords: 'aksiya sovg‘a 2+1 bepul foiz chegirma bayram', icon: Gift }]
            : []),
          ...(canManageBonus
            ? [{ to: '/sales/bonus', group: 'sales', label: 'Bonuslar', keywords: 'bonus ball sodiqlik mijoz karta foiz yig‘ildi', icon: Sparkles }]
            : []),
          {
            to: '/inventory', group: 'stock',
            label: 'Ombor',
            keywords: 'qoldiq kirim harakatlar',
            icon: Boxes,
          },
          ...(canTransfer
            ? [{
                to: '/inventory/transfers', group: 'stock',
                label: 'Filialga o‘tkazish',
                keywords: 'filial otkazma otkazish transfer dokonlararo kochirish jonatish qabul',
                icon: ArrowRightLeft,
              }]
            : []),
          ...(canReceive
            ? [{
                to: '/inventory/receiving', group: 'stock',
                label: 'Tovar qabul qilish',
                keywords: 'qabul kirim prixod nakladnoy yetkazib berish skaner ustama marja yangi mahsulot',
                icon: PackagePlus,
              }]
            : []),
          {
            to: '/inventory/documents', group: 'stock',
            label: 'Ombor hujjatlari',
            keywords: 'kirim nakladnoy qaytarish hisobdan chiqarish hujjat',
            icon: FileStack,
          },
          {
            to: '/inventory/stocktakes', group: 'stock',
            label: 'Inventarizatsiya',
            keywords: 'sanash qoldiq kamomad ortiqcha revizia dalolatnoma',
            icon: ClipboardCheck,
          },
          {
            to: '/inventory/analysis', group: 'stock',
            label: 'Ombor tahlili',
            keywords: 'buyurtma tavsiya minimal qoldiq abc oos tugagan muzlagan sotilmayotgan sanadagi qoldiq harakat',
            icon: ChartNoAxesCombined,
          },
          {
            to: '/suppliers', group: 'stock',
            label: 'Ta’minotchilar',
            keywords: 'yetkazib beruvchi stir qarz qarzimiz haqqimiz nasiya naqd tolov akt sverka',
            icon: Truck,
          },
          {
            to: '/sales', group: 'sales',
            label: 'Savdolar tarixi',
            keywords: 'chek sotuv',
            icon: Receipt,
          },
          ...(canSeeSales
            ? [{ to: '/sales/archive', group: 'sales', label: 'Eski savdolar', keywords: 'arxiv oldingi dastur eski chek kochirilgan', icon: Archive }]
            : []),
          {
            to: '/debts', group: 'sales',
            label: 'Mijoz nasiyalari',
            keywords: 'qarz nasiya kontragent mijozlar mijoz qoshish tahrirlash arxiv ochirish',
            icon: BookUser,
          },
          {
            to: '/b2b', group: 'sales',
            label: 'B2B tranzaksiyalar',
            keywords: 'hamkor faktura',
            icon: Building2,
          },
          {
            to: '/shifts', group: 'sales',
            label: 'Kassa va smena',
            keywords: 'z-hisobot chiqim kirim',
            icon: Coins,
          },
          ...(canSeeReports
            ? [{ to: '/reports', group: 'reports', label: 'Hisobotlar', keywords: 'kunma-kun kunlik umumiy foyda xarajat excel', icon: FileChartColumn }]
            : []),
        ]
      : []),
    ...(isAdmin || isOwner
      ? [
          { to: '/history', group: 'reports', label: 'Tarix', icon: History },
          ...(isOwner && !isDeputy ? [{ to: '/my-tenants', group: 'manage', label: 'Mening do‘konlarim', icon: Store }] : []),
          {
            to: '/employees', group: 'manage',
            label: 'Xodimlar',
            keywords: 'jamoa',
            icon: Users,
          },
          {
            to: '/audit', group: 'reports',
            label: 'Audit jurnali',
            icon: ShieldCheck,
          },
        ]
      : []),
    ...(!isAdmin && canSeePayroll
      ? [{ to: '/payroll', group: 'manage', label: 'Xodimlar oyligi', icon: Wallet, keywords: 'oylik maosh ish haqi zarplata avans bonus jarima kunbay foiz' }]
      : []),
    ...(isAdmin || isOwner || userPerms.includes('tenants.manage_settings')
      ? [{ to: '/services', group: 'manage', label: 'Xizmatlar va sozlamalar', icon: Sliders, keywords: 'valyuta kurs telegram chek' }] : []),
    {
      to: '/support', group: 'help',
      label: isAdmin ? 'Yordam: murojaatlar' : 'Yordam markazi',
      icon: Headphones,
      isSupportWidget: !isAdmin,
    },
    {
      to: '/docs', group: 'help',
      label: 'Qo‘llanma va hujjatlar',
      icon: BookOpen,
    },
    {
      to: '/download', group: 'help',
      label: 'Yuklab olish',
      icon: Download,
    },
    ...(!isAdmin && !isOwner && user?.role === 'staff'
      ? [{ to: '/my-pay', group: 'help', label: 'Mening oyligim', icon: HandCoins, keywords: 'oylik maosh ish haqi avans' }]
      : []),
    {
      to: '/profile', group: 'help',
      label: 'Mening profilim',
      keywords: 'parol',
      icon: User,
    },
  ];

}
