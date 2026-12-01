// @ts-check
/**
 * @typedef {"local" | "session"} StorageKind
 */

/**
 * @param {StorageKind} [kind]
 * @returns {Storage | null}
 */
function storageApi(kind = "local") {
  const key = kind === "session" ? "sessionStorage" : "localStorage";
  if (typeof window !== "undefined" && window[key]) return window[key];
  if (typeof globalThis !== "undefined" && globalThis[key]) return globalThis[key];
  return null;
}

/**
 * @param {StorageKind} store
 * @param {string} key
 * @param {string} [fallback]
 * @returns {string}
 */
function read(store, key, fallback = "") {
  try {
    const api = storageApi(store);
    if (!api) return fallback;
    const value = api.getItem(key);
    return value === null ? fallback : value;
  } catch {
    return fallback;
  }
}

/**
 * @param {StorageKind} store
 * @param {string} key
 * @param {string} value
 * @returns {boolean}
 */
function write(store, key, value) {
  try {
    const api = storageApi(store);
    if (!api) return false;
    api.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {StorageKind} store
 * @param {string} key
 * @returns {boolean}
 */
function drop(store, key) {
  try {
    storageApi(store)?.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

/**
 * @template T
 * @param {StorageKind} store
 * @param {string} key
 * @param {T} fallback
 * @returns {unknown | T}
 */
function readJson(store, key, fallback) {
  const raw = read(store, key, "");
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/**
 * @param {StorageKind} store
 * @param {string} key
 * @param {unknown} value
 * @returns {boolean}
 */
function writeJson(store, key, value) {
  try {
    return write(store, key, JSON.stringify(value));
  } catch {
    return false;
  }
}

/**
 * @param {StorageKind} [store]
 */
function createSafeStorage(store = "local") {
  return {
    /**
     * @param {string} key
     * @param {string} [fallback]
     * @returns {string}
     */
    get: (key, fallback = "") => read(store, key, fallback),
    /**
     * @param {string} key
     * @param {unknown} value
     * @returns {boolean}
     */
    set: (key, value) => write(store, key, String(value)),
    /**
     * @param {string} key
     * @returns {boolean}
     */
    remove: (key) => drop(store, key),
    /**
     * @template T
     * @param {string} key
     * @param {T} [fallback]
     * @returns {unknown}
     */
    getJson: (key, fallback = /** @type {T} */ (null)) => readJson(store, key, fallback),
    /**
     * @param {string} key
     * @param {unknown} value
     * @returns {boolean}
     */
    setJson: (key, value) => writeJson(store, key, value),
  };
}

export const safeLocalStorage = createSafeStorage("local");
export const safeSessionStorage = createSafeStorage("session");
export { createSafeStorage };
