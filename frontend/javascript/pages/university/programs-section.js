import { escapeHtml, markMotionEnter, motionPress } from "../../utils.js";
import { prefersReducedMotion } from "../../utils/runtime.js";
import { renderFilterTabs, renderKeepingFocus } from "../../components/tabs.js";
import { t } from "../../i18n.js";
import { applyPercentWidths } from "../../university-detail-helpers.js";
import { loadProfile } from "../../utils/persistence.js";
import { bindSearchFieldControls, renderSearchFieldHtml } from "../../utils/search-field.js";
import { matchesSearchQuery } from "../../utils/search-match.js";
import { formatStudyLevelCounts, trProgramName, unknownFieldText } from "../shared/data-labels.js";
import { programCardHtml, programSummaryText } from "./program-card.js";
import {
  getProgramLevelKeys,
  normalizeProgramLevelKey,
  renderProgramCoverage,
} from "./program-coverage.js";
import {
  matchSignalsToPrograms,
  normalizeSignalKey,
  renderResidualSignals,
  renderSignalRows,
  tokenizeName,
} from "./program-signals.js";

const programSearchQueryByUniversity = new Map();
const programOpenKeysByUniversity = new Map();
const programStudyLevelSelectionByUniversity = new Map();

function programMatchesStudyLevel(program, selectedLevelKey) {
  if (!selectedLevelKey || selectedLevelKey === "all") return true;
  return getProgramLevelKeys(program).includes(selectedLevelKey);
}

function getAvailableProgramLevels(programs) {
  const counts = new Map();
  programs.forEach((prog) => {
    const resolved = getProgramLevelKeys(prog);
    const seenForProg = new Set();
    resolved.forEach((l) => {
      const k = normalizeProgramLevelKey(l);
      if (!seenForProg.has(k)) {
        seenForProg.add(k);
        counts.set(k, (counts.get(k) || 0) + 1);
      }
    });
  });

  return formatStudyLevelCounts(counts, {
    mbaKey: "university.coverage.level.mba",
    professionalKey: "university.coverage.level.professional",
  });
}

function bindProgramCardEvents({
  container,
  university,
  universityKey,
  expandLabel,
  collapseLabel,
  coverageProgram,
  selectedProgram,
  programs,
  onProgramAdmissionSelected,
  admissionsData,
  profileMajor,
}) {
  const openKeys = programOpenKeysByUniversity.get(universityKey) || new Set();
  programOpenKeysByUniversity.set(universityKey, openKeys);
  const setToggleState = (button, card, body, isOpen) => {
    const title = card.querySelector(".program-card__title")?.textContent?.trim() || "";
    const label = `${isOpen ? collapseLabel : expandLabel}${title ? `: ${title}` : ""}`;
    body.getAnimations?.().forEach((animation) => animation.cancel());
    const from = body.getBoundingClientRect?.().height || 0;
    card.classList.toggle("is-open", isOpen);
    button.setAttribute("aria-expanded", isOpen ? "true" : "false");
    button.setAttribute("aria-label", label);
    body.inert = !isOpen;
    body.setAttribute("aria-hidden", String(!isOpen));
    if (isOpen) {
      body.removeAttribute("hidden");
    } else if (prefersReducedMotion() || !body.animate) {
      body.setAttribute("hidden", "");
    }
    if (prefersReducedMotion() || !body.animate) return;
    const to = isOpen ? body.scrollHeight : 0;
    if (from === to) return;
    const duration = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--motion-medium")) || 240;
    const animation = body.animate([
      { height: `${from}px`, opacity: isOpen ? 0 : 1 },
      { height: `${to}px`, opacity: isOpen ? 1 : 0 },
    ], { duration, easing: "ease-in-out" });
    if (!isOpen) animation.onfinish = () => {
      if (!card.classList.contains("is-open")) body.setAttribute("hidden", "");
    };
  };

  container.querySelectorAll("[data-program-toggle]").forEach((button) => {
    button.addEventListener("click", () => {
      const card = button.closest(".program-card");
      const body = card?.querySelector(".program-card__body");
      if (!card || !body) return;
      const wasOpen = card.classList.contains("is-open");
      setToggleState(button, card, body, !wasOpen);
      const key = card.getAttribute("data-program-key") || "";
      if (key && !wasOpen) openKeys.add(key);
      else openKeys.delete(key);
      if (!wasOpen) applyPercentWidths(card);
    });
  });

  container.querySelectorAll("[data-program-admission]").forEach((button) => {
    button.addEventListener("click", () => {
      const selected = programs.find((program) => String(program.id || program.source_name || program.name || "") === button.dataset.programAdmission);
      if (selected && typeof onProgramAdmissionSelected === "function") onProgramAdmissionSelected(selected);
    });
  });

  container.querySelectorAll("[data-program-level]").forEach((btn) => {
    btn.addEventListener("click", () => {
      motionPress(btn);
      const lvl = String(btn.getAttribute("data-program-level") || "").trim() || "all";
      programStudyLevelSelectionByUniversity.set(universityKey, lvl);
      renderKeepingFocus(container, "data-program-level", lvl, () => {
        renderProgramsSection({ admissionsData, container, university, profileMajor, coverageProgram, selectedProgram, onProgramAdmissionSelected });
      });
    });
  });
}

function bindProgramSearchEvents({ container, universityKey }) {
  const searchInput = container.querySelector("[data-program-search]");
  const searchClear = container.querySelector("[data-program-search-clear]");
  const searchEmpty = container.querySelector("[data-program-empty]");
  const searchForm = container.querySelector("[data-program-search-form]");
  const applyProgramFilter = () => {
    const rawQuery = searchInput ? searchInput.value : "";
    let visibleCount = 0;
    container.querySelectorAll(".program-card").forEach((card) => {
      const haystack = String(card.getAttribute("data-search") || "");
      const visible = matchesSearchQuery(haystack, rawQuery);
      if (visible) {
        card.removeAttribute("hidden");
        visibleCount += 1;
      } else {
        card.setAttribute("hidden", "");
      }
    });
    if (searchEmpty) {
      if (visibleCount > 0) searchEmpty.setAttribute("hidden", "");
      else searchEmpty.removeAttribute("hidden");
    }
  };
  searchForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    applyProgramFilter();
  });
  if (searchInput) {
    searchInput.value = programSearchQueryByUniversity.get(universityKey) || "";
    const clearSearch = () => {
      programSearchQueryByUniversity.set(universityKey, "");
      applyProgramFilter();
    };
    const controls = bindSearchFieldControls({
      input: searchInput,
      clearBtn: searchClear,
      onClear: clearSearch,
    });
    searchInput.addEventListener("input", () => {
      programSearchQueryByUniversity.set(universityKey, searchInput.value);
      applyProgramFilter();
    });
    applyProgramFilter();
    controls.sync();
  }
}

const programToken = (program) => String(program?.id || program?.source_name || program?.name || "").trim();

/** Returns a predicate for "this program is in the applicant's chosen field", by tag or by every name word. */
function majorMatcher(profileMajor) {
  const majorTokenSets = [
    tokenizeName(profileMajor),
    tokenizeName(trProgramName(profileMajor || "")),
  ].filter((tokens) => tokens.length);
  return (program) => {
    const tags = new Set(["major_tags", "majors", "applicable_majors"]
      .flatMap((key) => (Array.isArray(program[key]) ? program[key] : []))
      .map(normalizeSignalKey)
      .filter(Boolean));
    const nameTokens = new Set(tokenizeName(program.name));
    return majorTokenSets.some((tokens) =>
      tags.has(tokens.join(" ")) || tokens.every((token) => nameTokens.has(token)));
  };
}

/** Card data for every program, the selected one first, then field matches. */
function buildProgramItems(programs, { universityId, profileMajor, selectedProgram }) {
  const matchesMajor = majorMatcher(profileMajor);
  const selectedKey = programToken(selectedProgram);
  return programs.map((program, originalIdx) => {
    const title = trProgramName(program.name || "")
      || unknownFieldText("placeholder.field.program_name", "Program name");
    const summaryText = programSummaryText(program, universityId);
    return {
      program,
      originalIdx,
      key: normalizeSignalKey(program.source_name || program.name) || `program-${originalIdx}`,
      title,
      haystack: normalizeSignalKey(`${title} ${summaryText} ${program.name || ""} ${program.source_name || ""}`),
      isSelected: Boolean(selectedKey && selectedKey === programToken(program)),
      isMajorMatch: matchesMajor(program),
    };
  }).sort((a, b) => Number(b.isSelected) - Number(a.isSelected) || Number(b.isMajorMatch) - Number(a.isMajorMatch));
}

/** The level tab to show: the remembered one, else chosen from the selection, the profile, then bachelor. */
function activeProgramLevel(universityKey, availableLevels, selectedProgram) {
  const stored = programStudyLevelSelectionByUniversity.get(universityKey);
  if (stored) return stored;
  const offered = (key) => availableLevels.some((level) => level.key === key);
  const profileLevel = normalizeProgramLevelKey(loadProfile()?.studyLevel);
  const level = (selectedProgram && getProgramLevelKeys(selectedProgram).find(offered))
    || [profileLevel, "bachelor"].find(offered)
    || "all";
  programStudyLevelSelectionByUniversity.set(universityKey, level);
  return level;
}

function programSearchHtml() {
  return `
      <form class="admissions-programs__toolbar admissions-programs__toolbar--catalog" data-program-search-form>
        <div class="admissions-context__field">
          <label for="program-search-input">${escapeHtml(t("university.admissions.catalog.search_label", "Study option or subject"))}</label>
          ${renderSearchFieldHtml({
            tag: "span",
            size: "lg",
            wrapperClass: "program-search",
            id: "program-search-input",
            inputClass: "program-search__input",
            inputAttrs: "data-program-search",
            placeholder: t("university.programs.search_placeholder", "Search programs..."),
            clearClass: "program-search__clear",
            clearAttrs: "data-program-search-clear",
            clearLabel: t("university.programs.search_clear", "Clear search"),
          })}
        </div>
      </form>`;
}

const coverageHostHtml = (university, coverageProgram) => `<div data-program-coverage-host>${renderProgramCoverage(university?.coverage_by_program, coverageProgram)}</div>`;

/** Shown when the university publishes no program records, only a list of majors. */
function majorsOnlyHtml(university) {
  const majors = Array.isArray(university?.academics?.majors)
    ? university.academics.majors.map((major) => String(major || "").trim()).filter(Boolean)
    : [];
  return majors.length
    ? majors.map((major) => `<span class="ui-badge program-major-chip">${escapeHtml(trProgramName(major))}</span>`).join(" ")
    : `<div class="program-empty">${escapeHtml(unknownFieldText("placeholder.field.programs", "Programs"))}</div>`;
}

export function renderProgramsSection({
  admissionsData,
  container,
  university,
  profileMajor = "",
  coverageProgram = null,
  selectedProgram = null,
  onProgramAdmissionSelected = null,
}) {
  if (!container) return;

  const programs = Array.isArray(university?.academics?.programs)
    ? university.academics.programs.filter((program) => program && typeof program === "object")
    : [];
  const signalRows = Array.isArray(admissionsData?.programs)
    ? admissionsData.programs.filter((row) => row && typeof row === "object")
    : [];
  const programLevel = admissionsData?.program_level;
  const institutionWideOnly = String(programLevel?.kind || "").trim().toLowerCase() === "institution_wide_only";
  const universityKey = String(university?.id || "").trim();

  if (programs.length) {
    const { signalsByProgram, residualSignalRows } = matchSignalsToPrograms(programs, signalRows);
    const expandLabel = t("university.programs.expand", "Show details");
    const collapseLabel = t("university.programs.collapse", "Hide details");
    const items = buildProgramItems(programs, { universityId: university?.id, profileMajor, selectedProgram });
    const openKeys = programOpenKeysByUniversity.get(universityKey) || new Set();
    const availableLevels = getAvailableProgramLevels(programs);
    const activeLevelKey = activeProgramLevel(universityKey, availableLevels, selectedProgram);
    const hasLevelTabs = availableLevels.length > 1;
    const displayItems = hasLevelTabs
      ? items.filter((item) => programMatchesStudyLevel(item.program, activeLevelKey))
      : items;
    const levelFilterHtml = hasLevelTabs
      ? renderFilterTabs({
        label: t("university.programs.filter_by_level", "Filter programs by degree level"),
        attr: "data-program-level",
        activeKey: activeLevelKey,
        items: [
          { key: "all", label: `${t("university.programs.all_levels", "All levels")} (${programs.length})` },
          ...availableLevels.map((level) => ({ key: level.key, label: `${level.label} (${level.count})` })),
        ],
      })
      : "";
    const cardsHtml = displayItems.map((item, index) => {
      const isOpen = openKeys.has(item.key);
      return programCardHtml(item, {
        admissionsData,
        bodyId: `program-body-${index}`,
        institutionWideOnly,
        isOpen,
        signals: signalsByProgram.get(item.originalIdx) || [],
        toggleVerb: isOpen ? collapseLabel : expandLabel,
        universityId: university?.id,
      });
    }).join("");

    container.innerHTML = `
      ${levelFilterHtml}
      ${programSearchHtml()}
      <div class="program-list" role="list">
        ${cardsHtml}
      </div>
      <div class="program-empty" data-program-empty hidden>${escapeHtml(t("university.programs.no_results", "No programs match this search."))}</div>
      ${renderResidualSignals(residualSignalRows, admissionsData, institutionWideOnly)}
      ${coverageHostHtml(university, coverageProgram)}
    `;

    bindProgramCardEvents({
      container,
      university,
      universityKey,
      expandLabel,
      collapseLabel,
      coverageProgram,
      selectedProgram,
      programs,
      onProgramAdmissionSelected,
      admissionsData,
      profileMajor,
    });
    bindProgramSearchEvents({ container, universityKey });
  } else {
    container.innerHTML = `${majorsOnlyHtml(university)}${renderSignalRows(signalRows, admissionsData, institutionWideOnly)}${coverageHostHtml(university, coverageProgram)}`;
  }

  applyPercentWidths(container);
  markMotionEnter(container, ".program-card, .program-major-chip, .program-signal, .program-empty", { limit: 18, staggerMs: 18 });
}
