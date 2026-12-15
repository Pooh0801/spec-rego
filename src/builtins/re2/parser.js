// Parse with explicit group frames so invalid deeply nested input cannot exhaust the JS stack.
import { scanner, escaped, fail } from './scanner.js';
import { bracket, shorthand, literal } from './classes.js';

function frame(flags, slot) {
  return { flags, slot, branches: [], terms: [], last: -1 };
}

function combine(kind, parts) {
  if (parts.length === 1) return parts[0];
  let factor = 1, height = 0, size = 0;
  for (const part of parts) {
    factor = Math.max(factor, part.factor ?? 1);
    height = Math.max(height, part.height ?? 1);
    size += part.size ?? 1;
  }
  return { kind, parts, factor, height: height + 1, size: size + (kind === 'or' ? parts.length - 1 : 0) };
}

function finish(f) {
  f.branches.push(combine('seq', f.terms));
  const child = combine('or', f.branches);
  if (!f.slot) return child;
  return { kind: 'capture', slot: f.slot, child, factor: child.factor,
    height: (child.height ?? 1) + 1, size: (child.size ?? 1) + 2 };
}

function groupName(s, start) {
  const end = s.source.indexOf('>', s.i);
  const name = s.source.slice(s.i, end);
  s.i = end < 0 ? s.source.length : end + 1;
  if (end < 0 || !/^[a-zA-Z0-9_]+$/.test(name)) fail('invalid named capture', s.since(start));
  return name;
}

function open(s, f, names) {
  const start = s.i - 1;
  const flags = { ...f.flags };
  if (!s.eat('?')) return frame(flags, names.push('') - 1);
  const left = s.source.length - s.i;
  if ((left > 2 && s.eat('P<')) || (left > 1 && s.eat('<'))) {
    return frame(flags, names.push(groupName(s, start)) - 1);
  }
  let enable = true, seen = false;
  while (s.i < s.source.length) {
    const c = s.take();
    if ('imsU'.includes(c)) {
      flags[c] = enable;
      seen = true;
    } else if (c === '-' && enable) {
      enable = false;
      seen = false;
    } else if (c === ':' && (enable || seen)) {
      return frame(flags, 0);
    } else if (c === ')' && (enable || seen)) {
      f.flags = flags;
      return null;
    } else break;
  }
  fail('invalid or unsupported Perl syntax', s.since(start));
}

function count(s, ch) {
  if (ch === '*') return [0, Infinity];
  if (ch === '+') return [1, Infinity];
  if (ch === '?') return [0, 1];
  if (ch !== '{') return null;
  const m = /^(0|[1-9][0-9]*)(?:,(0|[1-9][0-9]*|))?\}/.exec(s.source.slice(s.i));
  if (!m) return null;
  s.i += m[0].length;
  const min = Number(m[1]);
  const max = m[2] === '' ? Infinity : Number(m[2] ?? m[1]);
  if (min > 1000 || (m[2] !== '' && max > 1000) || max < min) {
    fail('invalid repeat count', '{' + m[0]);
  }
  return [min, max];
}

function repeat(s, f, start, [min, max]) {
  const lazy = s.eat('?') !== !!f.flags.U;
  if (f.last >= 0) fail('invalid nested repetition operator', s.since(f.last));
  const child = f.terms.pop();
  if (!child) fail('missing argument to repetition operator', s.since(start));
  const copies = max === Infinity ? min : max;
  const factor = (max === Infinity ? Math.max(1, min) : max) * (child.factor ?? 1);
  if (factor > 1000) fail('invalid repeat count', s.since(start));
  const size = Math.max(1, copies) * (child.size ?? 1) + (max === Infinity ? 1 : max - min);
  f.terms.push({ kind: 'repeat', min, max, lazy, child, factor, size, height: (child.height ?? 1) + 1 });
  f.last = start;
}

function slash(s, f) {
  const fold = f.flags.i;
  if (s.eat('Q')) {
    while (s.i < s.source.length && !s.eat('\\E')) f.terms.push({ test: literal(s.take(), fold) });
  } else if ('AbBz'.includes(s.source[s.i])) {
    f.terms.push({ anchor: s.take() });
  } else {
    f.terms.push({ test: shorthand(s, fold) ?? literal(escaped(s), fold) });
  }
}

function atom(s, f, ch) {
  const { i, m, s: dotAll } = f.flags;
  if (ch === '\\') slash(s, f);
  else if (ch === '[') f.terms.push({ test: bracket(s, i) });
  else if (ch === '.') f.terms.push({ test: c => dotAll || c !== '\n' });
  else if (ch === '^' || ch === '$') f.terms.push({ anchor: ch, multi: m });
  else f.terms.push({ test: literal(ch, i) });
}

function check(node, source) {
  if (node?.height > 1000) fail('expression nests too deeply', source);
  if (node?.size > 3355443) fail('expression too large', source);
}

export function parse(source) {
  const s = scanner(source);
  const names = [''];
  const stack = [frame({}, 0)];
  while (s.i < source.length) {
    const f = stack.at(-1);
    const start = s.i;
    const ch = s.take();
    const bounds = count(s, ch);
    if (bounds) {
      repeat(s, f, start, bounds);
      check(f.terms.at(-1), source);
      continue;
    }
    f.last = -1;
    if (ch === '(') {
      const next = open(s, f, names);
      if (next) stack.push(next);
    } else if (ch === ')') {
      if (stack.length === 1) fail('unexpected )', source);
      const node = finish(stack.pop());
      check(node, source);
      stack.at(-1).terms.push(node);
    } else if (ch === '|') {
      f.branches.push(combine('seq', f.terms));
      f.terms = [];
    } else atom(s, f, ch);
  }
  if (stack.length !== 1) fail('missing closing )', source);
  const root = finish(stack[0]);
  check(root, source);
  return { root, names };
}
