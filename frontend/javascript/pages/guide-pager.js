import { escapeHtml } from "../utils.js";
import { t, tFormat } from "../i18n.js";
import { heroIcon } from "../icons.js";

const PAGER_SIDES = {
  previous: {
    className: "guide-section-navigation__button--previous",
    icon: "arrow-left",
    direction: () => t("guide.previous_section_label", "Previous section"),
    action: (section) => tFormat("guide.previous_section", { section }, `Back to ${section}`),
  },
  next: {
    className: "guide-section-navigation__button--next",
    icon: "arrow-right",
    direction: () => t("guide.next_section_label", "Next section"),
    action: (section) => tFormat("guide.next_section", { section }, `Continue to ${section}`),
  },
};

/** @param {"previous" | "next"} side */
function createPagerButton(side) {
  const { className, icon, direction } = PAGER_SIDES[side];
  const button = document.createElement("button");
  button.className = `guide-section-navigation__button ${className}`;
  button.type = "button";
  const iconHtml = heroIcon(icon, "ui-icon ui-icon--14 guide-section-navigation__icon");
  const copyHtml = `<span class="guide-section-navigation__copy"><span class="guide-section-navigation__direction">${escapeHtml(direction())}</span><span class="guide-section-navigation__title"></span></span>`;
  button.innerHTML = side === "previous" ? `${iconHtml}${copyHtml}` : `${copyHtml}${iconHtml}`;
  return button;
}

/**
 * @param {HTMLButtonElement} button
 * @param {"previous" | "next"} side
 * @param {string} id Target section id, or an empty string when there is none on this side.
 * @param {string} label
 */
function renderPagerButton(button, side, id, label) {
  button.querySelector(".guide-section-navigation__direction").textContent = PAGER_SIDES[side].direction();
  button.querySelector(".guide-section-navigation__title").textContent = label;
  button.hidden = !id;
  button.dataset.sectionId = id;
  if (id) {
    const action = PAGER_SIDES[side].action(label);
    button.setAttribute("aria-label", action);
    button.title = action;
  } else {
    button.removeAttribute("aria-label");
    button.removeAttribute("title");
  }
}

/**
 * Previous and Next buttons under the Guide article.
 * @param {{
 *   guideContent: Element | null,
 *   sections: HTMLElement[],
 *   sectionLabel: (id: string) => string,
 *   onSelect: (id: string) => void,
 *   signal: AbortSignal,
 * }} options
 * @returns {{ update: (activeId: string) => void }}
 */
export function createGuidePager({ guideContent, sections, sectionLabel, onSelect, signal }) {
  const navigation = document.createElement("nav");
  navigation.className = "guide-section-navigation";
  navigation.id = "guideSectionNavigation";
  navigation.setAttribute("aria-label", t("guide.section_navigation", "Section navigation"));
  const buttons = { previous: createPagerButton("previous"), next: createPagerButton("next") };
  navigation.append(buttons.previous, buttons.next);
  guideContent?.appendChild(navigation);

  for (const button of Object.values(buttons)) {
    button.addEventListener("click", () => onSelect(button.dataset.sectionId), { signal });
  }
  signal.addEventListener("abort", () => navigation.remove(), { once: true });

  return {
    update(activeId) {
      const index = sections.findIndex((section) => section.id === activeId);
      const targets = {
        previous: index > 0 ? sections[index - 1].id : "",
        next: index >= 0 ? (sections[index + 1]?.id || "") : "",
      };
      navigation.setAttribute("aria-label", t("guide.section_navigation", "Section navigation"));
      for (const [side, id] of Object.entries(targets)) {
        renderPagerButton(buttons[side], /** @type {"previous" | "next"} */ (side), id, id ? sectionLabel(id) : "");
      }
    },
  };
}
