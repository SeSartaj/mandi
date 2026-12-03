/**
 * In-memory stand-in for `@react-native-async-storage/async-storage` so the
 * pure storage helpers can be exercised outside a React Native runtime.
 */
const store = new Map();

export default {
  async getItem(key) {
    return store.has(key) ? store.get(key) : null;
  },
  async setItem(key, value) {
    store.set(key, value);
  },
  async removeItem(key) {
    store.delete(key);
  },
  async clear() {
    store.clear();
  },
};
