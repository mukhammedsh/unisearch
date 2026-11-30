// @ts-check
/* frontend/javascript/utils/search-field.js */

import { escapeHtmlAttr } from "./format.js";
import { heroIcon } from "../icons.js";

/**
 * Shared search input primitive built on `.ui-input-composite` + `.ui-search`.
 * Every search field across UniSearch (header, program lists, comparison pickers,
 * and searchable custom selects) renders and wires the same icon, clear button,
 * attributes, and Escape behavior from this module.
 */

const ALLOWED_WRAPPER_TAGS = new Set(["div", "span", "form"]);

/**
 * Render HTML for a standardized `.ui-search` field.
 * @param {{
 *   tag?: "div" | "span" | "form",
 *   size?: "lg" | "sm",
 *   wrapperClass?: string,
 *   wrapperAttrs?: string,
 *   leadingHtml?: string,
 *   id?: string,
 *   inputClass?: string,
 *   inputAttrs?: string,
 *   value?: string,
 *   placeholder?: string,
 *   ariaLabel?: string,
 *   maxlength?: number,
 *   clearId?: string,
 *   clearClass?: string,
 *   clearAttrs?: string,
 *   clearLabel?: string,
 * }} [options]
 * @returns {string}
 */
export function renderSearchFieldHtml(options = {}) {
  const {
    tag = "div",
    size = "lg",
    wrapperClass = "",
    wrapperAttrs = "",
    leadingHtml = "",
    id = "",
    inputClass = "",
    inputAttrs = "",
    value = "",
    placeholder = "",
    ariaLabel = "",
    maxlength = 200,
    clearId = "",
    clearClass = "",
    clearAttrs = "",
    clearLabel = "Clear search",
  } = options;

  const wrapperTag = ALLOWED_WRAPPER_TAGS.has(tag) ? tag : "div";
  const isSm = size === "sm";
  const compositeSizeClass = isSm ? "ui-search--sm" : "ui-input-composite--lg ui-search--lg";
  const wrapperClasses = ["ui-input-composite", "ui-search", compositeSizeClass, wrapperClass]
    .filter(Boolean)
    .join(" ");
  const inputSizeClass = isSm ? " ui-input--sm" : "";
  const extraInputClass = inputClass ? ` ${escapeHtmlAttr(inputClass)}` : "";
  const extraClearClass = clearClass ? ` ${escapeHtmlAttr(clearClass)}` : "";
  const hasValue = Boolean(String(value || "").trim().length);
  const iconSize = isSm ? "ui-icon--16" : "ui-icon--18";
  const clearIconSize = isSm ? "ui-icon--14" : "ui-icon--16";

  const idAttr = id ? ` id="${escapeHtmlAttr(id)}"` : "";
  const valueAttr = value !== "" ? ` value="${escapeHtmlAttr(value)}"` : "";
  const maxlengthAttr = Number.isFinite(maxlength) && maxlength > 0 ? ` maxlength="${escapeHtmlAttr(String(maxlength))}"` : "";
  const placeholderAttr = placeholder ? ` placeholder="${escapeHtmlAttr(placeholder)}"` : "";
  const ariaLabelAttr = ariaLabel ? ` aria-label="${escapeHtmlAttr(ariaLabel)}"` : "";
  const extraInputAttrs = inputAttrs ? ` ${inputAttrs.trim()}` : "";

  const clearIdAttr = clearId ? ` id="${escapeHtmlAttr(clearId)}"` : "";
  const clearLabelEsc = escapeHtmlAttr(clearLabel);
  const extraClearAttrs = clearAttrs ? ` ${clearAttrs.trim()}` : "";
  const clearHiddenAttr = hasValue ? "" : " hidden";
  const extraWrapperAttrs = wrapperAttrs ? ` ${wrapperAttrs.trim()}` : "";

  return `<${wrapperTag} class="${escapeHtmlAttr(wrapperClasses)}"${extraWrapperAttrs}>${leadingHtml}<span class="ui-search__icon" aria-hidden="true">${heroIcon("magnifying-glass", `ui-icon ${iconSize}`)}</span><input${idAttr} class="ui-input${inputSizeClass} ui-search__input${extraInputClass}" type="search"${valueAttr}${maxlengthAttr}${placeholderAttr}${ariaLabelAttr} autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" enterkeyhint="search"${extraInputAttrs} /><button${clearIdAttr} class="ui-btn ui-btn--icon ui-btn--ghost ui-search__clear${extraClearClass}" type="button" aria-label="${clearLabelEsc}" title="${clearLabelEsc}"${extraClearAttrs}${clearHiddenAttr}>${heroIcon("x-mark", `ui-icon ${clearIconSize}`)}</button></${wrapperTag}>`;
}

/**
 * Create a standardized `.ui-search` DOM element tree (for imperative widgets such as custom selects).
 * @param {{
 *   size?: "lg" | "sm",
 *   wrapperClass?: string,
 *   inputClass?: string,
 *   placeholder?: string,
 *   ariaLabel?: string,
 *   clearLabel?: string,
 *   maxlength?: number,
 * }} [options]
 * @returns {{ wrapper: HTMLDivElement, input: HTMLInputElement, clearBtn: HTMLButtonElement }}
 */
export function createSearchFieldElement(options = {}) {
  const {
    size = "sm",
    wrapperClass = "",
    inputClass = "",
    placeholder = "",
    ariaLabel = "",
    clearLabel = "Clear search",
    maxlength = 200,
  } = options;

  const isSm = size === "sm";
  const wrapper = document.createElement("div");
  wrapper.className = [
    "ui-input-composite",
    "ui-search",
    isSm ? "ui-search--sm" : "ui-input-composite--lg ui-search--lg",
    wrapperClass,
  ].filter(Boolean).join(" ");

  const icon = document.createElement("span");
  icon.className = "ui-search__icon";
  icon.setAttribute("aria-hidden", "true");
  icon.innerHTML = heroIcon("magnifying-glass", `ui-icon ${isSm ? "ui-icon--16" : "ui-icon--18"}`);

  const input = document.createElement("input");
  input.type = "search";
  input.className = ["ui-input", isSm ? "ui-input--sm" : "", "ui-search__input", inputClass].filter(Boolean).join(" ");
  input.autocomplete = "off";
  input.setAttribute("autocorrect", "off");
  input.setAttribute("autocapitalize", "none");
  input.setAttribute("spellcheck", "false");
  input.setAttribute("enterkeyhint", "search");
  if (Number.isFinite(maxlength) && maxlength > 0) input.setAttribute("maxlength", String(maxlength));
  if (placeholder) input.placeholder = placeholder;
  if (ariaLabel) input.setAttribute("aria-label", ariaLabel);

  const clearBtn = document.createElement("button");
  clearBtn.type = "button";
  clearBtn.className = "ui-btn ui-btn--icon ui-btn--ghost ui-search__clear";
  clearBtn.setAttribute("aria-label", clearLabel);
  clearBtn.setAttribute("title", clearLabel);
  clearBtn.hidden = true;
  clearBtn.innerHTML = heroIcon("x-mark", `ui-icon ${isSm ? "ui-icon--14" : "ui-icon--16"}`);

  wrapper.appendChild(icon);
  wrapper.appendChild(input);
  wrapper.appendChild(clearBtn);
  return { wrapper, input, clearBtn };
}

/**
 * Sync the clear button visibility with an input's trimmed value.
 * @param {HTMLInputElement | null | undefined} input
 * @param {HTMLButtonElement | null | undefined} clearBtn
 */
export function syncSearchClearButton(input, clearBtn) {
  if (!clearBtn) return;
  const hasValue = Boolean(String(input?.value || "").trim().length);
  clearBtn.hidden = !hasValue;
  if (typeof clearBtn.setAttribute === "function" && typeof clearBtn.removeAttribute === "function") {
    if (hasValue) clearBtn.removeAttribute("hidden");
    else clearBtn.setAttribute("hidden", "");
  }
}

/**
 * Wire shared clear-button visibility, clear-button click, and optional Escape-to-clear behavior.
 * Safe to call repeatedly on the same input (idempotent per element).
 * @param {{
 *   input?: HTMLInputElement | null | undefined,
 *   clearBtn?: HTMLButtonElement | null | undefined,
 *   onClear?: (() => void) | null | undefined,
 *   dispatchInputOnClear?: boolean,
 *   clearOnEscape?: boolean,
 * }} [options]
 * @returns {{ sync: () => void }}
 */
export function bindSearchFieldControls({
  input = null,
  clearBtn = null,
  onClear = null,
  dispatchInputOnClear = false,
  clearOnEscape = true,
} = {}) {
  const sync = () => syncSearchClearButton(input, clearBtn);
  if (!input) return { sync };
  sync();
  if (input.dataset?.uiSearchBound === "1") return { sync };
  if (input.dataset) input.dataset.uiSearchBound = "1";

  const clearValue = () => {
    input.value = "";
    sync();
    if (typeof onClear === "function") {
      onClear();
    } else if (dispatchInputOnClear && typeof input.dispatchEvent === "function") {
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }
    if (typeof input.focus === "function") input.focus();
  };

  input.addEventListener("input", sync);

  if (clearBtn) {
    clearBtn.addEventListener("click", (event) => {
      event?.stopPropagation?.();
      clearValue();
    });
  }

  if (clearOnEscape) {
    input.addEventListener("keydown", (event) => {
      if (event?.key !== "Escape" || !String(input.value || "")) return;
      event.preventDefault?.();
      event.stopPropagation?.();
      clearValue();
    });
  }

  return { sync };
}

/**
 * Helper to check if a keydown Enter event is part of an active IME composition (including Safari keyCode 229).
 * @param {KeyboardEvent | { isComposing?: boolean, keyCode?: number }} event
 * @returns {boolean}
 */
export function isImeComposingEnter(event) {
  return Boolean(event?.isComposing || event?.keyCode === 229);
}
