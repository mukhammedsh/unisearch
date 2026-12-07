// The expandable study-option cards: which are open, their previews, and the selected option's details.
import { API_BASE, stabilizeNumericRanges } from "../../utils.js";
import { prefersReducedMotion } from "../../utils/runtime.js";
import { setHtml } from "../../utils/html.js";
import { admissionsProgramLabel } from "./admissions-labels.js";
import { ADMISSIONS_TARGETS, admissionsRequest, buildPreviewContext } from "./admissions-context.js";
import { admissionsLabel } from "./admissions-controls-render.js";
import {
  renderProgramPreviewBodyHtml,
  renderProgramSelectActionHtml,
  renderProgramToggleHtml,
  renderStudyInfoHtml,
  renderStudyOverviewHtml,
  renderStudySourcesHtml,
} from "./admissions-programs-render.js";

/** Animates a body between two heights; a collapse passes `stillClosed` so a reopened card is not hidden. */
function animateStudyHeight(body, from, to, stillClosed = null) {
  body.getAnimations().forEach((animation) => animation.cancel());
  if (prefersReducedMotion() || from === to) {
    if (stillClosed) body.hidden = true;
    return;
  }
  const duration = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--motion-medium")) || 240;
  const animation = body.animate(
    [{ height: `${from}px`, opacity: stillClosed ? 1 : 0 }, { height: `${to}px`, opacity: stillClosed ? 0 : 1 }],
    { duration, easing: "ease-in-out" },
  );
  animation.onfinish = () => {
    if (stillClosed?.()) body.hidden = true;
  };
}

function updateBodyOpenState(body, open) {
  if (open) body.hidden = false;
  else if (!body.getAnimations().length) body.hidden = true;
  body.inert = !open;
  body.setAttribute("aria-hidden", String(!open));
}

export function moveToFront(items, id) {
  const index = items.findIndex((item) => item.id === id);
  if (index > 0) items.unshift(items.splice(index, 1)[0]);
}

const cancelAnimations = (element) => element.getAnimations?.().forEach((animation) => animation.cancel());

/**
 * Draws a details block. The selected option's "source and date" disclosure stays open across redraws.
 */
function createDetailsRenderer({ studyDetails, sourcesOpenOptionId, onRetryContext }) {
  let openOptionId = sourcesOpenOptionId;

  function renderStudyDetails(body, data, status, retry = onRetryContext) {
    const option = data?.selected_option;
    const optionId = String(option?.id || "");
    const studyInfo = body.querySelector("[data-study-info]");
    const sourceHost = body.querySelector("[data-study-sources]");
    const prevReferences = sourceHost.querySelector(".admissions-programs__references");
    const prevOptionId = body.dataset.renderedStudyOptionId || "";
    if (body === studyDetails && prevReferences && prevOptionId) {
      openOptionId = prevReferences.open
        ? prevOptionId
        : (openOptionId === prevOptionId ? "" : openOptionId);
    }
    const keepSourcesOpen = Boolean(optionId && (
      (body === studyDetails && openOptionId === optionId)
      || (prevReferences?.open && prevOptionId === optionId)
    ));
    if (optionId) body.dataset.renderedStudyOptionId = optionId;
    body.querySelector(".program-card__body-inner").insertBefore(studyInfo, sourceHost);
    const heading = body.querySelector("h3");
    if (heading) heading.textContent = stabilizeNumericRanges(option ? admissionsProgramLabel(option, { includeAward: true }).title : admissionsLabel("study_info"));
    const overview = body.querySelector("[data-study-overview]");
    setHtml(overview, renderStudyOverviewHtml(data, status));
    overview.querySelector("[data-admissions-retry]")?.addEventListener("click", retry);
    studyInfo.hidden = !setHtml(studyInfo, renderStudyInfoHtml(data, status, ADMISSIONS_TARGETS.admissionsStudyInfo)).trim();
    setHtml(sourceHost, renderStudySourcesHtml(data, status, !studyInfo.hidden));
    sourceHost.querySelector(".admissions-programs__references-body")?.append(studyInfo);
    const nextReferences = sourceHost.querySelector(".admissions-programs__references");
    if (nextReferences && optionId) {
      if (keepSourcesOpen) nextReferences.open = true;
      if (body === studyDetails) {
        nextReferences.addEventListener("toggle", () => {
          openOptionId = nextReferences.open ? optionId : "";
        });
      }
    }
  }

  return { render: renderStudyDetails, sourcesOpenOptionId: () => openOptionId };
}

/** Details blocks for open options other than the selected one, each loaded on demand. */
function createPreviewStore({ institutionId, getContext, isCurrentPage, isOpen, renderStudyDetails }) {
  const previews = new Map();
  let previewSerial = 0;

  function ensurePreview(option) {
    let entry = previews.get(option.id);
    if (entry) return entry;
    const body = document.createElement("section");
    body.id = `admissionsPreview${++previewSerial}`;
    body.className = "admissions-study program-card__body";
    body.setAttribute("role", "region");
    body.setAttribute("aria-label", admissionsProgramLabel(option).title);
    body.hidden = true;
    setHtml(body, renderProgramPreviewBodyHtml());
    entry = { body, abort: null, data: null };
    previews.set(option.id, entry);
    renderStudyDetails(body, null, "loading");
    return entry;
  }

  async function loadPreview(option, entry) {
    entry.abort?.abort();
    const request = entry.abort = new AbortController();
    entry.body.setAttribute("aria-busy", "true");
    try {
      const previewContext = buildPreviewContext(getContext(), option);
      const response = await fetch(`${API_BASE}/universities/${encodeURIComponent(institutionId)}/admissions-context`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: request.signal,
        body: JSON.stringify(admissionsRequest({}, previewContext, institutionId)),
      });
      if (!response.ok) throw new Error(`Study preview HTTP ${response.status}`);
      const data = await response.json();
      if (request !== entry.abort || previews.get(option.id) !== entry || !isOpen(option.id) || !isCurrentPage()) return;
      const height = entry.body.getBoundingClientRect().height;
      entry.data = data;
      entry.abort = null;
      renderStudyDetails(entry.body, data, "ready");
      entry.body.removeAttribute("aria-busy");
      animateStudyHeight(entry.body, height, entry.body.scrollHeight);
    } catch (error) {
      if (request.signal.aborted || request !== entry.abort || previews.get(option.id) !== entry || !isOpen(option.id) || !isCurrentPage()) return;
      console.warn(`Failed to preview study option "${option.id}":`, error);
      entry.abort = null;
      renderStudyDetails(entry.body, null, "error", () => void loadPreview(option, entry));
      entry.body.removeAttribute("aria-busy");
    }
  }

  const drop = (id) => {
    const entry = previews.get(id);
    entry?.abort?.abort();
    entry?.body.remove();
    previews.delete(id);
  };

  return {
    previews,
    ensure: ensurePreview,
    load: loadPreview,
    drop,
    dropAll: () => [...previews.keys()].forEach(drop),
  };
}

/**
 * @param {{
 *   institutionId: string,
 *   programs: HTMLElement,
 *   items: () => Array<object>,
 *   sourcesOpenOptionId: string,
 *   getContext: () => object,
 *   getResolved: () => object|null,
 *   getControlState: () => string|undefined,
 *   onRetryContext: () => void,
 *   isCurrentPage: () => boolean,
 * }} config `items` returns the listed options; the selected one is moved to its front.
 */
export function createStudyCards({
  institutionId,
  programs,
  items,
  sourcesOpenOptionId,
  getContext,
  getResolved,
  getControlState,
  onRetryContext,
  isCurrentPage,
}) {
  const studyDetails = programs.querySelector("#admissionsStudyDetails");
  const selectedProgramHost = programs.querySelector("#admissionsSelectedProgram");
  const pinnedSelectAction = selectedProgramHost.querySelector("[data-pinned-select-action]");
  const list = programs.querySelector("#admissionsProgramList");
  const openProgramIds = new Set(getContext().study_option_id ? [getContext().study_option_id] : []);
  const details = createDetailsRenderer({ studyDetails, sourcesOpenOptionId, onRetryContext });
  const store = createPreviewStore({
    institutionId,
    getContext,
    isCurrentPage,
    isOpen: (id) => openProgramIds.has(id),
    renderStudyDetails: details.render,
  });
  const { previews } = store;

  const findProgramCard = (id) => [...programs.querySelectorAll("[data-study-option]")]
    .find((button) => button.dataset.studyOption === id)?.closest(".program-card") || null;

  function renderSelection(status = getControlState()) {
    const selectedId = getContext().study_option_id;
    const option = getResolved()?.selected_option || items().find((row) => row.id === selectedId);
    const selectedButton = [...list.querySelectorAll("[data-study-option]")].find((button) => button.dataset.studyOption === selectedId);
    selectedProgramHost.hidden = !selectedId || Boolean(selectedButton);
    const heading = selectedProgramHost.querySelector("[data-selected-program-heading]");
    if (selectedProgramHost.hidden) {
      heading.replaceChildren();
      pinnedSelectAction.replaceChildren();
    } else {
      if (heading.querySelector("[data-study-option]")?.dataset.studyOption !== option?.id) {
        setHtml(heading, option ? renderProgramToggleHtml(option) : "");
      }
      setHtml(pinnedSelectAction, option ? renderProgramSelectActionHtml(option, selectedId) : "");
    }
    const selectedCard = findProgramCard(selectedId);
    if (selectedCard) {
      const parentList = selectedCard.parentElement;
      if (parentList?.classList.contains("program-list") && parentList.firstElementChild !== selectedCard) parentList.prepend(selectedCard);
      moveToFront(items(), selectedId);
      selectedCard.querySelector(".program-card__select-actions").before(studyDetails);
      const restrictionDisclosure = selectedButton?.closest(".admissions-programs__restricted");
      if (restrictionDisclosure) restrictionDisclosure.open = true;
    } else {
      selectedProgramHost.insertBefore(studyDetails, pinnedSelectAction);
    }
    const selectedOpen = Boolean(selectedCard && openProgramIds.has(selectedId));
    updateBodyOpenState(studyDetails, selectedOpen);
    for (const [id, entry] of previews) {
      if (id === selectedId) {
        store.drop(id);
        continue;
      }
      const card = findProgramCard(id);
      if (!card) continue;
      card.querySelector(".program-card__select-actions").before(entry.body);
      updateBodyOpenState(entry.body, openProgramIds.has(id));
    }
    programs.querySelectorAll("[data-study-option]").forEach((button) => {
      const id = button.dataset.studyOption;
      const open = openProgramIds.has(id);
      button.setAttribute("aria-expanded", String(open));
      if (!open) button.removeAttribute("aria-controls");
      else button.setAttribute("aria-controls", id === selectedId ? studyDetails.id : previews.get(id)?.body.id || "");
      const card = button.closest(".program-card");
      card.classList.toggle("is-open", open);
      const action = card.querySelector(".program-card__select-actions");
      if (action && Boolean(action.querySelector("[data-selected-study-option]")) !== (id === selectedId)) {
        const cardOption = items().find((row) => row.id === id) || option;
        if (cardOption) setHtml(action, renderProgramSelectActionHtml(cardOption, selectedId));
      }
    });
    selectedProgramHost.classList.toggle("is-open", selectedOpen && selectedCard === selectedProgramHost);
    if (status === "loading") studyDetails.setAttribute("aria-busy", "true");
    else studyDetails.removeAttribute("aria-busy");
  }

  function collapse(button, id) {
    openProgramIds.delete(id);
    const body = id === getContext().study_option_id ? studyDetails : previews.get(id)?.body;
    const preview = previews.get(id);
    preview?.abort?.abort();
    if (preview) preview.abort = null;
    button.setAttribute("aria-expanded", "false");
    button.removeAttribute("aria-controls");
    button.closest(".program-card").classList.remove("is-open");
    body.inert = true;
    body.setAttribute("aria-hidden", "true");
    animateStudyHeight(body, body.getBoundingClientRect().height, 0, () => !openProgramIds.has(id));
  }

  function expand(option) {
    const id = option.id;
    const isSelected = id === getContext().study_option_id;
    openProgramIds.add(id);
    const preview = isSelected ? null : store.ensure(option);
    const body = preview?.body || studyDetails;
    const wasHidden = body.hidden;
    if (!preview) details.render(body, getResolved(), getControlState());
    else if (!preview.data && !preview.abort) {
      details.render(body, null, "loading");
      void store.load(option, preview);
    }
    renderSelection(isSelected ? getControlState() : "ready");
    animateStudyHeight(body, wasHidden ? 0 : body.getBoundingClientRect().height, body.scrollHeight);
  }

  return {
    isOpen: (id) => openProgramIds.has(id),
    toggle(button, option) {
      if (openProgramIds.has(option.id)) collapse(button, option.id);
      else expand(option);
    },
    closeAll() {
      openProgramIds.clear();
      store.dropAll();
    },
    renderSelection,
    renderSelectedDetails: (data, status) => details.render(studyDetails, data, status),
    /** Takes the details block out of the list before the list is replaced. */
    detachFromList() {
      cancelAnimations(studyDetails);
      previews.forEach((entry) => cancelAnimations(entry.body));
      selectedProgramHost.insertBefore(studyDetails, pinnedSelectAction);
      selectedProgramHost.hidden = !getContext().study_option_id;
    },
    forgetUnlisted(listed) {
      for (const [id, entry] of previews) {
        if (listed.some((option) => option.id === id)) continue;
        entry.abort?.abort();
        previews.delete(id);
        openProgramIds.delete(id);
      }
    },
    prepareSelectionTransition(option, { expand: open = true } = {}) {
      const previousId = getContext().study_option_id;
      const previousOption = getResolved()?.selected_option || items().find((row) => row.id === previousId);
      const changed = previousId && previousId !== option.id;
      const keepPreviousOpen = changed && openProgramIds.has(previousId)
        && items().some((row) => row.id === previousId) && previousOption;
      const previousPreview = keepPreviousOpen ? store.ensure(previousOption) : null;
      if (changed && !keepPreviousOpen) openProgramIds.delete(previousId);
      store.drop(option.id);
      cancelAnimations(studyDetails);
      if (open) openProgramIds.add(option.id);
      else openProgramIds.delete(option.id);
      return { previousOption, previousPreview };
    },
    loadPreview: (option, entry) => { if (entry) void store.load(option, entry); },
    reset(selectedOptionId) {
      store.dropAll();
      cancelAnimations(studyDetails);
      openProgramIds.clear();
      if (selectedOptionId) openProgramIds.add(selectedOptionId);
    },
    sourcesOpenOptionId: details.sourcesOpenOptionId,
    dispose() {
      previews.forEach((entry) => {
        entry.abort?.abort();
        cancelAnimations(entry.body);
      });
      cancelAnimations(studyDetails);
    },
  };
}
