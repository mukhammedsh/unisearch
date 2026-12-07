import { stabilizeNumericRanges } from "../../utils.js";
import { html, raw } from "../../utils/html.js";
import { renderSearchFieldHtml } from "../../utils/search-field.js";
import { getCurrentLanguage, t, tFormat } from "../../i18n.js";
import { heroIcon } from "../../icons.js";
import { admissionsProgramLabel } from "./admissions-labels.js";
import { renderAdmissionsContext } from "./admissions-render.js";
import { renderStudyOptionOverview, renderStudyOptionSources, studyOverviewCoverage } from "./admissions-study-overview.js";
import { programRestriction } from "./admissions-context.js";
import {
  admissionsLabel,
  renderAdmissionsEmptyHtml,
  renderAdmissionsFailureHtml,
  renderAdmissionsLoadingHtml,
  renderSelectFieldHtml,
} from "./admissions-controls-render.js";

/**
 * Renders the static shell of the Programs tab (search/filter toolbar, suggestions, pinned card,
 * expandable study details host, program list, and pagination).
 * @param {{ search: string, filterMajor: string, filterLevel: string, majorOptions: Array<[string, string]>, levels: string[] }} params
 * @returns {object}
 */
export function renderProgramsShellHtml({ search, filterMajor, filterLevel, majorOptions, levels }) {
  const searchField = renderSearchFieldHtml({
    tag: "span",
    size: "lg",
    wrapperClass: "program-search",
    id: "admissionsSearch",
    inputClass: "program-search__input",
    value: search,
    placeholder: t("university.programs.search_placeholder"),
    clearLabel: t("university.programs.search_clear", "Clear search"),
  });
  const levelOptions = [["", admissionsLabel("all_levels")], ...levels.map((value) => [value, admissionsLabel(`level.${value}`)])];

  return html`<form class="admissions-programs__toolbar" id="admissionsSearchForm">
      <div class="admissions-context__field"><label for="admissionsSearch">${admissionsLabel("search_label")}</label>${raw(searchField)}</div>
      ${renderSelectFieldHtml({ id: "admissionsMajor", caption: admissionsLabel("major_label"), values: majorOptions, selected: filterMajor })}
      ${renderSelectFieldHtml({ id: "admissionsStudyLevel", caption: admissionsLabel("level_label"), values: levelOptions, selected: filterLevel })}
    </form><div id="admissionsProfileSuggestions" class="admissions-programs__suggestions" hidden></div><article id="admissionsSelectedProgram" class="program-card" hidden><div data-selected-program-heading></div><div class="program-card__select-actions" data-pinned-select-action></div></article>
    <section id="admissionsStudyDetails" class="admissions-study program-card__body" role="region" aria-labelledby="admissionsStudyTitle" hidden>
      <div class="admissions-context__heading sr-only"><h3 id="admissionsStudyTitle"></h3></div>
      <div class="program-card__body-inner">
      <div id="admissionsStudyOverview" class="admissions-programs__overview" data-study-overview></div>
      <div id="admissionsStudyInfo" class="admissions-programs__study-info" data-study-info></div>
      <div id="admissionsStudySources" class="admissions-programs__source-host" data-study-sources></div>
      </div>
    </section><div id="admissionsProgramList" class="admissions-programs__list program-list" role="list"></div>
    <div class="admissions-programs__pagination"><button type="button" id="admissionsPrevious" class="ui-btn ui-btn--sm">${raw(heroIcon("chevron-left", "ui-icon ui-icon--16"))}${admissionsLabel("previous")}</button><span id="admissionsProgramCount" class="admissions-programs__count" aria-live="polite"></span><button type="button" id="admissionsNext" class="ui-btn ui-btn--sm">${admissionsLabel("next")}${raw(heroIcon("chevron-right", "ui-icon ui-icon--16"))}</button></div>`;
}

/**
 * Renders the "Show all programs" reset chip when any program filter or search query is active.
 * @param {{ search?: string, filterLevel?: string, filterMajor?: string }} params
 * @returns {object}
 */
export function renderProfileSuggestionsHtml({ search = "", filterLevel = "", filterMajor = "" } = {}) {
  if (!search && !filterLevel && !filterMajor) return raw("");
  return html`<button type="button" class="ui-btn ui-btn--sm ui-btn--ghost" data-show-all-programs>${t("university.programs.entry.show_all")}</button>`;
}

/**
 * Renders the expandable toggle button header for a program card.
 * @param {object} option
 * @returns {object}
 */
export function renderProgramToggleHtml(option) {
  const { title, officialTitle, courseCode } = admissionsProgramLabel(option, { includeAward: true });
  const original = getCurrentLanguage() !== "eng" && title !== officialTitle ? officialTitle : "";
  const titleLower = title.toLowerCase();
  const officialLower = officialTitle.toLowerCase();
  const visibleAwards = (option.awards || []).filter((award) => {
    const awardLower = award.toLowerCase();
    return awardLower !== officialLower && awardLower !== titleLower && !titleLower.includes(`(${awardLower})`);
  });
  const levelLabels = option.levels.map((value) => admissionsLabel(`level.${value}`));
  const displayTitle = option.levels.length === 1 && title.startsWith(`${levelLabels[0]}: `)
    ? title.slice(levelLabels[0].length + 2)
    : title;
  const summary = courseCode ? tFormat("university.admissions.reading.mit_course_code", { code: courseCode }) : "";
  const restriction = programRestriction(option);

  return html`<button type="button" class="admissions-programs__option program-card__toggle" data-study-option="${option.id}" aria-expanded="false" aria-controls="admissionsStudyDetails">
      <span class="program-card__text"><span class="program-card__kicker">${[...levelLabels, ...visibleAwards].join(" · ")}</span><span class="admissions-programs__option-title program-card__title">${displayTitle}</span>${original ? html`<span class="admissions-programs__original" lang="en">${original}</span>` : ""}${summary ? html`<span class="program-card__summary">${summary}</span>` : ""}${restriction ? html`<span class="admissions-programs__restriction">${t(`university.programs.entry.${restriction}`)}</span>` : ""}</span>
      <span class="program-card__chevron" aria-hidden="true">${raw(heroIcon("chevron-down", "ui-icon ui-icon--16"))}</span></button>`;
}

/**
 * Renders the "Select for admission" / "Open admission" action and status badge for a program card.
 * @param {object} option
 * @param {string} selectedOptionId
 * @returns {object}
 */
export function renderProgramSelectActionHtml(option, selectedOptionId) {
  const title = stabilizeNumericRanges(admissionsProgramLabel(option, { includeAward: true }).title);
  const selected = option.id === selectedOptionId;
  const buttonText = admissionsLabel(selected ? "open_admission" : "select_program");
  const ariaLabel = title ? `${buttonText}: ${title}` : buttonText;
  const button = html`<button type="button" class="ui-btn ui-btn--sm program-card__admission-action${selected ? " is-selected-program" : ""}" data-select-study-option="${option.id}" aria-label="${ariaLabel}"><span>${buttonText}</span>${selected ? raw(heroIcon("chevron-right", "ui-icon ui-icon--16")) : ""}</button>`;
  if (!selected) return button;
  return html`${button}<span class="ui-badge ui-badge--accent program-card__selection-state" data-selected-study-option="${option.id}" role="status">${raw(heroIcon("check", "ui-icon ui-icon--14"))}${admissionsLabel("selected_for_admission")}</span>`;
}

/**
 * Renders the internal structure of a preview section mounted inside an unselected program card.
 * @returns {object}
 */
export function renderProgramPreviewBodyHtml() {
  return html`<div class="program-card__body-inner"><div class="admissions-programs__overview" data-study-overview></div>
      <div class="admissions-programs__study-info" data-study-info></div>
      <div class="admissions-programs__source-host" data-study-sources></div></div>`;
}

/**
 * Renders the list of standard program cards and optional disclosure for restricted/internal programs.
 * @param {Array<object>} items
 * @param {string} selectedOptionId
 * @returns {object}
 */
export function renderProgramListHtml(items, selectedOptionId) {
  if (!items.length) return renderAdmissionsEmptyHtml(admissionsLabel("no_options"));
  const optionCard = (option) => html`<article class="program-card" role="listitem">${renderProgramToggleHtml(option)}<div class="program-card__select-actions">${renderProgramSelectActionHtml(option, selectedOptionId)}</div></article>`;
  const restricted = items.filter((option) => programRestriction(option));
  const standard = items.filter((option) => !programRestriction(option));
  const restrictedBlock = restricted.length
    ? html`<div role="listitem"><details class="admissions-programs__restricted motion-disclosure"><summary>${t("university.programs.entry.restricted_options")} (${restricted.length})${raw(heroIcon("chevron-down", "admissions-disclosure-icon"))}</summary><div class="program-list" role="list">${restricted.map(optionCard)}</div></details></div>`
    : "";
  return html`${standard.map(optionCard)}${restrictedBlock}`;
}

/**
 * Renders the study overview slot inside an expanded program card.
 * @param {object|null} data
 * @param {string} status
 * @returns {object}
 */
export function renderStudyOverviewHtml(data, status) {
  if (status === "ready") return raw(renderStudyOptionOverview(data, { includeSources: false }));
  if (status === "loading") return renderAdmissionsLoadingHtml();
  return renderAdmissionsFailureHtml("context");
}

/**
 * Renders the study-info block inside an expanded program card.
 * @param {object|null} data
 * @param {string} status
 * @param {string[]} studyDomains
 * @returns {object}
 */
export function renderStudyInfoHtml(data, status, studyDomains) {
  if (status !== "ready" || !data?.selected_option) return raw("");
  return raw(renderAdmissionsContext(data, {
    // Study details never repeat the requirements match; it lives in the Admission tab's key facts.
    domains: studyDomains,
    presentation: "simple",
    programOnly: !data.selected_route,
    includeAssessment: false,
    overviewCoverage: !data.selected_route ? studyOverviewCoverage(data) : null,
    includeSourceNote: false,
  }));
}

/**
 * Renders the Sources disclosure host inside an expanded program card.
 * @param {object|null} data
 * @param {string} status
 * @param {boolean} includeStudyInfo
 * @returns {object}
 */
export function renderStudySourcesHtml(data, status, includeStudyInfo) {
  if (status !== "ready") return raw("");
  return raw(renderStudyOptionSources(data, { includeStudyInfo }));
}
