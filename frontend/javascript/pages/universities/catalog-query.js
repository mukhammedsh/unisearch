// @ts-check
/* frontend/javascript/pages/universities/catalog-query.js */

import { saveFilters } from "../../utils.js";

const noop = () => {};

/**
 * @typedef {Record<string, any>} CatalogState
 * @typedef {{
 *   immediate?: boolean,
 *   force?: boolean,
 *   fetchOptions?: Record<string, any>,
 * }} CommitFilterChangeOptions
 * @typedef {{
 *   fetch?: boolean,
 *   fetchOptions?: Record<string, any>,
 * }} SetPageOptions
 * @typedef {{
 *   state: CatalogState,
 *   save?: (state: CatalogState) => void,
 *   debounceMs?: number,
 *   isActive?: () => boolean,
 *   isMobileEditing?: () => boolean,
 *   onClearFocus?: () => void,
 *   onClearScroll?: () => void,
 *   onBeforeFetch?: () => void,
 *   onFetch?: (options?: Record<string, any>) => any,
 * }} CreateCatalogQueryOptions
 */

/**
 * Coordinate catalog query state transitions: filter/sort commits, pagination,
 * persistence, debounced or immediate refetches, and timer cleanup on disposal.
 * @param {CreateCatalogQueryOptions} options
 */
export function createCatalogQuery({
    state,
    save = saveFilters,
    debounceMs = 250,
    isActive = () => true,
    isMobileEditing = () => false,
    onClearFocus = noop,
    onClearScroll = noop,
    onBeforeFetch = noop,
    onFetch = noop,
}) {
    let disposed = false;
    /** @type {ReturnType<typeof setTimeout> | null} */
    let debounceTimer = null;

    const cancelPending = () => {
        if (debounceTimer !== null) {
            clearTimeout(debounceTimer);
            debounceTimer = null;
        }
    };

    const persist = () => save(state);

    /**
     * @param {boolean} withBeforeFetch
     * @param {Record<string, any> | undefined} fetchOptions
     */
    const finishReset = (withBeforeFetch, fetchOptions) => {
        state.page = 1;
        onClearScroll();
        if (withBeforeFetch) onBeforeFetch();
        persist();
        return isActive() ? onFetch(fetchOptions) : undefined;
    };

    /**
     * @param {unknown} page
     * @param {SetPageOptions} [options]
     */
    const setPage = (page, { fetch = true, fetchOptions } = {}) => {
        if (disposed) return undefined;
        const n = Number(page);
        state.page = Number.isFinite(n) ? Math.max(1, Math.floor(n)) : 1;
        cancelPending();
        onClearScroll();
        return fetch && isActive() ? onFetch(fetchOptions) : undefined;
    };

    /**
     * @param {((state: CatalogState) => void) | Record<string, unknown> | null} [mutatorOrPatch]
     * @param {CommitFilterChangeOptions} [options]
     */
    const commitFilterChange = (mutatorOrPatch = null, { immediate = false, force = false, fetchOptions } = {}) => {
        if (disposed) return undefined;
        if (typeof mutatorOrPatch === "function") mutatorOrPatch(state);
        else if (mutatorOrPatch && typeof mutatorOrPatch === "object") Object.assign(state, mutatorOrPatch);
        if (!force && isMobileEditing()) return undefined;
        onClearFocus();
        cancelPending();
        if (immediate) return finishReset(true, fetchOptions);
        persist();
        debounceTimer = setTimeout(() => {
            debounceTimer = null;
            if (!disposed && isActive()) void finishReset(true, fetchOptions);
        }, debounceMs);
        return undefined;
    };

    /** @param {Record<string, any>} [fetchOptions] */
    const resetAndFetch = (fetchOptions) => {
        if (disposed) return undefined;
        cancelPending();
        return finishReset(false, fetchOptions);
    };

    const dispose = () => {
        disposed = true;
        cancelPending();
    };

    return {
        state,
        persist,
        setPage,
        commitFilterChange,
        resetAndFetch,
        dispose,
    };
}
