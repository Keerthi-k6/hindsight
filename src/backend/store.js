import { kvs, WhereConditions } from '@forge/kvs';

const PAGE_SIZE = 100;

/**
 * Adapter that exposes the tiny store interface the engine needs on top of
 * Forge KVS. The engine never imports @forge/kvs directly, so tests can swap
 * in an in-memory fake.
 */
export const forgeStore = {
  async get(key) {
    return kvs.get(key);
  },
  async set(key, value) {
    await kvs.set(key, value);
  },
  async delete(key) {
    await kvs.delete(key);
  },
  /** All {key, value} pairs whose key begins with `prefix` (follows cursors). */
  async listByPrefix(prefix) {
    const out = [];
    let cursor;
    do {
      let query = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(PAGE_SIZE);
      if (cursor) query = query.cursor(cursor);
      const page = await query.getMany();
      out.push(...page.results);
      cursor = page.nextCursor;
    } while (cursor);
    return out;
  },
};
