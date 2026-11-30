import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FRONTEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../frontend");

/**
 * Resolves a `Localization/<lang>/<ns>.json` URL to a local file response in unit tests.
 * @param {string | URL} url
 * @returns {Promise<{ ok: boolean, status?: number, text: () => Promise<string>, json: () => Promise<unknown> }> | null}
 */
export async function tryFetchLocalizationJson(url) {
  const cleanPath = String(url || "").split("?")[0].replace(/^\/+/, "");
  const match = cleanPath.match(/(?:^|\/)(Localization\/(?:eng|rus|kaz)\/[a-z0-9_-]+\.json)$/i);
  if (!match) return null;
  try {
    const text = await readFile(path.join(FRONTEND_DIR, match[1]), "utf8");
    return {
      ok: true,
      status: 200,
      text: async () => text,
      json: async () => JSON.parse(text),
    };
  } catch {
    return {
      ok: false,
      status: 404,
      text: async () => "",
      json: async () => ({}),
    };
  }
}

/**
 * Installs a `global.fetch` handler for JSON localization namespaces (delegating other URLs to `fallbackFetch`)
 * and preloads the requested namespaces and languages into `i18n.js`.
 * @param {typeof import("../../../frontend/javascript/i18n.js")} i18n
 * @param {{
 *   languages?: string[],
 *   namespaces?: readonly string[],
 *   fallbackFetch?: typeof fetch,
 *   installFetch?: boolean,
 * }} [options]
 */
export async function initTestI18n(i18n, options = {}) {
  const {
    languages = ["eng", "rus", "kaz"],
    namespaces = i18n.I18N_NAMESPACES,
    fallbackFetch = null,
    installFetch = true,
  } = options;

  if (installFetch) {
    global.fetch = async (url, init) => {
      const locResponse = await tryFetchLocalizationJson(url);
      if (locResponse) return locResponse;
      if (typeof fallbackFetch === "function") return fallbackFetch(url, init);
      return { ok: false, status: 404, text: async () => "", json: async () => ({}) };
    };
  }

  await i18n.initI18n({ namespaces: [...namespaces] });
  await Promise.all(
    languages.map((lang) => i18n.ensureNamespaces([...namespaces], lang, { trackActive: true }))
  );
}
