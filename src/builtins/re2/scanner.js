// A scanner advances in runes, but retains source offsets for exact diagnostic slices.
import { regoError } from '../../core/errors.js';

export function fail(reason, fragment) {
  throw regoError('eval_builtin_error', `error parsing regexp: ${reason}: \`${fragment}\``);
}

export function scanner(source) {
  return {
    source, i: 0,
    take() {
      if (this.i === source.length) return '';
      const ch = String.fromCodePoint(source.codePointAt(this.i));
      this.i += ch.length;
      return ch;
    },
    eat(token) {
      if (!source.startsWith(token, this.i)) return false;
      this.i += token.length;
      return true;
    },
    since(start) { return source.slice(start, this.i); },
  };
}

const escapes = new Map(Object.entries({ a: '\x07', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' }));

function hex(s) {
  if (!s.eat('{')) {
    const digits = s.take() + s.take();
    if (/^[a-fA-F0-9]{2}$/.test(digits)) return parseInt(digits, 16);
    return -1;
  }
  const begin = s.i;
  let n = 0;
  while (s.i < s.source.length) {
    const c = s.take();
    if (c === '}' && s.i > begin + 1) return n;
    if (!/^[a-fA-F0-9]$/.test(c)) break;
    n = n * 16 + parseInt(c, 16);
    if (n > 0x10ffff) break;
  }
  return -1;
}

export function escaped(s) {
  const start = s.i - 1;
  const c = s.take();
  if (!c) fail('trailing backslash at end of expression', '');
  if (escapes.has(c)) return escapes.get(c);
  if (c.codePointAt(0) < 128 && !/[a-zA-Z0-9]/.test(c)) return c;
  if (c === 'x') {
    const n = hex(s);
    if (n >= 0) return String.fromCodePoint(n);
  } else if (/[0-7]/.test(c)) {
    let digits = c;
    while (digits.length < 3 && /[0-7]/.test(s.source[s.i])) digits += s.take();
    if (c === '0' || digits.length > 1) return String.fromCodePoint(parseInt(digits, 8));
  }
  fail('invalid escape sequence', s.since(start));
}
