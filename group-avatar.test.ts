import {test, expect} from 'bun:test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {initials, members} from './group-avatar';
test('initials use full names and keep unknown handles neutral', () => {
  expect(initials('Sam Smith')).toBe('SS');
  expect(initials('Bill Nelson')).toBe('BN');
  expect(initials('Pat')).toBe('P');
  expect(initials('+15551234567')).toBe('#');
  expect(initials('you@example.com')).toBe('#');
  expect(initials(null)).toBe('#');
});
test('initials preserve full astral emoji code points without splitting surrogates', async () => {
  const runtime = await import('./GroupAvatar.mjs');
  for (const fn of [initials, runtime.initials]) {
    expect(fn('🚀 Rocket')).toBe('🚀R');
    expect(fn('Pat 🎉')).toBe('P🎉');
    expect(fn('🦊')).toBe('🦊');
    expect(fn('🦊 🐻')).toBe('🦊🐻');
  }
  expect(readFileSync(join(import.meta.dir, 'GroupAvatar.mjs'), 'utf8')).not.toContain('Array.from(');
});
const crowd = (n: number) => Array.from({length: n}, (_, i) => ({handle: `person${i}@example.com`, name: 'Sam Smith'}));
const centre = (p: {x: number; y: number; size: number}) => [p.x + p.size / 2, p.y + p.size / 2] as const;
test('composites select at most seven distinct valid participants', () => {
  const people = crowd(16);
  const result = members([null, {}, {handle:'chat123'},people[0],...people]);
  expect(result).toHaveLength(7);
  expect(result.map(p => p.handle)).toEqual(people.slice(0,7).map(p => p.handle));
  expect(result.every(p => p.initials === 'SS')).toBe(true);
  expect(members({})).toEqual([]);
});
test('the people who wrote last come first, and the rest keep the order of the group', () => {
  const people = crowd(5), [a, b, c, d, e] = people.map(p => p.handle) as [string, string, string, string, string];
  expect(members(people, [d, b]).map(p => p.handle)).toEqual([d, b, a, c, e]);
  // somebody who left the group still wrote in it, and is not drawn
  expect(members(people, ['gone@example.com', e]).map(p => p.handle)).toEqual([e, a, b, c, d]);
  // an older bridge does not say who wrote
  for (const nothing of [undefined, null, [], 'x', {}]) expect(members(people, nothing).map(p => p.handle)).toEqual([a, b, c, d, e]);
  // a writer the group lists late is still drawn in a crowd
  const many = crowd(16);
  expect(members(many, [many[15]!.handle])[0]!.handle).toBe(many[15]!.handle);
  expect(members(many, [many[15]!.handle])).toHaveLength(7);
});
test('circles fall in size, stay inside the avatar and never touch', () => {
  for (let count = 1; count <= 7; count++) {
    const drawn = members(crowd(count));
    expect(drawn).toHaveLength(count);
    drawn.forEach((p, i) => {
      const [x, y] = centre(p);
      expect(Math.hypot(x - .5, y - .5) + p.size / 2).toBeLessThanOrEqual(.45);
      if (i) expect(p.size).toBeLessThan(drawn[i - 1]!.size);
      for (const q of drawn.slice(i + 1)) {
        const [u, v] = centre(q);
        expect(Math.hypot(x - u, y - v)).toBeGreaterThan((p.size + q.size) / 2);
      }
    });
  }
});
test('the module QML loads draws the same people', async () => {
  const runtime = await import('./GroupAvatar.mjs');
  for (const n of [2, 3, 4, 5, 6, 7, 16]) {
    const people = crowd(n), spoke = [people[n - 1]!.handle];
    expect(runtime.members(people, spoke)).toEqual(members(people, spoke));
  }
});
