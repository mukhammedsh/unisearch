import { escapeHtml, escapeHtmlAttr } from "../../utils/format.js";

const PRIMARY_COLOR_CLASSES = [
  "cost-color-1",
  "cost-color-2",
  "cost-color-3",
  "cost-color-4",
  "cost-color-5",
];
const OTHER_COLOR_CLASS = "cost-color-other";

/**
 * Normalizes itemized cost entries into legend items and stacked-bar segments.
 *
 * When a university publishes up to 5 items, each gets its own palette color.
 * When there are 6 or more items, the 5 largest receive distinct palette colors
 * (kept in their original display order) and all smaller items share one muted
 * "other" color and collapse into a single trailing segment on the bar while
 * every official line item stays visible in the legend below.
 *
 * @param {Array<{ label: string, value: number, formattedValue?: string }>} rawEntries
 * @param {{ total?: number }} [options]
 * @returns {{
 *   items: Array<{ label: string, value: number, formattedValue: string, colorClass: string, percent: number, grouped: boolean }>,
 *   segments: Array<{ colorClass: string, percent: number }>,
 *   total: number,
 * }}
 */
export function buildCostBreakdown(rawEntries, { total } = {}) {
  const valid = (Array.isArray(rawEntries) ? rawEntries : [])
    .map((entry) => ({
      label: String(entry?.label || ""),
      value: Number(entry?.value),
      formattedValue: entry?.formattedValue !== undefined ? String(entry.formattedValue) : "",
    }))
    .filter((entry) => Number.isFinite(entry.value) && entry.value > 0);

  if (!valid.length) {
    return { items: [], segments: [], total: 0 };
  }

  const entriesSum = valid.reduce((sum, entry) => sum + entry.value, 0);
  const numericTotal = Number(total);
  const denominator = Number.isFinite(numericTotal) && numericTotal >= entriesSum && numericTotal > 0
    ? numericTotal
    : entriesSum;

  const toPercent = (value) => (denominator > 0 ? (value / denominator) * 100 : 0);

  if (valid.length <= PRIMARY_COLOR_CLASSES.length) {
    const items = valid.map((entry, idx) => ({
      ...entry,
      colorClass: PRIMARY_COLOR_CLASSES[idx],
      percent: toPercent(entry.value),
      grouped: false,
    }));
    const segments = items.map((entry) => ({
      colorClass: entry.colorClass,
      percent: entry.percent,
    }));
    return { items, segments, total: denominator };
  }

  const topIndexSet = new Set(
    valid
      .map((entry, idx) => ({ idx, value: entry.value }))
      .sort((a, b) => (b.value - a.value) || (a.idx - b.idx))
      .slice(0, PRIMARY_COLOR_CLASSES.length)
      .map((entry) => entry.idx),
  );

  let nextColorIdx = 0;
  let otherSum = 0;
  const primarySegments = [];

  const items = valid.map((entry, idx) => {
    const percent = toPercent(entry.value);
    if (topIndexSet.has(idx)) {
      const colorClass = PRIMARY_COLOR_CLASSES[nextColorIdx++];
      primarySegments.push({ colorClass, percent });
      return { ...entry, colorClass, percent, grouped: false };
    }
    otherSum += entry.value;
    return { ...entry, colorClass: OTHER_COLOR_CLASS, percent, grouped: true };
  });

  const segments = otherSum > 0
    ? [...primarySegments, { colorClass: OTHER_COLOR_CLASS, percent: toPercent(otherSum) }]
    : primarySegments;

  return { items, segments, total: denominator };
}

/**
 * Renders the decorative stacked progress bar for a cost breakdown.
 * Screen readers read the semantic `<dl>` immediately below it.
 *
 * @param {Array<{ colorClass: string, percent: number }>} segments
 * @returns {string}
 */
export function renderCostProgressBar(segments) {
  if (!Array.isArray(segments) || segments.length < 2) return "";
  return `<div class="cost-progress-bar" aria-hidden="true">${segments
    .map((segment) => `<span class="cost-progress-segment ${segment.colorClass}" data-width-pct="${escapeHtmlAttr(segment.percent)}"></span>`)
    .join("")}</div>`;
}

/**
 * Renders the dot + label markup shared by legacy and reviewed cost legends.
 *
 * @param {string} label
 * @param {string} colorClass
 * @returns {string}
 */
export function renderCostLegendDot(label, colorClass) {
  return `<span class="cost-legend-dot ${colorClass}" aria-hidden="true"></span><span class="cost-legend-label">${escapeHtml(label)}</span>`;
}
