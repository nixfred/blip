// group-avatar.ts
function firstCodePoint(word) {
  if (!word)
    return "";
  const cp = word.codePointAt(0);
  return word.slice(0, cp > 65535 ? 2 : 1);
}
function initials(value) {
  const name = typeof value === "string" ? value.slice(0, 160).trim() : "";
  if (!name || /^[+0-9]/.test(name) || name.includes("@"))
    return "#";
  const words = name.split(/\s+/);
  return (firstCodePoint(words[0]) + (words.length > 1 ? firstCodePoint(words[words.length - 1]) : "")).toUpperCase();
}
var MOST = 7;
var FOUR = [[0.358, 0.358, 0.48], [0.745, 0.582, 0.364], [0.431, 0.766, 0.297], [0.729, 0.265, 0.23]];
var SEVEN = [
  [0.356, 0.358, 0.476],
  [0.721, 0.635, 0.336],
  [0.745, 0.312, 0.25],
  [0.264, 0.723, 0.219],
  [0.522, 0.837, 0.171],
  [0.466, 0.668, 0.123],
  [0.582, 0.132, 0.112]
];
var LAYOUTS = [
  [],
  [[0.5, 0.5, 0.54]],
  [[0.38, 0.38, 0.546], [0.698, 0.699, 0.32]],
  FOUR.slice(0, 3),
  FOUR,
  [...FOUR, [0.187, 0.658, 0.161]],
  SEVEN.slice(0, 6),
  SEVEN
];
function members(value, speakers) {
  if (!Array.isArray(value))
    return [];
  const seen = new Set;
  const people = [];
  const spoke = Array.isArray(speakers) ? speakers.slice(0, 64) : [];
  for (const person of value.slice(0, 64)) {
    if (!person || typeof person.handle !== "string" || person.handle.length > 320 || !/^(?:\+?\d+|[^\s@]+@[^\s@]+)$/.test(person.handle) || seen.has(person.handle))
      continue;
    seen.add(person.handle);
    const at = spoke.indexOf(person.handle);
    people.push({
      handle: person.handle,
      initials: initials(person.name),
      rank: at < 0 ? spoke.length + people.length : at
    });
  }
  people.sort((a, b) => a.rank - b.rank);
  const shown = people.slice(0, MOST);
  return shown.map((person, i) => {
    const [cx, cy, size] = LAYOUTS[shown.length][i];
    return {
      handle: person.handle,
      initials: person.initials,
      x: cx - size / 2,
      y: cy - size / 2,
      size
    };
  });
}
export {
  members,
  initials,
  MOST
};
