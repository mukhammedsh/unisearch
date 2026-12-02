// @ts-check
/* app-router-dom.js - Active-main DOM replacement, stylesheet sync, base href, and focus routing */

import { resolveAppBasePath, resolveAppBaseUrl } from "../routes.js";
import { safeParseUrl } from "../utils/runtime.js";
import { PARKED_VIEW_CLASS } from "./catalog-keep-alive.js";

/**
 * Returns the currently active `<main>` element, ignoring any parked Keep-Alive catalog `<main>`.
 * @returns {HTMLElement | null}
 */
export function getActiveMain() {
  const node = document.querySelector(`main:not(.${PARKED_VIEW_CLASS})`);
  return node instanceof HTMLElement ? node : null;
}

/**
 * Synchronizes `<base href="...">` for nested university routes (`/universities/<id>`).
 * @param {string} [pathname]
 */
export function syncDocumentBase(pathname = window.location.pathname) {
  if (!/^https?:$/i.test(String(window.location?.protocol || ""))) return;
  const baseEl = document.querySelector("base");
  if (!baseEl) return;
  const nextHref = resolveAppBasePath(pathname);
  if (baseEl.getAttribute("href") !== nextHref) {
    baseEl.setAttribute("href", nextHref);
  }
}

/**
 * @param {Element} link
 * @param {string | URL} baseUrl
 * @returns {string}
 */
function stylesheetKeyFrom(link, baseUrl) {
  const href = String(link.getAttribute("href") || "").trim();
  if (!href) return "";
  return safeParseUrl(href, baseUrl)?.href || href;
}

/**
 * Updates `<title>`, `<base>`, and missing route stylesheets from a fetched route document.
 * @param {Document} nextDoc
 * @param {string | URL} routeUrl
 */
export async function syncDocumentHeadFromRoute(nextDoc, routeUrl) {
  const resolvedRouteUrl = routeUrl instanceof URL
    ? routeUrl
    : new URL(String(routeUrl || window.location.href), window.location.href);
  const assetBaseUrl = resolveAppBaseUrl(resolvedRouteUrl);
  syncDocumentBase(resolvedRouteUrl.pathname);

  const nextTitle = nextDoc.querySelector("title");
  if (nextTitle) {
    const currentTitle = document.querySelector("title");
    const importedTitle = document.importNode(nextTitle, true);
    if (currentTitle) currentTitle.replaceWith(importedTitle);
    else document.head.appendChild(importedTitle);
  }

  const existingStyles = new Set(
    Array.from(document.querySelectorAll('link[rel~="stylesheet"][href]'))
      .map((link) => stylesheetKeyFrom(link, assetBaseUrl))
      .filter(Boolean),
  );

  /** @type {Promise<void>[]} */
  const stylePromises = [];
  nextDoc.querySelectorAll('link[rel~="stylesheet"][href]').forEach((link) => {
    const key = stylesheetKeyFrom(link, assetBaseUrl);
    if (!key || existingStyles.has(key)) return;
    const clone = document.importNode(link, true);
    clone.setAttribute("href", key);

    /** @type {Promise<void>} */
    const waitPromise = new Promise((resolve) => {
      let resolved = false;
      const done = () => {
        if (!resolved) {
          resolved = true;
          resolve();
        }
      };
      clone.addEventListener("load", done, { once: true });
      clone.addEventListener("error", done, { once: true });
      window.setTimeout(done, 1500);
    });
    stylePromises.push(waitPromise);

    document.head.appendChild(clone);
    existingStyles.add(key);
  });

  if (stylePromises.length > 0) {
    await Promise.all(stylePromises);
  }
}

/**
 * Replaces the active `<main>` and `<footer>` with the imported nodes from `nextDoc`,
 * preserving any parked Keep-Alive catalog `<main>` in `document.body`.
 * @param {Document} nextDoc
 */
export function replaceRouteDom(nextDoc) {
  const nextMain = nextDoc.querySelector("main");
  if (!nextMain) throw new Error("Route document has no main element");

  const currentMain = getActiveMain();
  const importedMain = document.importNode(nextMain, true);
  if (currentMain) {
    currentMain.replaceWith(importedMain);
  } else {
    const parkedMain = document.querySelector(`main.${PARKED_VIEW_CLASS}`);
    if (parkedMain) parkedMain.before(importedMain);
    else document.body.prepend(importedMain);
  }

  const nextFooter = nextDoc.querySelector("footer.site-footer");
  const currentFooter = document.querySelector("footer.site-footer");
  if (nextFooter) {
    const importedFooter = document.importNode(nextFooter, true);
    if (currentFooter) currentFooter.replaceWith(importedFooter);
    else importedMain.after(importedFooter);
  } else if (currentFooter) {
    currentFooter.remove();
  }

  const nextPage = String(nextDoc.body?.dataset?.page || "").trim().toLowerCase();
  if (nextPage) document.body.dataset.page = nextPage;
}

/**
 * Moves keyboard focus to the destination hash target or primary heading inside the active `<main>`.
 * @param {string} [hash]
 */
export function focusRouteDestination(hash = "") {
  const activeMain = getActiveMain();
  if (hash && hash.length > 1) {
    try {
      const hashTarget = activeMain?.querySelector(hash) || document.querySelector(hash);
      if (hashTarget instanceof HTMLElement) {
        hashTarget.scrollIntoView({ block: "start" });
        if (!hashTarget.hasAttribute("tabindex") && !hashTarget.matches("a[href], button, input, select, textarea, summary")) {
          hashTarget.setAttribute("tabindex", "-1");
        }
        hashTarget.focus({ preventScroll: true });
        return;
      }
    } catch {
      // Ignore invalid hash selectors and fall back to the main destination heading.
    }
  }
  const target =
    activeMain?.querySelector("h1:not([hidden])") ||
    activeMain ||
    document.querySelector("main h1:not([hidden]), #mainContent h1:not([hidden])") ||
    document.querySelector("main, #mainContent");
  if (target instanceof HTMLElement) {
    if (!target.hasAttribute("tabindex") && !target.matches("a[href], button, input, select, textarea, summary")) {
      target.setAttribute("tabindex", "-1");
    }
    target.focus({ preventScroll: true });
  }
}

/**
 * @param {{ listEl?: HTMLElement | null, skeletonEl?: HTMLElement | null, limit?: number }} [options]
 * @returns {number}
 */
function getUniversitiesSkeletonCount({ listEl = null, skeletonEl = null, limit = 24 } = {}) {
  const renderedColumns = listEl
    ? getComputedStyle(listEl).gridTemplateColumns.split(" ").filter(Boolean).length
    : 0;
  const width = Math.max(
    Number(listEl?.clientWidth || 0),
    Number(skeletonEl?.parentElement?.clientWidth || 0),
    Number(window.innerWidth || 0),
  );
  const cardMinWidth = 280;
  const gridGap = 20;
  const columns = renderedColumns || Math.max(1, Math.floor((width + gridGap) / (cardMinWidth + gridGap)));
  const rows = 3;
  return Math.min(limit, Math.max(columns, columns * rows));
}

/**
 * Shows immediate skeleton placeholders for the active route before its page module finishes loading.
 * @param {{ isUniversitiesPage?: boolean, isUniversityPage?: boolean, isComparePage?: boolean }} ctx
 * @param {{ skipLoadingSkeleton?: boolean }} [options]
 */
export function primeRouteLoadingUi(ctx, { skipLoadingSkeleton = false } = {}) {
  if (ctx.isUniversitiesPage) {
    const skeletonEl = document.getElementById("universitiesSkeleton");
    const listEl = document.getElementById("universitiesList");
    const paginationEl = document.getElementById("pagination");
    if (listEl?.dataset?.hydratedFromSnapshot === "1") return;
    if (skeletonEl && !skeletonEl.innerHTML.trim()) {
      const skeletonCount = getUniversitiesSkeletonCount({ listEl, skeletonEl });
      skeletonEl.dataset.count = String(skeletonCount);
      skeletonEl.innerHTML = Array.from({ length: skeletonCount }, () => `
        <article class="uni-card u-skeleton-card is-skeleton" aria-hidden="true">
          <div class="uni-media">
          </div>
          <div class="uni-body">
            <div class="skeleton-line u-skeleton-title"></div>
            <div class="skeleton-line u-skeleton-title u-skeleton-title--short"></div>
            <div class="skeleton-line u-skeleton-location"></div>
            <div class="u-skeleton-metric">
              <span class="skeleton-line u-skeleton-metric-icon"></span>
              <span class="skeleton-line u-skeleton-metric-label"></span>
              <span class="skeleton-line u-skeleton-metric-value"></span>
            </div>
            <div class="uni-footer u-skeleton-footer">
              <div class="u-skeleton-price">
                <div class="skeleton-line u-skeleton-price-value"></div>
                <div class="skeleton-line u-skeleton-price-period"></div>
              </div>
              <div class="skeleton-line u-skeleton-details"></div>
            </div>
          </div>
        </article>
      `).join("");
    }
    if (skeletonEl) {
      skeletonEl.style.display = "grid";
      skeletonEl.setAttribute("aria-hidden", "false");
    }
    if (listEl) listEl.style.visibility = "hidden";
    if (paginationEl) paginationEl.style.visibility = "hidden";
    return;
  }

  if (ctx.isUniversityPage) {
    if (skipLoadingSkeleton || document.getElementById("detailCard")?.classList.contains("is-mounted")) return;
    const detailLoading = document.getElementById("detailLoading");
    if (detailLoading) {
      detailLoading.classList.add("is-visible");
      detailLoading.setAttribute("aria-hidden", "false");
    }
    return;
  }

  if (ctx.isComparePage) {
    const comparePane = document.getElementById("compareResultsPane");
    if (comparePane && !comparePane.innerHTML.trim()) {
      comparePane.innerHTML = `
        <div class="compare-results-loading" role="status">
          <div class="skeleton-line compare-results-loading__title"></div>
          <div class="skeleton-line compare-results-loading__summary"></div>
          <div class="skeleton-line compare-results-loading__body"></div>
        </div>
      `;
    }
  }
}
