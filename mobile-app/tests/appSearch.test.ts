import { APP_PLACES, normalizeSearchText, scoreText, searchAppPlaces } from '../src/navigation/appSearch';
import { storeSections } from '../src/features/settings/storeModel';

const all = (_route: string) => true;
const ids = (query: string, canOpen = all, isAdmin = false) => searchAppPlaces(query, canOpen, isAdmin).map(place => place.id);

describe('search inside the app', () => {
  it('reads Cyrillic, o‘/o, x/h and q/k as one spelling', () => {
    expect(normalizeSearchText('ЗАХИРА')).toBe(normalizeSearchText('zaxira'));
    expect(normalizeSearchText('zahira')).toBe(normalizeSearchText('zaxira'));
    expect(normalizeSearchText('Do‘kon')).toBe('dokon');
    expect(normalizeSearchText("qarz")).toBe(normalizeSearchText('karz'));
  });

  it('finds settings behind the menu, endings and Cyrillic included', () => {
    expect(ids('kurs')[0]).toBe('store-currency');
    expect(ids('курс')[0]).toBe('store-currency');
    expect(ids('chegirma')).toContain('store-discount');
    expect(ids('kategoriyalar')).toContain('categories');
    expect(ids('z-hisobot')[0]).toBe('shift-close');
    expect(ids('qwertyzz')).toEqual([]);
    expect(ids('k')).toEqual([]);
  });

  it('shows only what this person may open', () => {
    const cashier = (route: string) => ['Savdo', 'Cashbox', 'Support', 'Downloads', 'Settings', 'Stores', 'Profile', 'Notifications'].includes(route);
    expect(ids('kurs', cashier)).toEqual([]);
    expect(ids('smena', cashier)).toContain('shift-close');
    expect(ids('xodim', all, true)).not.toContain('deputy');
  });

  it('every place opens a real route and a real settings section', () => {
    const routes = ['StoreSettings', 'NewProduct', 'Categories', 'CustomerImport', 'Cashbox', 'Inventory', 'SalesHistory', 'Employees', 'Stores', 'Support', 'Downloads', 'Settings', 'Notifications', 'Profile'];
    const seen = new Set<string>();
    for (const place of APP_PLACES) {
      expect(seen.has(place.id)).toBe(false);
      seen.add(place.id);
      expect(routes).toContain(place.route);
      if (place.params?.bolim) expect(Object.keys(storeSections)).toContain(place.params.bolim);
    }
  });

  it('ranks the name above the keywords', () => {
    expect(scoreText('valyuta', 'Valyuta va kurs')).toBeGreaterThan(scoreText('valyuta', 'Kurs', 'valyuta'));
    expect(scoreText('', 'Valyuta')).toBe(0);
  });
});
