// Lazy route page modules: one dynamic import per route, shared by route init, prefetch, and disposal.

const routeModuleLoaders = {
  universities: () => import("./pages/universities.js"),
  compare: () => import("./pages/compare.js"),
  university: () => import("./pages/university.js"),
  guide: () => import("./pages/guide.js"),
  privacy: () => import("./pages/legal.js"),
  terms: () => import("./pages/legal.js"),
  profile: () => import("./pages/profile.js"),
};
const ROUTE_DISPOSERS = {
  universities: "disposeUniversitiesPage",
  compare: "disposeComparePage",
  university: "disposeUniversityPage",
  guide: "disposeGuidePage",
  privacy: "disposeLegalPage",
  terms: "disposeLegalPage",
  profile: "disposeProfilePage",
};
const routeModulePromises = new Map();

/**
 * @param {string} routeName
 * @returns {Promise<Record<string, unknown> | null>}
 */
export function loadRouteModule(routeName) {
  const key = String(routeName || "").trim().toLowerCase();
  const loader = routeModuleLoaders[key];
  if (!loader) return Promise.resolve(null);
  if (!routeModulePromises.has(key)) {
    routeModulePromises.set(key, loader());
  }
  return routeModulePromises.get(key);
}

/**
 * The route module promise when that route was already requested, without starting a new import.
 * @param {string} routeName
 * @returns {Promise<Record<string, unknown>> | undefined}
 */
export function getRequestedRouteModule(routeName) {
  return routeModulePromises.get(routeName);
}

/**
 * Collects page-level disposers for the routes being left before SPA DOM replacement.
 * @param {{ currentPage: string, currentPathPage: string, leavingUniversitiesPage: boolean }} params
 * @returns {Promise<Array<() => void>>}
 */
export async function collectRouteDisposers({ currentPage, currentPathPage, leavingUniversitiesPage }) {
  const routeKeys = new Set();
  if (leavingUniversitiesPage) routeKeys.add("universities");

  for (const candidate of [currentPage, currentPathPage]) {
    if (!candidate || candidate === "universities") continue;
    if (Object.hasOwn(ROUTE_DISPOSERS, candidate)) routeKeys.add(candidate);
  }
  if (document.getElementById("profileModal")?.classList.contains("is-open")) {
    routeKeys.add("profile");
  }

  const disposers = [];
  const seenFns = new Set();
  for (const key of routeKeys) {
    const modulePromise = routeModulePromises.get(key);
    if (!modulePromise) continue;
    // Sequential lookup over at most 2 active route modules keeps disposal order deterministic.
    // oxlint-disable-next-line no-await-in-loop
    const module = await modulePromise;
    const disposeFn = module[ROUTE_DISPOSERS[key]];
    if (!seenFns.has(disposeFn)) {
      seenFns.add(disposeFn);
      disposers.push(() => disposeFn());
    }
  }
  return disposers;
}
