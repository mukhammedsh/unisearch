/**
 * Class names for the shared `.ui-badge` primitive.
 *
 * Renderers describe a badge by meaning (`"warn"`, `"good"`, `"positive"`, `"muted"`), and this
 * helper maps it to one of the tone modifiers defined in `css/shared/01-foundation.css`.
 * Unknown tones fall back to the neutral badge rather than a modifier that has no style.
 */

/** @typedef {"neutral" | "accent" | "success" | "warning" | "danger" | "info"} BadgeTone */

/** @type {Readonly<Record<string, BadgeTone>>} */
const TONE_BY_NAME = Object.freeze({
  neutral: "neutral",
  muted: "neutral",
  accent: "accent",
  success: "success",
  good: "success",
  positive: "success",
  warning: "warning",
  warn: "warning",
  danger: "danger",
  info: "info",
});

/**
 * @param {unknown} tone Semantic tone name, case-insensitive.
 * @returns {BadgeTone}
 */
export function badgeTone(tone) {
  return TONE_BY_NAME[String(tone ?? "").trim().toLowerCase()] || "neutral";
}

/**
 * @param {unknown} [tone] Semantic tone name; neutral when missing or unknown.
 * @param {string} [extraClass] Layout hook classes appended after the primitive.
 * @returns {string} For example `"ui-badge ui-badge--warning"`.
 */
export function badgeClass(tone, extraClass = "") {
  const resolved = badgeTone(tone);
  return [
    "ui-badge",
    resolved === "neutral" ? "" : `ui-badge--${resolved}`,
    String(extraClass || "").trim(),
  ].filter(Boolean).join(" ");
}
