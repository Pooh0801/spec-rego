// L062-json-filter: json.filter over string and array paths, nested values, sets, missing branches and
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

test('string paths, array paths and a mix of both keep only what they reach', () => {
  const doc = '{"a": {"b": {"c": 7, "d": 8}}, "e": 9}';
  assert.deepEqual(value(`json.filter(${doc}, {"a/b/c", "e"})`), { a: { b: { c: 7 } }, e: 9 });
  assert.deepEqual(value(`json.filter(${doc}, [["a", "b", "c"], ["e"]])`), { a: { b: { c: 7 } }, e: 9 });
  assert.deepEqual(value(`json.filter(${doc}, {"a/b/d", ["a", "b", "c"]})`), { a: { b: { c: 7, d: 8 } } });
  assert.deepEqual(value(`json.filter(${doc}, {"a"})`), { a: { b: { c: 7, d: 8 } } });
  // Of a path and its extension the shorter wins, in either order; duplicates collapse.
  assert.deepEqual(value(`json.filter(${doc}, ["a/b", "a", "a/b"])`), { a: { b: { c: 7, d: 8 } } });
  assert.deepEqual(value(`json.filter(${doc}, ["a", "a/b"])`), { a: { b: { c: 7, d: 8 } } });
});

test('path spelling: leading slashes, ~1 and ~0 escapes, the empty path', () => {
  assert.deepEqual(value('json.filter({"a": {"b": 1}}, {"//a/b"})'), { a: { b: 1 } });
  assert.deepEqual(value('json.filter({"a/b": 1, "~": 2, "a": 3}, {"a~1b", "~0"})'), { 'a/b': 1, '~': 2 });
  assert.deepEqual(value('json.filter({"": 1, "a": 2}, {"/"})'), { '': 1 });
  assert.deepEqual(value('json.filter({"a": 1}, {""})'), {});
  assert.deepEqual(value('json.filter({"a": 1}, {[]})'), {});
  assert.deepEqual(value('json.filter({"a": 1}, set())'), {});
});

test('arrays are selected by canonical string index and compacted; other segments match nothing', () => {
  const doc = '{"a": [{"b": 7, "c": 8}, {"d": 9}, 10]}';
  assert.deepEqual(value(`json.filter(${doc}, {"a/0/b", "a/2"})`), { a: [{ b: 7 }, 10] });
  assert.deepEqual(value('json.filter({"a": [1, 2, 3]}, {"a/01", "a/-1", "a/5", "a/b"})'), { a: [] });
  assert.deepEqual(value('json.filter({"a": [1, 2, 3]}, {["a", 1]})'), { a: [] });
});

test('sets and non-string keys are reached by array-path segments of their own value', () => {
  assert.deepEqual(value('json.filter({"a": {1, 2, 3}}, {["a", 2]})'), { a: [2] });
  assert.deepEqual(value('json.filter({"a": {1, 2, 3}}, {"a/2"})'), { a: [] });
  assert.deepEqual(value('json.filter({1: {"b": 2, "c": 3}}, {[1, "b"]})'), { 1: { b: 2 } });
  // Two set elements filtered into one deduplicate.
  const doc = '{"a": {{"b": 1, "c": 2}, {"b": 1, "c": 3}}}';
  const paths = '{["a", {"b": 1, "c": 2}, "b"], ["a", {"b": 1, "c": 3}, "b"]}';
  assert.deepEqual(value(`json.filter(${doc}, ${paths})`), { a: [{ b: 1 }] });
});

test('missing branches and paths past a scalar', () => {
  assert.deepEqual(value('json.filter({"a": {"b": 1}}, {"a/c"})'), { a: {} });
  assert.deepEqual(value('json.filter({"a": 1}, {"b/c"})'), {});
  assert.deepEqual(value('json.filter({}, {"a/b"})'), {});
  assert.deepEqual(value('json.filter({"a": 7}, {"a/b/c"})'), { a: 7 });
  assert.deepEqual(value('json.filter({"a": null}, {"a/b"})'), { a: null });
});

test('operand errors are eval_type_error in OPA words, fatal only when strict', () => {
  let err = strictError('json.filter(input.x, {"a"})', '{"x": "foo"}');
  assert.equal(err.code, 'eval_type_error');
  assert.equal(err.message, 'json.filter: operand 1 must be object but got string');
  err = strictError('json.filter({"a": 1}, input.x)', '{"x": "a"}');
  assert.equal(err.message, 'json.filter: operand 2 must be one of {set, array} but got string');
  err = strictError('json.filter({"a": 1}, input.x)', '{"x": ["a", 1]}');
  assert.equal(
    err.message,
    'json.filter: operand 2 must be one of {set, array} containing string paths'
      + ' or array of path segments but got number',
  );
  err = strictError('json.filter({"a": 1}, input.x)', '{"x": [{}]}');
  assert.equal(
    err.message,
    'json.filter: operand 2 must be one of {set, array} containing string paths'
      + ' or array of path segments but got object',
  );
  // Not strict: the call is simply undefined.
  assert.equal(rego({ query: 'x := json.filter(input.x, {"a"})', input: '{"x": 1}' }), '[]');
});
