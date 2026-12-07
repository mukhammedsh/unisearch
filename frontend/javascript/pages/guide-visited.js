import { safeLocalStorage } from "../utils/safe-storage.js";

const GUIDE_VISITED_KEY = "unisearch_guide_visited_v1";

/**
 * Remembers which Guide sections were read and marks the links that lead to them.
 * @param {HTMLElement} page
 * @returns {{ sync: () => void, mark: (...ids: string[]) => void }}
 */
export function createVisitedGuides(page) {
  const stored = safeLocalStorage.getJson(GUIDE_VISITED_KEY, []);
  const visited = new Set(Array.isArray(stored) ? stored.filter((item) => typeof item === "string" && item) : []);

  const sync = () => {
    page.querySelectorAll('a[href*="#guide-"]').forEach((link) => {
      if (!(link instanceof HTMLAnchorElement)) return;
      const hash = String(link.dataset.guideHash || link.hash || "").replace(/^.*#/, "");
      if (hash && visited.has(hash)) {
        link.dataset.visited = "true";
      } else {
        delete link.dataset.visited;
      }
    });
  };

  const mark = (...ids) => {
    const added = ids.filter((id) => id && !visited.has(id));
    added.forEach((id) => visited.add(id));
    if (added.length) safeLocalStorage.setJson(GUIDE_VISITED_KEY, [...visited]);
    sync();
  };

  return { sync, mark };
}
