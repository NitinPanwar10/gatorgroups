import { isValidObjectId } from 'mongoose';
import { z, type ZodTypeAny } from 'zod';
import { badRequest, notFound } from '../lib/errors.js';

// Friendlier default messages, since these are shown next to form fields.
z.config({
  customError: (iss) => {
    const n = (v: unknown) => Number(v);
    if (iss.code === 'invalid_type' && iss.input === undefined) return 'Required';
    if (iss.code === 'too_small' && iss.origin === 'string') {
      return n(iss.minimum) <= 1 ? 'Required' : `Must be at least ${iss.minimum} characters`;
    }
    if (iss.code === 'too_big' && iss.origin === 'string') return `Must be at most ${iss.maximum} characters`;
    if (iss.code === 'too_small' && iss.origin === 'number') return `Must be at least ${iss.minimum}`;
    if (iss.code === 'too_big' && iss.origin === 'number') return `Must be at most ${iss.maximum}`;
    if (iss.code === 'invalid_format' && iss.format === 'email') return 'Enter a valid email address';
    if (iss.code === 'invalid_format' && iss.format === 'url') return 'Enter a full link starting with https://';
    return undefined;
  },
});

/** Parse and validate untrusted input. Throws a 400 with field errors on failure. */
export function parse<S extends ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw badRequest('Invalid input', z.flattenError(result.error).fieldErrors);
  }
  return result.data;
}

/** A malformed id can never match a document, so treat it as "not found". */
export function objectId(id: string | undefined, what = 'Resource'): string {
  if (!id || !isValidObjectId(id)) throw notFound(`${what} not found`);
  return id;
}
