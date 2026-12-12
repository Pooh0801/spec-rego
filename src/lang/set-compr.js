// L027-set-compr: Set comprehensions `{t | body}` (DESIGN.md "The AST" and "Evaluation"). The body runs under the
// bindings around the comprehension, so a variable it only reads is captured; a variable it declares (`:=`, `some`,
// `some … in`) is the comprehension's own, shadowing an outer binding of its name and never leaking back out. For
// every way the body holds, each value the head term takes there is an element of the set, duplicates once, in
// compare() order as every set is. A body that never holds, or a head term undefined wherever it does, is the
// empty set: a comprehension is always defined.

import { walk } from '../core/ast-walk.js';
import { afterStages } from '../core/compile.js';
import { Env } from '../core/env.js';
import { CODES, regoError } from '../core/errors.js';
import { evalBody, evaluate } from '../core/eval.js';
import { defineNode, defineSyntax } from '../core/registry.js';
import { setOf } from '../core/value.js';

// The variables a pattern term declares: a variable itself, an array pattern's elements, an object pattern's
// values, and a root document named as a variable (`input := …` inside the body).
function patternNames(term, out) {
  if (term.kind === 'Var') out.add(term.name);
  else if (term.kind === 'ArrayTerm' || term.kind === 'SetTerm') for (const item of term.items) patternNames(item, out);
  else if (term.kind === 'ObjectTerm') for (const [, value] of term.entries) patternNames(value, out);
  else if (term.kind === 'Ref' && term.path.length === 0 && term.head.kind === 'Var') out.add(term.head.name);
}

const isAssign = (term) => term.kind === 'Call' && term.args.length === 2
  && (term.infix === ':=' || term.target?.name === 'assign');

// The names `body` declares at its own level. A nested comprehension's declarations are its own, and an `every`
// variable is scoped to the `every` body, so neither is collected here.
function declaredNames(body) {
  const out = new Set();
  for (const literal of body) {
    if (literal.kind === 'Some') for (const v of literal.vars) out.add(v.name);
    else if (literal.kind === 'SomeIn') {
      if (literal.key) patternNames(literal.key, out);
      patternNames(literal.value, out);
    } else if (literal.kind === 'Expr' && isAssign(literal.term)) patternNames(literal.term.args[0], out);
  }
  return out;
}

// A root document declared in the body (`input := 5` in a query's comprehension) is a local like any other: its
// `:=` target, written as the document's ref, becomes the variable it declares. Done at evaluation, once the
// compile stages have judged the program as written; a reference to the name then reads the binding, as the
// evaluation core prefers a bound name to the document.
function rootTargets(term) {
  if (term.kind === 'ArrayTerm') term.items = term.items.map(rootTargets);
  else if (term.kind === 'ObjectTerm') for (const entry of term.entries) entry[1] = rootTargets(entry[1]);
  else if (term.kind === 'Ref' && term.path.length === 0 && term.head.kind === 'Var'
    && (term.head.name === 'input' || term.head.name === 'data')) {
    return { kind: 'Var', name: term.head.name, text: term.text };
  }
  return term;
}

const prepared = new WeakSet();

function prepare(node) {
  if (prepared.has(node)) return;
  prepared.add(node);
  for (const literal of node.body) {
    if (literal.kind === 'Expr' && isAssign(literal.term)) {
      literal.term.args[0] = rootTargets(literal.term.args[0]);
    }
  }
}

const declared = new WeakMap();

// `env` with every name the comprehension declares unbound, so the body's own declarations shadow the outer ones.
function shadowed(node, env) {
  if (!declared.has(node)) declared.set(node, declaredNames(node.body));
  const names = declared.get(node);
  if (names.size === 0) return env;
  let inner = Env.of(env.ctx);
  const bound = env.names().filter((name) => !names.has(name)).reverse();
  for (const name of bound) inner = inner.bind(name, env.lookup(name));
  return inner;
}

function* evalSetCompr(node, env) {
  prepare(node);
  const values = [];
  for (const e of evalBody(node.body, shadowed(node, env))) {
    for (const [value] of evaluate(node.term, e)) values.push(value);
  }
  yield [setOf(values), env];
}

// `{t | body}`, the `{` the token `open` and `t` already read, the `|` just consumed.
function parseSetCompr(p, first, open) {
  const body = p.parseBody('}');
  if (body.length === 0) p.fail('expected expression after "|"');
  return { kind: 'SetCompr', text: p.text(open), term: first, body };
}

// The declaration errors of a comprehension's body, as the modules stage raises them for a body it walks: a
// variable assigned or declared twice there, or referenced by its own assignment's right side. The stage does
// not descend into a comprehension, so this leaf checks its own bodies once the stages have passed.
function referencedNames(term, out) {
  if (term.kind === 'Var') out.add(term.name);
  else if (term.kind === 'Ref') {
    referencedNames(term.head, out);
    for (const seg of term.path) referencedNames(seg, out);
  } else if (term.kind === 'Call') for (const arg of term.args) referencedNames(arg, out);
  else if (term.kind === 'ArrayTerm' || term.kind === 'SetTerm') {
    for (const item of term.items) referencedNames(item, out);
  } else if (term.kind === 'ObjectTerm') {
    for (const [key, value] of term.entries) {
      referencedNames(key, out);
      referencedNames(value, out);
    }
  }
}

function checkBody(body) {
  const assigned = new Set();
  const declared = new Set();
  const fail = (name, how) => {
    throw regoError(CODES.compile, `var ${name} ${how} above`);
  };
  for (const literal of body) {
    if (literal.kind === 'Some') {
      for (const v of literal.vars) {
        if (assigned.has(v.name)) fail(v.name, 'assigned');
        if (declared.has(v.name)) fail(v.name, 'declared');
        declared.add(v.name);
      }
    } else if (literal.kind === 'Expr' && isAssign(literal.term)) {
      const names = new Set();
      patternNames(literal.term.args[0], names);
      const referenced = new Set();
      referencedNames(literal.term.args[1], referenced);
      for (const name of names) if (referenced.has(name)) fail(name, 'referenced');
      for (const name of names) {
        if (declared.has(name)) fail(name, 'declared');
        if (assigned.has(name)) fail(name, 'assigned');
        assigned.add(name);
      }
    } else if (literal.kind === 'Every') checkBody(literal.body);
    else if (literal.kind === 'And' || literal.kind === 'Or') {
      checkBody(literal.left);
      checkBody(literal.right);
    }
  }
}

afterStages((program) => {
  const roots = [...program.modules.flatMap((mod) => mod.rules), ...program.query];
  walk(roots, (node) => {
    if (node.kind === 'SetCompr') checkBody(node.body);
  });
});

defineSyntax('comprehension', 'set', parseSetCompr);
defineNode('SetCompr', evalSetCompr);
