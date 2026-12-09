// @ts-check
// Shared lifecycle for read-only Route reading surfaces (university Overview and Reviewed comparison):
// request cancellation, stale-response guarding, optional Default shared route fallback, broadcast adoption,
// and profile-change refreshes around `readAdmissionContext`.
import { APP_EVENTS, createRouteScope } from "../../utils/app-events.js";
import { readAdmissionContext } from "./admissions-context-reader.js";

/**
 * @typedef {import("./admissions-context-reader.js").AdmissionContext} AdmissionContext
 * @typedef {{ id?: string, [key: string]: unknown }} AdmissionRoute
 * @typedef {{
 *   reading_scope?: string,
 *   selected_route?: AdmissionRoute | null,
 *   selected_option?: Record<string, unknown> | null,
 *   available_routes?: AdmissionRoute[],
 *   auto_filled?: AdmissionContext | null,
 *   context?: AdmissionContext | null,
 *   [key: string]: unknown,
 * }} ResolvedAdmissionContext
 * @typedef {"loading" | "ready" | "error"} SurfaceRouteStatus
 * @typedef {{
 *   status: SurfaceRouteStatus,
 *   context: AdmissionContext,
 *   resolved: ResolvedAdmissionContext | null,
 *   autoFilled: AdmissionContext,
 *   defaultRoute: AdmissionRoute | null,
 * }} SurfaceRouteState
 * @typedef {(
 *   institutionId: string,
 *   context: AdmissionContext,
 *   options?: { signal?: AbortSignal }
 * ) => Promise<{ context?: AdmissionContext, resolved: unknown, autoFilled?: AdmissionContext }>} ReadAdmissionFn
 * @typedef {{
 *   institutionId: string,
 *   readContext: () => AdmissionContext | null | undefined,
 *   fallbackToDefaultSharedRoute?: boolean,
 *   followAdmissionContextBroadcast?: boolean,
 *   refreshOnProfileUpdated?: boolean,
 *   readAdmission?: ReadAdmissionFn,
 *   eventTarget?: EventTarget | null,
 *   onError?: (error: unknown) => void,
 *   onChange: (state: SurfaceRouteState) => void,
 * }} SurfaceRouteReaderOptions
 */

/**
 * @param {AdmissionContext | null | undefined} context
 * @returns {AdmissionContext}
 */
function cloneContext(context) {
  return context && typeof context === "object" ? { ...context } : {};
}

/**
 * @param {unknown} value
 * @returns {ResolvedAdmissionContext | null}
 */
function asResolved(value) {
  return value && typeof value === "object" ? /** @type {ResolvedAdmissionContext} */ (value) : null;
}

/**
 * @param {ResolvedAdmissionContext | null} resolved
 * @param {AdmissionContext | null | undefined} [autoFilled]
 * @returns {AdmissionContext}
 */
function extractAutoFilled(resolved, autoFilled) {
  if (autoFilled && typeof autoFilled === "object") return { ...autoFilled };
  if (resolved?.auto_filled && typeof resolved.auto_filled === "object") return { ...resolved.auto_filled };
  return {};
}

/**
 * @param {AdmissionContext} context
 * @returns {AdmissionContext}
 */
function unchosenContext(context) {
  return {
    ...context,
    study_option_id: "",
    application_route_id: "",
    study_level: "",
    intended_entry_cycle: "",
  };
}

/**
 * Returns true when an Admission context names a chosen Study option or Application route.
 * @param {AdmissionContext | null | undefined} context
 * @returns {boolean}
 */
export function hasSelection(context) {
  return Boolean(context?.study_option_id || context?.application_route_id);
}

/**
 * Returns the Default shared route when the reading auto-filled an institution-wide route.
 * @param {unknown} resolved
 * @param {AdmissionContext | null | undefined} [autoFilled]
 * @returns {AdmissionRoute | null}
 */
export function defaultSharedRouteFromResolved(resolved, autoFilled = null) {
  const record = asResolved(resolved);
  const filledRouteId = record?.auto_filled?.application_route_id || autoFilled?.application_route_id;
  return record?.reading_scope === "institution_route" && filledRouteId
    ? (record.selected_route || null)
    : null;
}

/**
 * Creates a surface Route reading controller with race-safe cancellation, optional Default shared route fallback,
 * Admission tab broadcast adoption, and profile update refresh.
 * @param {SurfaceRouteReaderOptions} options
 */
export function createSurfaceRouteReader({
  institutionId,
  readContext,
  fallbackToDefaultSharedRoute = false,
  followAdmissionContextBroadcast = false,
  refreshOnProfileUpdated = false,
  readAdmission = readAdmissionContext,
  eventTarget,
  onError = (error) => console.error(error),
  onChange,
}) {
  const scope = createRouteScope();
  let currentInstitutionId = String(institutionId || "");
  let version = 0;
  /** @type {AbortController | null} */
  let controller = null;
  /** @type {SurfaceRouteState} */
  let state = {
    status: "loading",
    context: cloneContext(readContext()),
    resolved: null,
    autoFilled: {},
    defaultRoute: null,
  };

  function abortInFlight() {
    controller?.abort();
    controller = null;
  }

  /** @returns {SurfaceRouteState} */
  function getState() {
    return {
      ...state,
      context: { ...state.context },
      autoFilled: { ...state.autoFilled },
    };
  }

  /**
   * @param {SurfaceRouteState} next
   * @returns {SurfaceRouteState}
   */
  function commit(next) {
    if (scope.isDisposed()) return getState();
    state = {
      ...next,
      context: cloneContext(next.context),
      autoFilled: cloneContext(next.autoFilled),
    };
    const snapshot = getState();
    onChange(snapshot);
    return snapshot;
  }

  /**
   * Reads the Route reading for `contextOverride` (or the current context), or adopts `resolvedOverride`
   * immediately when valid for this surface.
   * @param {AdmissionContext | null} [contextOverride]
   * @param {unknown} [resolvedOverride]
   * @returns {Promise<SurfaceRouteState>}
   */
  async function load(contextOverride, resolvedOverride) {
    if (scope.isDisposed()) return getState();
    const current = ++version;
    abortInFlight();
    const targetContext = contextOverride !== undefined ? cloneContext(contextOverride) : cloneContext(state.context);
    const override = asResolved(resolvedOverride);
    if (override && (!fallbackToDefaultSharedRoute || Boolean(override.selected_route))) {
      const autoFilled = extractAutoFilled(override);
      return commit({
        status: "ready",
        context: targetContext,
        resolved: override,
        autoFilled,
        defaultRoute: defaultSharedRouteFromResolved(override, autoFilled),
      });
    }

    const request = controller = new AbortController();
    commit({
      status: "loading",
      context: targetContext,
      resolved: null,
      autoFilled: {},
      defaultRoute: null,
    });

    try {
      let reading = await readAdmission(currentInstitutionId, targetContext, { signal: request.signal });
      if (scope.isDisposed() || current !== version) return getState();
      let resolved = asResolved(reading?.resolved);
      let autoFilled = extractAutoFilled(resolved, reading?.autoFilled);

      if (fallbackToDefaultSharedRoute && !resolved?.selected_route && hasSelection(targetContext)) {
        reading = await readAdmission(currentInstitutionId, unchosenContext(targetContext), { signal: request.signal });
        if (scope.isDisposed() || current !== version) return getState();
        resolved = asResolved(reading?.resolved);
        autoFilled = extractAutoFilled(resolved, reading?.autoFilled);
      }

      if (fallbackToDefaultSharedRoute && !resolved?.selected_route && autoFilled.application_route_id) {
        throw new Error("Surface route reading is not readable");
      }

      if (controller === request) controller = null;
      const visibleResolved = fallbackToDefaultSharedRoute ? (resolved?.selected_route ? resolved : null) : resolved;
      return commit({
        status: "ready",
        context: targetContext,
        resolved: visibleResolved,
        autoFilled,
        defaultRoute: defaultSharedRouteFromResolved(visibleResolved, autoFilled),
      });
    } catch (error) {
      if (request.signal.aborted || scope.isDisposed() || current !== version) return getState();
      if (controller === request) controller = null;
      onError(error);
      return commit({
        status: "error",
        context: targetContext,
        resolved: null,
        autoFilled: {},
        defaultRoute: null,
      });
    }
  }

  const target = eventTarget === undefined ? (typeof window !== "undefined" ? window : null) : eventTarget;

  if (followAdmissionContextBroadcast) {
    scope.on(target, APP_EVENTS.admissionContextChanged, (event) => {
      const detail = /** @type {{ detail?: { institutionId?: string, context?: AdmissionContext, resolved?: unknown, failed?: boolean } | null }} */ (event)?.detail;
      if (!detail || detail.institutionId !== currentInstitutionId) return;
      if (detail.failed) {
        version += 1;
        abortInFlight();
        commit({
          status: "error",
          context: detail.context ? cloneContext(detail.context) : state.context,
          resolved: null,
          autoFilled: {},
          defaultRoute: null,
        });
        return;
      }
      void load(cloneContext(detail.context), detail.resolved ?? null);
    });
  }

  if (refreshOnProfileUpdated) {
    scope.on(target, APP_EVENTS.profileUpdated, () => {
      void load(cloneContext(readContext()));
    });
  }

  return {
    load,
    /**
     * Updates the surface's Admission context and either adopts `resolvedOverride` or triggers a read.
     * @param {AdmissionContext} nextContext
     * @param {unknown} [resolvedOverride]
     * @returns {Promise<SurfaceRouteState>}
     */
    setContext(nextContext, resolvedOverride) {
      return load(nextContext, resolvedOverride);
    },
    /**
     * Switches the reader to another institution and loads `nextContext` (or `readContext()`).
     * @param {string} nextInstitutionId
     * @param {AdmissionContext} [nextContext]
     * @returns {Promise<SurfaceRouteState>}
     */
    setInstitution(nextInstitutionId, nextContext) {
      currentInstitutionId = String(nextInstitutionId || "");
      const targetContext = nextContext !== undefined ? cloneContext(nextContext) : cloneContext(readContext());
      return load(targetContext);
    },
    getState,
    dispose() {
      version += 1;
      abortInFlight();
      scope.dispose();
    },
  };
}
