// L062-json-filter: json.filter. Its row is in DESIGN.md "Leaves".
//
// json.filter(object, paths) is the part of `object` the paths reach: a path ending at a value keeps its
// whole subtree, a path continuing into a composite keeps only what its continuations reach, and everything
// no path reaches is dropped. The path syntax and the tree the paths fold into are claim group
// G03-json-paths' shared machinery (json-filter/paths.js), which json.remove (L063) reads the same way;
// the catalogue declares operand 1 an object and operand 2 an array or set of string-or-array paths, and
// the operand errors are thrown in OPA's words for the evaluator to make fatal or not (strict or not).

import { defineBuiltin } from '../core/registry.js';
import { applyJsonPaths } from './json-filter/paths.js';

defineBuiltin('json.filter', {
  fn: ([object, paths]) => applyJsonPaths('json.filter', 'filter', object, paths),
});
