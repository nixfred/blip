// Rebuild: bun build group-avatar.ts --target browser --format esm --outfile GroupAvatar.mjs
function firstCodePoint(word: string): string {
  if (!word) return '';
  const cp = word.codePointAt(0)!;
  return word.slice(0, cp > 0xffff ? 2 : 1);
}

export function initials(value: unknown): string {
  const name = typeof value === 'string' ? value.slice(0, 160).trim() : '';
  if (!name || /^[+0-9]/.test(name) || name.includes('@')) return '#';
  const words = name.split(/\s+/);
  return (firstCodePoint(words[0]!) + (words.length > 1 ? firstCodePoint(words[words.length - 1]!) : '')).toUpperCase();
}

/** The most people a group's avatar draws, however many are in the group. */
export const MOST = 7;

/**
 * Where Messages draws a group's people, largest first: [centre x, centre y,
 * diameter], as fractions of the whole avatar. Measured from macOS 27.3's own
 * avatars of 2, 3, 4, 5 and 16 people. Three people are the first three places
 * of four. Six is not measured: it is the first six places of seven.
 */
const FOUR = [[.358, .358, .48], [.745, .582, .364], [.431, .766, .297], [.729, .265, .23]];
const SEVEN = [[.356, .358, .476], [.721, .635, .336], [.745, .312, .25], [.264, .723, .219],
  [.522, .837, .171], [.466, .668, .123], [.582, .132, .112]];
const LAYOUTS = [[], [[.5, .5, .54]], [[.38, .38, .546], [.698, .699, .32]],
  FOUR.slice(0, 3), FOUR, [...FOUR, [.187, .658, .161]], SEVEN.slice(0, 6), SEVEN];

/**
 * Bounded render model. The people who wrote last come first, so they get the
 * largest circles; everyone else follows in the order the group lists them.
 * Positions are fractions of the enclosing circle.
 */
export function members(value: unknown, speakers?: unknown) {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const people: { handle: string; initials: string; rank: number }[] = [];
  const spoke = Array.isArray(speakers) ? speakers.slice(0, 64) : [];
  for (const person of value.slice(0, 64)) {
    if (!person || typeof person.handle !== 'string' || person.handle.length > 320
      || !/^(?:\+?\d+|[^\s@]+@[^\s@]+)$/.test(person.handle) || seen.has(person.handle)) continue;
    seen.add(person.handle);
    const at = spoke.indexOf(person.handle);
    people.push({ handle: person.handle, initials: initials(person.name),
      rank: at < 0 ? spoke.length + people.length : at });
  }
  people.sort((a, b) => a.rank - b.rank);
  const shown = people.slice(0, MOST);
  return shown.map((person, i) => {
    const [cx, cy, size] = LAYOUTS[shown.length]![i]!;
    return { handle: person.handle, initials: person.initials,
      x: cx! - size! / 2, y: cy! - size! / 2, size: size! };
  });
}
