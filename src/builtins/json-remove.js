// L063-json-remove: json.remove. Its row is in DESIGN.md "Leaves".
//
// json.remove(object, paths) is `object` with every value a path ends at dropped (array elements shift
// left to close the gap) and everything else kept as it is. The path syntax and the tree the paths fold
// into are claim group G03-json-paths' shared machinery (json-filter/paths.js), which json.filter (L062)
// reads the same way; the catalogue declares operand 1 an object and operand 2 an array or set of
// string-or-array paths, and the operand errors are thrown in OPA's words for the evaluator to make fatal
// or not (strict or not).

import { defineBuiltin } from '../core/registry.js';
import { applyJsonPaths } from './json-filter/paths.js';

defineBuiltin('json.remove', {
  fn: ([object, paths]) => applyJsonPaths('json.remove', 'remove', object, paths),
});
