// @ts-check
import { escapeHtml, escapeHtmlAttr } from "./format.js";

const SAFE_HTML_BRAND = Symbol("unisearch.safeHtml");

/**
 * Branded wrapper for trusted HTML strings produced by `html`, `raw`, or `joinHtml`.
 * Plain objects cannot forge this brand because `SAFE_HTML_BRAND` is module-private.
 */
class SafeHtml {
  #markup;

  /** @type {boolean} */
  [SAFE_HTML_BRAND];

  /**
   * @param {string} markup
   */
  constructor(markup) {
    this.#markup = markup;
    this[SAFE_HTML_BRAND] = true;
    Object.freeze(this);
  }

  /**
   * @returns {string}
   */
  toString() {
    return this.#markup;
  }

  /**
   * @returns {string}
   */
  valueOf() {
    return this.#markup;
  }

  /**
   * @returns {string}
   */
  [Symbol.toPrimitive]() {
    return this.#markup;
  }
}

const EMPTY_SAFE_HTML = new SafeHtml("");

/**
 * @param {unknown} value
 * @returns {value is SafeHtml}
 */
function isSafeHtml(value) {
  return Boolean(
    value
    && typeof value === "object"
    && /** @type {Record<symbol, unknown>} */ (value)[SAFE_HTML_BRAND] === true
  );
}

/**
 * Advances a lightweight HTML tag/comment scanner across a static template chunk so
 * interpolations inside `<tag ...>` use attribute escaping (preserving exact IDs, URLs,
 * and year codes) while text-node interpolations use `escapeHtml` (display typography).
 * @param {string} chunk
 * @param {{ inTag: boolean, attrQuote: string, inComment: boolean }} state
 */
function advanceTagState(chunk, state) {
  for (let i = 0; i < chunk.length; i += 1) {
    const ch = chunk[i];
    if (state.inComment) {
      if (ch === "-" && chunk.startsWith("-->", i)) {
        state.inComment = false;
        i += 2;
      }
      continue;
    }
    if (state.inTag) {
      if (state.attrQuote) {
        if (ch === state.attrQuote) state.attrQuote = "";
      } else if (ch === '"' || ch === "'") {
        state.attrQuote = ch;
      } else if (ch === ">") {
        state.inTag = false;
      }
      continue;
    }
    if (ch === "<") {
      if (chunk.startsWith("<!--", i)) {
        state.inComment = true;
        i += 3;
      } else {
        state.inTag = true;
      }
    }
  }
}

/**
 * @param {unknown} value
 * @param {boolean} inTag
 * @returns {string}
 */
function serializeValue(value, inTag) {
  if (value == null || value === false) return "";
  if (isSafeHtml(value)) return value.toString();
  if (Array.isArray(value)) {
    let out = "";
    for (const item of value) out += serializeValue(item, inTag);
    return out;
  }
  return inTag ? escapeHtmlAttr(value) : escapeHtml(value);
}

/**
 * Marks an already-sanitized or trusted HTML string so `html` and `joinHtml` insert it verbatim.
 * @param {unknown} trustedHtml
 * @returns {SafeHtml}
 */
export function raw(trustedHtml) {
  if (trustedHtml == null || trustedHtml === false) return EMPTY_SAFE_HTML;
  if (isSafeHtml(trustedHtml)) return trustedHtml;
  const text = String(trustedHtml);
  return text ? new SafeHtml(text) : EMPTY_SAFE_HTML;
}

/**
 * Tagged template literal that escapes every interpolated value by default.
 * `null`, `undefined`, and `false` render as empty strings; arrays are flattened recursively;
 * nested `html` fragments and `raw(...)` values are inserted without double-escaping.
 * @param {TemplateStringsArray} strings
 * @param {...unknown} values
 * @returns {SafeHtml}
 */
export function html(strings, ...values) {
  const state = { inTag: false, attrQuote: "", inComment: false };
  let out = "";
  for (let i = 0; i < strings.length; i += 1) {
    const chunk = strings[i];
    out += chunk;
    advanceTagState(chunk, state);
    if (i < values.length) {
      out += serializeValue(values[i], state.inTag);
    }
  }
  return out ? new SafeHtml(out) : EMPTY_SAFE_HTML;
}

/**
 * Joins an iterable of values or `SafeHtml` fragments into a single `SafeHtml` value.
 * `null`, `undefined`, and `false` entries are skipped; plain strings in items or `sep` are escaped.
 * @param {Iterable<unknown> | null | undefined} items
 * @param {unknown} [sep]
 * @returns {SafeHtml}
 */
export function joinHtml(items, sep = "") {
  if (!items) return EMPTY_SAFE_HTML;
  const rendered = [];
  for (const item of items) {
    if (item == null || item === false) continue;
    rendered.push(serializeValue(item, false));
  }
  if (!rendered.length) return EMPTY_SAFE_HTML;
  const separator = serializeValue(sep, false);
  return new SafeHtml(rendered.join(separator));
}

/**
 * Safely writes a `SafeHtml` fragment (or escaped fallback value) into an element's `innerHTML`
 * and returns the written HTML string.
 * @param {{ innerHTML: string } | null | undefined} element
 * @param {unknown} content
 * @returns {string}
 */
export function setHtml(element, content) {
  const markup = serializeValue(content, false);
  if (element) element.innerHTML = markup;
  return markup;
}
