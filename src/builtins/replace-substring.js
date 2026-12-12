// L060-replace-substring: `replace`, `strings.replace_n` and `substring`. Its row is in DESIGN.md "Leaves".
//
// OPA's three (v1/topdown/strings.go: builtinReplace, builtinReplaceN, builtinSubstring):
//
//   replace(s, old, new) is Go's strings.ReplaceAll: non-overlapping matches, left to right, the replacement never
//   rescanned. An empty old matches before every rune and at the end, so it inserts new at each of those places
//   (and once in the empty string).
//
//   strings.replace_n(patterns, s) replaces several patterns in one pass. The pattern object's keys are tried in
//   sorted key order (compare() order, the order entries() already iterates in), so at each position the first
//   pattern in that order that matches wins, whether or not a later pattern would match longer: {"f": "x",
//   "foo": "xxx"} turns "foobar" into "xoobar". Replaced output is not rescanned and matches do not overlap. An
//   empty pattern inserts its replacement at every position the scan reaches (before each rune not consumed by a
//   match, and at the end), and a non-empty pattern matching at that same position still applies after the
//   insertion: {"": "X", "a": "Y"} turns "ab" into "XYXbX". A pattern key or value that is not a string is the
//   operand error `non-string key found in pattern object` / `non-string value found in pattern object`, checked
//   entry by entry in key order, after both operands' own types.
//
//   substring(s, start, length) counts code points, as Go counts runes. start and length go through OPA's
//   IntOperand: a number that is not an integer in int64 range (1.5, but 1.0 and 1e3 are integers) is the type
//   error `operand <pos> must be integer number but got floating-point number`. A negative start is the builtin
//   error `negative offset`; a start at or past the end gives ""; a negative length (any of them, not just -1)
//   takes the rest of the string, and a length running past the end is clamped to it.
//
// Operands are checked in position order before any of the work, so the first bad operand is the error reported.
// Whether an error stops the query or only leaves the call undefined is the evaluator's business (strict or not).

import { isInteger, toBigInt } from '../core/number.js';
import { builtinError, operandError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';

const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;

/** OPA's IntOperand: `value` as a bigint when it is an integer in int64 range, else the operand type error. */
function intOperand(name, pos, value) {
  operandOf(name, pos, value, 'number');
  const n = isInteger(value) ? toBigInt(value) : null;
  if (n === null || n < INT64_MIN || n > INT64_MAX) {
    throw operandError(name, pos, 'must be integer number but got floating-point number');
  }
  return n;
}

function replace([s, old, replacement]) {
  operandOf('replace', 1, s, 'string');
  operandOf('replace', 2, old, 'string');
  operandOf('replace', 3, replacement, 'string');
  if (old === '') return [replacement, ...[...s].flatMap((ch) => [ch, replacement])].join('');
  return s.split(old).join(replacement);
}

function replaceN([patterns, s]) {
  operandOf('strings.replace_n', 1, patterns, 'object');
  operandOf('strings.replace_n', 2, s, 'string');
  let empty;
  const byFirst = new Map();
  for (const [key, value] of patterns.entries()) {
    if (typeof key !== 'string') {
      throw operandError('strings.replace_n', 1, 'non-string key found in pattern object');
    }
    if (typeof value !== 'string') {
      throw operandError('strings.replace_n', 1, 'non-string value found in pattern object');
    }
    if (key === '') {
      empty = value;
    } else {
      const list = byFirst.get(key[0]) ?? [];
      list.push([key, value]);
      byFirst.set(key[0], list);
    }
  }
  if (empty === undefined && byFirst.size === 0) return s;
  const out = [];
  let i = 0;
  for (;;) {
    if (empty !== undefined) out.push(empty);
    if (i >= s.length) break;
    const hit = (byFirst.get(s[i]) ?? []).find(([key]) => s.startsWith(key, i));
    if (hit !== undefined) {
      out.push(hit[1]);
      i += hit[0].length;
    } else {
      const width = s.codePointAt(i) > 0xffff ? 2 : 1;
      out.push(s.slice(i, i + width));
      i += width;
    }
  }
  return out.join('');
}

function substring([s, startArg, lengthArg]) {
  operandOf('substring', 1, s, 'string');
  const start = intOperand('substring', 2, startArg);
  const length = intOperand('substring', 3, lengthArg);
  if (start < 0n) throw builtinError('substring', 'negative offset');
  const runes = [...s];
  if (start >= BigInt(runes.length)) return '';
  const from = Number(start);
  if (length < 0n) return runes.slice(from).join('');
  const rest = runes.length - from;
  const count = length > BigInt(rest) ? rest : Number(length);
  return runes.slice(from, from + count).join('');
}

defineBuiltin('replace', { fn: replace });
defineBuiltin('strings.replace_n', { fn: replaceN });
defineBuiltin('substring', { fn: substring });
