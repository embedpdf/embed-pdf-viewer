/// <reference lib="es2021.weakref" />

/**
 * One object per key, for as long as anyone holds it: whoever asks again meanwhile gets the same
 * one, so readers can compare it with `Object.is`. Once nobody has it, it is freed, and its key
 * with it, so keys can come and go without end. Keys are compared with `Map` semantics.
 */
export function sharedByKey<Key, Value extends object>(
  create: (key: Key) => Value,
): (key: Key) => Value {
  const shared = new Map<Key, WeakRef<Value>>();
  const freed = new FinalizationRegistry<Key>((key) => {
    // The key may have a new object by now.
    if (!shared.get(key)?.deref()) shared.delete(key);
  });
  return (key) => {
    const existing = shared.get(key)?.deref();
    if (existing) return existing;
    const value = create(key);
    shared.set(key, new WeakRef(value));
    freed.register(value, key);
    return value;
  };
}
