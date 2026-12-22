// The name and one-line description of each signed-in page, shown in the page
// heading and in the browser tab (FE-05), so tabs and history can be told apart.

export const SITE_TITLE = 'ILBI — Savdo va boshqaruv tizimi';

// Public pages name what people search for: a till and stock program for a shop.
const PUBLIC_TITLES = {
  '/': 'ILBI — do‘kon uchun kassa va ombor dasturi',
  '/download': 'ILBI yuklab olish — Windows, Linux va Android',
  '/desktop-guide': 'ILBI — Ilovani sozlash',
  '/login': 'Kirish — ILBI',
  '/setup-account': 'Hisobni sozlash — ILBI',
  '/reset-password': 'Parolni tiklash — ILBI',
  '/accept-terms': 'Foydalanish shartlari — ILBI',
};

// The two pages search engines may list (robots.txt, sitemap.xml). Every other address
// is marked "noindex" and has no canonical address.
const INDEXED_PAGES = {
  '/': 'ILBI — do‘kon uchun savdo va boshqaruv platformasi. Kassa, ombor, nasiya, mijozlar, jamoa va hisobotlarni bir joydan boshqaring.',
  '/download': 'ILBI ilovasini yuklab oling: Windows va Linux uchun kompyuter ilovasi, Android uchun telefon ilovasi. Kompyuter ilovasi internet uzilganda ham ishlaydi.',
};

export function searchInfo(pathname) {
  const description = INDEXED_PAGES[pathname];
  if (!description) return { indexed: false };
  return { indexed: true, canonical: `https://ilbi.uz${pathname}`, description };
}

export function pageInfo(pathname, isAdmin = false) {
  if (pathname.startsWith('/inventory/receiving')) {
    return { title: 'Tovar qabul qilish', subtitle: 'Yetkazib berilgan tovarni skanerlab, narxi va ustamasi bilan bitta jadvalda qabul qilish' };
  }
  if (pathname.startsWith('/inventory/documents/')) {
    return { title: 'Ombor hujjati', subtitle: 'Qoralama, yakunlash, chop etish va Excel' };
  }
  if (pathname === '/inventory/stocktakes/new') {
    return { title: 'Yangi inventarizatsiya', subtitle: 'Butun do‘kon, bitta kategoriya yoki bitta ta’minotchi tovarlari' };
  }
  if (pathname.startsWith('/inventory/stocktakes/')) {
    return { title: 'Inventarizatsiya', subtitle: 'Sanash, farqlar, dalolatnoma va yakunlash' };
  }
  switch (pathname) {
    case '/dashboard':
      return {
        title: isAdmin ? 'Boshqaruv paneli' : 'Ish stoli',
        subtitle: isAdmin ? 'Hisoblar, do‘konlar, murojaatlar va ma’muriy nazorat' : 'Biznesingizning jonli ko‘rsatkichlari, tushum va qoldiqlar',
      };
    case '/pos':
      return {
        title: 'Kassa (POS)',
        subtitle: 'Shtrix-kod skaneri, savat va tezkor to‘lov qabuli',
      };
    case '/catalog':
      return {
        title: 'Mahsulotlar katalogi',
        subtitle: 'Barcha tovarlar, narxlar va rasmlar',
      };
    case '/catalog/prices':
      return {
        title: 'Narxlar',
        subtitle: 'Qayta baholash: ko‘p tovar narxini birdan o‘zgartirish, va har bir narx o‘zgarishi tarixi',
      };
    case '/catalog/bundles':
      return {
        title: 'To‘plamlar',
        subtitle: 'Do‘kon o‘zi yasaydigan tovarlar: tarkibi, nechta yasash mumkin, yig‘ish va ajratish',
      };
    case '/sales/promotions':
      return {
        title: 'Aksiyalar',
        subtitle: '“N + M sovg‘a” va muddatli foizli chegirmalar: kassa ularni o‘zi qo‘llaydi',
      };
    case '/inventory':
      return {
        title: 'Ombor',
        subtitle: 'Tovar kirimi, qoldiqlar tahlili va hisobdan chiqarishlar',
      };
    case '/inventory/transfers':
      return {
        title: 'Filialga o‘tkazish',
        subtitle: 'Tovarni o‘zingizning boshqa do‘koningizga jo‘natish va kelganini qabul qilish',
      };
    case '/inventory/documents':
      return {
        title: 'Ombor hujjatlari',
        subtitle: 'Kirim, ta’minotchiga qaytarish va hisobdan chiqarish hujjatlari',
      };
    case '/inventory/stocktakes':
      return {
        title: 'Inventarizatsiya',
        subtitle: 'Bir nechta xodim bilan sanash, kamomad va ortiqchani tuzatish',
      };
    case '/inventory/analysis':
      return {
        title: 'Ombor tahlili',
        subtitle: 'Buyurtma tavsiyasi, sanadagi qoldiq, ABC, tugab qolgan kunlar, muzlagan mablag‘ va sotilmayotgan tovarlar',
      };
    case '/suppliers':
      return {
        title: 'Ta’minotchilar',
        subtitle: 'Qarzimiz va haqqimiz, to‘lovlar, akt-sverka va ta’minotchi kartalari',
      };
    case '/sales':
      return {
        title: 'Savdolar tarixi',
        subtitle: 'Cheklar, sotuvlar jurnali, bekor qilishlar va kassa tushumlari',
      };
    case '/sales/archive':
      return {
        title: 'Eski savdolar',
        subtitle: 'Oldingi dasturdan ko‘chirilgan cheklar: faqat ko‘rish, qidirish va Excel',
      };
    case '/debts':
      return {
        title: 'Mijoz nasiyalari',
        subtitle: 'Mijozlar: qo‘shish, tahrirlash, arxiv va o‘chirish; qarz to‘lovlari va xaridlar tarixi',
      };
    case '/b2b':
      return {
        title: 'B2B tranzaksiyalar',
        subtitle: 'Kiruvchi B2B fakturalar, qabul qilish, rad etish va tovar qaytishlari',
      };
    case '/shifts':
      return {
        title: 'Kassa va smena',
        subtitle: 'Chiqim va kirimlar, smena yopish jurnali',
      };
    case '/reports':
      return {
        title: 'Hisobotlar',
        subtitle: 'Kunma-kun va oylik (davr) hisobotlari: savdo, foyda, tovarlar, sotuvchilar, xarajatlar, Excel bilan',
      };
    case '/my-tenants':
      return {
        title: 'Mening do‘konlarim',
        subtitle: 'Har bir do‘konning katalogi, tovar qoldig‘i va kassasi alohida yuritiladi',
      };
    case '/tenants':
      return {
        title: 'Do‘konlar boshqaruvi',
        subtitle: 'Platformadagi barcha do‘konlar va ularning faolligi',
      };
    case '/payroll':
      return {
        title: 'Xodimlar oyligi',
        subtitle: 'Oylik shartlari, oylik varaqasi, avans, bonus va jarima, oyni yopish',
      };
    case '/my-pay':
      return { title: 'Mening oyligim', subtitle: 'Oylik shartim, shu oy hisoblangani, berilgani va qolgani' };
    case '/employees':
      return {
        title: 'Xodimlar',
        subtitle: 'Do‘kon xodimlari, lavozimlar, ishga olish va bo‘shatish',
      };
    case '/services':
      return {
        title: 'Xizmatlar va sozlamalar',
        subtitle: isAdmin ? 'Platforma bildirishnomalari, kirish xavfsizligi va do‘kon sozlamalari' : 'Valyuta kursi, Telegram guruhlar, kassa cheki va hisobotlar avtomatizatsiyasi',
      };
    case '/accounts':
      return { title: 'Hisoblar va kirish', subtitle: 'Barcha hisoblar, login va Telegram ulanishlarini boshqarish' };
    case '/audit':
      return {
        title: 'Audit jurnali',
        subtitle: 'Barcha ma’muriy va moliyaviy amallar xavfsizlik nazorati',
      };
    case '/history':
      return { title: 'Amallar tarixi', subtitle: 'Sotuv, kirim, tahrir va barcha muhim harakatlar bir joyda' };
    case '/profile':
      return {
        title: 'Mening profilim',
        subtitle: 'Shaxsiy ma’lumotlar, profilingiz rasmi va xavfsizlik sozlamalari',
      };
    case '/docs':
      return {
        title: 'Qo‘llanma va hujjatlar',
        subtitle: 'Tizimni boshqarish bo‘yicha qo‘llanmalar va rasmiy huquqiy kelishuvlar',
      };
    case '/support':
      return {
        title: isAdmin ? 'Yordam: murojaatlar' : 'Yordam markazi',
        subtitle: isAdmin
          ? 'Foydalanuvchilar va mehmonlarning murojaatlarini ko‘rib chiqish'
          : 'Savollaringiz va takliflaringiz bo‘yicha qo‘llab-quvvatlash xizmati',
      };
    case '/seller-profiles/review':
      return { title: 'Sotuvchi tekshiruvi', subtitle: 'YTT, MChJ va boshqa sotuvchilar taqdim etgan ma’lumotlarni ko‘rib chiqing' };
    default:
      return { title: 'ILBI', subtitle: '' };
  }
}

/** The browser tab title: the page name first, so a narrow tab still shows it. */
export function documentTitle(pathname, isAdmin = false) {
  if (PUBLIC_TITLES[pathname]) return PUBLIC_TITLES[pathname];
  if (pathname.startsWith('/r/') || pathname.startsWith('/receipt/')) return 'Elektron chek — ILBI';
  const { title } = pageInfo(pathname, isAdmin);
  return title && title !== 'ILBI' ? `${title} — ILBI` : SITE_TITLE;
}
