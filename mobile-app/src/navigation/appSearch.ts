// Search inside the app from the side menu's box: besides the menu's own sections it finds the
// screens and settings behind them (a settings section, categories, a customer import, the
// cashbox's Z-report …). The web app has the same idea in frontend/ilbi/src/utils/platformSearch.js;
// the spelling rules are kept the same so a word finds the same thing on both.

const CYRILLIC: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', ғ: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y',
  к: 'k', қ: 'q', л: 'l', м: 'm', н: 'n', о: 'o', ў: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u',
  ф: 'f', х: 'x', ҳ: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

/** One spelling for Cyrillic or Latin, o‘ / o' / o, g‘ / g, x or h, q or k. */
export function normalizeSearchText(value: unknown): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[а-яёўқғҳ]/g, letter => CYRILLIC[letter] ?? letter)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['‘’ʻʼ`´]/g, '')
    .replace(/h/g, 'x')
    .replace(/q/g, 'k')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const words = (value: unknown) => normalizeSearchText(value).split(' ').filter(Boolean);
const fits = (token: string, word: string) => word.startsWith(token) || (token.length >= 5 && word.length >= 4 && token.startsWith(word));

/** How well a title and its keywords answer the query; 0 when a query word is missing. */
export function scoreText(query: string, title: string, keywords = '', where = ''): number {
  const tokens = words(query);
  if (!tokens.length) return 0;
  const name = words(title), extra = words(keywords), path = words(where);
  let score = 0;
  for (const token of tokens) {
    if (name.some(word => fits(token, word))) score += name[0] && fits(token, name[0]) ? 6 : 4;
    else if (extra.some(word => fits(token, word))) score += 3;
    else if (path.some(word => fits(token, word))) score += 1;
    else return 0;
  }
  return normalizeSearchText(title).startsWith(tokens.join(' ')) ? score + 4 : score;
}

export type AppPlace = {
  id: string;
  title: string;
  where: string;
  route: string;
  params?: Record<string, string>;
  keywords: string;
  role?: 'admin' | 'shop';
};

const STORE = 'Do‘kon sozlamalari';

/** Screens and settings that the side menu does not list by themselves. */
export const APP_PLACES: AppPlace[] = [
  { id: 'store-identity', title: 'Do‘kon va chek matni', where: STORE, route: 'StoreSettings', params: { bolim: 'identity' }, keywords: 'manzil telefon chek sarlavha pastki matn dokon nomi' },
  { id: 'store-receipt', title: 'Chek ko‘rinishi', where: STORE, route: 'StoreSettings', params: { bolim: 'receipt' }, keywords: 'chek qogoz 58 80 kassir mijoz nomi printer' },
  { id: 'store-discount', title: 'Kassadagi chegirma chegarasi', where: STORE, route: 'StoreSettings', params: { bolim: 'receipt' }, keywords: 'chegirma skidka limit foiz' },
  { id: 'store-tax', title: 'Soliq sozlamalari', where: STORE, route: 'StoreSettings', params: { bolim: 'tax' }, keywords: 'soliq qqs aylanma foyda solig' },
  { id: 'store-currency', title: 'Valyuta va kurs', where: STORE, route: 'StoreSettings', params: { bolim: 'currency' }, keywords: 'kurs dollar usd valyuta som' },
  { id: 'store-telegram', title: 'Telegram va bildirishnomalar', where: STORE, route: 'StoreSettings', params: { bolim: 'telegram' }, keywords: 'telegram guruh kanal xabar hisobot manzili' },
  { id: 'store-cart-alert', title: 'To‘lovsiz tozalangan savat haqida xabar', where: STORE, route: 'StoreSettings', params: { bolim: 'telegram' }, keywords: 'savat tozalash tolovsiz kassa xabar' },
  { id: 'store-schedule', title: 'Hisobot jadvali', where: STORE, route: 'StoreSettings', params: { bolim: 'schedule' }, keywords: 'kunlik hisobot vaqti soat defitsit kamchilik' },
  { id: 'new-product', title: 'Yangi tovar qo‘shish', where: 'Tovarlar', route: 'NewProduct', keywords: 'tovar mahsulot yaratish yangi' },
  { id: 'categories', title: 'Kategoriyalar', where: 'Tovarlar', route: 'Categories', keywords: 'kategoriya guruh papka' },
  { id: 'customer-import', title: 'Mijozlarni fayldan yuklash', where: 'Mijozlar', route: 'CustomerImport', keywords: 'excel xlsx import mijoz nasiya' },
  { id: 'shift-close', title: 'Smenani yopish (Z-hisobot)', where: 'Kassa va smena', route: 'Cashbox', keywords: 'smena z hisobot kassa chiqim kirim yopish' },
  { id: 'stock-intake', title: 'Ombor qoldig‘i va kirim', where: 'Ombor', route: 'Inventory', keywords: 'kirim prixod qoldiq ostatka transfer' },
  { id: 'sale-return', title: 'Chekni qaytarish (vozvrat)', where: 'Savdolar tarixi', route: 'SalesHistory', keywords: 'qaytarish vozvrat chek' },
  { id: 'deputy', title: 'Xodimlar va o‘rinbosar', where: 'Xodimlar', route: 'Employees', role: 'shop', keywords: 'xodim kassir ruxsat orinbosar ishga olish' },
  { id: 'stores', title: 'Do‘konni almashtirish', where: 'Do‘konlar', route: 'Stores', keywords: 'dokon tanlash almashtirish filial' },
  { id: 'support', title: 'Yordam markazi', where: 'Yordam', route: 'Support', keywords: 'yordam chat operator savol murojaat qollanma' },
  { id: 'downloads', title: 'Ilovani yangilash va yuklab olish', where: 'Yuklab olish', route: 'Downloads', keywords: 'yangilash versiya apk windows yuklab olish' },
  { id: 'app-theme', title: 'Mavzu (tungi rejim)', where: 'Sozlamalar', route: 'Settings', keywords: 'mavzu tungi kunduzgi rang' },
  { id: 'app-server', title: 'Server va kesh', where: 'Sozlamalar', route: 'Settings', keywords: 'server manzil kesh xotira tozalash versiya' },
  { id: 'push', title: 'Push bildirishnomalar', where: 'Bildirishnomalar', route: 'Notifications', keywords: 'push xabar ruxsat bildirishnoma' },
  { id: 'password', title: 'Profil va parol', where: 'Profil', route: 'Profile', keywords: 'parol profil ism telefon xavfsizlik' },
];

/** The places this person may open that answer the query, best first. */
export function searchAppPlaces(query: string, canOpen: (route: string) => boolean, isAdmin: boolean, limit = 8): AppPlace[] {
  if (normalizeSearchText(query).length < 2) return [];
  return APP_PLACES
    .filter(place => (place.role !== 'admin' || isAdmin) && (place.role !== 'shop' || !isAdmin) && canOpen(place.route))
    .map(place => ({ place, score: scoreText(query, place.title, place.keywords, place.where) }))
    .filter(row => row.score > 0)
    .sort((a, b) => b.score - a.score || a.place.title.localeCompare(b.place.title))
    .slice(0, limit)
    .map(row => row.place);
}
