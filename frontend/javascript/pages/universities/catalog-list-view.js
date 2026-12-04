/* frontend/javascript/pages/universities/catalog-list-view.js */

import { $ } from "../../utils.js";
import { html, joinHtml, raw, setHtml } from "../../utils/html.js";
import { t } from "../../i18n.js";
import { formatMoney, getPreferredCurrency } from "../../currency.js";
import {
    buildEmptyStateModel,
    describeActiveFilters,
    renderEmptyStateCard,
} from "./empty-state.js";

const SKELETON_SHOW_DELAY_MS = 120;
const SKELETON_FADE_MS = 160;

/**
 * Compute a compact, deterministic signature for rendered card markup so unchanged cards
 * can be kept in place without wiping DOM nodes or replaying entrance animations.
 * @param {string} markup
 * @returns {string}
 */
export function hashCardMarkup(markup) {
    const text = String(markup || "");
    let h1 = 0x811c9dc5;
    let h2 = 5381;
    for (let i = 0; i < text.length; i += 1) {
        const code = text.charCodeAt(i);
        h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
        h2 = ((h2 * 33) ^ code) >>> 0;
    }
    return `${h1.toString(36)}-${h2.toString(36)}-${text.length.toString(36)}`;
}

/**
 * Parse a single rendered card string into its root element and stamp its render signature.
 * @param {string} markup
 * @param {string} sig
 * @returns {Element | null}
 */
function parseCardElement(markup, sig) {
    const template = document.createElement("template");
    setHtml(template, raw(markup));
    const node = template.content?.firstElementChild || null;
    if (node && node.dataset) node.dataset.cardSig = sig;
    return node;
}

/**
 * Reconcile `#universitiesList` children against the next rendered cards.
 * Leaves identical DOM nodes untouched, patches changed cards in place when order is unchanged,
 * and reuses identical nodes atomically via `replaceChildren()` when order or membership changes.
 * @param {Element | null | undefined} listEl
 * @param {Array<{ id: string, markup: string }>} renderedCards
 * @returns {{ changed: boolean, structureChanged: boolean, replacedCount: number }}
 */
export function reconcileCatalogCards(listEl, renderedCards) {
    if (!listEl) return { changed: false, structureChanged: false, replacedCount: 0 };
    const cards = Array.isArray(renderedCards) ? renderedCards : [];
    const sigs = cards.map((card) => hashCardMarkup(card.markup));

    const canReconcileDom = typeof document !== "undefined"
        && typeof document.createElement === "function"
        && typeof listEl.replaceChildren === "function"
        && Array.isArray(listEl.children ? Array.from(listEl.children) : null);

    if (!canReconcileDom) {
        setHtml(listEl, joinHtml(cards.map((card) => raw(card.markup))));
        return { changed: true, structureChanged: true, replacedCount: cards.length };
    }

    const existing = Array.from(listEl.children);
    const sameOrder = existing.length === cards.length && existing.every((node, idx) => (
        String(node.getAttribute?.("data-uni-id") || "").trim() === cards[idx].id
        && Boolean(node.dataset?.cardSig)
    ));

    if (sameOrder) {
        let replacedCount = 0;
        for (let idx = 0; idx < cards.length; idx += 1) {
            const current = existing[idx];
            const refreshingLang = Boolean(current.classList?.contains?.("is-language-refreshing"));
            if (current.dataset.cardSig === sigs[idx] && !refreshingLang) continue;
            const nextNode = parseCardElement(cards[idx].markup, sigs[idx]);
            if (nextNode && typeof current.replaceWith === "function") {
                current.replaceWith(nextNode);
                replacedCount += 1;
            } else {
                setHtml(listEl, joinHtml(cards.map((card) => raw(card.markup))));
                return { changed: true, structureChanged: true, replacedCount: cards.length };
            }
        }
        return { changed: replacedCount > 0, structureChanged: false, replacedCount };
    }

    /** @type {Map<string, Element>} */
    const reusableById = new Map();
    for (const node of existing) {
        const id = String(node.getAttribute?.("data-uni-id") || "").trim();
        const sig = node.dataset?.cardSig || "";
        const refreshingLang = Boolean(node.classList?.contains?.("is-language-refreshing"));
        if (id && sig && !refreshingLang && !reusableById.has(id)) {
            reusableById.set(id, node);
        }
    }

    /** @type {Element[]} */
    const nextNodes = [];
    let replacedCount = 0;
    for (let idx = 0; idx < cards.length; idx += 1) {
        const { id, markup } = cards[idx];
        const sig = sigs[idx];
        const reusable = id ? reusableById.get(id) : null;
        if (reusable && reusable.dataset?.cardSig === sig) {
            reusableById.delete(id);
            nextNodes.push(reusable);
            continue;
        }
        const nextNode = parseCardElement(markup, sig);
        if (!nextNode) {
            setHtml(listEl, joinHtml(cards.map((card) => raw(card.markup))));
            return { changed: true, structureChanged: true, replacedCount: cards.length };
        }
        nextNodes.push(nextNode);
        replacedCount += 1;
    }

    listEl.replaceChildren(...nextNodes);
    return { changed: true, structureChanged: true, replacedCount };
}

/**
 * Collect all DOM nodes used by the universities catalog page, creating `#compareTray` if absent.
 * @returns {Record<string, any>}
 */
export function collectUniversitiesElements() {
    const el = {
        qInput: $("qInput"), searchClearBtn: $("searchClearBtn"), countrySelect: $("countrySelect"), stateDiv: $("stateDiv"),
        stateSelect: $("stateSelect"), cityDiv: $("cityDiv"), citySelect: $("citySelect"),
        minInput: $("minCostInput"), maxInput: $("maxCostInput"),
        budgetSliderContainer: document.querySelector(".dual-slider-container"),
        minSlider: $("minCostSlider"), maxSlider: $("maxCostSlider"), track: $("sliderTrack"),
        minCostLabel: $("minCostLabel"), maxCostLabel: $("maxCostLabel"),
        sortSelect: $("sortSelect"), sliderContainer: $("aiSliderContainer"),
        unifitPreferences: $("unifitPreferences"), unifitPrefsPanel: $("unifitPreferencesPanel"), unifitPrefsCount: $("unifitPrefsCount"),
        reviewedOnlyToggle: $("reviewedOnlyToggle"),
        focusSlider: $("focusSlider"), focusLabel: $("focusLabel"),
        atmosphereSlider: $("atmosphereSlider"), atmosphereLabel: $("atmosphereLabel"),
        financeSlider: $("financeSlider"), financeLabel: $("financeLabel"),
        locationSlider: $("locationSlider"), locationLabel: $("locationLabel"),
        resetBtn: $("resetFiltersBtn"),
        content: document.querySelector(".u-content"),
        workspaceLayout: $("universitiesWorkspaceLayout"),
        catalogPane: $("universitiesCatalogPane"),
        sidebar: $("uSidebar") || document.querySelector(".u-sidebar"),
        filterCard: document.querySelector(".u-filter-card"),
        list: $("universitiesList"), mapStage: $("mapStage"), mapResults: $("mapResultsPanel"), mapContainer: $("mapContainer"), total: $("totalCount"),
        skeleton: $("universitiesSkeleton"), state: $("listState"), pagination: $("pagination"),
        btnList: $("viewListBtn"), btnMap: $("viewMapBtn"), viewToggles: $("viewToggles"),
        compareModeBtn: $("compareModeBtn"), compareModeLabel: $("compareModeLabel"),
        mobileFilterCount: $("mobileFilterCount"),
        mobileFilterToggle: $("mobileFilterToggle"),
        mobileFilterClose: $("closeMobileFilters"),
        mobileApplyFilters: $("mobileApplyFilters"),
        mobileResetFilters: $("mobileResetFilters"),
        savedFilterButtons: Array.from(document.querySelectorAll("[data-saved-filter]")),
        recentlyViewedBar: $("recentlyViewedBar"),
        mobileRecentSlot: $("mobileRecentSlot"),
        unifitContextBar: $("unifitContextBar"),
        unifitBannerTitle: $("unifitBannerTitle"),
        unifitTooltipProfile: $("unifitTooltipProfile"),
        unifitBannerEdit: $("unifitBannerEdit"),
        unifitGuideLink: $("unifitGuideLink"),
        compareTray: $("compareTray"),
    };
    if (!el.compareTray) {
        const tray = document.createElement("div");
        tray.id = "compareTray";
        tray.className = "compare-tray";
        tray.setAttribute("aria-live", "polite");
        tray.hidden = true;
        const main = document.querySelector("main");
        if (main?.parentNode) main.parentNode.insertBefore(tray, main.nextSibling);
        else document.body.appendChild(tray);
        el.compareTray = tray;
    }
    return el;
}

/**
 * Visible text of the selected option of a filter dropdown, or the raw value when it is not listed.
 * @param {"country"|"region"|"city"|"study_level"} field
 * @param {string} value
 * @returns {string}
 */
export function selectedFilterOptionLabel(field, value) {
    const selectId = { country: "countrySelect", region: "stateSelect", city: "citySelect", study_level: "studyLevelSelect" }[field];
    const option = Array.from($(selectId)?.options || []).find((item) => item.value === value);
    return String(option?.textContent || value || "").trim();
}

/**
 * Compute how many card skeletons fit 3 rows of the catalog grid, capped by the page limit.
 * @param {{
 *   renderedColumns?: number,
 *   containerWidth?: number,
 *   viewportWidth?: number,
 *   limit: number,
 *   cardMinWidth?: number,
 *   gridGap?: number,
 *   rows?: number,
 * }} input
 * @returns {number}
 */
export function computeSkeletonCardCount({
    renderedColumns = 0,
    containerWidth = 0,
    viewportWidth = 1024,
    limit,
    cardMinWidth = 280,
    gridGap = 20,
    rows = 3,
}) {
    const width = Number(containerWidth) || 0;
    const vw = Number(viewportWidth) || 0;
    const cols = renderedColumns || (width > 0
        ? Math.max(1, Math.floor((width + gridGap) / (cardMinWidth + gridGap)))
        : Math.max(1, Math.floor((vw + gridGap) / (cardMinWidth + gridGap))));
    return Math.min(limit, Math.max(cols, cols * rows));
}

/**
 * Compute the number of map rail loading skeleton cards for a viewport width.
 * @param {number} viewportWidth
 * @returns {number}
 */
export function computeMapSkeletonCardCount(viewportWidth) {
    return Math.max(3, Math.min(5, Math.floor((Number(viewportWidth) || 1024) / 280)));
}

/**
 * Render the inline language-refresh text overlay skeleton placed inside each visible card body.
 */
export function renderLanguageCardSkeletonHtml() {
    return html`
        <div class="u-language-text-skeleton" aria-hidden="true">
            <span class="skeleton-line u-skeleton-title"></span>
            <span class="skeleton-line u-skeleton-title u-skeleton-title--short"></span>
            <span class="skeleton-line u-skeleton-location"></span>
            <span class="skeleton-line u-language-text-skeleton__metric"></span>
            <span class="skeleton-line u-language-text-skeleton__footer"></span>
        </div>
    `;
}

/**
 * Render the grid of full list-mode skeleton cards.
 * @param {number} count
 */
export function renderListSkeletonHtml(count) {
    const safeCount = Math.max(0, Math.floor(Number(count) || 0));
    return joinHtml(Array.from({ length: safeCount }, () => html`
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
    `));
}

/**
 * Render the map results rail loading skeleton.
 * @param {number} cardCount
 * @param {string} ariaLabel
 */
export function renderMapLoadingSkeletonHtml(cardCount, ariaLabel) {
    const safeCount = Math.max(0, Math.floor(Number(cardCount) || 0));
    const cards = joinHtml(Array.from({ length: safeCount }, () => html`
        <article class="uni-card uni-card--no-media u-skeleton-card is-skeleton" aria-hidden="true">
            <div class="uni-body">
                <div class="uni-head">
                    <span class="uni-head-copy">
                        <span class="skeleton-line u-map-skeleton-title"></span>
                        <span class="skeleton-line u-map-skeleton-subtitle"></span>
                    </span>
                </div>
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
    `));
    return html`
        <div class="u-map-results-loading is-skeleton" role="status" aria-live="polite" aria-label="${ariaLabel}">
            <div class="u-map-results-list u-map-results-list--loading">${cards}</div>
        </div>
    `;
}

/**
 * Render catalog warning and empty-state blocks.
 * @param {{
 *   warningText?: string,
 *   warningTitle?: string,
 *   emptyText?: string,
 *   emptyTitle?: string,
 *   emptyHtml?: string,
 * }} options
 */
export function renderCatalogStateHtml({
    warningText = "",
    warningTitle = "",
    emptyText = "",
    emptyTitle = "",
    emptyHtml = "",
} = {}) {
    const blocks = [];
    const warning = String(warningText || "").trim();
    const empty = String(emptyText || "").trim();
    const trustedEmpty = String(emptyHtml || "").trim();

    if (warning) {
        blocks.push(html`<div class="u-state-card u-state-card--warning" role="status"><div class="u-state-card__title">${warningTitle}</div><div class="u-state-card__text">${warning}</div></div>`);
    }
    if (trustedEmpty) {
        blocks.push(raw(trustedEmpty));
    } else if (empty) {
        blocks.push(html`<div class="u-state-card u-state-card--empty" role="status"><div class="u-state-card__title">${emptyTitle}</div><div class="u-state-card__text">${empty}</div></div>`);
    }

    return blocks.length ? joinHtml(blocks) : null;
}

/**
 * Apply client-side saved/reviewed filtering and pagination when those toggles are active.
 * @param {Array<Record<string, any>>} rawItems
 * @param {{
 *   total: number,
 *   onlySaved: boolean,
 *   onlyReviewed: boolean,
 *   savedIds: Iterable<unknown>,
 *   viewMode: string,
 *   page: number,
 *   limit: number,
 * }} options
 * @returns {{ items: Array<Record<string, any>>, total: number, lastRenderedItems: Array<Record<string, any>> }}
 */
export function filterAndPaginateCatalogItems(rawItems, {
    total,
    onlySaved,
    onlyReviewed,
    savedIds,
    viewMode,
    page,
    limit,
}) {
    const safeRaw = Array.isArray(rawItems) ? rawItems : [];
    const clientFiltered = Boolean(onlySaved || onlyReviewed);
    if (!clientFiltered) {
        return {
            items: safeRaw,
            total: total || 0,
            lastRenderedItems: safeRaw,
        };
    }
    const savedSet = new Set(Array.from(savedIds || []).map((id) => String(id || "").trim()).filter(Boolean));
    const filteredItems = safeRaw.filter((item) => (
        (!onlySaved || savedSet.has(String(item?.id || "").trim()))
        && (!onlyReviewed || item?.admissions_catalog?.availability === "reviewed")
    ));
    const items = viewMode === "map"
        ? filteredItems
        : filteredItems.slice((page - 1) * limit, page * limit);
    return {
        items,
        total: filteredItems.length,
        lastRenderedItems: filteredItems,
    };
}

/**
 * Derive the ML unavailability warning banner copy for UniFit sort mode.
 * @param {unknown} warnings
 * @param {string} sortMode
 * @param {string} message
 * @returns {string}
 */
export function resolveMlWarningText(warnings, sortMode, message) {
    if (sortMode !== "uni_ai" || !Array.isArray(warnings)) return "";
    const unavailable = warnings.some((w) => String(w || "").toLowerCase().includes("machine learning unavailable"));
    return unavailable ? message : "";
}

/**
 * Manage catalog list/map loading skeletons, language-refresh card skeletons, and list state cards.
 * @param {{
 *   el: Record<string, any>,
 *   state: Record<string, any>,
 *   hydratedFromSnapshot: boolean,
 *   getCurrentCurrency: () => string,
 *   getCurrentLimits: () => { min: number, max: number },
 * }} options
 */
export function createCatalogListView({
    el,
    state,
    hydratedFromSnapshot,
    getCurrentCurrency,
    getCurrentLimits,
}) {
    let skeletonShowTimer = 0;
    let skeletonFadeTimer = 0;
    let isSkeletonCurrentlyVisible = false;
    let hasInitialListPaint = Boolean(hydratedFromSnapshot);

    const clearTimers = () => {
        if (skeletonShowTimer) {
            clearTimeout(skeletonShowTimer);
            skeletonShowTimer = 0;
        }
        if (skeletonFadeTimer) {
            clearTimeout(skeletonFadeTimer);
            skeletonFadeTimer = 0;
        }
    };

    const getSkeletonCount = () => {
        const renderedColumns = el.list
            ? getComputedStyle(el.list).gridTemplateColumns.split(" ").filter(Boolean).length
            : 0;
        const containerWidth = Math.max(
            Number(el.list?.clientWidth || 0),
            Number(el.skeleton?.parentElement?.clientWidth || 0),
            Number(el.content?.clientWidth || 0)
        );
        return computeSkeletonCardCount({
            renderedColumns,
            containerWidth,
            viewportWidth: window.innerWidth,
            limit: state.limit,
        });
    };

    const clearLanguageCardSkeletons = () => {
        if (!el.list) return;
        el.list.querySelectorAll(".uni-card.is-language-refreshing").forEach((card) => {
            card.classList.remove("is-language-refreshing");
            card.removeAttribute("aria-busy");
            card.querySelector(".u-language-text-skeleton")?.remove();
        });
    };

    const showLanguageCardSkeletons = () => {
        if (!el.list || state.viewMode !== "list") return;
        const markup = renderLanguageCardSkeletonHtml().toString();
        el.list.querySelectorAll(".uni-card:not(.is-skeleton)").forEach((card) => {
            const body = card.querySelector(".uni-body");
            if (!body || body.querySelector(".u-language-text-skeleton")) return;
            card.classList.add("is-language-refreshing");
            card.setAttribute("aria-busy", "true");
            body.insertAdjacentHTML("beforeend", markup);
        });
    };

    /** Empty-result card that names the filters hiding results and offers a way out. */
    const buildCatalogEmptyState = () => {
        const summary = describeActiveFilters(state, getCurrentLimits(), {
            currency: getCurrentCurrency() || getPreferredCurrency(),
            formatMoney,
            optionLabel: selectedFilterOptionLabel,
        });
        return renderEmptyStateCard(buildEmptyStateModel({ onlySaved: state.only_saved, summary }), { keepSaved: state.only_saved });
    };

    const renderState = (options = {}) => {
        if (!el.state) return;
        const content = renderCatalogStateHtml({
            warningText: options.warningText,
            warningTitle: t("universities.state.warning_title", "Interests unavailable"),
            emptyText: options.emptyText,
            emptyTitle: t("universities.state.empty_title", "No results for current filters"),
            emptyHtml: options.emptyHtml,
        });
        if (!content) {
            el.state.replaceChildren();
            return;
        }
        setHtml(el.state, content);
    };

    const renderMapLoadingSkeleton = () => {
        if (!el.mapResults) return;
        if (el.mapResults.dataset) delete el.mapResults.dataset.mapResultsSig;
        const cardCount = computeMapSkeletonCardCount(window.innerWidth);
        setHtml(el.mapResults, renderMapLoadingSkeletonHtml(cardCount, t("universities.loading", "Loading universities")));
    };

    const showSkeletonDom = () => {
        if (!el.skeleton) return;
        const skeletonCount = getSkeletonCount();
        if (!el.skeleton.innerHTML.trim() || el.skeleton.dataset.count !== String(skeletonCount)) {
            el.skeleton.dataset.count = String(skeletonCount);
            setHtml(el.skeleton, renderListSkeletonHtml(skeletonCount));
        }
        el.skeleton.classList.remove("is-fading-out");
        el.skeleton.style.display = "grid";
        el.skeleton.setAttribute("aria-hidden", "false");
        isSkeletonCurrentlyVisible = true;
        if (el.list) el.list.style.visibility = "hidden";
        if (el.pagination) el.pagination.style.visibility = "hidden";
    };

    const hideSkeletonDom = () => {
        if (!el.skeleton) return;
        if (isSkeletonCurrentlyVisible) {
            el.skeleton.classList.add("is-fading-out");
            el.skeleton.setAttribute("aria-hidden", "true");
            skeletonFadeTimer = window.setTimeout(() => {
                skeletonFadeTimer = 0;
                if (el.skeleton) {
                    el.skeleton.style.display = "none";
                    el.skeleton.classList.remove("is-fading-out");
                }
                isSkeletonCurrentlyVisible = false;
            }, SKELETON_FADE_MS);
            return;
        }
        el.skeleton.style.display = "none";
        el.skeleton.setAttribute("aria-hidden", "true");
        el.skeleton.classList.remove("is-fading-out");
        isSkeletonCurrentlyVisible = false;
    };

    const setLoading = (isLoading, options = {}) => {
        const mapMode = state.viewMode === "map";
        const preserveResults = options.preserveResults === true;
        if (skeletonFadeTimer) {
            clearTimeout(skeletonFadeTimer);
            skeletonFadeTimer = 0;
        }
        if (el.content) el.content.setAttribute("aria-busy", isLoading ? "true" : "false");
        if (el.mapStage) el.mapStage.classList.toggle("is-loading", Boolean(isLoading) && mapMode && !preserveResults);
        if (el.mapResults) {
            el.mapResults.setAttribute("aria-busy", isLoading && mapMode ? "true" : "false");
            if (isLoading && mapMode && !preserveResults) renderMapLoadingSkeleton();
        }

        if (mapMode) {
            if (skeletonShowTimer) {
                clearTimeout(skeletonShowTimer);
                skeletonShowTimer = 0;
            }
            if (el.skeleton) {
                el.skeleton.style.display = "none";
                el.skeleton.setAttribute("aria-hidden", "true");
                el.skeleton.classList.remove("is-fading-out");
            }
            isSkeletonCurrentlyVisible = false;
            if (el.list) el.list.style.display = "none";
            return;
        }

        if (isLoading) {
            if (preserveResults) {
                el.list?.classList.remove("is-fetching");
                return;
            }
            el.list?.classList.add("is-fetching");
            const hasExistingCards = Boolean(hasInitialListPaint && el.list && el.list.children.length > 0);
            if (!hasExistingCards) {
                if (skeletonShowTimer) {
                    clearTimeout(skeletonShowTimer);
                    skeletonShowTimer = 0;
                }
                showSkeletonDom();
            } else if (!isSkeletonCurrentlyVisible && !skeletonShowTimer) {
                skeletonShowTimer = window.setTimeout(() => {
                    skeletonShowTimer = 0;
                    showSkeletonDom();
                }, SKELETON_SHOW_DELAY_MS);
            }
            return;
        }

        if (skeletonShowTimer) {
            clearTimeout(skeletonShowTimer);
            skeletonShowTimer = 0;
        }
        if (el.list) {
            el.list.classList.remove("is-fetching");
            el.list.style.display = "grid";
            el.list.style.visibility = "visible";
        }
        if (el.pagination) el.pagination.style.visibility = "visible";
        hideSkeletonDom();
    };

    return {
        hasInitialPaint: () => hasInitialListPaint,
        markInitialPaint: () => { hasInitialListPaint = true; },
        clearLanguageCardSkeletons,
        showLanguageCardSkeletons,
        buildCatalogEmptyState,
        renderState,
        setLoading,
        dispose: clearTimers,
    };
}
