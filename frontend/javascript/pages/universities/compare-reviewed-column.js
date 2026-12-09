/* frontend/javascript/pages/universities/compare-reviewed-column.js */
// The column model of the reviewed comparison: which admission context a column reads and what it shows.
import { t } from "../../i18n.js";
import { admissionsRouteName } from "../university/admissions-render.js";
import { hasSelection } from "../university/surface-route-reader.js";

export const label = (key) => t(`universities.compare.reviewed.${key}`);
export const catalogLabel = (key) => t(`university.admissions.catalog.${key}`);

export const isMismatched = (resolved) => Object.values(resolved?.context_applicability || {}).includes("mismatched");
export { hasSelection };

// What the column shows: a program, the shared first-year route, a program that still needs a route, or a prompt.
export function columnScope(column) {
  if (column.status !== "ready") return column.status;
  const resolved = column.resolved;
  if (!resolved) return "choose";
  if (isMismatched(resolved)) return "mismatch";
  if (resolved.selected_option) return resolved.selected_route ? "program" : resolved.available_routes?.length ? "route" : "no_route";
  if (resolved.reading_scope === "institution_route" && resolved.selected_route) return "institution";
  return "choose";
}

export const readsFacts = (column) => ["program", "institution"].includes(columnScope(column));

export function routeLabel(route) {
  return admissionsRouteName({ ...route, title: "", target: "" }, { presentation: "simple" });
}
