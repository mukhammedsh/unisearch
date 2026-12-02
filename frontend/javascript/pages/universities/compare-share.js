// Shareable URL state and copy-link control for university comparison pages.

import { heroIcon } from "../../icons.js";
import { t } from "../../i18n.js";
import { escapeHtml } from "../../utils/format.js";

const REVIEWED_SLOT_FIELDS = [
  ["opt", "study_option_id"],
  ["route", "application_route_id"],
  ["lvl", "study_level"],
  ["fee", "fee_status_context"],
];
const VALID_FEE_STATUSES = new Set(["home", "overseas"]);
const COPY_FEEDBACK_MS = 2200;

const resetTimers = new WeakMap();
let lastAnnouncement = "";

/**
 * Read a slot's reviewed admissions selection from URL search params, or null when the URL does not specify one.
 * @param {URL | URLSearchParams | string} urlOrParams
 * @param {number} slotIndex 0-based column index
 * @returns {{ study_option_id: string, application_route_id: string, study_level: string, intended_entry_cycle: string, fee_status_context: string } | null}
 */
export function readReviewedCompareSlotParams(urlOrParams, slotIndex) {
  const params = urlOrParams instanceof URLSearchParams
    ? urlOrParams
    : new URLSearchParams(urlOrParams instanceof URL ? urlOrParams.search : String(urlOrParams || ""));
  const slot = slotIndex + 1;
  const option = String(params.get(`opt${slot}`) || "").trim();
  const route = String(params.get(`route${slot}`) || "").trim();
  const level = String(params.get(`lvl${slot}`) || "").trim();
  const rawFee = String(params.get(`fee${slot}`) || "").trim().toLowerCase();
  const fee = VALID_FEE_STATUSES.has(rawFee) ? rawFee : "unknown";
  if (!option && !route && !level && fee === "unknown") return null;
  return {
    study_option_id: option,
    application_route_id: route,
    study_level: level,
    intended_entry_cycle: "",
    fee_status_context: fee,
  };
}

/**
 * Build a clean shareable URL for the reviewed comparison columns without profile data.
 * @param {Array<{ id: string, context?: Record<string, string> }>} columns
 * @param {string} [baseHref]
 * @returns {string}
 */
export function buildReviewedCompareUrl(columns, baseHref = window.location.href) {
  const url = new URL(baseHref);
  const params = new URLSearchParams();
  const ids = (Array.isArray(columns) ? columns : []).map((col) => String(col?.id || "").trim()).filter(Boolean);
  if (ids.length) params.set("ids", ids.join(","));

  (Array.isArray(columns) ? columns : []).forEach((col, index) => {
    const context = col?.context || {};
    const slot = index + 1;
    const hasExplicitSelection = Boolean(context.study_option_id || context.application_route_id);
    for (const [paramPrefix, field] of REVIEWED_SLOT_FIELDS) {
      const value = String(context[field] || "").trim();
      if (!value) continue;
      if (field === "fee_status_context") {
        if (VALID_FEE_STATUSES.has(value)) params.set(`${paramPrefix}${slot}`, value);
        continue;
      }
      if (field === "study_level" && !hasExplicitSelection) continue;
      params.set(`${paramPrefix}${slot}`, value);
    }
  });

  url.search = params.toString();
  url.hash = "";
  return url.toString();
}

/**
 * Replace the current browser URL with the canonical reviewed comparison parameters.
 * @param {Array<{ id: string, context?: Record<string, string> }>} columns
 */
export function syncReviewedCompareUrl(columns) {
  if (typeof window === "undefined" || !window.history?.replaceState) return;
  const nextUrl = buildReviewedCompareUrl(columns, window.location.href);
  if (nextUrl !== window.location.href) {
    window.history.replaceState(window.history.state, "", nextUrl);
  }
}

/**
 * Render the share-link button and its separate status live region.
 * @param {{ buttonClass?: string, disabled?: boolean }} [options]
 * @returns {string}
 */
export function compareShareButtonHtml({ buttonClass = "ui-btn ui-btn--sm compare-reviewed__button", disabled = false } = {}) {
  const label = t("universities.compare.share.copy", "Copy link");
  return `<span class="compare-share">
    <button type="button" class="${buttonClass}" data-compare-share${disabled ? " disabled" : ""}>
      <span class="compare-share__icon" data-compare-share-icon="default" aria-hidden="true">${heroIcon("link", "ui-icon ui-icon--16")}</span>
      <span class="compare-share__icon" data-compare-share-icon="copied" aria-hidden="true" hidden>${heroIcon("check", "ui-icon ui-icon--16")}</span>
      <span data-compare-share-label>${escapeHtml(label)}</span>
    </button>
    <span class="sr-only" role="status" data-compare-share-status></span>
  </span>`;
}

/**
 * Synchronous clipboard fallback when Async Clipboard API is unavailable or denied.
 * @param {string} text
 * @returns {boolean}
 */
function legacyCopy(text) {
  if (typeof document === "undefined" || typeof document.execCommand !== "function") return false;
  const previousFocus = document.activeElement;
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.style.cssText = "position:fixed;inset-block-start:0;opacity:0;pointer-events:none;";
  document.body.append(field);
  field.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
    if (previousFocus && typeof previousFocus.focus === "function") {
      previousFocus.focus({ preventScroll: true });
    }
  }
}

/**
 * Copy text to the clipboard using Async Clipboard API with a synchronous fallback.
 * @param {string} text
 * @returns {Promise<boolean>}
 */
export async function copyTextToClipboard(text) {
  const value = String(text || "").trim();
  if (!value) return false;
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      return legacyCopy(value);
    }
  }
  return legacyCopy(value);
}

/**
 * Update button visual feedback and the external status live region without disabling the button.
 * @param {HTMLElement} button
 * @param {boolean} ok
 */
export function reportShareCopyFeedback(button, ok) {
  if (!button) return;
  const wrapper = button.closest(".compare-share");
  const statusEl = wrapper?.querySelector("[data-compare-share-status]") || null;
  const labelEl = button.querySelector("[data-compare-share-label]");
  const defaultIcon = button.querySelector('[data-compare-share-icon="default"]');
  const copiedIcon = button.querySelector('[data-compare-share-icon="copied"]');

  clearTimeout(resetTimers.get(button));
  button.removeAttribute("data-copied");
  button.removeAttribute("data-failed");

  const defaultLabel = t("universities.compare.share.copy", "Copy link");
  const baseMessage = ok
    ? t("universities.compare.share.copied", "Link copied")
    : t("universities.compare.share.failed", "Couldn't copy link");

  // VoiceOver skips repeated identical announcements in a live region; append a no-break space when repeated.
  let announcement = baseMessage;
  if (announcement === lastAnnouncement) announcement += "\u00A0";
  lastAnnouncement = announcement;

  button.setAttribute(ok ? "data-copied" : "data-failed", "");
  if (labelEl) labelEl.textContent = baseMessage;
  if (defaultIcon) defaultIcon.hidden = ok;
  if (copiedIcon) copiedIcon.hidden = !ok;
  if (statusEl) {
    statusEl.textContent = "";
    const writeStatus = () => {
      if (statusEl.isConnected) statusEl.textContent = announcement;
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(writeStatus);
    else writeStatus();
  }

  resetTimers.set(button, setTimeout(() => {
    button.removeAttribute("data-copied");
    button.removeAttribute("data-failed");
    if (labelEl) labelEl.textContent = defaultLabel;
    if (defaultIcon) defaultIcon.hidden = false;
    if (copiedIcon) copiedIcon.hidden = true;
    if (statusEl) statusEl.textContent = "";
  }, COPY_FEEDBACK_MS));
}

/**
 * Handle a click on a `[data-compare-share]` button.
 * @param {HTMLElement} button
 * @param {string} [url]
 * @returns {Promise<boolean>}
 */
export async function handleCompareShareClick(button, url = window.location.href) {
  const ok = await copyTextToClipboard(url);
  reportShareCopyFeedback(button, ok);
  return ok;
}
