// The path machinery shared by json.filter (L062) and json.remove (L063), the two leaves of claim group
// G03-json-paths: one path syntax, one path tree (DESIGN.md "Claim groups"). It lives under json-filter's
// private directory and both leaves' main files import it; the group lands whole, so neither leaf is ever
// present without the other.
//
// The semantics are OPA v1.23.0's (v1/topdown/json.go: getJSONPaths, parsePath, pathsToObject, jsonRemove;
// v1/ast value.go: Object.Filter). The paths operand is an array or a set of paths. A path is either a
// `/`-separated string (JSON-pointer style: leading slashes are stripped, `~1` reads as `/` and `~0` as `~`,
// in that order) or an array of segments taken as they are, so a segment may be any value and can name a
// non-string object key or a set element. The empty string and the empty array are the empty path, which
// pathsToObject skips outright: it neither keeps nor removes the whole document.
//
// Paths are folded into one tree before the document is walked, so they are not applied in order and
// duplicates collapse: a tree node is a Map from a segment's keyOf to either null (the path ends here: a
// terminal) or a subtree Map (the path continues). A terminal overwrites a subtree and a longer path under
// an existing terminal is dropped, so of `a` and `a/b` the shorter wins whichever order they arrive in.
//
// The walk then mirrors OPA's: it iterates the document value and looks each child up in the tree, never
// the other way round. An object child is looked up by its key, a set element by itself, and an array
// element by the string of its index (`"0"`, `"1"`, ...), so only the canonical string form selects an
// array element: `"01"`, `"-1"`, a number segment and an out-of-range index simply match nothing. For
// json.filter a child with no tree entry is dropped, a terminal keeps the whole subtree, and a subtree
// recurses; a path that descends past a scalar keeps the scalar, and a path into a missing branch leaves
// the empty container it descended through (`{"a": {"b": 1}}` filtered by `a/c` is `{"a": {}}`, while a
// wholly missing root key leaves nothing). For json.remove a child with no tree entry is kept as it is, a
// terminal drops it (array elements shift left to close the gap), and a subtree recurses; descending past
// a scalar or into a missing branch changes nothing. Rebuilt sets deduplicate, as OPA's do when two
// elements are filtered or trimmed into one.
//
// Operand errors are OPA's words, thrown always; whether they are fatal is the evaluator's business
// (DESIGN.md "Builtin errors"): operand 1 must be an object, operand 2 one of {set, array} (in that
// order, as OPA's NewOperandTypeErr is called), and each path in it a string or an array.

import { operandError, operandOf, operandTypeError } from '../../core/operands.js';
import {
  arrayOf, isArray, isObject, isSet, keyOf, objectOf, setOf, typeName,
} from '../../core/value.js';

// The result of a removed child: a sentinel no Rego value can be, dropped by the parent frame.
const REMOVED = Object.freeze({});

/** One path operand element as its segments: a string split on `/`, an array as it stands, else OPA's error. */
function parsePath(name, path) {
  if (typeof path === 'string') {
    if (path === '') return [];
    return path.replace(/^\/+/, '').split('/')
      .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
  }
  if (isArray(path)) return path;
  throw operandError(
    name,
    2,
    'must be one of {set, array} containing string paths or array of path segments'
      + ` but got ${typeName(path)}`,
  );
}

/** Folds one path into the tree: a terminal (null) at its last segment, subtrees along the way. */
function insertPath(root, path) {
  if (path.length === 0) return;
  let node = root;
  for (let i = 0; i < path.length - 1; i += 1) {
    const id = keyOf(path[i]);
    if (node.has(id)) {
      const child = node.get(id);
      if (child === null) return; // a shorter path already ends here; it wins
      node = child;
    } else {
      const child = new Map();
      node.set(id, child);
      node = child;
    }
  }
  node.set(keyOf(path[path.length - 1]), null);
}

/** The path tree of the paths operand: an array in its order, a set in compare() order, else OPA's error. */
function pathTree(name, paths) {
  if (!isArray(paths) && !isSet(paths)) throw operandTypeError(name, 2, paths, 'set', 'array');
  const root = new Map();
  for (const path of isArray(paths) ? paths : paths.values()) insertPath(root, parsePath(name, path));
  return root;
}

/** The tree entry for `key`: undefined (no path through here), null (a path ends here) or a subtree Map. */
function entryOf(tree, key) {
  const id = keyOf(key);
  return tree.has(id) ? tree.get(id) : undefined;
}

function kindOf(value) {
  if (isObject(value)) return 'object';
  if (isArray(value)) return 'array';
  if (isSet(value)) return 'set';
  return 'scalar';
}

/**
 * A frame for rebuilding one composite value against a subtree: its children with their tree entries (for
 * json.filter, only the children some path reaches), and the kept results so far. The walk is an explicit
 * stack, so a deeply nested document is bounded by memory, not by the call stack.
 */
function frameOf(value, tree, mode) {
  const kind = kindOf(value);
  let items;
  if (kind === 'object') {
    items = value.entries().map(([key, child]) => ({ key, value: child, entry: entryOf(tree, key) }));
  } else if (kind === 'array') {
    items = value.map((child, i) => ({ value: child, entry: entryOf(tree, String(i)) }));
  } else {
    items = value.values().map((child) => ({ value: child, entry: entryOf(tree, child) }));
  }
  if (mode === 'filter') items = items.filter((item) => item.entry !== undefined);
  return { kind, items, index: 0, acc: [], item: null };
}

/** Starts one child: `{result}` when it is settled at once, `{frame}` when it must be rebuilt. */
function startNode(value, entry, mode) {
  if (entry === undefined) return { result: value }; // json.remove only: no path reaches here
  if (entry === null) return { result: mode === 'filter' ? value : REMOVED };
  if (kindOf(value) === 'scalar') return { result: value }; // a path descending past a scalar
  return { frame: frameOf(value, entry, mode) };
}

function collect(frame, item, result) {
  if (result === REMOVED) return;
  frame.acc.push(frame.kind === 'object' ? [item.key, result] : result);
}

function rebuild(frame) {
  if (frame.kind === 'object') return objectOf(frame.acc);
  if (frame.kind === 'array') return arrayOf(frame.acc);
  return setOf(frame.acc);
}

/** The document `value` (an object) walked against the path `tree` in `mode` ('filter' or 'remove'). */
function applyTree(value, tree, mode) {
  const stack = [frameOf(value, tree, mode)];
  let delivered;
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (frame.index < frame.items.length) {
      const item = frame.items[frame.index];
      frame.index += 1;
      const child = startNode(item.value, item.entry, mode);
      if (child.frame === undefined) {
        collect(frame, item, child.result);
      } else {
        child.frame.item = item;
        stack.push(child.frame);
      }
    } else {
      const result = rebuild(frame);
      stack.pop();
      if (stack.length > 0) collect(stack[stack.length - 1], frame.item, result);
      else delivered = result;
    }
  }
  return delivered;
}

/**
 * json.filter / json.remove over `object` and `paths`, under the builtin's `name` for its errors: operand 1
 * is checked before operand 2, and the paths are read (and refused) before the document is walked.
 */
export function applyJsonPaths(name, mode, object, paths) {
  operandOf(name, 1, object, 'object');
  return applyTree(object, pathTree(name, paths), mode);
}
