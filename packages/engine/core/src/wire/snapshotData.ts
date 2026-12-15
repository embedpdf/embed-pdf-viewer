import { EngineError } from '../errors/EngineError';
import { EngineErrorCode } from '../errors/EngineErrorCode';

/**
 * Capture the data an operation will read later, including reactive arrays and records.
 * Resource resolvers own binary copies. Keep their buffers and views together so the
 * transfer list still refers to the bytes in the request.
 */
export function snapshotData<T>(value: T, operation: string, root = ''): T {
  const copies = new WeakMap<object, object>();
  const path: string[] = [];

  function copy(input: unknown): unknown {
    if (typeof input === 'function' || typeof input === 'symbol') {
      const field = root + path.join('');
      const valueType = typeof input;
      throw new EngineError(
        EngineErrorCode.InvalidArg,
        `${operation} cannot use a ${valueType} at ${field || 'the root'}. Pass plain data.`,
        { details: { operation, path: field, valueType } },
      );
    }
    if (input === null || typeof input !== 'object') return input;
    const previous = copies.get(input);
    if (previous) return previous;
    if (input instanceof Date) {
      const date = new Date(input.getTime());
      copies.set(input, date);
      return date;
    }
    const array = Array.isArray(input);
    const prototype = Object.getPrototypeOf(input);
    if (!array && prototype !== Object.prototype && prototype !== null) return input;

    const result = array ? new Array(input.length) : prototype === null ? Object.create(null) : {};
    copies.set(input, result);
    for (const key of Object.keys(input)) {
      path.push(array ? `[${key}]` : path.length || root ? `.${key}` : key);
      const item = copy(Reflect.get(input, key));
      path.pop();
      if (key === '__proto__') {
        Object.defineProperty(result, key, {
          value: item,
          enumerable: true,
          writable: true,
          configurable: true,
        });
      } else {
        result[key] = item;
      }
    }
    return result;
  }

  return copy(value) as T;
}
