/* frontend/javascript/pages/universities/compare-reviewed-column.js */
// The column model of the reviewed comparison: which admission context a column reads and what it shows.
import { t } from "../../i18n.js";
import { readAdmissionContext } from "../university/admissions-context-reader.js";
import { admissionsRouteName } from "../university/admissions-render.js";

export const label = (key) => t(`universities.compare.reviewed.${key}`);
export const catalogLabel = (key) => t(`university.admissions.catalog.${key}`);

// One column read, through the same reader as the university page: the server fills in the shared first-year route when
// nothing is chosen, the only way to apply to a program and its only entry cycle, and none of them is ever saved.
export const readColumnContext = async (id, context, signal) => (await readAdmissionContext(id, context, { signal })).resolved;

export const isMismatched = (resolved) => Object.values(resolved?.context_applicability || {}).includes("mismatched");
export const hasSelection = (context) => Boolean(context?.study_option_id || context?.application_route_id);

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
