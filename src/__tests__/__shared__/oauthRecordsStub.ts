/**
 * An in-memory stand-in for the sign-in records namespace: one object, a take
 * that reads and deletes in one call, and a put that keeps what it is given.
 */
export function oauthRecordsStub() {
  const entries = new Map<string, string>();
  const object = {
    put: jest.fn(async (key: string, value: string, _ttlSeconds: number) => {
      entries.set(key, value);
    }),
    take: jest.fn(async (key: string) => {
      const value = entries.get(key) ?? null;
      entries.delete(key);
      return value;
    }),
  };
  return {
    entries,
    object,
    idFromName: (name: string) => name,
    get: () => object,
  };
}
