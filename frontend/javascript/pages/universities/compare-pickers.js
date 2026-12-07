/* frontend/javascript/pages/universities/compare-pickers.js */
// Modal pickers of the comparison: the university switcher shared by both comparison views, and the reviewed
// comparison's program picker.
import { API_BASE, debounce, loadProfileForApi, replayMotion } from "../../utils.js";
import { loadStaticCatalog } from "../../utils/static-snapshot.js";
import { bindSearchFieldControls, renderSearchFieldHtml } from "../../utils/search-field.js";
import { filterUniversitySearchEntries } from "./snapshot-filter.js";
import { escapeHtml, escapeHtmlAttr } from "../../utils/format.js";
import { getCurrentLanguage, t, tFormat } from "../../i18n.js";
import { heroIcon } from "../../icons.js";
import { bindDialogDismiss, closeDialog, openDialog, settleDialogMotion } from "../../components/dialog.js";
import { renderFilterTabs } from "../../components/tabs.js";
import { setupSlidingIndicator } from "../../utils/selects.js";
import { formatUiNumber } from "../shared/ui-format.js";
import { compareLocationText, compareUniversityName, fetchCompareStudyOptions, soleCompatibleRoute } from "./compare-helpers.js";
import { programProfileSuggestions } from "../university/admissions-controller.js";
import { admissionsProgramLabel } from "../university/admissions-render.js";
import { catalogLabel, columnScope, hasSelection, isMismatched, label, readColumnContext, routeLabel } from "./compare-reviewed-column.js";

const PICKER_LEVELS = ["preparation", "undergraduate", "masters", "doctoral", "professional", "residency", "non_degree"];

function createPickerDialog({ labelledBy, trigger, onClose } = {}) {
  const dialog = document.createElement("dialog");
  dialog.className = "ui-dialog ui-dialog--sheet compare-picker motion-top-layer";
  dialog.setAttribute("closedby", "any");
  dialog.setAttribute("aria-labelledby", labelledBy);
  bindDialogDismiss(dialog);
  dialog.addEventListener("close", () => {
    onClose?.();
    // Removed once its fade-out has finished, so the exit is not cut off.
    void settleDialogMotion(dialog).then(() => { if (!dialog.open) dialog.remove(); });
    if (trigger?.isConnected) trigger.focus();
  });
  return dialog;
}

function pickerPanelHtml({ titleId, title, subtitle = "", body }) {
  const close = label("picker.close");
  return `<header class="ui-dialog__header">
      <div class="ui-dialog__heading">
        <h2 class="ui-dialog__title" id="${escapeHtmlAttr(titleId)}">${escapeHtml(title)}</h2>
        ${subtitle ? `<p class="ui-dialog__description">${escapeHtml(subtitle)}</p>` : ""}
      </div>
      <button type="button" class="ui-btn ui-btn--icon ui-btn--ghost ui-dialog__close" data-dialog-close aria-label="${escapeHtmlAttr(close)}" title="${escapeHtmlAttr(close)}">${heroIcon("x-mark", "ui-icon ui-icon--18")}</button>
    </header>
    <div class="ui-dialog__body compare-picker__body">${body}</div>`;
}

function pickerSearchHtml({ inputId, placeholder, value = "" }) {
  return renderSearchFieldHtml({
    tag: "form",
    size: "lg",
    wrapperClass: "compare-picker__search",
    wrapperAttrs: 'data-picker-search role="search"',
    leadingHtml: `<label class="sr-only" for="${escapeHtmlAttr(inputId)}">${escapeHtml(placeholder)}</label>`,
    id: inputId,
    value,
    placeholder,
    clearLabel: t("universities.search_clear", "Clear search"),
  });
}

function pickerStateHtml(status, retryAttr) {
  if (status === "error") {
    return `<div class="compare-picker__state" role="alert"><p>${escapeHtml(catalogLabel("load_error"))}</p><button type="button" class="ui-btn ui-btn--sm compare-reviewed__button" ${retryAttr}>${escapeHtml(catalogLabel("retry"))}</button></div>`;
  }
  return `<div class="compare-picker__state" role="status"><span class="ui-spinner ui-spinner--lg" aria-hidden="true"></span><span>${escapeHtml(catalogLabel("loading"))}</span></div>`;
}

// In-place university switcher modal shared by both reviewed and earlier-format comparison views.
export function openUniversitySwapDialog({ currentUni, otherId = "", trigger, reviewedOnly = true, onChoose }) {
  let request = null;
  let search = "";
  let status = "loading";
  let entries = [];
  const dialog = createPickerDialog({
    labelledBy: "compareSwapTitle",
    trigger,
    onClose: () => request?.abort(),
  });

  const resultsHtml = () => {
    if (status === "error" || status === "loading") return pickerStateHtml(status, "data-swap-retry");
    const filtered = filterUniversitySearchEntries(entries, search, {
      extraNames: (card) => [compareUniversityName(card), compareLocationText(card)],
    });
    if (!filtered.length) return `<p class="compare-picker__state">${escapeHtml(t("universities.compare.swap_empty"))}</p>`;
    return `<ul class="compare-picker__list">${filtered.map((entry) => {
      const item = entry.card;
      const location = compareLocationText(item);
      return `<li><button type="button" class="compare-picker__option" data-swap-option="${escapeHtmlAttr(item.id)}">
        <span class="compare-picker__option-text"><strong>${escapeHtml(compareUniversityName(item))}</strong>${location ? `<small>${escapeHtml(location)}</small>` : ""}</span>
      </button></li>`;
    }).join("")}</ul>`;
  };

  const renderResults = () => {
    const results = dialog.querySelector("[data-swap-results]");
    if (results) results.innerHTML = resultsHtml();
  };

  async function loadUniversities() {
    request?.abort();
    const current = request = new AbortController();
    status = "loading";
    renderResults();
    try {
      const lang = getCurrentLanguage() || "eng";
      const staticCatalog = await loadStaticCatalog(lang, { signal: current.signal }).catch((err) => {
        if (err?.name === "AbortError") throw err;
        return null;
      });
      let rawEntries;
      if (staticCatalog) {
        rawEntries = staticCatalog.items;
      } else {
        const response = await fetch(`${API_BASE}/universities?limit=200&lang=${encodeURIComponent(lang)}`, { signal: current.signal });
        if (!response.ok) throw new Error(`Failed to load universities: ${response.status}`);
        const data = await response.json();
        rawEntries = (Array.isArray(data?.items) ? data.items : []).map((card) => ({ card }));
      }
      if (current !== request) return;
      const currentId = String(currentUni?.id || "");
      const excludedId = String(otherId || "");
      entries = rawEntries.filter((entry) => {
        const item = entry?.card;
        if (!item || item.id == null) return false;
        const isReviewed = item?.admissions_catalog?.availability === "reviewed";
        if (reviewedOnly ? !isReviewed : isReviewed) return false;
        const id = String(item.id);
        return id !== currentId && id !== excludedId;
      });
      status = "ready";
    } catch (error) {
      if (current.signal.aborted || current !== request) return;
      console.error("Failed to load university swap options:", error);
      status = "error";
    }
    renderResults();
  }

  dialog.addEventListener("click", (event) => {
    const target = event.target.closest("button");
    if (!target) return;
    if (target.matches("[data-swap-retry]")) void loadUniversities();
    else if (target.matches("[data-swap-option]")) {
      const selected = entries.find((entry) => String(entry.card.id) === target.dataset.swapOption)?.card;
      if (selected) {
        void closeDialog(dialog);
        void onChoose?.(selected);
      }
    }
  });
  dialog.addEventListener("input", (event) => {
    if (event.target.id !== "compareSwapSearch") return;
    search = event.target.value.trim();
    renderResults();
  });
  dialog.addEventListener("submit", (event) => {
    event.preventDefault();
  });

  document.body.append(dialog);
  dialog.innerHTML = pickerPanelHtml({
    titleId: "compareSwapTitle",
    title: tFormat("universities.compare.swap_title", { name: compareUniversityName(currentUni) }),
    body: `${pickerSearchHtml({ inputId: "compareSwapSearch", placeholder: t("universities.compare.swap_search") })}<div class="compare-picker__results" data-swap-results>${resultsHtml()}</div>`,
  });
  const swapInput = dialog.querySelector("#compareSwapSearch");
  bindSearchFieldControls({
    input: swapInput,
    clearBtn: dialog.querySelector(".compare-picker__search .ui-search__clear"),
    onClear: () => {
      search = "";
      renderResults();
    },
  });
  openDialog(dialog);
  swapInput?.focus();
  void loadUniversities();
  return dialog;
}

function programOptionHtml(option, currentOption) {
  const program = admissionsProgramLabel(option);
  const selected = option.id === currentOption;
  const meta = [...(option.levels || []).map((level) => catalogLabel(`level.${level}`)), ...(option.awards || [])].join(" · ");
  return `<li><button type="button" class="compare-picker__option" data-picker-option="${escapeHtmlAttr(option.id)}"${selected ? ' aria-current="true"' : ""}>
    <span class="compare-picker__option-text"><strong>${escapeHtml(program.title)}</strong>${program.title !== program.officialTitle ? `<small lang="en">${escapeHtml(program.officialTitle)}</small>` : ""}${meta ? `<small>${escapeHtml(meta)}</small>` : ""}</span>
    ${selected ? heroIcon("check", "ui-icon ui-icon--16") : ""}
  </button></li>`;
}

function programListHtml(picker, currentOption) {
  if (picker.status === "error" || (picker.status === "loading" && !picker.items.length)) return pickerStateHtml(picker.status, "data-picker-retry");
  if (!picker.items.length) return `<p class="compare-picker__state">${escapeHtml(catalogLabel("no_options"))}</p>`;
  const more = picker.items.length < picker.total
    ? `<button type="button" class="ui-btn ui-btn--sm compare-reviewed__button compare-picker__more" data-picker-more${picker.status === "loading" ? " disabled" : ""}>${escapeHtml(label("picker.more"))}</button>` : "";
  return `<ul class="compare-picker__list">${picker.items.map((option) => programOptionHtml(option, currentOption)).join("")}</ul>${more}`;
}

function programsStepHtml({ column, picker, levels, currentOption, usingShared }) {
  return `
  ${column.sharedRoute ? `<button type="button" class="compare-picker__option compare-picker__option--shared" data-picker-shared${usingShared ? ' aria-current="true"' : ""}>
    <span class="compare-picker__option-text"><strong>${escapeHtml(label("scope.institution"))}</strong><small>${escapeHtml(label("scope.institution_meta"))}</small></span>
    ${usingShared ? heroIcon("check", "ui-icon ui-icon--16") : ""}
  </button>` : ""}
  ${pickerSearchHtml({ inputId: "comparePickerSearch", placeholder: label("picker.search"), value: picker.search })}
  ${levels.length > 1 ? renderFilterTabs({
    label: catalogLabel("level_label"),
    attr: "data-picker-level",
    activeKey: picker.level,
    items: ["", ...levels].map((level) => ({ key: level, label: level ? catalogLabel(`level.${level}`) : catalogLabel("all_levels") })),
    className: "compare-picker__levels",
  }) : ""}
  <p class="compare-picker__count" aria-live="polite" data-picker-count>${picker.status === "ready" ? escapeHtml(tFormat("universities.compare.reviewed.picker.count", { total: formatUiNumber(picker.total) })) : ""}</p>
  <div class="compare-picker__results" data-picker-results>${programListHtml(picker, currentOption)}</div>`;
}

function routesStepHtml(resolved) {
  const program = admissionsProgramLabel(resolved.selected_option);
  return `<button type="button" class="ui-btn ui-btn--sm ui-btn--ghost compare-reviewed__button compare-reviewed__button--quiet compare-picker__back" data-picker-back>${heroIcon("arrow-left", "ui-icon ui-icon--16")}<span>${escapeHtml(label("picker.back"))}</span></button>
    <p class="compare-picker__intro">${escapeHtml(tFormat("universities.compare.reviewed.picker.routes_intro", { program: program.title }))}</p>
    <ul class="compare-picker__list">${resolved.available_routes.map((route) => `<li><button type="button" class="compare-picker__option" data-picker-route="${escapeHtmlAttr(route.id)}">
      <span class="compare-picker__option-text"><strong>${escapeHtml(routeLabel(route))}</strong>${(route.levels || []).length ? `<small>${escapeHtml(route.levels.map((level) => catalogLabel(`level.${level}`)).join(" · "))}</small>` : ""}</span>
    </button></li>`).join("")}</ul>`;
}

// Program picker: a modal dialog with search, study-level filters and the program list; a program with several
// application routes asks for the route in the same dialog before the column changes.
export function openPicker({ column, trigger, onApply }) {
  const suggestions = programProfileSuggestions(loadProfileForApi());
  const offeredLevels = new Set(column.university?.admissions_catalog?.study_levels || []);
  const levels = PICKER_LEVELS.filter((level) => offeredLevels.has(level));
  const picker = {
    search: "",
    level: levels.includes(suggestions.level) ? suggestions.level : "",
    page: 1,
    items: [],
    total: 0,
    status: "loading",
    step: "programs",
    pending: null,
    pendingContext: null,
    request: null,
  };
  const dialog = createPickerDialog({
    labelledBy: "comparePickerTitle",
    trigger,
    onClose: () => picker.request?.abort(),
  });
  if (columnScope(column) === "route") {
    picker.step = "routes";
    picker.pending = column.resolved;
    picker.pendingContext = column.context;
  }
  const currentOption = column.resolved?.selected_option?.id || column.context.study_option_id || "";
  const usingShared = !hasSelection(column.context) || (!column.context.study_option_id && column.context.application_route_id === column.sharedRoute?.id);

  const render = ({ keepSearchFocus = false, animate = false } = {}) => {
    const body = picker.step === "routes" ? routesStepHtml(picker.pending) : picker.step === "applying"
      ? pickerStateHtml("loading", "")
      : programsStepHtml({ column, picker, levels, currentOption, usingShared });
    dialog.innerHTML = pickerPanelHtml({
      titleId: "comparePickerTitle",
      title: label("picker.title"),
      subtitle: compareUniversityName(column.university),
      body,
    });
    const searchInput = dialog.querySelector("#comparePickerSearch");
    if (searchInput) {
      bindSearchFieldControls({
        input: searchInput,
        clearBtn: dialog.querySelector(".compare-picker__search .ui-search__clear"),
        onClear: () => {
          picker.search = "";
          picker.request?.abort();
          void loadPrograms();
        },
      });
    }
    setupSlidingIndicator(dialog.querySelector(".compare-picker__levels"), ".ui-tabs__tab");
    if (animate) replayMotion(dialog.querySelector(".compare-picker__body"), "motion-panel-enter");
    if (keepSearchFocus && searchInput) {
      searchInput.focus();
      searchInput.setSelectionRange(searchInput.value.length, searchInput.value.length);
    }
  };

  const renderResults = () => {
    const results = dialog.querySelector("[data-picker-results]");
    if (!results) return;
    results.innerHTML = programListHtml(picker, currentOption);
    const count = dialog.querySelector("[data-picker-count]");
    if (count) count.textContent = picker.status === "ready" ? tFormat("universities.compare.reviewed.picker.count", { total: formatUiNumber(picker.total) }) : "";
  };

  async function loadPrograms({ append = false, animate = false } = {}) {
    picker.request?.abort();
    const request = picker.request = new AbortController();
    picker.status = "loading";
    if (!append) { picker.items = []; picker.page = 1; }
    renderResults();
    try {
      const data = await fetchCompareStudyOptions(column.id, { search: picker.search, page: picker.page, study_level: picker.level }, { apiBase: API_BASE, signal: request.signal });
      if (request !== picker.request) return;
      picker.items = append ? [...picker.items, ...data.items] : data.items;
      picker.total = data.total;
      picker.status = "ready";
    } catch (error) {
      if (request.signal.aborted || request !== picker.request) return;
      console.warn("Failed to load comparison study options:", error);
      picker.status = "error";
    }
    if (picker.step === "programs") {
      renderResults();
      if (animate) replayMotion(dialog.querySelector("[data-picker-results]"), "motion-panel-enter");
    }
  }

  async function chooseProgram(option) {
    picker.request?.abort();
    picker.step = "applying";
    render();
    const context = {
      ...column.context,
      study_option_id: option.id,
      application_route_id: "",
      study_level: option.levels.length === 1 ? option.levels[0] : picker.level || column.context.study_level || "",
    };
    try {
      let resolved = await readColumnContext(column.id, context);
      if (!dialog.open) return;
      const sole = soleCompatibleRoute(resolved, context);
      if (sole) {
        context.application_route_id = sole.id;
        resolved = await readColumnContext(column.id, context);
        if (!dialog.open) return;
      }
      if (!resolved.selected_route && resolved.available_routes?.length > 1 && !isMismatched(resolved)) {
        picker.pending = resolved;
        picker.pendingContext = context;
        picker.step = "routes";
        render({ animate: true });
        dialog.querySelector("[data-picker-route]")?.focus();
        return;
      }
      onApply(context, resolved);
      void closeDialog(dialog);
    } catch (error) {
      if (!dialog.open) return;
      console.warn("Failed to apply comparison program:", error);
      picker.step = "programs";
      picker.status = "error";
      render();
    }
  }

  async function chooseRoute(routeId) {
    const context = { ...picker.pendingContext, application_route_id: routeId };
    picker.step = "applying";
    render();
    try {
      const resolved = await readColumnContext(column.id, context);
      if (!dialog.open) return;
      onApply(context, resolved);
      void closeDialog(dialog);
    } catch (error) {
      if (!dialog.open) return;
      console.warn("Failed to apply comparison route:", error);
      picker.step = "routes";
      render();
    }
  }

  const searchLater = debounce(() => { void loadPrograms(); }, 250);

  dialog.addEventListener("click", (event) => {
    const target = event.target.closest("button");
    if (!target) return;
    if (target.matches("[data-picker-shared]")) { onApply(null, null); void closeDialog(dialog); }
    else if (target.matches("[data-picker-level]")) {
      const levelChanged = picker.level !== target.dataset.pickerLevel;
      picker.level = target.dataset.pickerLevel;
      dialog.querySelectorAll("[data-picker-level]").forEach((button) => button.setAttribute("aria-pressed", String(button === target)));
      void loadPrograms({ animate: levelChanged });
    } else if (target.matches("[data-picker-more]")) { picker.page += 1; void loadPrograms({ append: true }); }
    else if (target.matches("[data-picker-retry]")) void loadPrograms();
    else if (target.matches("[data-picker-back]")) {
      picker.step = "programs";
      render({ keepSearchFocus: true, animate: true });
    }
    else if (target.matches("[data-picker-route]")) void chooseRoute(target.dataset.pickerRoute);
    else if (target.matches("[data-picker-option]")) {
      const option = picker.items.find((item) => item.id === target.dataset.pickerOption);
      if (option) void chooseProgram(option);
    }
  });
  dialog.addEventListener("input", (event) => {
    if (event.target.id !== "comparePickerSearch") return;
    picker.search = event.target.value.trim();
    picker.request?.abort();
    searchLater();
  });
  dialog.addEventListener("submit", (event) => {
    event.preventDefault();
    void loadPrograms();
  });

  document.body.append(dialog);
  render();
  openDialog(dialog);
  (dialog.querySelector("#comparePickerSearch") || dialog.querySelector("[data-picker-route]"))?.focus();
  void loadPrograms();
  return dialog;
}
