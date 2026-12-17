// Forge's own rule for KVS keys (the error message Forge returns quotes this pattern).
export const FORGE_KEY_PATTERN = /^(?!\s+$)[a-zA-Z0-9:._\s\-#]+$/;

function assertForgeKey(key) {
  if (!FORGE_KEY_PATTERN.test(key) || key.length > 500) {
    throw new Error(`Field 'key' must match pattern ${FORGE_KEY_PATTERN}: ${JSON.stringify(key)}`);
  }
}

/** In-memory stand-in for the Forge KVS adapter in src/backend/store.js. */
export function createFakeStore() {
  const map = new Map();
  return {
    map,
    async get(key) {
      assertForgeKey(key);
      return map.has(key) ? structuredClone(map.get(key)) : undefined;
    },
    async set(key, value) {
      assertForgeKey(key);
      map.set(key, structuredClone(value));
    },
    async delete(key) {
      map.delete(key);
    },
    async listByPrefix(prefix) {
      return [...map.entries()]
        .filter(([k]) => k.startsWith(prefix))
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([key, value]) => ({ key, value: structuredClone(value) }));
    },
  };
}
