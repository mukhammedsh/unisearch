import { APP_EVENTS } from "../../utils/app-events.js";

const ISSUE_FORM = "https://github.com/mukhammedsh/unisearch/issues/new?template=data-inaccuracy.yml";
const PUBLIC_SITE = "https://unisearch.web.app";
const TABS = new Set(["tab-general", "tab-programs", "tab-admission", "tab-deadlines", "tab-finance"]);

/**
 * Builds the report from public catalog fields and shareable selections only.
 * @param {{universityId: string, universityName: string, language: string, location: string, tab?: string, reviewed?: boolean, legacyPrograms?: Set<string>}} context
 */
export function buildDataReportUrl({ universityId, universityName, language, location, tab, reviewed = false, legacyPrograms }) {
  const current = new URL(location);
  const page = new URL(`/universities/${encodeURIComponent(universityId)}`, PUBLIC_SITE);
  const issue = new URL(ISSUE_FORM);
  issue.searchParams.set("title", `[Data] ${universityName}`);
  issue.searchParams.set("university", universityName);
  issue.searchParams.set("university_id", universityId);
  issue.searchParams.set("language", language);

  const programKey = reviewed ? "admission_option" : "admission_program";
  const routeKey = reviewed ? "admission_application_route" : "admission_route";
  for (const [field, key] of [["program", programKey], ["route", routeKey]]) {
    const value = current.searchParams.get(key);
    const catalogProgram = !reviewed && field === "program";
    if (!value || !(catalogProgram ? legacyPrograms?.has(value) : /^[\w.:-]{1,180}$/.test(value))) continue;
    issue.searchParams.set(field, value);
    page.searchParams.set(key, value);
  }
  if (tab && TABS.has(tab)) {
    issue.searchParams.set("tab", tab.slice(4));
    page.hash = tab;
  }
  issue.searchParams.set("page_url", page.href);
  return issue.href;
}

/**
 * @param {{universityId: string, universityName: string, language: string, reviewed: boolean, legacyPrograms?: Set<string>}} university
 */
export function mountDataReport(university) {
  const anchor = document.querySelector("#detailDataReport");
  const tabs = document.querySelector(".d-tabs");
  if (!(anchor instanceof HTMLAnchorElement) || !tabs) return null;

  const update = () => {
    const selected = tabs.querySelector('[data-tab][aria-selected="true"]');
    anchor.href = buildDataReportUrl({
      ...university,
      location: window.location.href,
      tab: selected?.getAttribute("data-tab") || undefined,
    });
  };
  const listeners = new AbortController();
  const observer = new MutationObserver(update);
  observer.observe(tabs, { attributes: true, attributeFilter: ["aria-selected"], subtree: true });
  for (const event of ["focus", "pointerdown", "contextmenu", "click"]) {
    anchor.addEventListener(event, update, { signal: listeners.signal });
  }
  for (const event of ["popstate", APP_EVENTS.admissionContextChanged]) {
    window.addEventListener(event, update, { signal: listeners.signal });
  }
  update();
  return () => {
    observer.disconnect();
    listeners.abort();
  };
}
