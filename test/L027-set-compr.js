// L027-set-compr: set comprehensions `{t | body}` (DESIGN.md "The AST" and "Evaluation"). Expected outcomes are
// OPA v1.23.0's.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const bindings = (arg) => JSON.parse(rego(arg)).map((row) => row.bindings ?? {});

test('elements are collected once, in compare order', () => {
  assert.deepEqual(bindings({ query: 's := {x | x = [3,1,3,2][_]}' }), [{ s: [1, 2, 3] }]);
  assert.deepEqual(bindings({ query: 's := {x | x = ["a", 1, true, null][_]}' }), [{ s: [null, true, 1, 'a'] }]);
  assert.deepEqual(bindings({ query: 's := {[x, x] | x = [1,2][_]}' }), [{ s: [[1, 1], [2, 2]] }]);
});

test('a comprehension is always defined', () => {
  assert.deepEqual(bindings({ query: 's := {x | x = 1; x = 2}' }), [{ s: [] }]);
  assert.deepEqual(bindings({ query: 's := {input.x | true}' }), [{ s: [] }]);
  assert.deepEqual(bindings({ query: 's := {1 | false}' }), [{ s: [] }]);
});

test('captured variables, declared variables, no leaking', () => {
  assert.deepEqual(bindings({ query: 'y := 2; s := {x | x = [1,2,3][_]; x > y}' }), [{ s: [3], y: 2 }]);
  assert.deepEqual(bindings({ query: 'y = 2; s := {y | y = 1}' }), [{ s: [], y: 2 }]);
  assert.deepEqual(bindings({ query: 'x := 1; s := {x | x := 2}' }), [{ s: [2], x: 1 }]);
  assert.deepEqual(bindings({ query: 'x := 9; s := {x | some x; x = [1,2][_]}' }), [{ s: [1, 2], x: 9 }]);
  assert.deepEqual(bindings({ query: 's := {y | y := 1}; y = 5' }), [{ s: [1], y: 5 }]);
  assert.deepEqual(bindings({ query: 's := {input | input := 5}', input: '{"a":1}' }), [{ s: [5] }]);
});

test('nested comprehensions and rules', () => {
  assert.deepEqual(bindings({ query: 's := {{y | y = [1,2][_]} | true}' }), [{ s: [[1, 2]] }]);
  assert.deepEqual(bindings({ query: 's := {x | x := {x | x := 5}}' }), [{ s: [[5]] }]);
  const modules = ['package test\nq := [1, 2]\np := {x | x = q[_]}'];
  assert.deepEqual(bindings({ modules, query: 'data.test.p = s' }), [{ s: [1, 2] }]);
});

test('declaration errors inside the body', () => {
  for (const [query, message] of [
    ['s := {x | x := 1; x := 2}', 'var x assigned above'],
    ['s := {x | some x; x := 1}', 'var x declared above'],
    ['s := {x | x := x}', 'var x referenced above'],
  ]) {
    assert.throws(() => rego({ query }), (err) => {
      assert.deepEqual([err.name, err.code, err.message], ['RegoError', 'rego_compile_error', message]);
      return true;
    });
  }
  assert.throws(() => rego({ query: 's := {x | }' }), (err) => err.code === 'rego_parse_error');
});
