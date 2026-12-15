// L073-re2. L005 decides whether an error makes the call undefined or aborts the query.
import { defineBuiltin } from '../core/registry.js';
import { regoError, RegoError } from '../core/errors.js';
import { typeName } from '../core/value.js';
import { parse } from './re2/parser.js';
import { program } from './re2/machine.js';

/** exec(text, from = 0) returns null or a capture array; offsets count code points. */
export function compileRegex(pattern) {
  return program(parse(pattern));
}

function valid([pattern]) {
  if (typeof pattern !== 'string') return false;
  try {
    parse(pattern);
    return true;
  } catch (error) {
    if (error instanceof RegoError) return false;
    throw error;
  }
}

function match(args) {
  for (let i = 0; i < 2; i++) {
    if (typeof args[i] !== 'string') {
      const detail = `operand ${i + 1} must be string but got ${typeName(args[i])}`;
      throw regoError('eval_type_error', `regex.match: ${detail}`);
    }
  }
  try {
    return compileRegex(args[0]).test(args[1]);
  } catch (error) {
    if (!(error instanceof RegoError)) throw error;
    throw regoError(error.code, `regex.match: ${error.message}`);
  }
}

defineBuiltin('regex.match', { fn: match });
defineBuiltin('regex.is_valid', { fn: valid });
