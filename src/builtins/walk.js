// L068-walk: walk: every [path, value] of a document, as a relation. Its row is in DESIGN.md "Leaves".
//
// The catalogue declares walk `(any) => [array[any], any]`, so it registers in the relation form
// (DESIGN.md "Builtins"): each result is one [path, value] pair, and the evaluation core matches
// the call's output argument against each in turn, which is what makes `walk(x, [path, value])`
// bind or check a pattern and plain `walk(x)` iterate in a comprehension or an assignment.
// The operand is `any`: no type is refused and walk never throws a builtin error.
//
// The enumeration is OPA v1.23.0's (topdown/builtins.go: builtinWalk): the document itself first,
// at the empty path, then its children depth-first, each child before its own children. A child's
// path extends its parent's by the key it stands under: an array index as a number, an object key
// as the key value itself, a set element as the element itself. Objects and sets are visited in
// compare() order, as every enumeration in this program is (DESIGN.md "Values"); arrays in index
// order. Only values are visited: an object key appears in paths but is never itself walked into,
// while a set element is both its own path segment and the value walked. A scalar (null, a
// boolean, a number, a string) has no children, so it yields its one pair and stops; in
// particular a string is not walked character by character.
//
// The walk is an explicit stack rather than recursion, so a deeply nested document is bounded by
// memory, not by the call stack, and it stays lazy: children are pushed only as the consumer
// pulls the next pair, so a consumer that stops early (a `not`, a first match) pays for no more
// than it read. Every path is a fresh frozen array (arrayOf copies), never a buffer reused for
// the next sibling, so a path bound earlier keeps its value as the walk moves on.

import { num } from '../core/number.js';
import { defineBuiltin } from '../core/registry.js';
import { arrayOf, isArray, isObject, isSet } from '../core/value.js';

/** The [key, child] pairs of `value` in visit order, or null when `value` is a scalar. */
function childrenOf(value) {
  if (isArray(value)) return value.map((child, index) => [num(index), child]);
  if (isObject(value)) return value.entries();
  if (isSet(value)) return value.values().map((child) => [child, child]);
  return null;
}

/** Every [path, value] of the document, itself first, then depth-first. */
function* walkRelation([root]) {
  const stack = [[arrayOf(), root]];
  while (stack.length > 0) {
    const [path, value] = stack.pop();
    yield arrayOf([path, value]);
    const children = childrenOf(value);
    if (children === null) continue;
    // Pushed last child first, so the first child is popped (and yielded) next.
    for (let i = children.length - 1; i >= 0; i -= 1) {
      const [key, child] = children[i];
      stack.push([arrayOf([...path, key]), child]);
    }
  }
}

defineBuiltin('walk', { relation: walkRelation });
