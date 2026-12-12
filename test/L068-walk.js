// L068-walk: walk: every [path, value] of a document, as a relation (DESIGN.md "Builtins").
// Expected outcomes are OPA v1.23.0's: the document itself first at the empty path, then its
// children depth-first; object and set children in compare() order, array children by index.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';
import { num } from '../src/core/number.js';
import { builtinOf } from '../src/core/registry.js';
import { arrayOf, objectOf, setOf } from '../src/core/value.js';
import { textOf } from '../src/core/text.js';

const bindings = (query, extra = {}) => JSON.parse(rego({ query, ...extra }))
  .map((row) => row.bindings ?? {});

// The relation's own order, read straight off the registry: result rows are sorted by the
// result set, so only this (or a comprehension) can see the order walk yields in.
const pairs = (value) => [...builtinOf('walk').relation([value], { name: 'walk' })]
  .map((pair) => textOf(pair));

test('a scalar yields itself at the empty path, whatever its type', () => {
  assert.deepEqual(bindings('walk(5, x)'), [{ x: [[], 5] }]);
  assert.deepEqual(bindings('walk("hi", x)'), [{ x: [[], 'hi'] }]);
  assert.deepEqual(bindings('walk(null, x); walk(true, y); walk(false, z)'),
    [{ x: [[], null], y: [[], true], z: [[], false] }]);
  // A string is a scalar: it is not walked character by character.
  assert.deepEqual(pairs('abc'), ['[[], "abc"]']);
});

test('empty containers yield only themselves', () => {
  assert.deepEqual(bindings('walk([], x); walk({}, y); walk(set(), z)'),
    [{ x: [[], []], y: [[], {}], z: [[], []] }]);
});

test('arrays: itself first, then depth-first by index', () => {
  assert.deepEqual(pairs(arrayOf([num(10), arrayOf([num(20), num(30)])])), [
    '[[], [10, [20, 30]]]',
    '[[0], 10]',
    '[[1], [20, 30]]',
    '[[1, 0], 20]',
    '[[1, 1], 30]',
  ]);
});

test('objects: keys in compare order, each subtree before the next key', () => {
  const doc = objectOf([['b', arrayOf([num(1), objectOf([['x', num(2)]])])], ['a', num(3)]]);
  assert.deepEqual(pairs(doc), [
    '[[], {"a": 3, "b": [1, {"x": 2}]}]',
    '[["a"], 3]',
    '[["b"], [1, {"x": 2}]]',
    '[["b", 0], 1]',
    '[["b", 1], {"x": 2}]',
    '[["b", 1, "x"], 2]',
  ]);
});

test('sets: the element is its own path segment and is walked into', () => {
  assert.deepEqual(pairs(setOf([setOf([num(1), num(2), num(3)])])), [
    '[[], {{1, 2, 3}}]',
    '[[{1, 2, 3}], {1, 2, 3}]',
    '[[{1, 2, 3}, 1], 1]',
    '[[{1, 2, 3}, 2], 2]',
    '[[{1, 2, 3}, 3], 3]',
  ]);
  assert.deepEqual(pairs(setOf([num(2), num(1)])), ['[[], {1, 2}]', '[[1], 1]', '[[2], 2]']);
});

test('an object key stands in paths but is never itself walked into', () => {
  const doc = objectOf([[arrayOf([num(1), num(2)]), 'a'], ['k', num(1)]]);
  assert.deepEqual(pairs(doc), [
    '[[], {"k": 1, [1, 2]: "a"}]',
    '[["k"], 1]',
    '[[[1, 2]], "a"]',
  ]);
});

test('the output argument binds a pattern, or checks a ground one', () => {
  assert.deepEqual(bindings('walk({"a": [7, 8]}, [["a", 1], v])'), [{ v: 8 }]);
  assert.deepEqual(bindings('walk({"a": 1}, [["b"], v])'), []);
  assert.deepEqual(bindings('walk({"a": 1}, [[], v])'), [{ v: { a: 1 } }]);
  // A partly ground path binds only where it matches.
  const rows = bindings('walk({"a": [{"b": 1}, {"b": 2}]}, [["a", i, "b"], v])');
  assert.deepEqual(rows.sort((x, y) => x.i - y.i), [{ i: 0, v: 1 }, { i: 1, v: 2 }]);
  // A variable already bound is matched, not rebound.
  assert.deepEqual(bindings('v := 2; walk([1, 2, 3], [p, v])'), [{ p: [1], v: 2 }]);
  assert.deepEqual(bindings('walk([1, 1], [_, v])'), [{ v: 1 }, { v: 1 }, { v: [1, 1] }]);
});

test('walk(x) with no output argument iterates as a term', () => {
  const rows = bindings('x := walk([1, 2])').map((row) => JSON.stringify(row.x)).sort();
  assert.deepEqual(rows, ['[[0],1]', '[[1],2]', '[[],[1,2]]']);
});

test('an undefined argument is undefined, and no type is an error', () => {
  assert.deepEqual(bindings('walk(input.zzz, x)', { input: '{}' }), []);
  // The operand is `any`: strict mode raises nothing for any document type.
  for (const doc of ['null', 'true', '1', '"s"', '[]', '{}', '{1}']) {
    assert.ok(bindings(`walk(${doc}, x)`, { strict: true }).length >= 1, doc);
  }
});

test('paths already yielded keep their value as the walk moves on', () => {
  const doc = objectOf([['a', arrayOf([objectOf([['aa', 'AA']]), objectOf([['bb', 'BB']])])]]);
  const seen = [...builtinOf('walk').relation([doc], { name: 'walk' })];
  assert.deepEqual(seen.map((pair) => textOf(pair[0])),
    ['[]', '["a"]', '["a", 0]', '["a", 0, "aa"]', '["a", 1]', '["a", 1, "bb"]']);
});

test('a deeply nested document walks without the call stack', () => {
  let doc = num(0);
  for (let i = 0; i < 10000; i += 1) doc = arrayOf([doc]);
  let count = 0;
  let deepest = null;
  for (const pair of builtinOf('walk').relation([doc], { name: 'walk' })) {
    count += 1;
    deepest = pair;
  }
  assert.equal(count, 10001);
  assert.equal(deepest[0].length, 10000);
  assert.equal(textOf(deepest[1]), '0');
});

test('walk over input and data documents end to end', () => {
  const rows = bindings('walk(input, [p, v]); v == "deep"', { input: '{"a":{"b":"deep"}}' });
  assert.deepEqual(rows, [{ p: ['a', 'b'], v: 'deep' }]);
  const modules = ['package test\np contains x if { walk(data.a, x) }'];
  assert.deepEqual(bindings('data.test.p = x', { modules, data: '{"a":[1]}' }),
    [{ x: [[[], [1]], [[0], 1]] }]);
});
