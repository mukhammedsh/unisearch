import { escapeHtml, getFlagImg } from "./format.js";
import { safeFocus } from "./runtime.js";
import { heroIcon } from "../icons.js";
import { t } from "../i18n.js";
import {
  bindSearchFieldControls,
  createSearchFieldElement,
  isImeComposingEnter,
  syncSearchClearButton,
} from "./search-field.js";
import { matchesSearchQuery } from "./search-match.js";

let customSelectGlobalClickBound = false;

/**
 * Closes a custom select panel. `open-up` is kept on purpose: the closing panel exits toward its
 * trigger, and the next open recalculates the direction.
 * @param {Element} wrapper
 */
function closeCustomSelectWrapper(wrapper) {
  wrapper.classList.remove("open");
  const trigger = wrapper.querySelector(".custom-select-trigger");
  if (trigger) trigger.setAttribute("aria-expanded", "false");
  wrapper.querySelectorAll(".custom-option.is-highlighted").forEach((node) => node.classList.remove("is-highlighted"));
}

function bindCustomSelectGlobalClick() {
  if (customSelectGlobalClickBound || typeof document === "undefined") return;
  customSelectGlobalClickBound = true;
  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    document.querySelectorAll(".custom-select-wrapper.open").forEach((wrapper) => {
      if (!wrapper.contains(target)) closeCustomSelectWrapper(wrapper);
    });
  });
}

function getSelectLabel(select) {
  const associatedLabel = Array.from(select.labels || [])
    .map((label) => label.querySelector("[data-i18n]")?.textContent?.trim() || label.textContent?.trim())
    .find(Boolean);
  return select.getAttribute("aria-label") || select.getAttribute("title") || associatedLabel || select.name || "";
}

function ensureSelectWrapper(select) {
  let wrapper = select.parentNode;
  const alreadyWrapped = wrapper && wrapper.classList.contains("custom-select-wrapper");
  if (!alreadyWrapped) {
    wrapper = document.createElement("div");
    wrapper.classList.add("custom-select-wrapper");
    select.parentNode.insertBefore(wrapper, select.nextSibling);
    wrapper.appendChild(select);
  }
  wrapper.classList.toggle("custom-select-wrapper--sm", select.classList.contains("ui-select--sm"));
  wrapper.classList.toggle("custom-select-wrapper--lg", select.classList.contains("ui-select--lg"));
  select.classList.add("u-select-hidden");
  select.tabIndex = -1;
  select.setAttribute("aria-hidden", "true");
  return wrapper;
}

function setupCustomSelectElements(select, wrapper, selectId, isLanguageSelect) {
  let trigger = wrapper.querySelector(".custom-select-trigger");
  if (!trigger) {
    trigger = document.createElement("button");
    trigger.type = "button";
    trigger.classList.add("custom-select-trigger");
    wrapper.appendChild(trigger);
  } else if (trigger.tagName === "BUTTON" && !trigger.getAttribute("type")) {
    trigger.setAttribute("type", "button");
  }
  if (isLanguageSelect) {
    wrapper.classList.add("custom-select-wrapper--language");
    trigger.classList.add("custom-select-trigger--language");
  }

  let customOptions = wrapper.querySelector(".custom-options");
  if (!customOptions) {
    customOptions = document.createElement("div");
    customOptions.classList.add("custom-options");
    wrapper.appendChild(customOptions);
  }

  const popupId = customOptions.id || `custom-options-${selectId}`;
  customOptions.id = popupId;

  const searchable = select.dataset.searchable === "true";
  let optionList = searchable ? customOptions.querySelector(".custom-select-option-list") : null;
  if (searchable && !optionList) {
    optionList = document.createElement("div");
    optionList.className = "custom-select-option-list";
  }
  const listboxId = searchable ? `${popupId}-listbox` : popupId;
  if (optionList) {
    optionList.id = listboxId;
    optionList.setAttribute("role", "listbox");
    customOptions.setAttribute("role", "presentation");
  } else {
    customOptions.setAttribute("role", "listbox");
  }

  let searchField = searchable ? customOptions.querySelector(".custom-select-search-field") : null;
  let searchInput = searchable ? customOptions.querySelector(".custom-select-search") : null;
  let searchClearBtn = searchable ? searchField?.querySelector(".ui-search__clear") || null : null;
  if (searchable && (!searchField || !searchInput)) {
    const created = createSearchFieldElement({
      size: "sm",
      wrapperClass: "custom-select-search-field",
      inputClass: "custom-select-search",
      clearLabel: t("universities.search_clear", "Clear search"),
    });
    searchField = created.wrapper;
    searchInput = created.input;
    searchClearBtn = created.clearBtn;
  }

  return { trigger, customOptions, optionList, searchField, searchInput, searchClearBtn, listboxId };
}

/**
 * Reveal and place a custom-select dropdown panel within clipping ancestors and
 * the visual viewport. Ancestor bounds are measured while the panel is still
 * `display: none` so an unpositioned menu cannot distort scroll geometry; then
 * `.open` is applied to read the panel's true rendered height before deciding
 * whether to flip upward (`open-up`).
 *
 * @param {HTMLElement} trigger
 * @param {HTMLElement} wrapper
 * @param {HTMLElement} panel
 * @returns {boolean} True when the panel should open upward.
 */
function openAndPositionSelectPanel(trigger, wrapper, panel) {
  if (typeof trigger.getBoundingClientRect !== "function") {
    wrapper.classList.add("open");
    return false;
  }

  const triggerRect = trigger.getBoundingClientRect();
  const viewport = window.visualViewport;
  let top = viewport?.offsetTop ?? 0;
  let bottom = top + (viewport?.height ?? window.innerHeight);
  for (let parent = wrapper.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    if (window.getComputedStyle(parent).overflowY === "visible") continue;
    const innerTop = parent.getBoundingClientRect().top + parent.clientTop;
    top = Math.max(top, innerTop);
    bottom = Math.min(bottom, innerTop + parent.clientHeight);
  }

  panel.style.removeProperty("--dropdown-available-height");
  wrapper.classList.add("open");
  const panelStyle = window.getComputedStyle(panel);
  const gap = (Number.parseFloat(panelStyle.marginBlockStart) || 0)
    || (Number.parseFloat(panelStyle.marginBlockEnd) || 0);
  const spaceBelow = bottom - triggerRect.bottom - gap;
  const spaceAbove = triggerRect.top - top - gap;
  const openUp = spaceBelow < panel.offsetHeight && spaceAbove > spaceBelow;
  panel.style.setProperty("--dropdown-available-height", `${Math.max(0, openUp ? spaceAbove : spaceBelow)}px`);
  return openUp;
}

function createOptionNode(option, index, listboxId, showFlags) {
  const node = document.createElement("div");
  node.classList.add("custom-option");
  node.id = `${listboxId}-opt-${index}`;
  node.setAttribute("role", "option");
  node.setAttribute("data-value", String(option.value || ""));
  node.setAttribute("data-label", option.text || "");
  node.setAttribute("aria-selected", option.selected ? "true" : "false");
  if (option.disabled) {
    node.classList.add("is-disabled");
    node.setAttribute("aria-disabled", "true");
  }
  const flag = showFlags ? getFlagImg(option.value) : "";
  node.innerHTML = `${flag}<span>${escapeHtml(option.text)}</span>${heroIcon("check", "custom-option-check")}`;
  if (option.selected) node.classList.add("selected");
  return node;
}

function rebuildCustomOptions(select, customOptions, optionList, searchField, listboxId, showFlags) {
  customOptions.replaceChildren();
  if (searchField) customOptions.appendChild(searchField);
  if (optionList) {
    optionList.replaceChildren();
    customOptions.appendChild(optionList);
  }
  const fragment = document.createDocumentFragment();
  let optIndex = 0;

  Array.from(select.children).forEach((child) => {
    if (child.tagName === "OPTGROUP") {
      const groupLabel = child.getAttribute("label") || "";
      const groupHeader = document.createElement("div");
      groupHeader.classList.add("custom-optgroup-label");
      groupHeader.setAttribute("role", "presentation");
      groupHeader.textContent = groupLabel;
      fragment.appendChild(groupHeader);

      Array.from(child.children).forEach((subChild) => {
        if (subChild.tagName === "OPTION") {
          fragment.appendChild(createOptionNode(subChild, optIndex++, listboxId, showFlags));
        }
      });
    } else if (child.tagName === "OPTION") {
      fragment.appendChild(createOptionNode(child, optIndex++, listboxId, showFlags));
    }
  });

  (optionList || customOptions).appendChild(fragment);
}

function updateTriggerContent(trigger, select, isLanguageSelect, showFlags) {
  trigger.setAttribute("tabindex", select.disabled ? "-1" : "0");
  trigger.classList.toggle("is-disabled", !!select.disabled);
  trigger.setAttribute("aria-disabled", select.disabled ? "true" : "false");

  const selectedOption = select.options[select.selectedIndex];
  if (!selectedOption) return;

  const flag = showFlags ? getFlagImg(selectedOption.value) : "";
  if (isLanguageSelect) {
    const shortLabel = ({ eng: "EN", rus: "RU", kaz: "KZ" }[String(selectedOption.value || "").toLowerCase()] || String(selectedOption.value || "").toUpperCase() || selectedOption.text);
    trigger.innerHTML = `<div class="custom-select-trigger-content custom-select-trigger-content--compact">${flag || ""}<span>${escapeHtml(shortLabel)}</span></div>`;
    return;
  }
  const label = flag
    ? `<div class="custom-select-trigger-content">${flag} <span>${escapeHtml(selectedOption.text)}</span></div>`
    : `<span>${escapeHtml(selectedOption.text)}</span>`;
  trigger.innerHTML = label + heroIcon("chevron-down", "custom-select-chevron");
}

function findTypeaheadMatch(enabled, currentIdx, buffer) {
  const isSingleChar = buffer.length === 1;
  const isRepeatedChar = buffer.length > 1 && buffer.split("").every((c) => c === buffer[0]);

  const matchesQuery = (node, query) => {
    const text = (node.getAttribute("data-label") || node.textContent || "").trim().toLowerCase();
    const val = String(node.getAttribute("data-value") || "").trim().toLowerCase();
    return text.startsWith(query) || val.startsWith(query);
  };

  const currentOption = enabled[currentIdx];
  const currentOptionText = (currentOption?.getAttribute("data-label") || currentOption?.textContent || "").trim().toLowerCase();
  const currentOptionVal = String(currentOption?.getAttribute("data-value") || "").trim().toLowerCase();
  const isSameLetterAsCurrent = currentOptionText.startsWith(buffer[0]) || currentOptionVal.startsWith(buffer[0]);

  if (isRepeatedChar || (isSingleChar && isSameLetterAsCurrent)) {
    const searchChar = buffer[0];
    for (let i = currentIdx + 1; i < enabled.length; i++) {
      if (matchesQuery(enabled[i], searchChar)) return i;
    }
    for (let i = 0; i <= currentIdx; i++) {
      if (matchesQuery(enabled[i], searchChar)) return i;
    }
  } else {
    for (let i = 0; i < enabled.length; i++) {
      if (matchesQuery(enabled[i], buffer)) return i;
    }
  }
  return -1;
}

function bindSearchInputEvents(searchInput, searchClearBtn, customOptions, closeSelect, setHighlightedOption, getSelectedOption, selectOptionByNode) {
  if (!searchInput || searchInput.dataset.bound === "1") return;
  searchInput.dataset.bound = "1";
  const applyFilter = () => {
    const query = searchInput.value.trim();
    customOptions.querySelectorAll(".custom-option").forEach((option) => {
      const label = String(option.getAttribute("data-label") || "");
      const value = String(option.getAttribute("data-value") || "");
      option.hidden = Boolean(query) && !matchesSearchQuery(`${label} ${value}`, query);
    });
    setHighlightedOption(0, false);
  };
  bindSearchFieldControls({
    input: searchInput,
    clearBtn: searchClearBtn,
    onClear: applyFilter,
    clearOnEscape: false,
  });
  searchInput.addEventListener("input", applyFilter);
  searchInput.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeSelect(true);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setHighlightedOption(event.key === "ArrowDown" ? 1 : -1, true, true);
    } else if (event.key === "Enter" && !isImeComposingEnter(event)) {
      event.preventDefault();
      const option = getSelectedOption();
      if (option) selectOptionByNode(option);
    }
  });
}

function bindTriggerKeyboardEvents({ select, wrapper, trigger, getEnabledOptions, openSelect, closeSelect, setHighlightedOption, selectOptionByNode, getHighlightedIndex }) {
  if (trigger.dataset.keyBound === "1") return;
  trigger.dataset.keyBound = "1";

  let typeaheadBuffer = "";
  let typeaheadTimeout = null;

  trigger.addEventListener("blur", () => {
    typeaheadBuffer = "";
    clearTimeout(typeaheadTimeout);
  });

  const handleTypeahead = (char, isOpen) => {
    const enabled = getEnabledOptions();
    if (!enabled.length) return;

    clearTimeout(typeaheadTimeout);
    typeaheadTimeout = setTimeout(() => { typeaheadBuffer = ""; }, 800);
    typeaheadBuffer += char.toLowerCase();

    const currentIdx = isOpen
      ? (getHighlightedIndex() >= 0 ? getHighlightedIndex() : 0)
      : Math.max(0, enabled.findIndex((opt) => String(opt.getAttribute("data-value") || "") === String(select.value || "")));

    const matchIdx = findTypeaheadMatch(enabled, currentIdx, typeaheadBuffer);
    if (matchIdx !== -1) {
      if (isOpen) setHighlightedOption(matchIdx, true);
      else selectOptionByNode(enabled[matchIdx]);
    }
  };

  trigger.addEventListener("keydown", (event) => {
    if (select.disabled) return;
    const isOpen = wrapper.classList.contains("open");

    switch (event.key) {
      case "Down":
      case "ArrowDown":
        event.preventDefault();
        if (!isOpen) openSelect();
        else setHighlightedOption(getHighlightedIndex() + 1);
        break;
      case "Up":
      case "ArrowUp":
        event.preventDefault();
        if (!isOpen) openSelect();
        else setHighlightedOption(getHighlightedIndex() - 1);
        break;
      case "Home":
        if (isOpen) {
          event.preventDefault();
          setHighlightedOption(0);
        }
        break;
      case "End":
        if (isOpen) {
          event.preventDefault();
          const enabled = getEnabledOptions();
          setHighlightedOption(enabled.length - 1);
        }
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        if (event.key === " " && trigger.dataset) {
          // Suppress native <button> Space keyup click so keydown toggle is not immediately inverted.
          trigger.dataset.suppressKeyClick = "1";
        }
        if (!isOpen) openSelect();
        else {
          const enabled = getEnabledOptions();
          const idx = getHighlightedIndex();
          if (idx >= 0 && idx < enabled.length) selectOptionByNode(enabled[idx]);
          else closeSelect(true);
        }
        break;
      case "Escape":
        if (isOpen) {
          event.preventDefault();
          event.stopPropagation();
          closeSelect(true);
        }
        break;
      case "Tab":
        if (isOpen) closeSelect(false);
        break;
      default:
        if (
          event.key &&
          event.key.length === 1 &&
          !event.ctrlKey &&
          !event.altKey &&
          !event.metaKey
        ) {
          event.preventDefault();
          handleTypeahead(event.key, isOpen);
        }
        break;
    }
  });

  trigger.addEventListener("pointerdown", () => {
    if (trigger.dataset) delete trigger.dataset.suppressKeyClick;
  });

  trigger.addEventListener("keyup", (event) => {
    if (event.key !== " ") return;
    event.preventDefault();
    if (typeof queueMicrotask === "function") {
      queueMicrotask(() => {
        if (trigger.dataset) delete trigger.dataset.suppressKeyClick;
      });
    } else if (trigger.dataset) {
      delete trigger.dataset.suppressKeyClick;
    }
  });
}

function setupSelectStateController({ select, wrapper, trigger, customOptions, optionList, searchField, searchInput, searchClearBtn, listboxId, isLanguageSelect, showFlags }) {
  let highlightedIndex = -1;

  const getEnabledOptions = () => Array.from(customOptions.querySelectorAll(".custom-option:not(.is-disabled)")).filter((opt) => !opt.hidden);

  const setHighlightedOption = (index, scrollIntoView = true, relative = false) => {
    const enabled = getEnabledOptions();
    if (!enabled.length) return;
    let targetIndex = relative ? highlightedIndex + index : index;
    if (targetIndex < 0) targetIndex = 0;
    if (targetIndex >= enabled.length) targetIndex = enabled.length - 1;
    highlightedIndex = targetIndex;

    customOptions.querySelectorAll(".custom-option").forEach((node) => node.classList.remove("is-highlighted"));
    const target = enabled[highlightedIndex];
    if (target) {
      target.classList.add("is-highlighted");
      trigger.setAttribute("aria-activedescendant", target.id || "");
      if (scrollIntoView && typeof target.scrollIntoView === "function") {
        target.scrollIntoView({ block: "nearest" });
      }
    }
  };

  const closeSelect = (restoreFocus = false) => {
    if (!wrapper.classList.contains("open")) return;
    closeCustomSelectWrapper(wrapper);
    if (searchInput) {
      searchInput.value = "";
      syncSearchClearButton(searchInput, searchClearBtn);
    }
    highlightedIndex = -1;
    if (restoreFocus) {
      safeFocus(trigger);
    }
  };

  const openSelect = () => {
    if (select.disabled || wrapper.classList.contains("open")) return;
    document.querySelectorAll(".custom-select-wrapper.open").forEach((node) => {
      if (node !== wrapper) closeCustomSelectWrapper(node);
    });

    if (searchInput) {
      searchInput.value = "";
      syncSearchClearButton(searchInput, searchClearBtn);
      customOptions.querySelectorAll(".custom-option[hidden]").forEach((option) => { option.hidden = false; });
    }

    wrapper.classList.toggle("open-up", openAndPositionSelectPanel(trigger, wrapper, customOptions));
    trigger.setAttribute("aria-expanded", "true");

    const enabled = getEnabledOptions();
    const curVal = String(select.value || "");
    const curIdx = enabled.findIndex((opt) => String(opt.getAttribute("data-value") || "") === curVal);
    setHighlightedOption(curIdx >= 0 ? curIdx : 0, true);
    if (searchInput) searchInput.focus();
  };

  const syncSelectedOptionState = () => {
    const currentValue = String(select.value || "");
    customOptions.querySelectorAll(".custom-option").forEach((node) => {
      const isSelected = String(node.getAttribute("data-value") || "") === currentValue;
      node.classList.toggle("selected", isSelected);
      node.setAttribute("aria-selected", isSelected ? "true" : "false");
      if (isSelected && !wrapper.classList.contains("open")) {
        trigger.setAttribute("aria-activedescendant", node.id || "");
      }
    });
  };

  const syncFromNativeSelect = () => {
    const currentLabel = getSelectLabel(select);
    if (currentLabel) {
      trigger.setAttribute("aria-label", currentLabel);
      (optionList || customOptions).setAttribute("aria-label", currentLabel);
      if (searchInput) searchInput.setAttribute("aria-label", select.dataset.searchPlaceholder || currentLabel);
    }
    if (searchClearBtn) {
      const clearLabel = t("universities.search_clear", "Clear search");
      searchClearBtn.setAttribute("aria-label", clearLabel);
      searchClearBtn.setAttribute("title", clearLabel);
    }
    rebuildCustomOptions(select, customOptions, optionList, searchField, listboxId, showFlags);
    updateTriggerContent(trigger, select, isLanguageSelect, showFlags);
    syncSelectedOptionState();
  };

  const selectOptionByNode = (option) => {
    if (!option || option.classList.contains("is-disabled")) return;
    const nextValue = String(option.getAttribute("data-value") || "");
    const changed = String(select.value || "") !== nextValue;
    select.value = nextValue;
    if (changed) select.dispatchEvent(new Event("change"));
    else syncFromNativeSelect();
    if (wrapper.classList.contains("open")) closeSelect(true);
  };

  return {
    getEnabledOptions,
    setHighlightedOption,
    openSelect,
    closeSelect,
    syncFromNativeSelect,
    selectOptionByNode,
    getHighlightedIndex: () => highlightedIndex,
    getCurrentHighlightedOption: () => getEnabledOptions()[highlightedIndex],
  };
}

function bindSelectObserverAndEvents(wrapper, select, syncFromNativeSelect) {
  if (!wrapper.__customSelectLanguageBound && typeof window !== "undefined") {
    wrapper.__customSelectLanguageBound = true;
    wrapper.__customSelectLanguageHandler = () => {
      window.requestAnimationFrame(syncFromNativeSelect);
    };
    window.addEventListener("languageChanged", wrapper.__customSelectLanguageHandler);
  }

  if (!wrapper.__customSelectObserver && typeof MutationObserver === "function") {
    const observer = new MutationObserver(syncFromNativeSelect);
    observer.observe(select, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["disabled", "label", "selected"],
    });
    wrapper.__customSelectObserver = observer;
  }

  return () => {
    if (wrapper.__customSelectLanguageHandler) {
      window.removeEventListener("languageChanged", wrapper.__customSelectLanguageHandler);
      wrapper.__customSelectLanguageHandler = null;
      wrapper.__customSelectLanguageBound = false;
    }
    wrapper.__customSelectObserver?.disconnect();
    wrapper.__customSelectObserver = null;
  };
}

export function initCustomSelect(selectId) {
  const select = document.getElementById(selectId);
  if (!select) return;
  bindCustomSelectGlobalClick();

  const isLanguageSelect = selectId === "languageSelect";
  const showFlags = select.dataset.flags !== "off";
  const wrapper = ensureSelectWrapper(select);
  const elements = setupCustomSelectElements(select, wrapper, selectId, isLanguageSelect);
  const { trigger, customOptions, optionList, searchField, searchInput, searchClearBtn, listboxId } = elements;

  const selectLabel = getSelectLabel(select);
  if (searchInput) {
    searchInput.placeholder = select.dataset.searchPlaceholder || "";
    searchInput.setAttribute("aria-label", select.dataset.searchPlaceholder || selectLabel || "");
  }

  trigger.setAttribute("role", "combobox");
  trigger.setAttribute("aria-haspopup", "listbox");
  trigger.setAttribute("aria-expanded", "false");
  trigger.setAttribute("aria-controls", listboxId);
  trigger.setAttribute("tabindex", select.disabled ? "-1" : "0");
  if (selectLabel) {
    trigger.setAttribute("aria-label", selectLabel);
    (optionList || customOptions).setAttribute("aria-label", selectLabel);
  }

  const state = setupSelectStateController({ select, wrapper, trigger, customOptions, optionList, searchField, searchInput, searchClearBtn, listboxId, isLanguageSelect, showFlags });

  state.syncFromNativeSelect();

  bindSearchInputEvents(searchInput, searchClearBtn, customOptions, state.closeSelect, state.setHighlightedOption, state.getCurrentHighlightedOption, state.selectOptionByNode);

  if (customOptions.dataset.bound !== "1") {
    customOptions.dataset.bound = "1";
    customOptions.addEventListener("click", (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const option = target.closest(".custom-option");
      if (!(option instanceof Element) || !customOptions.contains(option)) return;
      state.selectOptionByNode(option);
    });
  }

  if (wrapper.dataset.bound !== "1") {
    wrapper.dataset.bound = "1";
    trigger.addEventListener("click", (event) => {
      if (trigger.dataset?.suppressKeyClick === "1") {
        delete trigger.dataset.suppressKeyClick;
        return;
      }
      if (select.disabled) return;
      event.stopPropagation();
      if (wrapper.classList.contains("open")) state.closeSelect(false);
      else state.openSelect();
    });
    select.addEventListener("change", state.syncFromNativeSelect);
    select.addEventListener("focus", () => {
      if (!select.disabled && typeof trigger.focus === "function") {
        trigger.focus();
      }
    });
  }

  Array.from(select.labels || []).forEach((label) => {
    if (!label || label.dataset?.customSelectLabelBound === "1") return;
    if (label.dataset) label.dataset.customSelectLabelBound = "1";
    label.addEventListener("click", (event) => {
      event.preventDefault();
      if (!select.disabled && typeof trigger.focus === "function") {
        trigger.focus();
      }
    });
  });

  bindTriggerKeyboardEvents({
    select,
    wrapper,
    trigger,
    getEnabledOptions: state.getEnabledOptions,
    openSelect: state.openSelect,
    closeSelect: state.closeSelect,
    setHighlightedOption: state.setHighlightedOption,
    selectOptionByNode: state.selectOptionByNode,
    getHighlightedIndex: state.getHighlightedIndex,
  });

  return bindSelectObserverAndEvents(wrapper, select, state.syncFromNativeSelect);
}

/** @type {WeakMap<Element, (target?: Element | null) => void>} */
const slidingIndicatorUpdates = new WeakMap();

/**
 * Slides one 2px underline between the hovered or focused item and the selected one.
 * The selected item is the one with `activeClass`, `.is-active`, `aria-selected="true"` or `aria-pressed="true"`.
 * @param {string | Element | null} containerOrSelector The bar element, or a selector for `document.querySelector`.
 * @param {string} itemSelector
 * @param {string} [activeClass]
 * @returns {((target?: Element | null) => void) | undefined} Repositions the line (to `target` when given).
 */
export function setupSlidingIndicator(containerOrSelector, itemSelector, activeClass = "active") {
  const container = typeof containerOrSelector === "string" ? document.querySelector(containerOrSelector) : containerOrSelector;
  if (!container) return;
  if (slidingIndicatorUpdates.has(container)) return slidingIndicatorUpdates.get(container);
  container.classList.add("has-sliding-indicator");

  let indicator = container.querySelector(".sliding-indicator");
  if (!indicator) {
    indicator = document.createElement("span");
    indicator.className = "sliding-indicator";
    indicator.setAttribute("aria-hidden", "true");
    container.appendChild(indicator);
  }

  const state = { previewTarget: null };
  const activeSelector = [`.${activeClass}`, ".is-active", '[aria-selected="true"]', '[aria-pressed="true"]']
    .map((suffix) => `${itemSelector}${suffix}`)
    .join(", ");
  const getActive = () => container.querySelector(activeSelector);
  const readExtraWidth = () => {
    const raw = getComputedStyle(container).getPropertyValue("--sliding-indicator-extra-width").trim();
    const parsed = Number.parseFloat(raw);
    return Number.isFinite(parsed) ? parsed : 0;
  };

  const positionTo = (target) => {
    if (!target || container.offsetWidth === 0) {
      indicator.style.opacity = "0";
      return;
    }
    const left = target.offsetLeft;
    const width = Math.max(1, target.offsetWidth + readExtraWidth());
    const isReady = indicator.dataset.ready === "1";
    if (!isReady) indicator.style.transition = "none";
    indicator.style.opacity = "1";
    indicator.style.width = `${width}px`;
    indicator.style.transform = `translate3d(${left}px, 0, 0)`;
    if (!isReady) {
      indicator.dataset.ready = "1";
      void indicator.offsetWidth;
      requestAnimationFrame(() => {
        indicator.style.transition = "";
      });
    }
  };

  const update = (target = null) => {
    positionTo(target || state.previewTarget || getActive());
  };

  // Observing the bar and its items (not window) follows layout and font changes and lets a removed bar be collected.
  const resizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(() => update()) : null;
  if (resizeObserver) resizeObserver.observe(container);
  else window.addEventListener("resize", () => update(), { passive: true });

  const bindItems = () => {
    container.querySelectorAll(itemSelector).forEach((item) => {
      if (item.dataset?.slidingIndicatorBound === "1") return;
      if (item.dataset) item.dataset.slidingIndicatorBound = "1";
      resizeObserver?.observe(item);
      item.addEventListener("pointerenter", () => {
        state.previewTarget = item;
        update(item);
      });
      item.addEventListener("pointerleave", () => {
        if (state.previewTarget === item) state.previewTarget = null;
        update();
      });
      item.addEventListener("focusin", () => {
        state.previewTarget = item;
        update(item);
      });
      item.addEventListener("focusout", () => {
        if (state.previewTarget === item) state.previewTarget = null;
        window.setTimeout(() => update(), 0);
      });
    });
  };

  const refresh = () => {
    bindItems();
    update();
  };

  bindItems();
  const observer = new MutationObserver(refresh);
  observer.observe(container, { attributes: true, childList: true, subtree: true, attributeFilter: ["class", "aria-selected", "aria-pressed"] });
  if (document.readyState !== "complete") window.addEventListener("load", refresh, { passive: true, once: true });
  window.setTimeout(refresh, 50);
  slidingIndicatorUpdates.set(container, update);
  return update;
}
