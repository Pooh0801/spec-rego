// L063-json-remove: json.remove over string and array paths, nested values, sets, missing branches and
// the operand errors (strict and not). Sets print as arrays in compare() order in the result text.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const value = (expr, extra = {}) => JSON.parse(rego({ query: `x := ${expr}`, ...extra }))[0].bindings.x;
const strictError = (expr, input) => {
  try {
    rego({ query: `x := ${expr}`, input, strict: true });
  } catch (err) {
    return err;
  }
  throw new Error('expected a strict builtin error');
};

test('string paths, array paths and a mix of both drop only what they end at', () => {
  const doc = '{"a": {"b": {"c": 7, "d": 8}}, "e": 9}';
  assert.deepEqual(value(`json.remove(${doc}, {"a/b/c", "e"})`), { a: { b: { d: 8 } } });
  assert.deepEqual(value(`json.remove(${doc}, [["a", "b", "c"], ["e"]])`), { a: { b: { d: 8 } } });
  assert.deepEqual(value(`json.remove(${doc}, {"a/b/d", ["a", "b", "c"]})`), { a: { b: {} }, e: 9 });
  // Of a path and its extension the shorter wins, in either order; duplicates collapse.
  assert.deepEqual(value(`json.remove(${doc}, ["a/b", "a", "a/b"])`), { e: 9 });
  assert.deepEqual(value(`json.remove(${doc}, ["a", "a/b"])`), { e: 9 });
});

test('path spelling: leading slashes, ~1 and ~0 escapes, the empty path', () => {
  assert.deepEqual(value('json.remove({"a": {"b": 1, "c": 2}}, {"//a/b"})'), { a: { c: 2 } });
  assert.deepEqual(value('json.remove({"a/b": 1, "~": 2, "a": 3}, {"a~1b", "~0"})'), { a: 3 });
  assert.deepEqual(value('json.remove({"": 1, "a": 2}, {"/"})'), { a: 2 });
  assert.deepEqual(value('json.remove({"a": 1}, {""})'), { a: 1 });
  assert.deepEqual(value('json.remove({"a": 1}, {[]})'), { a: 1 });
  assert.deepEqual(value('json.remove({"a": 1}, set())'), { a: 1 });
});

test('array elements are dropped by canonical string index against the original positions', () => {
  const doc = '{"a": [{"b": 7, "c": 8}, {"d": 9}, 10]}';
  assert.deepEqual(value(`json.remove(${doc}, {"a/0/b", "a/2"})`), { a: [{ c: 8 }, { d: 9 }] });
  assert.deepEqual(value('json.remove({"a": [1, 2, 3, 4]}, {"a/0", "a/2"})'), { a: [2, 4] });
  assert.deepEqual(value('json.remove({"a": [1, 2, 3]}, {"a/01", "a/-1", "a/5", "a/b"})'), { a: [1, 2, 3] });
  assert.deepEqual(value('json.remove({"a": [1, 2, 3]}, {["a", 1]})'), { a: [1, 2, 3] });
});

test('sets and non-string keys are reached by array-path segments of their own value', () => {
  assert.deepEqual(value('json.remove({"a": {1, 2, 3}}, {["a", 2]})'), { a: [1, 3] });
  assert.deepEqual(value('json.remove({"a": {1, 2, 3}}, {"a/2"})'), { a: [1, 2, 3] });
  assert.deepEqual(value('json.remove({1: {"b": 2, "c": 3}}, {[1, "b"]})'), { 1: { c: 3 } });
  // Two set elements trimmed into one deduplicate.
  const doc = '{"a": {{"b": 1, "c": 2}, {"b": 1, "c": 3}}}';
  const paths = '{["a", {"b": 1, "c": 2}, "c"], ["a", {"b": 1, "c": 3}, "c"]}';
  assert.deepEqual(value(`json.remove(${doc}, ${paths})`), { a: [{ b: 1 }] });
});

test('missing branches and paths past a scalar change nothing', () => {
  assert.deepEqual(value('json.remove({"a": {"b": 1}}, {"a/c", "x/y"})'), { a: { b: 1 } });
  assert.deepEqual(value('json.remove({}, {"a/b"})'), {});
  assert.deepEqual(value('json.remove({"a": 7}, {"a/b/c"})'), { a: 7 });
  assert.deepEqual(value('json.remove({"a": {"b": 7}, "c": 1}, {"a/b", "c"})'), { a: {} });
});

test('operand errors are eval_type_error in OPA words, fatal only when strict', () => {
  let err = strictError('json.remove(input.x, {"a"})', '{"x": [1]}');
  assert.equal(err.code, 'eval_type_error');
  assert.equal(err.message, 'json.remove: operand 1 must be object but got array');
  err = strictError('json.remove({"a": 1}, input.x)', '{"x": {"y": 1}}');
  assert.equal(err.message, 'json.remove: operand 2 must be one of {set, array} but got object');
  err = strictError('json.remove({"a": 1}, input.x)', '{"x": ["a", true]}');
  assert.equal(
    err.message,
    'json.remove: operand 2 must be one of {set, array} containing string paths'
      + ' or array of path segments but got boolean',
  );
  err = strictError('json.remove({"a": 1}, input.x)', '{"x": [null]}');
  assert.equal(
    err.message,
    'json.remove: operand 2 must be one of {set, array} containing string paths'
      + ' or array of path segments but got null',
  );
  // Not strict: the call is simply undefined.
  assert.equal(rego({ query: 'x := json.remove({"a": 1}, input.x)', input: '{"x": 1}' }), '[]');
});
