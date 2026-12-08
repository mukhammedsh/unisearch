// Reading an admission context. The university page, its Overview, program previews and the comparison all read through
// `readAdmissionContext`. The server fills in what a context leaves no choice about (docs/adr/0002) and reports it in
// `auto_filled`; this module adds the request, a short session cache and one shared request for identical reads.
import { API_BASE, loadProfileForApi } from "../../utils.js";
import { getCurrentLanguage } from "../../i18n.js";
import { admissionsRequest } from "./admissions-context.js";

/**
 * @typedef {{study_option_id?: string, application_route_id?: string, study_level?: string,
 *   intended_entry_cycle?: string, fee_status_context?: string}} AdmissionContext
 * @typedef {{context: AdmissionContext, resolved: object, autoFilled: AdmissionContext}} AdmissionReading
 *   `context` is the context actually read: the reader's values with the auto-filled ones added.
 */

const CACHE_MAX = 30;
const CACHE_TTL_MS = 5 * 60 * 1000;
/** @type {Map<string, {resolved: object, ts: number}>} */
const cache = new Map();
/** @type {Map<string, {promise: Promise<object>, controller: AbortController, waiting: number}>} */
const inFlight = new Map();

/** Forgets every reading, for instance after the profile, language or stored data changed. */
export function clearAdmissionContextReadings() {
  cache.clear();
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  for (const eventName of ["profileUpdated", "languageChanged", "unisearch:data-imported", "unisearch:data-cleared"]) {
    window.addEventListener(eventName, clearAdmissionContextReadings);
  }
}

function cached(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  cache.delete(key);
  if (Date.now() - entry.ts > CACHE_TTL_MS) return null;
  cache.set(key, entry);
  return entry.resolved;
}

function remember(key, resolved) {
  cache.delete(key);
  cache.set(key, { resolved, ts: Date.now() });
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}

function abortError() {
  return new DOMException("The admission context read was aborted", "AbortError");
}

async function post(url, body, fetchImpl, signal) {
  const response = await fetchImpl(url, { method: "POST", headers: { "Content-Type": "application/json" }, signal, body });
  if (!response.ok) throw new Error(`Admissions context HTTP ${response.status}`);
  return response.json();
}

// One request per distinct read: a caller that stops waiting leaves the request to the others, and the last one aborts it.
function sharedRequest(key, start, signal) {
  let entry = inFlight.get(key);
  if (!entry) {
    const controller = new AbortController();
    entry = { controller, waiting: 0, promise: start(controller.signal) };
    inFlight.set(key, entry);
    const settled = entry;
    entry.promise.then(
      (resolved) => { if (inFlight.get(key) === settled) { inFlight.delete(key); remember(key, resolved); } },
      () => { if (inFlight.get(key) === settled) inFlight.delete(key); },
    );
  }
  const shared = entry;
  shared.waiting += 1;
  return new Promise((resolve, reject) => {
    let done = false;
    const leave = () => {
      if (done) return;
      done = true;
      shared.waiting -= 1;
      if (shared.waiting === 0 && inFlight.get(key) === shared) {
        inFlight.delete(key);
        shared.controller.abort();
      }
      reject(abortError());
    };
    if (signal?.aborted) return leave();
    signal?.addEventListener("abort", leave, { once: true });
    shared.promise.then(
      (resolved) => { if (!done) { done = true; shared.waiting -= 1; signal?.removeEventListener("abort", leave); resolve(resolved); } },
      (error) => { if (!done) { done = true; shared.waiting -= 1; signal?.removeEventListener("abort", leave); reject(error); } },
    );
  });
}

/**
 * The context a reader set, with the values the server filled in added where the reader left them empty.
 * @param {AdmissionContext} context
 * @param {AdmissionContext} [autoFilled]
 * @returns {AdmissionContext}
 */
export function withAutoFilled(context, autoFilled = {}) {
  const next = { ...context };
  for (const [key, value] of Object.entries(autoFilled || {})) {
    if (!next[key]) next[key] = value;
  }
  return next;
}

/**
 * Only the reader's own values: a field still showing its auto-filled value was not chosen and is left empty.
 * @param {AdmissionContext} values
 * @param {AdmissionContext} [autoFilled]
 * @returns {AdmissionContext}
 */
export function withoutAutoFilled(values, autoFilled = {}) {
  const next = { ...values };
  for (const [key, value] of Object.entries(autoFilled || {})) {
    if (next[key] === value) next[key] = "";
  }
  return next;
}

/**
 * Reads an admission context for one university. Rejects with the request error, or with an AbortError when `signal`
 * aborts; a failed read is never turned into an empty answer.
 * @param {string} institutionId
 * @param {AdmissionContext} context The reader's own values; auto-filled values must not be passed back in.
 * @param {{signal?: AbortSignal, profile?: object, fetchImpl?: typeof fetch, apiBase?: string}} [options]
 * @returns {Promise<AdmissionReading>}
 */
export async function readAdmissionContext(institutionId, context, options = {}) {
  const { signal, profile = loadProfileForApi(), fetchImpl = fetch, apiBase = API_BASE } = options;
  const body = JSON.stringify(admissionsRequest(profile, context, institutionId));
  const key = `${institutionId}::${getCurrentLanguage() || "eng"}::${body}`;
  if (signal?.aborted) throw abortError();
  const url = `${apiBase}/universities/${encodeURIComponent(institutionId)}/admissions-context`;
  const resolved = cached(key) || await sharedRequest(key, (requestSignal) => post(url, body, fetchImpl, requestSignal), signal);
  // An older API answers without `auto_filled`; nothing is filled in then and the reader chooses as before.
  const autoFilled = resolved?.auto_filled && typeof resolved.auto_filled === "object" ? { ...resolved.auto_filled } : {};
  return { context: withAutoFilled(context, autoFilled), resolved, autoFilled };
}
