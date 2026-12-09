// @ts-check

export const APP_EVENTS = Object.freeze({
  languageChanged: "languageChanged",
  currencyChanged: "currencyChanged",
  profileUpdated: "profileUpdated",
  settingsChanged: "settingsChanged",
  admissionContextChanged: "unisearch:admission-context",
  dataImported: "unisearch:data-imported",
  dataCleared: "unisearch:data-cleared",
  onlineReconnect: "app:online-reconnect",
  languageVisualPending: "languageChangeVisualPending",
  languageStarted: "languageChangeStarted",
  languageFinished: "languageChangeFinished",
});

/** @typedef {(typeof APP_EVENTS)[keyof typeof APP_EVENTS]} AppEventName */

/**
 * Dispatch a standard or custom DOM event safely when the target is available.
 * @param {string} type
 * @param {unknown} [detail]
 * @param {EventTarget | null} [target]
 * @returns {boolean}
 */
export function safeDispatchEvent(type, detail = undefined, target = typeof window !== "undefined" ? window : null) {
  if (!target || typeof target.dispatchEvent !== "function") return false;
  try {
    const event = detail === undefined ? new Event(type) : new CustomEvent(type, { detail });
    target.dispatchEvent(event);
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {AppEventName} name
 * @param {unknown} [detail]
 */
export function emitAppEvent(name, detail = null) {
  return safeDispatchEvent(name, detail);
}

/**
 * @param {EventTarget | null | undefined} target
 * @param {string | readonly string[]} names
 * @param {EventListenerOrEventListenerObject} handler
 * @param {AddEventListenerOptions} [options]
 * @returns {() => void}
 */
function listen(target, names, handler, options) {
  if (typeof target?.addEventListener !== "function" || options?.signal?.aborted) return () => {};
  const types = typeof names === "string" ? [names] : names;
  for (const type of types) target.addEventListener(type, handler, options);
  const capture = options?.capture ?? false;
  return () => {
    for (const type of types) target.removeEventListener?.(type, handler, capture);
  };
}

/**
 * @param {AppEventName | readonly AppEventName[]} names
 * @param {EventListenerOrEventListenerObject} handler
 * @param {AddEventListenerOptions} [options]
 * @returns {() => void}
 */
export function onAppEvent(names, handler, options) {
  return listen(typeof window === "undefined" ? null : window, names, handler, options);
}

export function createRouteScope() {
  const controller = new AbortController();
  const { signal } = controller;
  /** @type {Array<() => void>} */
  const cleanups = [];

  /** @param {(() => void) | null | undefined} cleanup */
  function addCleanup(cleanup) {
    if (!cleanup) return;
    if (signal.aborted) cleanup();
    else cleanups.push(cleanup);
  }

  return {
    signal,
    /**
     * @param {EventTarget | null | undefined} target
     * @param {string | readonly string[]} names
     * @param {EventListenerOrEventListenerObject} handler
     * @param {Omit<AddEventListenerOptions, "signal">} [options]
     */
    on(target, names, handler, options) {
      if (signal.aborted) return;
      const unsubscribe = listen(target, names, handler, { ...options, signal });
      // Plain test targets can ignore the signal option.
      if (!(target instanceof EventTarget)) addCleanup(unsubscribe);
    },
    addCleanup,
    isDisposed: () => signal.aborted,
    dispose() {
      if (signal.aborted) return;
      controller.abort();
      const errors = [];
      while (cleanups.length) {
        try {
          cleanups.pop()?.();
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length) throw new AggregateError(errors, "Failed to dispose route");
    },
  };
}
