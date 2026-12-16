// A street address in a message: where it is, and what a map is asked for it.
//
// Messages underlines an address and a click opens Maps. linkify() in thread.ts
// asks here where the addresses are and anchors each as a `geo:` link
// (address-links.ts), which the desktop hands to whichever map it is set up to use.
//
// This file runs under bun only and is never built into a QML module: its
// patterns use Unicode property escapes (\p{L}), which QML's JavaScript engine
// refuses as invalid (measured, Qt 6.12). The view needs only the link.
//
// Finding an address in free text is guesswork, so this guesses narrowly: an
// address that is missed stays plain text, as every address was before, while
// one that is wrongly found underlines words that are not a place. Three shapes
// are taken, North American ones, strongest evidence first:
//
//   A  number, words, a state and a ZIP          418 W Juniper Hl, Eau Claire, WI 54701
//   B  number, words, a comma or line, a state   12 Harbor Rd, Duluth, MN
//   C  number, a name and a street word          88 Alder Ct
//
// A may be typed in any case (the state and ZIP carry it). B and C need the
// capitals an address is written with, because "5 minutes away, or" has every
// other part of B's shape.

import { MAX_QUERY } from "./address-links";

export interface AddressSpan {
  /** UTF-16 offsets into the text, end exclusive. */
  start: number;
  end: number;
  /** The address on one line, as a map is asked for it. */
  query: string;
}

interface Token { start: number; end: number; text: string }

/** No message is searched past this many characters: the scan is linear, and a novel is not an address. */
const MAX_TEXT = 20000;
/** The words between the house number and the state: street, unit and city together. */
const MAX_WORDS = 12;
/** Street, unit, city and ZIP each on a line of their own. */
const MAX_BREAKS = 3;

const TOKEN = /#?[\p{L}\p{N}]+(?:['’./-][\p{L}\p{N}]+)*/gu;
/** 418, 418B, 37-10 (Queens), W7090 and N56W13456 (Wisconsin's grid). */
const HOUSE = /^(?:\d{1,6}[A-Za-z]?|\d{1,5}-\d{1,5}|[NSEW]\d{3,6}|[NSEW]\d{2,3}[NSEW]\d{3,6})$/;
const GRID_FIRST = /^[NSEW]\d{2,3}$/;
const GRID_SECOND = /^[NSEW]\d{3,6}$/;

function set(words: string): Set<string> { return new Set(words.split(" ")); }

const STATE_CODES = set(
  "AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY " +
  "DC PR VI GU AS MP AB BC MB NB NL NS NT NU ON PE QC SK YT");
/** Codes that are also what people type in capitals ("OK", "HI"): without a ZIP they need a street word beside them. */
const WORDLIKE_CODES = set("AS HI ID IN MA ME OH OK ON OR PA PE");
const STATE_NAMES = new Set([
  "Alabama", "Alaska", "Arizona", "Arkansas", "California", "Colorado", "Connecticut", "Delaware", "Florida", "Georgia",
  "Hawaii", "Idaho", "Illinois", "Indiana", "Iowa", "Kansas", "Kentucky", "Louisiana", "Maine", "Maryland", "Massachusetts",
  "Michigan", "Minnesota", "Mississippi", "Missouri", "Montana", "Nebraska", "Nevada", "New Hampshire", "New Jersey",
  "New Mexico", "New York", "North Carolina", "North Dakota", "Ohio", "Oklahoma", "Oregon", "Pennsylvania", "Rhode Island",
  "South Carolina", "South Dakota", "Tennessee", "Texas", "Utah", "Vermont", "Virginia", "Washington", "West Virginia",
  "Wisconsin", "Wyoming", "District of Columbia",
  "Alberta", "British Columbia", "Manitoba", "New Brunswick", "Nova Scotia", "Ontario", "Quebec", "Saskatchewan",
]);
const COUNTRIES = new Set(["USA", "United States", "Canada"]);

/** What a street is called, in full and as the post office shortens it. Evidence for B; not enough alone. */
const STREET_WORDS = set(
  "alley aly avenue ave av bend bnd boulevard blvd bypass byp causeway cswy center ctr circle cir court ct cove cv creek crk crescent cres " +
  "crossing xing drive dr estates est expressway expy freeway fwy gardens gdns grove grv heights hts highway hwy hill hl hollow holw " +
  "junction jct landing lndg lane ln loop manor mnr meadows mdws parkway pkwy pky pass path pike place pl plaza plz point pt ridge rdg " +
  "road rd route rte row run square sq street st terrace ter terr trace trce trail trl turnpike tpke view vw walk way wy");
/** The street words C accepts with no city behind them: the common ones that are rarely anything else after a name. */
const STREET_ONLY = set(
  "street st avenue ave av boulevard blvd road rd drive dr lane ln court ct circle cir place pl parkway pkwy highway hwy terrace ter " +
  "trail trl way square sq alley aly xing cv hl hts rdg expy fwy plz tpke");
/** "4 Wheel Drive", "1 TB Hard Drive", "2 Lane Road": the word before a street word that says it is not a street. */
const NOT_A_STREET_NAME = set(
  "hard flash thumb disk usb wheel minute hour day test way lane car star pen zip tape food blood fund hyper one two best only same other each every");
/** A number followed by one of these is a quantity, whatever comes after. */
const MEASURES = set(
  "minutes minute mins min hours hour hrs days day weeks week months month years year yrs miles feet inches lbs pounds dollars bucks " +
  "percent people kids tickets times pm am");
/** Words no address holds. They end the search, which is what keeps "at 5 to 418 W Juniper Hl" from starting at the 5. */
const STOP = set(
  "at to is in on and or for from by near then with my our your his her their we i im you he she they it its this that here there " +
  "address live lives located send ship come meet go be are was were will if so but not see call text please thanks ok okay " +
  "tonight today tomorrow yesterday");
/** Lower-case words inside a name that is otherwise in capitals: Avenue of the Americas, Fond du Lac. */
const CONNECTORS = set("of the de la del el las los du des da di van von");
/** A bare number is part of an address only after one of these: Highway 54, County Road 12, Apt 4. */
const NUMBERED = set(
  "highway hwy route rte rt road rd county cr sr us trunk interstate apt apartment suite ste unit box lot bldg building floor fl rm room " +
  "no number pier space spc dept stop slip");
const UNITS = set("apt apartment suite ste unit bldg rm lot fl floor");
const DIRECTIONS = set("n s e w ne nw se sw north south east west");

function tokenize(text: string): Token[] {
  const out: Token[] = [];
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(text); m !== null; m = TOKEN.exec(text)) out.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
  return out;
}

/** What separates two words of one address: spaces, at most one comma and one line break. A full stop only after
 *  a short word that is not a state ("St.", "Ave.", "N."): after anything else it ends a sentence. */
function gap(text: string, before: Token, after: Token): { comma: boolean; line: boolean } | null {
  let between = text.slice(before.end, after.start);
  if (between.startsWith(".")) {
    if (!/^\p{L}{1,5}$/u.test(before.text) || STATE_CODES.has(before.text)) return null;
    between = between.slice(1);
  }
  const m = /^[ \t]*(,?)[ \t]*(\r?\n)?[ \t]*$/.exec(between);
  if (m === null || between === "") return null;
  return { comma: m[1] === ",", line: m[2] !== undefined };
}

function spaced(text: string, before: Token, after: Token): boolean {
  return /^[ \t]+$/.test(text.slice(before.end, after.start));
}

/** How many tokens the house number at `i` takes, 0 when there is none. */
function houseAt(text: string, tokens: Token[], i: number): number {
  const token = tokens[i]!;
  // "$418", "#418", "5:30" and "1,200" are not house numbers; "Address:418" is
  const lead = token.start > 0 ? text[token.start - 1]! : " ";
  if (!/[\s(\["“'‘:]/.test(lead) || (lead === ":" && /\d/.test(text[token.start - 2] ?? ""))) return 0;
  const next = tokens[i + 1];
  if (next !== undefined && GRID_FIRST.test(token.text) && GRID_SECOND.test(next.text) && spaced(text, token, next)) return 2;
  return HOUSE.test(token.text) ? 1 : 0;
}

/** How many tokens the state at `j` takes (New York is two), 0 when there is none. */
function stateAt(text: string, tokens: Token[], j: number): { count: number; code: string } | null {
  const first = tokens[j]!;
  if (STATE_CODES.has(first.text)) return { count: 1, code: first.text };
  let name = "";
  for (let n = 1; n <= 3 && j + n - 1 < tokens.length; n++) {
    const token = tokens[j + n - 1]!;
    if (n > 1 && text.slice(tokens[j + n - 2]!.end, token.start) !== " ") break;
    name = n === 1 ? token.text : name + " " + token.text;
    if (STATE_NAMES.has(name) && !STATE_NAMES.has(name + " " + (tokens[j + n]?.text ?? ""))) return { count: n, code: "" };
  }
  return null;
}

/** How many tokens the ZIP or Canadian postal code at `k` takes, 0 when there is none. */
function postalAt(text: string, tokens: Token[], k: number): number {
  const token = tokens[k];
  if (token === undefined || gap(text, tokens[k - 1]!, token) === null) return 0;
  if (/^\d{5}(?:-\d{4})?$/.test(token.text) || /^[A-Z]\d[A-Z]\d[A-Z]\d$/.test(token.text)) return 1;
  const next = tokens[k + 1];
  if (next !== undefined && /^[A-Z]\d[A-Z]$/.test(token.text) && /^\d[A-Z]\d$/.test(next.text) && text.slice(token.end, next.start) === " ") return 2;
  return 0;
}

/** The last token of the address ending at `last`, a country after it included. */
function withCountry(text: string, tokens: Token[], last: number): number {
  for (let n = 2; n >= 1; n--) {
    const end = tokens[last + n];
    if (end === undefined) continue;
    const g = gap(text, tokens[last]!, tokens[last + 1]!);
    if (g === null || g.line) continue;
    if (n === 2 && text.slice(tokens[last + 1]!.end, end.start) !== " ") continue;
    if (COUNTRIES.has(text.slice(tokens[last + 1]!.start, end.end))) return last + n;
  }
  return last;
}

function capital(word: string): boolean { return /^[\p{Lu}\p{N}#]/u.test(word); }
function written(word: string): boolean { return capital(word) || CONNECTORS.has(word); }

function wordOk(word: string, before: string, comma: boolean): boolean {
  if (word.length > 24) return false;
  if (/^\d+$/.test(word)) return word.length <= 5 && (comma || NUMBERED.has(before.toLowerCase()));
  if (/^\d\/\d$/.test(word)) return true;                                   // 418 1/2 Juniper St
  return /^#?[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*$/u.test(word);
}

/** Shapes A and B: the index of the address's last token, or -1. */
function cityEnd(text: string, tokens: Token[], i: number, house: number): number {
  const first = i + house;
  const words: Token[] = [];
  let breaks = 0, separated = false, streetWord = false, best = -1;
  for (let j = first; j < tokens.length && words.length < MAX_WORDS; j++) {
    const token = tokens[j]!;
    const g = gap(text, tokens[j - 1]!, token);
    if (g === null) break;
    if (j === first && (g.comma || g.line)) break;            // "12, then": the number is not a house's
    if (g.line && ++breaks > MAX_BREAKS) break;
    const state = words.length >= 1 ? stateAt(text, tokens, j) : null;
    if (state !== null) {
      const last = j + state.count - 1;
      const postal = postalAt(text, tokens, last + 1);
      if (postal > 0 && (words.length >= 2 || g.comma || g.line)) return withCountry(text, tokens, last + postal);
      const evidence = streetWord || (separated && !WORDLIKE_CODES.has(state.code));
      const named = state.code !== "" || g.comma || g.line;   // a state's name, spelled out, follows a comma
      if (words.length >= 2 && named && evidence && words.every((w) => written(w.text))) best = last;
    }
    const lower = token.text.toLowerCase();
    if (STOP.has(lower) || (j === first && MEASURES.has(lower))) break;
    // a line that starts with a number is where an address starts, not where one goes on
    if (g.line && /^\d+$/.test(token.text)) break;
    if (!wordOk(token.text, words.length > 0 ? words[words.length - 1]!.text : "", g.comma)) break;
    if (words.length > 0 && (g.comma || g.line)) separated = true;
    if (STREET_WORDS.has(lower)) streetWord = true;
    words.push(token);
  }
  return best;
}

/** Shape C: a number, a name and a street word, with a direction or a unit after it. */
function streetEnd(text: string, tokens: Token[], i: number, house: number): number {
  const first = i + house;
  let end = -1;
  for (let j = first; j < tokens.length && j < first + 5; j++) {
    const token = tokens[j]!;
    const g = gap(text, tokens[j - 1]!, token);
    if (g === null || g.comma || g.line || !capital(token.text)) break;
    const lower = token.text.toLowerCase();
    if (j === first && MEASURES.has(lower)) break;
    if (j > first && STREET_ONLY.has(lower) && !NOT_A_STREET_NAME.has(tokens[j - 1]!.text.toLowerCase())) end = j;
  }
  if (end < 0) return -1;
  const direction = tokens[end + 1];
  if (direction !== undefined && spaced(text, tokens[end]!, direction) && capital(direction.text) && DIRECTIONS.has(direction.text.toLowerCase())) end++;
  const unit = tokens[end + 1];
  const g = unit === undefined ? null : gap(text, tokens[end]!, unit);
  if (unit !== undefined && g !== null && !g.line) {
    const number = tokens[end + 2];
    if (unit.text.startsWith("#")) end++;
    else if (UNITS.has(unit.text.toLowerCase()) && number !== undefined && gap(text, unit, number) !== null
      && /^#?[\p{L}\p{N}-]{1,6}$/u.test(number.text) && /\d/.test(number.text)) end += 2;
  }
  // a capital straight after it: the name goes on ("12 Old St Louis fans"), or it never was a street
  const after = tokens[end + 1];
  if (after !== undefined && spaced(text, tokens[end]!, after) && capital(after.text)) return -1;
  return end;
}

/** The street addresses in a message, in order, none overlapping. */
export function findAddresses(text: unknown): AddressSpan[] {
  const t = typeof text === "string" ? text : "";
  if (t.length > MAX_TEXT || !/\d/.test(t)) return [];
  const tokens = tokenize(t);
  const out: AddressSpan[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const house = houseAt(t, tokens, i);
    if (house === 0 || i + house >= tokens.length) continue;
    let end = cityEnd(t, tokens, i, house);
    if (end < 0) end = streetEnd(t, tokens, i, house);
    if (end < 0) continue;
    const start = tokens[i]!.start, stop = tokens[end]!.end;
    const query = t.slice(start, stop).replace(/[ \t]*,?[ \t]*\r?\n[ \t]*/g, ", ").replace(/[ \t]+/g, " ");
    if (query.length <= MAX_QUERY) out.push({ start, end: stop, query });
    i = end;
  }
  return out;
}
