// Ordered Thompson machine. The first thread to reach a state at a given rune
// wins: no capture can influence a subsequent test (RE2 has no backreferences).
function choice(body, exit, lazy) {
  return lazy ? { first: exit, second: body } : { first: body, second: exit };
}

function loop(node, next) {
  const { child, min, max, lazy } = node;
  let head = next;
  if (max === Infinity) {
    const branch = {};
    const body = build(child, branch);
    Object.assign(branch, choice(body, next, lazy));
    // An extra entry split lets a nullable star capture its first empty iteration.
    head = min ? body : choice(body, next, lazy);
  } else {
    for (let i = min; i < max; i++) head = choice(build(child, head), next, lazy);
  }
  const required = max === Infinity ? min - 1 : min;
  for (let i = 0; i < required; i++) head = build(child, head);
  return head;
}

function build(node, next) {
  if (node.kind === 'repeat') return loop(node, next);
  if (node.kind === 'capture') {
    const save = node.slot * 2;
    return { save, next: build(node.child, { save: save + 1, next }) };
  }
  if (!node.parts) return { ...node, next };
  let head = next;
  for (let i = node.parts.length - 1; i >= 0; i--) {
    const part = node.parts[i];
    if (node.kind === 'seq') head = build(part, head);
    else if (i === node.parts.length - 1) head = build(part, next);
    else head = choice(build(part, next), head, false);
  }
  return head;
}

function boundary({ anchor, multi }, chars, i) {
  if (anchor === 'A') return i === 0;
  if (anchor === 'z') return i === chars.length;
  if (anchor === '^') return i === 0 || (multi && chars[i - 1] === '\n');
  if (anchor === '$') return i === chars.length || (multi && chars[i] === '\n');
  const edge = /\w/.test(chars[i - 1] ?? '') !== /\w/.test(chars[i] ?? '');
  return edge === (anchor === 'b');
}

// Expand epsilon edges in priority order. A match discards only lower-priority
// alternatives; earlier consuming threads may still produce a better match.
function step(queue, chars, i, capture) {
  const seen = new Set();
  const next = [];
  queue.reverse();
  while (queue.length) {
    const { pc, slots } = queue.pop();
    if (seen.has(pc)) continue;
    seen.add(pc);
    if (pc.done) return { next, hit: slots };
    if (pc.first) {
      queue.push({ pc: pc.second, slots }, { pc: pc.first, slots });
    } else if (pc.test) {
      if (i < chars.length && pc.test(chars[i])) next.push({ pc: pc.next, slots });
    } else if (pc.anchor) {
      if (boundary(pc, chars, i)) queue.push({ pc: pc.next, slots });
    } else {
      const updated = capture ? slots.slice() : slots;
      if (capture) updated[pc.save] = i;
      queue.push({ pc: pc.next, slots: updated });
    }
  }
  return { next };
}

function search(start, chars, from, capture) {
  let queue = [], best = null;
  for (let i = from; i <= chars.length; i++) {
    if (!best) queue.push({ pc: start, slots: [i] });
    const { next, hit } = step(queue, chars, i, capture);
    if (hit) {
      hit[1] = i;
      best = hit;
    }
    if (best && (!capture || !next.length)) break;
    queue = next;
  }
  return best;
}

function result(chars, slots, names) {
  if (!slots) return null;
  const groups = Object.create(null);
  const indices = names.map((_, i) => slots[2 * i] === undefined ? undefined : slots.slice(2 * i, 2 * i + 2));
  const values = indices.map(pair => pair && chars.slice(...pair).join(''));
  names.forEach((name, i) => {
    if (name && groups[name] === undefined) groups[name] = values[i];
  });
  return Object.assign(values, { index: slots[0], start: slots[0], end: slots[1], groups, indices });
}

export function program({ root, names }) {
  const start = build(root, { done: true });
  return Object.freeze({
    names: Object.freeze(names),
    test(text) { return search(start, [...text], 0, false) !== null; },
    exec(text, from = 0) {
      const chars = [...text];
      return result(chars, search(start, chars, Math.max(0, from), true), names);
    },
  });
}
