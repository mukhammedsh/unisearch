/**
 * Marks fixture facts the way the admissions-context response does (backend `_fact_applicability`, option and route
 * axes only) and leaves out the facts the server leaves out, so catalog fixtures read like a real response.
 * A fact that already carries `applicability` keeps it. Shared routes are followed one level deep.
 * @param {object} resolved A fixture shaped like the admissions-context response.
 * @returns {object} A copy whose facts carry `applicability`.
 */
export function withServerApplicability(resolved) {
  const optionId = resolved?.selected_option?.id || "";
  const route = resolved?.selected_route;
  const shared = new Set(route?.shared_policy_context_ids || []);
  const axis = (declared, selected) => (!declared?.length || !selected ? "unknown" : declared.includes(selected) ? "matched" : "mismatched");
  const facts = (resolved?.facts || []).flatMap(row => {
    if (row.applicability) return [row];
    // An institution-wide reading leaves out every fact that names a program.
    if (resolved.reading_scope === "institution_route" && row.scope?.option_ids?.length) return [];
    const option = axis(row.scope?.option_ids, optionId);
    let routeAxis = axis(row.scope?.route_ids, route?.id);
    if (routeAxis === "mismatched" && row.scope.route_ids.some(id => shared.has(id))) routeAxis = "unknown";
    const axes = [option, routeAxis];
    if (axes.includes("mismatched")) return [];
    return [{ ...row, applicability: { option, route: routeAxis, status: axes.includes("unknown") ? "conditional" : "matched" } }];
  });
  return { ...resolved, facts };
}
