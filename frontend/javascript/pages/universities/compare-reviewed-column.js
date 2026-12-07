/* frontend/javascript/pages/universities/compare-reviewed-column.js */
// The column model of the reviewed comparison: which admission context a column reads and what it shows.
import { API_BASE, loadProfileForApi } from "../../utils.js";
import { t } from "../../i18n.js";
import { fetchCompareAdmissionContext } from "./compare-helpers.js";
import { readForSinglePublishedCycle } from "../university/admissions-cycle.js";
import { admissionsRouteName } from "../university/admissions-render.js";

export const label = (key) => t(`universities.compare.reviewed.${key}`);
export const catalogLabel = (key) => t(`university.admissions.catalog.${key}`);

// One column read. A path that publishes a single entry cycle is read for it, as on the university page, so its minimums
// are compared with the reader's results; the cycle is used only for this read and is never saved.
export const readColumnContext = async (id, context, signal) => (await readForSinglePublishedCycle(
  (next) => fetchCompareAdmissionContext(id, next, loadProfileForApi(), { apiBase: API_BASE, signal }), context)).resolved;

export const isMismatched = (resolved) => Object.values(resolved?.context_applicability || {}).includes("mismatched");
export const hasSelection = (context) => Boolean(context?.study_option_id || context?.application_route_id);

// The context a column reads: the applicant's own choice, otherwise the shared first-year route when there is one.
export function readableContext(column) {
  if (hasSelection(column.context)) return column.context;
  if (!column.sharedRoute) return null;
  return { ...column.context, study_option_id: "", application_route_id: column.sharedRoute.id, study_level: "undergraduate" };
}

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
