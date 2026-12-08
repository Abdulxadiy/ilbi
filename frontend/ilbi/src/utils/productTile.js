// Small picture for a product tile that has no photo: the first letters of its name on a
// colour of its own. The same name always gets the same colour, so the cashier learns them.

export function tileInitials(name) {
  const words = String(name || '').trim().split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word));
  if (!words.length) return '?';
  const first = (word) => [...word.replace(/^[^\p{L}\p{N}]+/u, '')][0] || '';
  const letters = words.length > 1 ? first(words[0]) + first(words[1]) : [...words[0].replace(/^[^\p{L}\p{N}]+/u, '')].slice(0, 2).join('');
  return letters.toLocaleUpperCase('uz') || '?';
}

export function tileHue(name) {
  let hash = 0;
  for (const char of String(name || '')) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
  return hash % 360;
}
