import { escapeHtml, loadProfileForApi, nested } from "../../utils.js";
import { html, joinHtml, raw, setHtml } from "../../utils/html.js";
import { heroIcon } from "../../icons.js";
import { getCurrentLanguage, t, tFormat } from "../../i18n.js";
import { routeUniversityDetail } from "../../routes.js";
import { shouldConsumeCardTooltipClick } from "../../tooltip.js";
import { rememberUniversitySeed } from "../university/seed-preview.js";
import { hashCardMarkup } from "./catalog-list-view.js";
import {
  getCachedUniversityDetailSync,
  fetchUniversityDetailCached,
  rememberRecentUniversity,
} from "../shared/cache.js";
import { textOrUnknown, trCity, trCountry, trUniversityName } from "../shared/data-labels.js";

/**
 * Maps each university ID in the results panel to its zero-based display index.
 * @param {Array<{ id?: string | number }>} items
 * @returns {Map<string, number>}
 */
export function buildMapResultsOrder(items) {
  const list = Array.isArray(items) ? items : [];
  return new Map(list.map((item, index) => [String(item?.id || "").trim(), index]));
}

/**
 * Names a cluster after the highest-ranked university in the current sort order plus "+N".
 * Returns null when none of the markers carries a short map label.
 * @param {Array<{ options?: { uniId?: string, mapLabel?: string, mapRank?: number } }>} markers
 * @param {Map<string, number>} orderMap
 * @returns {{ text: string, count: string } | null}
 */
export function resolveMapClusterLabel(markers, orderMap) {
  const list = Array.isArray(markers) ? markers : [];
  const orderOf = (marker) => orderMap.get(marker?.options?.uniId) ?? Number.MAX_SAFE_INTEGER;
  const top = list
    .filter((marker) => marker?.options?.mapLabel)
    .toSorted((a, b) => (orderOf(a) - orderOf(b)) || ((a.options.mapRank ?? 0) - (b.options.mapRank ?? 0)))[0];
  return top ? { text: top.options.mapLabel, count: `+${list.length - 1}` } : null;
}

/**
 * Applies optional client-side saved/reviewed filters and removes items already present.
 * @param {Array<Record<string, any>>} rawItems
 * @param {{
 *   existingItems?: Array<{ id?: string | number }>,
 *   onlySaved?: boolean,
 *   onlyReviewed?: boolean,
 *   savedUniversityIds?: Set<string>,
 * }} [options]
 * @returns {Array<Record<string, any>>}
 */
export function filterUniqueMapItems(rawItems, options = {}) {
  const {
    existingItems = [],
    onlySaved = false,
    onlyReviewed = false,
    savedUniversityIds = new Set(),
  } = options;
  const source = Array.isArray(rawItems) ? rawItems : [];
  const clientFiltered = Boolean(onlySaved || onlyReviewed);
  const filtered = clientFiltered
    ? source.filter((item) => (
      (!onlySaved || savedUniversityIds.has(String(item?.id || "").trim()))
      && (!onlyReviewed || item?.admissions_catalog?.availability === "reviewed")
    ))
    : source;
  const existingIds = new Set((Array.isArray(existingItems) ? existingItems : []).map((item) => String(item?.id || "")));
  return filtered.filter((item) => {
    const id = String(item?.id || "");
    if (!id || existingIds.has(id)) return false;
    existingIds.add(id);
    return true;
  });
}

/**
 * Picks which university card should stay highlighted in the map results rail.
 * @param {Array<{ id?: string | number }>} items
 * @param {string} activeMapUniId
 * @param {string} focusUniId
 * @returns {string}
 */
export function resolvePreferredActiveMapId(items, activeMapUniId, focusUniId) {
  const list = Array.isArray(items) ? items : [];
  if (activeMapUniId && list.some((u) => String(u?.id || "") === activeMapUniId)) {
    return activeMapUniId;
  }
  const focus = String(focusUniId || "");
  if (focus && list.some((u) => String(u?.id || "") === focus)) {
    return focus;
  }
  return "";
}

/**
 * Renders the inner markup of the map results rail footer (count + load-more/complete status).
 * @param {{ shown: number, total: number, hasMore: boolean, loadingMore: boolean, loadFailed: boolean }} footerState
 * @returns {import("../../utils/html.js").SafeHtml}
 */
export function renderMapResultsFooterInnerHtml(footerState) {
  const shown = Math.max(0, Number(footerState?.shown) || 0);
  const total = Math.max(shown, Number(footerState?.total) || 0);
  const summary = tFormat(
    "universities.map_panel.showing",
    { count: String(shown), total: String(total) },
    `Showing ${shown} of ${total}`
  );
  const buttonLabel = footerState?.loadFailed
    ? t("error.retry", "Retry")
    : t("universities.map_panel.load_more", "Load more");
  const loadingText = t("universities.map_panel.loading_more", "Loading more universities");
  return html`
    <span class="u-map-results-count" role="status" aria-live="polite">${summary}</span>
    ${footerState?.hasMore ? html`
      <button type="button" class="ui-btn u-map-results-more" data-action="load-more-map-results"${raw(footerState.loadingMore ? " disabled" : "")}>
        ${footerState.loadingMore
          ? html`<span class="ui-spinner ui-spinner--xs" aria-hidden="true"></span>${loadingText}`
          : buttonLabel}
      </button>
    ` : html`<span class="u-map-results-complete">${t("universities.map_panel.all_loaded", "All matching universities are loaded")}</span>`}
  `;
}

/**
 * Renders the full map results footer wrapper.
 * @param {{ shown: number, total: number, hasMore: boolean, loadingMore: boolean, loadFailed: boolean }} footerState
 */
export function renderMapResultsFooterHtml(footerState) {
  return html`
    <div class="u-map-results-footer" data-map-results-footer>
      ${renderMapResultsFooterInnerHtml(footerState)}
    </div>
  `;
}

/**
 * Renders the empty state for the map results rail.
 * An empty saved view says that nothing is saved yet rather than that nothing was found.
 * @param {{ isSavedView: boolean, savedCount: number }} options
 */
export function renderMapResultsEmptyHtml({ isSavedView, savedCount }) {
  const message = isSavedView && savedCount === 0
    ? t("universities.state.empty_saved_none", "You have not saved any universities yet. Save one from its card and it will appear here.")
    : t("universities.state.empty", "No universities found.");
  return html`<div class="u-map-results-empty">${message}</div>`;
}

/**
 * Renders the error alert + retry footer when the initial map results request fails.
 * @param {{ shown: number, total: number, hasMore: boolean, loadingMore: boolean, loadFailed: boolean }} footerState
 */
export function renderMapResultsLoadFailedHtml(footerState) {
  return html`
    <div class="u-map-results-list">
      <div class="u-map-results-empty" role="alert">${t("universities.map_panel.load_failed", "Could not load map results.")}</div>
      ${renderMapResultsFooterHtml(footerState)}
    </div>
  `;
}

/**
 * Renders the lightweight loading/failed popup shown before full university details arrive.
 * @param {Record<string, any>} item
 * @param {{ stateName?: "loading" | "failed", linkAttrs?: string }} [options]
 */
export function renderMapPointPopupHtml(item, { stateName = "loading", linkAttrs = "" } = {}) {
  const id = String(item?.id || "").trim();
  const name = textOrUnknown(trUniversityName(item), "placeholder.field.university_name", "University name");
  const country = trCountry(nested(item, ["location", "country"], ""));
  const city = trCity(nested(item, ["location", "city"], ""));
  const locationText = [city, country].filter(Boolean).join(", ");
  const isFailed = stateName === "failed";
  const statusText = isFailed
    ? t("universities.map_popup.failed", "Could not load the university card.")
    : t("universities.map_popup.loading", "Loading university card");
  return html`
    <div class="map-card-wrapper map-point-popup" data-uni-id="${id}">
      <div class="map-point-popup__head">
        <span class="map-point-popup__copy">
          <strong>${name}</strong>
          ${locationText ? html`<span>${locationText}</span>` : null}
        </span>
      </div>
      <span class="map-point-popup__status" role="status">
        ${isFailed ? null : html`<span class="ui-spinner ui-spinner--xs" aria-hidden="true"></span>`}
        ${statusText}
      </span>
      <a class="uni-details" href="${routeUniversityDetail(id)}"${raw(linkAttrs)}>${t("universities.card.view_details", "View details")}${raw(heroIcon("arrow-right", "ui-icon ui-icon--14"))}</a>
    </div>
  `;
}

/**
 * Wraps the shared university card markup inside the map popup container.
 * @param {Record<string, any>} item
 * @param {{ userBudget: number, renderCard: Function }} options
 */
export function renderFullMapPopupHtml(item, { userBudget, renderCard }) {
  return html`<div class="map-card-wrapper">${raw(renderCard(item, userBudget, 0, { costTooltipScope: "map-popup" }))}</div>`;
}

function renderMapMarkerSvg() {
  return heroIcon("academic-cap", "map-university-marker__icon", { "stroke-width": 2 });
}

/**
 * Renders the icon HTML for a single university marker pin.
 * @param {string} mapLabel
 */
export function renderMapMarkerIconHtml(mapLabel) {
  return html`<span class="map-university-marker" aria-hidden="true">${raw(renderMapMarkerSvg())}${mapLabel ? html`<span class="map-university-marker__label">${mapLabel}</span>` : null}</span>`;
}

/**
 * Renders the icon HTML for a marker cluster pill or fallback numeric badge.
 * @param {{ text: string, count: string } | null} label
 * @param {number} childCount
 */
export function renderMapClusterIconHtml(label, childCount) {
  const icon = renderMapMarkerSvg();
  if (label) {
    const ariaText = tFormat(
      "universities.map_cluster.place_aria",
      { place: label.text, count: childCount },
      "{place}, {count} universities",
    );
    return html`<span class="map-cluster-pill" aria-hidden="true">${raw(icon)}<span class="map-cluster-pill__place">${label.text}</span><span class="ui-counter ui-counter--accent">${label.count}</span></span><span class="sr-only">${ariaText}</span>`;
  }
  const ariaText = tFormat(
    "universities.map_cluster.count_aria",
    { count: childCount },
    "{count} universities",
  );
  return html`<span class="map-cluster-count" aria-hidden="true">${raw(icon)}${childCount}</span><span class="sr-only">${ariaText}</span>`;
}

/**
 * Renders the OpenStreetMap copyright attribution link for the tile layer.
 */
export function renderMapAttributionHtml() {
  return html`&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">${t("universities.map_controls.osm_contributors", "OpenStreetMap contributors")}</a>`;
}

/**
 * Renders or appends cards inside the map results panel using auto-escaping templates.
 * @param {{
 *   container: Element | null | undefined,
 *   items: Array<Record<string, any>>,
 *   allItems: Array<Record<string, any>>,
 *   append?: boolean,
 *   activeMapUniId: string,
 *   focusUniId: string,
 *   footerState: { shown: number, total: number, hasMore: boolean, loadingMore: boolean, loadFailed: boolean },
 *   userBudget: number,
 *   renderCard: Function,
 *   isSavedView: boolean,
 *   savedCount: number,
 * }} options
 * @returns {{ activeMapUniId: string }}
 */
export function renderMapResultsPanelView(options) {
  const {
    container,
    items,
    allItems,
    append = false,
    activeMapUniId,
    focusUniId,
    footerState,
    userBudget,
    renderCard,
    isSavedView,
    savedCount,
  } = options;
  if (!container) return { activeMapUniId };

  const nextItems = Array.isArray(items) ? items : [];
  if (!append && !nextItems.length) {
    const emptyMarkup = renderMapResultsEmptyHtml({ isSavedView, savedCount });
    const emptySig = hashCardMarkup(emptyMarkup.toString());
    if (container.dataset?.mapResultsSig === emptySig) {
      return { activeMapUniId, changed: false };
    }
    setHtml(container, emptyMarkup);
    if (container.dataset) container.dataset.mapResultsSig = emptySig;
    return { activeMapUniId, changed: true };
  }

  const preferredId = resolvePreferredActiveMapId(allItems, activeMapUniId, focusUniId);
  const startOffset = allItems.length - nextItems.length;
  const cardsMarkup = joinHtml(nextItems.map((u, idx) => {
    const uniId = String(u?.id || "");
    return raw(renderCard(u, userBudget, startOffset + idx, {
      hideMedia: true,
      mapVariant: true,
      isActive: uniId !== "" && uniId === preferredId,
    }));
  }));

  if (!append) {
    const panelHtml = html`<div class="u-map-results-list">${cardsMarkup}${renderMapResultsFooterHtml(footerState)}</div>`;
    const sig = hashCardMarkup(panelHtml.toString());
    if (container.dataset?.mapResultsSig === sig && container.querySelector?.(".u-map-results-list")) {
      return { activeMapUniId: preferredId, changed: false };
    }
    setHtml(container, panelHtml);
    if (container.dataset) container.dataset.mapResultsSig = sig;
    return { activeMapUniId: preferredId, changed: true };
  }

  const list = container.querySelector(".u-map-results-list");
  const footer = list?.querySelector("[data-map-results-footer]");
  if (!list || !footer) {
    return renderMapResultsPanelView({ ...options, items: allItems, append: false });
  }

  if (container.dataset) delete container.dataset.mapResultsSig;
  const template = document.createElement("template");
  setHtml(template, cardsMarkup);
  footer.before(template.content);
  setHtml(footer, renderMapResultsFooterInnerHtml(footerState));
  return { activeMapUniId: preferredId, changed: true };
}

/**
 * Updates only the map results footer element in place.
 * @param {Element | null | undefined} container
 * @param {{ shown: number, total: number, hasMore: boolean, loadingMore: boolean, loadFailed: boolean }} footerState
 * @returns {boolean}
 */
export function refreshMapResultsFooterView(container, footerState) {
  const footer = container?.querySelector("[data-map-results-footer]");
  if (!footer) return false;
  setHtml(footer, renderMapResultsFooterInnerHtml(footerState));
  return true;
}

/**
 * Toggles the `.is-active` class on the matching card in the map results rail.
 * @param {Element | null | undefined} container
 * @param {string} activeId
 */
export function updateMapResultsSelectionDom(container, activeId) {
  if (!container) return;
  container.querySelectorAll(".u-map-results-list .uni-card[data-uni-id]").forEach((card) => {
    const isActive = card.getAttribute("data-uni-id") === activeId;
    card.classList.toggle("is-active", isActive);
  });
}

/**
 * Replaces Leaflet's default text `×` popup close button with the shared Heroicon `x-mark`
 * and a localized accessible label.
 * @param {any} popup
 */
export function enhanceMapPopupCloseButton(popup) {
  const closeBtn = popup?._closeButton || popup?.getElement?.()?.querySelector?.(".leaflet-popup-close-button");
  if (!(closeBtn instanceof Element)) return;
  const closeLabel = t("common.close", "Close");
  closeBtn.setAttribute("aria-label", closeLabel);
  closeBtn.setAttribute("title", closeLabel);
  if (closeBtn.dataset?.iconEnhanced === "1") return;
  if (closeBtn.dataset) closeBtn.dataset.iconEnhanced = "1";
  closeBtn.innerHTML = heroIcon("x-mark", "ui-icon ui-icon--16");
}

/**
 * Attaches a single delegated click handler to the map results rail for cards and the Load More button.
 * Clicking an unselected card selects and focuses it on the map; clicking an already-selected card
 * opens the university detail page.
 * @param {Element | null | undefined} container
 * @param {AbortSignal} signal
 * @param {{
 *   onLoadMore: () => void,
 *   isCompareSelectionMode: () => boolean,
 *   toggleCompareUniversity: (id: string) => void,
 *   getActiveMapUniId?: () => string,
 *   openUniversityDetail: (id: string, options?: { triggerEl?: Element | null }) => void,
 *   focusUniversity: (id: string) => void,
 * }} handlers
 */
export function bindMapResultsPanelClicks(container, signal, handlers) {
  if (!container) return;
  container.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    if (target.closest('[data-action="load-more-map-results"]')) {
      handlers.onLoadMore();
      return;
    }
    const card = target.closest(".u-map-results-list .uni-card[data-uni-id]");
    if (!card || target.closest(".uni-status-overflow, .ui-tooltip-bubble")) return;
    if (target.closest(".ui-tooltip-trigger, .ui-tooltip-wrap") && shouldConsumeCardTooltipClick(event)) return;

    const uniId = String(card.getAttribute("data-uni-id") || "").trim();
    if (!uniId) return;
    const detailsLink = target.closest("a.uni-details");
    if (detailsLink) {
      event.preventDefault();
      if (handlers.isCompareSelectionMode()) {
        handlers.toggleCompareUniversity(uniId);
        return;
      }
      rememberRecentUniversity(uniId);
      if (event.metaKey || event.ctrlKey) {
        window.open(routeUniversityDetail(uniId), "_blank", "noopener,noreferrer");
        return;
      }
      handlers.openUniversityDetail(uniId, { triggerEl: detailsLink });
      return;
    }
    if (handlers.isCompareSelectionMode()) {
      handlers.toggleCompareUniversity(uniId);
      return;
    }
    const activeId = String(handlers.getActiveMapUniId?.() || "").trim();
    const isAlreadySelected = activeId !== "" ? activeId === uniId : card.classList.contains("is-active");
    if (isAlreadySelected) {
      rememberRecentUniversity(uniId);
      if (event.metaKey || event.ctrlKey) {
        window.open(routeUniversityDetail(uniId), "_blank", "noopener,noreferrer");
        return;
      }
      handlers.openUniversityDetail(uniId, { triggerEl: card });
      return;
    }
    handlers.focusUniversity(uniId);
  }, { signal });
}

/**
 * Captures a seed university payload when clicking an open map popup link before router navigation.
 * @param {Element | null | undefined} mapContainer
 * @param {AbortSignal} signal
 * @param {(uniId: string) => Record<string, any> | null} findSeedUniversity
 */
export function bindMapPopupSeedClicks(mapContainer, signal, findSeedUniversity) {
  if (!mapContainer || typeof mapContainer.addEventListener !== "function") return;
  mapContainer.addEventListener("click", (event) => {
    const target = typeof Element !== "undefined" && event.target instanceof Element ? event.target : null;
    const link = target?.closest(".map-card-wrapper a[href]");
    if (!link) return;
    const uniId = String(link.closest("[data-uni-id]")?.getAttribute("data-uni-id") || "").trim();
    if (uniId) rememberUniversitySeed(findSeedUniversity(uniId), link.getAttribute("href") || "");
  }, { capture: true, signal });
}

/**
 * Builds Leaflet popup sizing and auto-pan options adapted for compact vs desktop viewports.
 * @param {any} L
 * @param {boolean} isCompactViewport
 */
export function buildMapPopupOptions(L, isCompactViewport) {
  return {
    minWidth: isCompactViewport ? 220 : 320,
    maxWidth: isCompactViewport ? 280 : 380,
    className: "custom-map-popup",
    autoPan: true,
    keepInView: true,
    autoPanPaddingTopLeft: L.point(20, 20),
    autoPanPaddingBottomRight: L.point(20, 20),
  };
}

/**
 * Hydrates a marker popup with full card details, reusing loaded rail data or cached detail requests.
 * @param {any} marker
 * @param {Record<string, any>} point
 * @param {{
 *   isDisposed: () => boolean,
 *   isCurrentMarker: (uniId: string, marker: any) => boolean,
 *   findLoadedCard: (uniId: string) => Record<string, any> | null,
 *   popupLoads: Map<string, Promise<any>>,
 *   renderCard: Function,
 *   universityLinkAttrs: () => string,
 *   ensurePopupFitsInMap: (marker: any) => void,
 *   syncCardActionState: () => void,
 *   onHydrated?: (uniId: string) => void,
 * }} deps
 */
export async function hydrateMapMarkerPopup(marker, point, deps) {
  const uniId = String(point?.id || "").trim();
  if (!uniId || !marker || deps.isDisposed()) return;

  const renderFull = (item) => renderFullMapPopupHtml(item, {
    userBudget: Number.parseFloat(loadProfileForApi().budget),
    renderCard: deps.renderCard,
  }).toString();
  const renderPoint = (stateName) => renderMapPointPopupHtml(point, {
    stateName,
    linkAttrs: deps.universityLinkAttrs(),
  }).toString();

  const loadedCard = deps.findLoadedCard(uniId) || getCachedUniversityDetailSync(uniId);
  if (loadedCard) {
    const mergedCard = point?.catalog_costs && !loadedCard.catalog_costs
      ? { ...loadedCard, catalog_costs: point.catalog_costs }
      : loadedCard;
    marker.setPopupContent(renderFull(mergedCard));
    marker.getPopup()?.update();
    deps.ensurePopupFitsInMap(marker);
    deps.syncCardActionState();
    deps.onHydrated?.(uniId);
    return;
  }

  marker.setPopupContent(renderPoint("loading"));
  marker.getPopup()?.update();
  const cacheKey = `${getCurrentLanguage() || "eng"}:${uniId}`;
  if (!deps.popupLoads.has(cacheKey)) {
    const request = fetchUniversityDetailCached(uniId).catch((error) => {
      deps.popupLoads.delete(cacheKey);
      throw error;
    });
    deps.popupLoads.set(cacheKey, request);
  }

  try {
    const detail = await deps.popupLoads.get(cacheKey);
    if (deps.isDisposed() || !deps.isCurrentMarker(uniId, marker)) return;
    marker.setPopupContent(renderFull({ ...detail, catalog_costs: point.catalog_costs || detail.catalog_costs }));
    const popup = marker.getPopup?.();
    popup?.update?.();
    if (!popup || typeof popup.isOpen !== "function" || popup.isOpen()) {
      deps.ensurePopupFitsInMap(marker);
    }
    deps.syncCardActionState();
  } catch (error) {
    if (deps.isDisposed() || !deps.isCurrentMarker(uniId, marker)) return;
    marker.setPopupContent(renderPoint("failed"));
    marker.getPopup()?.update();
    console.warn("Map university card failed to load", error);
  } finally {
    if (!deps.isDisposed()) deps.onHydrated?.(uniId);
  }
}

/**
 * Creates a single Leaflet marker with tooltip, popup, and click/popupopen handlers.
 * @param {any} L
 * @param {Record<string, any>} item
 * @param {number} index
 * @param {{
 *   popupOptions: Record<string, any>,
 *   findLoadedCard: (uniId: string) => Record<string, any> | null,
 *   renderCard: Function,
 *   universityLinkAttrs: () => string,
 *   getActiveMapUniId: () => string,
 *   onPopupOpen: (marker: any, point: Record<string, any>) => void,
 *   onFlyToMarker: (uniId: string, latLng: any) => void,
 * }} deps
 */
export function buildUniversityMarker(L, item, index, deps) {
  const latitude = Number(item?.coordinates?.lat);
  const longitude = Number(item?.coordinates?.lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;

  const uniId = String(item.id || "");
  const mapLabel = String(item.map_label || "").trim();
  const fullName = trUniversityName(item);
  const marker = L.marker([latitude, longitude], {
    icon: L.divIcon({
      className: "custom-div-icon",
      html: renderMapMarkerIconHtml(mapLabel).toString(),
      iconSize: null,
      popupAnchor: [0, -24],
    }),
    uniId,
    mapLabel,
    mapRank: index,
    coverAvailable: item?.cover_available !== false,
  });
  const isMarkerPopupOpen = () => {
    try {
      return Boolean(marker.isPopupOpen?.() || marker.getPopup?.()?.isOpen?.());
    } catch {
      return false;
    }
  };
  marker.bindTooltip(escapeHtml(fullName), {
    direction: "top",
    offset: [0, -24],
    opacity: 1,
    className: "map-university-tooltip",
  });
  marker.on("tooltipopen", () => {
    if (isMarkerPopupOpen()) marker.closeTooltip?.();
  });
  marker.on("add", () => {
    const iconEl = typeof marker.getElement === "function" ? marker.getElement() : null;
    if (!iconEl) return;
    const markerAriaLabel = mapLabel && fullName && !fullName.toLowerCase().includes(mapLabel.toLowerCase())
      ? `${mapLabel} — ${fullName}`
      : (fullName || mapLabel);
    if (markerAriaLabel) iconEl.setAttribute("aria-label", markerAriaLabel);
    if (iconEl.dataset?.mapTooltipBound === "1") return;
    if (iconEl.dataset) iconEl.dataset.mapTooltipBound = "1";
    iconEl.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && marker.isTooltipOpen?.()) {
        event.stopPropagation();
        marker.closeTooltip?.();
      }
    });
  });
  const loadedCard = deps.findLoadedCard(uniId) || getCachedUniversityDetailSync(uniId);
  const initialPopup = loadedCard
    ? renderFullMapPopupHtml(
      item?.catalog_costs && !loadedCard.catalog_costs
        ? { ...loadedCard, catalog_costs: item.catalog_costs }
        : loadedCard,
      {
        userBudget: Number.parseFloat(loadProfileForApi().budget),
        renderCard: deps.renderCard,
      },
    ).toString()
    : renderMapPointPopupHtml(item, { stateName: "loading", linkAttrs: deps.universityLinkAttrs() }).toString();
  marker.bindPopup(initialPopup, deps.popupOptions);
  marker.on("popupopen", () => {
    marker.closeTooltip?.();
    deps.onPopupOpen(marker, item);
  });
  marker.on("click", function onMarkerClick() {
    if (uniId === deps.getActiveMapUniId()) {
      let popupOpen = false;
      try { popupOpen = Boolean(this.getPopup()?.isOpen()); } catch { popupOpen = false; }
      if (!popupOpen) this.openPopup();
      return;
    }
    this.setZIndexOffset(1000);
    deps.onFlyToMarker(uniId, this.getLatLng());
  });
  return { uniId, marker };
}
