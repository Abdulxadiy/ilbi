// Search inside the platform: the side menu's search box (and the Ctrl+K window) find not only
// the sections but the cards, tabs, settings and actions inside them. The places live in
// components/layout/searchIndex.js; this file holds the pure parts — how text is compared, who
// may see a place and how the results are ranked — so node --test checks them.

const CYRILLIC = {
  а: 'a', б: 'b', в: 'v', г: 'g', ғ: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'j', з: 'z', и: 'i', й: 'y',
  к: 'k', қ: 'q', л: 'l', м: 'm', н: 'n', о: 'o', ў: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u',
  ф: 'f', х: 'x', ҳ: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sh', ъ: '', ы: 'i', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

/**
 * One spelling for the ways people type Uzbek: Cyrillic or Latin, o‘ / o' / o, g‘ / g, x or h,
 * q or k. Both the query and the places go through it, so "zahira", "Захира" and "zaxira" meet.
 */
export function normalizeSearchText(value) {
  return String(value ?? '')
    .toLocaleLowerCase('uz')
    .replace(/[а-яёўқғҳ]/g, letter => CYRILLIC[letter] ?? letter)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/['‘’ʻʼ`´]/g, '')
    .replace(/h/g, 'x')
    .replace(/q/g, 'k')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const words = value => normalizeSearchText(value).split(' ').filter(Boolean);

// A query word fits a place's word when it starts it ("zax" → "zaxira"), or when the person typed
// the word with an ending ("zaxiralar", "hisobotni") — Uzbek adds endings to the same stem.
function fits(token, word) {
  if (word.startsWith(token)) return true;
  return token.length >= 5 && word.length >= 4 && token.startsWith(word);
}

const KIND_ORDER = { page: 0, tab: 1, card: 2, setting: 2, action: 3 };

/** How well one place answers the query; 0 when some query word is not in it. */
export function scorePlace(query, place) {
  const tokens = words(query);
  if (!tokens.length) return 0;
  const title = words(place.title);
  const where = words((place.where || []).join(' '));
  const extra = words(place.keywords);
  let score = 0;
  for (const token of tokens) {
    if (title.some(word => fits(token, word))) score += title[0] && fits(token, title[0]) ? 6 : 4;
    else if (extra.some(word => fits(token, word))) score += 3;
    else if (where.some(word => fits(token, word))) score += 1;
    else return 0;
  }
  if (normalizeSearchText(place.title).startsWith(tokens.join(' '))) score += 4;
  return score + (place.boost || 0);
}

/**
 * Whether the person may see this place. `context` is what the session knows: isAdmin,
 * actsAsOwner (the owner or the deputy in the open shop), isDeputy, can(code) for the open shop's
 * permissions, routes (the menu paths they may open) and desktop (the Windows app).
 */
export function canSeePlace(place, context) {
  const { isAdmin = false, actsAsOwner = false, isDeputy = false, routes, desktop = false } = context;
  const can = context.can || (() => false);
  if (place.role === 'admin' && !isAdmin) return false;
  if (place.role === 'shop' && isAdmin) return false;
  if (place.owner && !actsAsOwner) return false;
  if (place.ownerOnly && (!actsAsOwner || isDeputy)) return false;
  if (place.perm && !isAdmin && !actsAsOwner && ![].concat(place.perm).some(code => can(code))) return false;
  if (place.desktop === true && !desktop) return false;
  if (place.desktop === false && desktop) return false;
  const section = place.section || place.to;
  return !routes || routes.has(section);
}

/** The places that answer the query and that this person may open, best first. */
export function searchPlaces(places, query, context, limit = 8) {
  if (!normalizeSearchText(query)) return [];
  return places
    .filter(place => canSeePlace(place, context))
    .map(place => ({ place, score: scorePlace(query, place) }))
    .filter(row => row.score > 0)
    .sort((a, b) => b.score - a.score
      || (KIND_ORDER[a.place.kind] ?? 9) - (KIND_ORDER[b.place.kind] ?? 9)
      || a.place.title.localeCompare(b.place.title, 'uz'))
    .slice(0, limit)
    .map(row => row.place);
}

/** The address and the router state that open a place: its tab, and the card to light up. */
export function placeTarget(place) {
  const params = new URLSearchParams(place.params || {});
  const url = `${place.to}${params.size ? `?${params}` : ''}`;
  const state = {};
  if (place.tab) state.searchTab = place.tab;
  if (place.anchor) state.searchAnchor = place.anchor;
  return { url, state: Object.keys(state).length ? state : undefined };
}

/** "Xizmatlar va sozlamalar › Platforma bildirishnomalari" under a result's name. */
export function placeTrail(place) {
  return (place.where || []).join(' › ');
}
