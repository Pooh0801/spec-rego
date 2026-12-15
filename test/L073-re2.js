import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { test } from 'node:test';
import { rego, RegoError } from '../src/index.js';
import { compileRegex } from '../src/builtins/re2.js';

const cases = [
  ['(?)x', 'x', 'x'], ['\\p{Deseret}', '𐐀', '𐐀'], ['\\p{lower-case letter}', 'a', 'a'],
  ['(?i)\\w', 'ſ', 'ſ'], ['(?i)\\bſ', 'ſ', null], ['(?:a{50})*', '', ''],
  ['', 'abc', ''], ['^$', '', ''], ['^$', '\n', null], ['a$', 'a\n', null],
  ['(?m)^a$', 'x\na\ny', 'a'], ['(?m)^a$', 'x\ra\ry', null],
  ['\\Aab\\z', 'ab\n', null], ['\\Aab\\z', 'ab', 'ab'],
  ['.', '\r', '\r'], ['.', '\n', null], ['(?s:.)', '\n', '\n'], ['.', '\u2028', '\u2028'],
  ['^.$', '😀', '😀'], ['^..$', '😀', null], ['\\bcat\\b', '猫cat猫', 'cat'],
  ['\\B', '', ''], ['\\w+', '中文_1', '_1'], ['\\d+', '٣4', '4'], ['\\s', '\v', null],
  ['[[:space:]]', '\v', '\v'], ['[[:^digit:]]+', '12ab', 'ab'], ['[[:xdigit:]]+', 'xf0', 'f0'],
  ['[]a-]+', ']-a', ']-a'], ['[^x]', '\n', '\n'], ['[\\D_]', '1_', '_'],
  ['\\p{Han}+', '中a', '中'], ['\\pL+', '1éπ', 'éπ'], ['\\P{Greek}', 'πx', 'x'],
  ['\\p{^Lu}', 'Āa', 'a'], ['(?i)k', 'K', 'K'], ['(?i)Σ', 'ς', 'ς'],
  ['(?i:a)b', 'AB', null], ['(?i)a(?-i)b', 'Ab', 'Ab'], ['(?i)[^a]', 'A', null],
  ['a|ab', 'ab', 'a'], ['ab|a', 'ab', 'ab'], ['ab|b', 'aab', 'ab'],
  ['a.*b', 'abxb', 'abxb'], ['a.*?b', 'abxb', 'ab'], ['(?U)a.*b', 'abxb', 'ab'],
  ['(?U)a.*?b', 'abxb', 'abxb'], ['a{2,4}?', 'aaaa', 'aa'], ['a{2,}', 'aaa', 'aaa'],
  ['a{0}', 'aa', ''], ['a{01}', 'a{01}', 'a{01}'], ['(a?)*b', 'aaab', 'aaab'],
  ['\\Qa+b[\\E', 'a+b[', 'a+b['], ['\\Q.*', '.*', '.*'], ['\\141\\x62', 'ab', 'ab'],
  ['\\x{1F600}', '😀', '😀'], ['\\a', '\x07', '\x07'], ['\\_', '_', '_'],
  ['a{1000}', 'a'.repeat(999), null], ['^(a+)+$', 'a'.repeat(20000) + '!', null],
];

for (const [pattern, text, want] of cases) {
  test(`match ${JSON.stringify(pattern)} on ${JSON.stringify(text.slice(0, 16))}`, () => {
    const re = compileRegex(pattern);
    assert.equal(re.exec(text)?.[0] ?? null, want);
    assert.equal(re.test(text), want !== null);
  });
}

test('captures, repeated names, unmatched groups and rune offsets', () => {
  const re = compileRegex('(?P<n>a)(?<n>b)(c)?');
  const m = re.exec('ab😀ab', 2);
  assert.deepEqual([...m], ['ab', 'a', 'b', undefined]);
  assert.deepEqual(m.indices, [[3, 5], [3, 4], [4, 5], undefined]);
  assert.equal(m.groups.n, 'a');
  assert.equal(compileRegex('^a').exec('xa', 1), null);
  assert.equal(compileRegex('\\ba').exec('xa', 1), null);
  assert.equal(compileRegex('(?<1>a)').exec('a').groups['1'], 'a');
  assert.equal(compileRegex('(a?)*').exec('')[1], '');
});

const perl = 'invalid or unsupported Perl syntax';
const escapeError = 'invalid escape sequence';
const range = 'invalid character class range';
const repeat = 'invalid repeat count';
const invalid = [
  ['(?<', perl], ['(?P<', perl, '(?P'], ['\\p{Latn}', range], ['(?:(?:a{50})*){21}', repeat, '{21}'],
  ['(?=x)', perl, '(?='], ['(?!x)', perl, '(?!'], ['(?>x)', perl, '(?>'], ['(?x)', perl, '(?x'],
  ['(?<=x)y', 'invalid named capture'], ['(?<!a)b', 'invalid named capture'],
  ['(?P<a-b>x)', 'invalid named capture', '(?P<a-b>'], ['(?<>x)', 'invalid named capture', '(?<>'],
  ['(x)\\1', escapeError, '\\1'], ['\\k<n>', escapeError, '\\k'], ['\\u0041', escapeError, '\\u'],
  ['\\C', escapeError], ['[\\b]', escapeError, '\\b'], ['\\x{}', escapeError],
  ['a\\', 'trailing backslash at end of expression', ''], ['[z-a]', range, 'z-a'],
  ['[[:bogus:]]', range, '[:bogus:]'], ['\\p{Bogus}', range], ['$^[[[', 'missing closing ]', '[[['],
  ['a(', 'missing closing )'], ['a)b', 'unexpected )'], ['++', 'missing argument to repetition operator', '+'],
  ['a++', 'invalid nested repetition operator', '++'], ['a*?+', 'invalid nested repetition operator', '*?+'],
  ['a{1001}', repeat, '{1001}'], ['a{3,2}', repeat, '{3,2}'], ['(a{50}){21}', repeat, '{21}'],
];

for (const [pattern, reason, fragment = pattern] of invalid) {
  const message = `error parsing regexp: ${reason}: \`${fragment}\``;
  test(`diagnostic ${pattern}`, () => {
    assert.throws(() => compileRegex(pattern), error => error instanceof RegoError &&
      error.code === 'eval_builtin_error' && error.message === message);
  });
}

// Integration tests use input references so static typing does not mask runtime failures.
function row(text, x) {
  return JSON.stringify([{ bindings: { x }, expressions: [{ text, value: true }] }]);
}

const examples = JSON.parse(readFileSync(new URL('../examples/L073-re2.json', import.meta.url), 'utf8'));
for (const example of examples) {
  test(example.id, () => {
    const [binding] = example.expect.result;
    assert.equal(rego(example), binding ? row(example.query, binding.x) : '[]');
  });
}

const query = 'regex.match(input.p, input.s, x)';
const validQuery = 'regex.is_valid(input.p, x)';
for (const [p, reason, fragment = p] of invalid) {
  test(`strict and undefined: ${p}`, () => {
    const input = JSON.stringify({ p, s: 'x' });
    assert.equal(rego({ query, input }), '[]');
    assert.equal(rego({ query: validQuery, input, strict: true }), row(validQuery, false));
    assert.throws(() => rego({ query, input, strict: true }), {
      name: 'RegoError', code: 'eval_builtin_error',
      message: `regex.match: error parsing regexp: ${reason}: \`${fragment}\``,
    });
  });
}

for (const [p, s, operand, type] of [[1, false, 1, 'number'], ['[', null, 2, 'null'], ['.', [], 2, 'array']]) {
  test(`runtime operand ${operand}: ${type}`, () => {
    const input = JSON.stringify({ p, s });
    assert.equal(rego({ query, input }), '[]');
    assert.throws(() => rego({ query, input, strict: true }), {
      name: 'RegoError', code: 'eval_type_error',
      message: `regex.match: operand ${operand} must be string but got ${type}`,
    });
  });
}
