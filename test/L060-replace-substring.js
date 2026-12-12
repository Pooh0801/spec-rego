// L060-replace-substring: replace, strings.replace_n, substring (DESIGN.md "Leaves"), end to end through rego().

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const value = (query, extra = {}) => JSON.parse(rego({ query, ...extra }))[0]?.bindings.x;
const fails = (query, extra, code, message) =>
  assert.throws(() => rego({ query, strict: true, ...extra }), (err) => err.code === code && err.message === message);

test('replace: non-overlapping, replacement not rescanned, empty search inserts at every code point', () => {
  assert.equal(value('x := replace("aaaa", "aa", "b")'), 'bb');
  assert.equal(value('x := replace("aaa", "aa", "aa")'), 'aaa');
  assert.equal(value('x := replace("abc", "b", "bb")'), 'abbc');
  assert.equal(value('x := replace("abc", "", "-")'), '-a-b-c-');
  assert.equal(value('x := replace("", "", "-")'), '-');
  assert.equal(value('x := replace("", "a", "-")'), '');
  assert.equal(value('x := replace("a😀b", "", "-")'), '-a-\u{1f600}-b-');
  assert.equal(value('x := replace("héllo", "é", "e")'), 'hello');
  assert.equal(value('x := replace("abc", "x", "y")'), 'abc');
});

test('strings.replace_n: first pattern in sorted key order wins, output not rescanned', () => {
  assert.equal(value('x := strings.replace_n({"f": "x", "foo": "xxx"}, "foobar")'), 'xoobar');
  assert.equal(value('x := strings.replace_n({"aa": "x", "a": "y"}, "aa")'), 'yy');
  assert.equal(value('x := strings.replace_n({"a": "b", "b": "a"}, "abba")'), 'baab');
  assert.equal(value('x := strings.replace_n({"ab": "b", "b": "Y"}, "baaabbbba")'), 'YaabYYYa');
  assert.equal(value('x := strings.replace_n({}, "abc")'), 'abc');
  assert.equal(value('x := strings.replace_n({"<": "&lt;", ">": "&gt;"}, "<b>")'), '&lt;b&gt;');
});

test('strings.replace_n: empty pattern inserts at each reached position, non-empty match still applies', () => {
  assert.equal(value('x := strings.replace_n({"": "X"}, "ab")'), 'XaXbX');
  assert.equal(value('x := strings.replace_n({"": "X"}, "")'), 'X');
  assert.equal(value('x := strings.replace_n({"": "X", "a": "Y"}, "ab")'), 'XYXbX');
  assert.equal(value('x := strings.replace_n({"": "X", "ab": "Y"}, "zabz")'), 'XzXYXzX');
  assert.equal(value('x := strings.replace_n({"": "-", "é": "e"}, "aéb")'), '-a-e-b-');
  assert.equal(value('x := strings.replace_n({"": "-"}, "a😀b")'), '-a-\u{1f600}-b-');
  assert.equal(value('x := strings.replace_n({"": ""}, "ab")'), 'ab');
});

test('substring: code points, negative length is the rest, both ends clamp', () => {
  assert.equal(value('x := substring("abcdefgh", 2, 3)'), 'cde');
  assert.equal(value('x := substring("a😀b", 1, 1)'), '\u{1f600}');
  assert.equal(value('x := substring("åäö", 1, -1)'), 'äö');
  assert.equal(value('x := substring("abc", 1, -5)'), 'bc');
  assert.equal(value('x := substring("abc", 3, -1)'), '');
  assert.equal(value('x := substring("abc", 4, 2)'), '');
  assert.equal(value('x := substring("abc", 2, 10000)'), 'c');
  assert.equal(value('x := substring("abc", 0, 0)'), '');
  assert.equal(value('x := substring("", 0, -1)'), '');
  assert.equal(value('x := substring("abc", -0, 2)'), 'ab');
  assert.equal(value('x := substring("abc", 0, 1.0)'), 'a');
  assert.equal(value('x := substring("abc", 1e1, -1)'), '');
});

test('operand type errors name the first bad operand, in OPA words', () => {
  fails('x := replace(input, "a", "b")', { input: '1' }, 'eval_type_error', 'replace: operand 1 must be string but got number');
  fails('x := replace("a", input, "b")', { input: 'true' }, 'eval_type_error', 'replace: operand 2 must be string but got boolean');
  fails('x := replace("a", "b", input)', { input: '[]' }, 'eval_type_error', 'replace: operand 3 must be string but got array');
  fails('x := strings.replace_n(input, "a")', { input: '"a"' }, 'eval_type_error', 'strings.replace_n: operand 1 must be object but got string');
  fails('x := strings.replace_n({}, input)', { input: '100' }, 'eval_type_error', 'strings.replace_n: operand 2 must be string but got number');
  fails('x := substring(input, 0, 1)', { input: 'null' }, 'eval_type_error', 'substring: operand 1 must be string but got null');
  fails('x := substring("abc", input, 1)', { input: '"1"' }, 'eval_type_error', 'substring: operand 2 must be number but got string');
  fails('x := substring("abc", 0, input)', { input: '{}' }, 'eval_type_error', 'substring: operand 3 must be number but got object');
});

test('strings.replace_n: non-string pattern key or value', () => {
  const key = ['package test\np := strings.replace_n({2: "x"}, "foo")'];
  assert.throws(
    () => rego({ modules: key, query: 'x := data.test.p', strict: true }),
    (err) => err.code === 'eval_type_error'
      && err.message === 'strings.replace_n: operand 1 non-string key found in pattern object',
  );
  fails(
    'x := strings.replace_n(input, "foo")',
    { input: '{"f":100}' },
    'eval_type_error',
    'strings.replace_n: operand 1 non-string value found in pattern object',
  );
});

test('substring: fractional and out-of-int64 operands, negative offset', () => {
  fails('x := substring("abc", 0, 1.5)', {}, 'eval_type_error', 'substring: operand 3 must be integer number but got floating-point number');
  fails('x := substring("abc", 0.5, 1)', {}, 'eval_type_error', 'substring: operand 2 must be integer number but got floating-point number');
  fails('x := substring("abc", 9223372036854775808, 1)', {}, 'eval_type_error', 'substring: operand 2 must be integer number but got floating-point number');
  fails('x := substring("aaa", -1, -1)', {}, 'eval_builtin_error', 'substring: negative offset');
  assert.equal(value('x := substring("abc", 9223372036854775807, -1)'), '');
});

test('not strict: a builtin error leaves the call undefined', () => {
  assert.equal(rego({ query: 'x := substring("abc", 0, 1.5)' }), '[]');
  assert.equal(rego({ query: 'x := substring("abc", -1, 1)' }), '[]');
  assert.equal(rego({ query: 'x := replace(input, "a", "b")', input: '1' }), '[]');
  assert.equal(rego({ query: 'x := strings.replace_n(input, "a")', input: '{"a":1}' }), '[]');
});
