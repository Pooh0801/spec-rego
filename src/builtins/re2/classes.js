// Only single-rune predicates reach RegExp. No pattern syntax is passed through.
import { escaped, fail } from './scanner.js';

const posix = new Map(Object.entries({
  alnum: '0-9A-Za-z', alpha: 'A-Za-z', ascii: '\\x00-\\x7f', blank: ' \\t',
  cntrl: '\\x00-\\x1f\\x7f', digit: '0-9', graph: '!-~', lower: 'a-z', print: ' -~',
  punct: '\\x21-\\x2f\\x3a-\\x40\\x5b-\\x60\\x7b-\\x7e', space: '\\t-\\r ',
  upper: 'A-Z', word: '0-9A-Za-z_', xdigit: '0-9a-fA-F',
}));
const perl = new Map([['d', '0-9'], ['s', ' \\t\\n\\f\\r'], ['w', posix.get('word')]]);
const reason = 'invalid character class range';

function predicate(source, fold, inverse = false) {
  const re = new RegExp(source, fold ? 'iu' : 'u');
  return ch => re.test(ch) !== inverse;
}

function code(ch) {
  return `\\u{${ch.codePointAt(0).toString(16)}}`;
}

export function literal(ch, fold) {
  return fold ? predicate(code(ch), true) : c => c === ch;
}

const categories = new Map();
for (const pair of [
  'C Other', 'Cc Control cntrl', 'Cf Format', 'Cn Unassigned', 'Co PrivateUse', 'Cs Surrogate',
  'L Letter', 'LC CasedLetter', 'Ll LowercaseLetter', 'Lm ModifierLetter', 'Lo OtherLetter',
  'Lt TitlecaseLetter', 'Lu UppercaseLetter', 'M Mark CombiningMark', 'Mc SpacingMark',
  'Me EnclosingMark', 'Mn NonspacingMark', 'N Number', 'Nd DecimalNumber digit',
  'Nl LetterNumber', 'No OtherNumber', 'P Punctuation punct', 'Pc ConnectorPunctuation',
  'Pd DashPunctuation', 'Pe ClosePunctuation', 'Pf FinalPunctuation', 'Pi InitialPunctuation',
  'Po OtherPunctuation', 'Ps OpenPunctuation', 'S Symbol', 'Sc CurrencySymbol', 'Sk ModifierSymbol',
  'Sm MathSymbol', 'So OtherSymbol', 'Z Separator', 'Zl LineSeparator', 'Zp ParagraphSeparator',
  'Zs SpaceSeparator', 'Any', 'ASCII', 'Assigned',
]) {
  const names = pair.split(' ');
  for (const name of names) categories.set(name.toLowerCase(), names[0]);
}

// Go 1.26 looks up the normalized name in the script table directly.
// Keep the matching Unicode 15 keys; do not accept JS-only ISO short codes.
const scripts = new Map();
for (const list of [
  'Adlam Ahom Arabic Armenian Avestan Balinese Bamum Batak Bengali Bhaiksuki Bopomofo Brahmi',
  'Braille Buginese Buhid Carian Chakma Cham Cherokee Chorasmian Common Coptic Cuneiform Cypriot',
  'Cyrillic Deseret Devanagari Dogra Duployan Elbasan Elymaic Ethiopic Georgian Glagolitic Gothic',
  'Grantha Greek Gujarati Gurmukhi Han Hangul Hanunoo Hatran Hebrew Hiragana Inherited Javanese',
  'Kaithi Kannada Katakana Kawi Kharoshthi Khmer Khojki Khudawadi Lao Latin Lepcha Limbu Lisu',
  'Lycian Lydian Mahajani Makasar Malayalam Mandaic Manichaean Marchen Medefaidrin Miao Modi',
  'Mongolian Mro Multani Myanmar Nabataean Nandinagari Newa Nko Nushu Ogham Oriya Osage Osmanya',
  'Palmyrene Phoenician Rejang Runic Samaritan Saurashtra Sharada Shavian Siddham SignWriting Sinhala Sogdian',
  'Soyombo Sundanese Syriac Tagalog Tagbanwa Takri Tamil Tangsa Tangut Telugu Thaana Thai',
  'Tibetan Tifinagh Tirhuta Toto Ugaritic Vai Vithkuqi Wancho Yezidi Yi',
]) {
  for (const name of list.split(' ')) scripts.set(name.toLowerCase(), name);
}

function property(name, fold, inverse, fragment) {
  const key = name.replace(/[_ -]/g, '').toLowerCase();
  if (!/^[a-z]+$/.test(key)) fail(reason, fragment);
  const script = scripts.get(key);
  if (!script && !categories.has(key)) fail(reason, fragment);
  const prop = categories.get(key) ?? `Script=${script}`;
  try {
    return predicate(`\\p{${prop}}`, fold, inverse);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    fail(reason, fragment);
  }
}

// Called immediately after a backslash, both inside and outside a bracket expression.
export function shorthand(s, fold) {
  const start = s.i - 1;
  const c = s.source[s.i] ?? '';
  const range = perl.get(c.toLowerCase());
  if (range) {
    s.take();
    return predicate(`[${range}]`, fold, c === c.toUpperCase());
  }
  if (c !== 'p' && c !== 'P') return null;
  s.take();
  let name = s.take();
  if (name === '{') {
    const end = s.source.indexOf('}', s.i);
    if (end < 0) fail(reason, s.source.slice(start));
    name = s.source.slice(s.i, end);
    s.i = end + 1;
  }
  const negate = name.startsWith('^');
  return property(negate ? name.slice(1) : name, fold, (c === 'P') !== negate, s.since(start));
}

function named(s, fold) {
  if (!s.source.startsWith('[:', s.i)) return null;
  const end = s.source.indexOf(':]', s.i + 2);
  if (end < 0) return null;
  const start = s.i;
  s.i += 2;
  const inverse = s.eat('^');
  const range = posix.get(s.source.slice(s.i, end));
  s.i = end + 2;
  if (!range) fail(reason, s.since(start));
  return predicate(`[${range}]`, fold, inverse);
}

function part(s, fold) {
  const start = s.i;
  const group = named(s, fold);
  if (group) return group;
  const slash = s.eat('\\');
  if (slash) {
    const test = shorthand(s, fold);
    if (test) return test;
  }
  const lo = slash ? escaped(s) : s.take();
  if (s.source[s.i + 1] === ']' || !s.source[s.i + 1] || !s.eat('-')) return literal(lo, fold);
  const hi = s.eat('\\') ? escaped(s) : s.take();
  if (lo.codePointAt(0) > hi.codePointAt(0)) fail(reason, s.since(start));
  return predicate(`[${code(lo)}-${code(hi)}]`, fold);
}

export function bracket(s, fold) {
  const start = s.i - 1;
  const inverse = s.eat('^');
  const tests = [];
  while (!tests.length || !s.eat(']')) {
    if (s.i === s.source.length) fail('missing closing ]', s.since(start));
    tests.push(part(s, fold));
  }
  return ch => tests.some(test => test(ch)) !== inverse;
}
