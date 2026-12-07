import {
  LayoutDashboard,
  ShoppingCart,
  Package,
  Boxes,
  Receipt,
  CreditCard,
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
} from 'lucide-react';


export function getNavigation({ user, isOwner, isAdmin }) {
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

  // Role-based Nav Items (Clean, readable, no overlapping static badges)
  return [
    ...(canAccessDashboard
      ? [
          {
            to: '/dashboard',
            label: isAdmin ? 'Boshqaruv paneli' : 'Ish stoli',
            icon: LayoutDashboard,
          },
        ]
      : []),
    ...(isAdmin
      ? [
          { to: '/accounts', label: 'Hisoblar va kirish', icon: Users, keywords: 'login telegram' },
          {
            to: '/tenants',
            label: 'Do‘konlar',
            icon: Store,
          },
          {
            to: '/seller-profiles/review',
            label: 'Sotuvchi tekshiruvi',
            keywords: 'ytt mchj profil',
            icon: ShieldCheck,
          },
        ]
      : []),
    ...(!isAdmin
      ? [
          {
            to: '/pos',
            label: 'Kassa (POS)',
            icon: ShoppingCart,
          },
          {
            to: '/catalog',
            label: 'Katalog',
            keywords: 'tovar mahsulot narx',
            icon: Package,
          },
          ...(canSeePrices
            ? [{ to: '/catalog/prices', label: 'Narxlar', keywords: 'qayta baholash narx tarixi ustama foiz yangi narx', icon: Tags }]
            : []),
          ...(canSeeBundles
            ? [{ to: '/catalog/bundles', label: 'To‘plamlar', keywords: 'toplam komplekt nabor sovga yigish ajratish tarkib', icon: PackageOpen }]
            : []),
          ...(canManagePromotions
            ? [{ to: '/sales/promotions', label: 'Aksiyalar', keywords: 'aksiya sovg‘a 2+1 bepul foiz chegirma bayram', icon: Gift }]
            : []),
          ...(canManageBonus
            ? [{ to: '/sales/bonus', label: 'Bonuslar', keywords: 'bonus ball sodiqlik mijoz karta foiz yig‘ildi', icon: Sparkles }]
            : []),
          {
            to: '/inventory',
            label: 'Ombor',
            keywords: 'qoldiq kirim harakatlar',
            icon: Boxes,
          },
          {
            to: '/inventory/documents',
            label: 'Ombor hujjatlari',
            keywords: 'kirim nakladnoy qaytarish hisobdan chiqarish hujjat',
            icon: FileStack,
          },
          {
            to: '/inventory/stocktakes',
            label: 'Inventarizatsiya',
            keywords: 'sanash qoldiq kamomad ortiqcha revizia dalolatnoma',
            icon: ClipboardCheck,
          },
          {
            to: '/inventory/analysis',
            label: 'Ombor tahlili',
            keywords: 'buyurtma tavsiya minimal qoldiq abc oos tugagan muzlagan sotilmayotgan sanadagi qoldiq harakat',
            icon: ChartNoAxesCombined,
          },
          {
            to: '/suppliers',
            label: 'Ta’minotchilar',
            keywords: 'yetkazib beruvchi stir',
            icon: Truck,
          },
          {
            to: '/sales',
            label: 'Savdolar tarixi',
            keywords: 'chek sotuv',
            icon: Receipt,
          },
          {
            to: '/debts',
            label: 'Mijoz nasiyalari',
            keywords: 'qarz nasiya kontragent',
            icon: CreditCard,
          },
          {
            to: '/b2b',
            label: 'B2B tranzaksiyalar',
            keywords: 'hamkor faktura',
            icon: Building2,
          },
          {
            to: '/shifts',
            label: 'Kassa va smena',
            keywords: 'z-hisobot chiqim kirim',
            icon: Coins,
          },
          ...(canSeeReports
            ? [{ to: '/reports', label: 'Hisobotlar', keywords: 'kunma-kun kunlik umumiy foyda xarajat excel', icon: FileChartColumn }]
            : []),
        ]
      : []),
    ...(isAdmin || isOwner
      ? [
          { to: '/history', label: 'Tarix', icon: History },
          ...(isOwner ? [{ to: '/my-tenants', label: 'Mening do‘konlarim', icon: Store }] : []),
          {
            to: '/employees',
            label: 'Xodimlar',
            keywords: 'jamoa',
            icon: Users,
          },
          {
            to: '/audit',
            label: 'Audit jurnali',
            icon: ShieldCheck,
          },
        ]
      : []),
    ...(isAdmin || isOwner || userPerms.includes('tenants.manage_settings')
      ? [{ to: '/services', label: 'Xizmatlar va sozlamalar', icon: Sliders, keywords: 'valyuta kurs telegram chek' }] : []),
    {
      to: '/support',
      label: isAdmin ? 'Yordam: murojaatlar' : 'Yordam markazi',
      icon: Headphones,
      isSupportWidget: !isAdmin,
    },
    {
      to: '/docs',
      label: 'Qo‘llanma va hujjatlar',
      icon: BookOpen,
    },
    {
      to: '/download',
      label: 'Yuklab olish',
      icon: Download,
    },
    {
      to: '/profile',
      label: 'Mening profilim',
      keywords: 'parol',
      icon: User,
    },
  ];

}
