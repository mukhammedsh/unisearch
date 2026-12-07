/* frontend/javascript/pages/universities/tour-modals.js */

import { aiName, escapeHtml } from "../../utils.js";
import { bindDialogDismiss, closeDialog, openDialog } from "../../components/dialog.js";
import { clamp, replayMotion } from "../../utils/runtime.js";
import { t, tFormat } from "../../i18n.js";
import { heroIcon } from "../../icons.js";
import { navigateToAppRoute, routeProfile } from "../../routes.js";
import { safeSessionStorage } from "../../utils/safe-storage.js";
import { markUniversitiesTourSeen } from "../shared/cache.js";
import { ensureTargetInViewport, isElementVisible, positionSpotlightAndCard } from "./tour-spotlight.js";

const PROFILE_RETURN_URL_KEY = "unisearch_profile_return_url";

let universitiesTourModal = null;
let activeTourCleanup = null;

export function disposeUniversitiesTour() {
    activeTourCleanup?.({ immediate: true });
}

/** @param {HTMLDetailsElement | null} preferencesPanel */
function buildTourSteps(preferencesPanel) {
    if (preferencesPanel) return [{
        id: "unifit-preferences",
        placement: "adjacent",
        title: preferencesPanel.open
            ? t("universities.unifit.prefs_tip_expanded_title", "How UniFit sliders work")
            : t("universities.unifit.prefs_tip_title", "Personalize your UniFit results"),
        desc: preferencesPanel.open
            ? t("universities.unifit.prefs_tip_expanded_body", "Sliders help move universities that fit your preferences higher in the list. For example, move Focus toward research if that matters to you. The farther a slider is from the center, the more it affects the order. A centered slider has no effect.")
            : t("universities.unifit.prefs_tip_body", "Open Preferences to change how UniFit ranks universities."),
        resolveTarget: () => preferencesPanel.querySelector("summary"),
    }];

    const fit = aiName("fit");
    const chance = aiName("chance");
    return [
        {
            id: "filters",
            icon: "funnel",
            placement: "right",
            label: t("tour.step1.label", "Search & filters"),
            title: t("tour.step1.title", "Narrow options by country, level, and budget"),
            desc: t(
                "tour.step1.desc",
                "Search by university, city, or abbreviation, then filter by study level, location, and yearly budget in your currency. Turn on Detailed admission terms to see universities whose requirements, deadlines, and costs are given for each program."
            ),
            action: "",
            resolveTarget: () => {
                if (window.innerWidth <= 1024) {
                    return document.getElementById("mobileFilterToggle") || document.getElementById("navbarSearchToggle");
                }
                return document.querySelector("#uSidebar .u-filter-card") || document.getElementById("universitySearch");
            },
        },
        {
            id: "profile",
            icon: "user-circle",
            placement: "below-end",
            label: tFormat("tour.step2.label", { fit }, `Profile & ${fit}`),
            title: t("tour.step2.title", "Personalize sorting without an account"),
            desc: tFormat(
                "tour.step2.desc",
                { fit },
                `Add what you already know — subject, budget, GPA, or exam scores — saved privately on this device. ${fit} ranks matching universities first and never treats missing scores as zero.`
            ),
            action: "open_profile",
            // On phones the header button moves into the tab bar.
            resolveTarget: () => {
                const headerButton = document.getElementById("profileBtn");
                return isElementVisible(headerButton)
                    ? headerButton
                    : document.querySelector('#bottomNav [data-bottom-nav-tab="profile"]');
            },
        },
        {
            id: "card",
            icon: "academic-cap",
            placement: "right",
            label: t("tour.step3.label", "Requirements & costs"),
            title: t("tour.step3.title", "Check official requirements and real costs"),
            desc: tFormat(
                "tour.step3.desc",
                { chance },
                `Open any university to inspect study options, admission routes, deadlines, full annual costs before aid, and official sources. ${chance} checks published numeric minimums against your profile.`
            ),
            action: "",
            resolveTarget: () => (
                document.querySelector("#universitiesList .uni-card:not(.is-skeleton)")
                || document.querySelector(".u-map-results-list .uni-card:not(.is-skeleton)")
                || document.getElementById("universitiesCatalogPane")
            ),
        },
        {
            id: "compare",
            icon: "adjustments-horizontal",
            placement: "below-end",
            label: t("tour.step4.label", "Compare"),
            title: t("tour.step4.title", "Compare two universities side by side"),
            desc: t(
                "tour.step4.desc",
                "Turn on Compare mode or use the compare button on cards to place two universities side by side — deadlines, requirements, tuition, scholarships, and PDF export in one view."
            ),
            action: "",
            resolveTarget: () => document.getElementById("compareModeBtn"),
        },
    ];
}

function ensureUniversitiesTourModal() {
    if (universitiesTourModal && universitiesTourModal.parentElement) return universitiesTourModal;
    const existing = document.getElementById("uTourModal");
    if (existing) {
        universitiesTourModal = existing;
        return universitiesTourModal;
    }

    const modal = document.createElement("dialog");
    modal.id = "uTourModal";
    modal.className = "u-tour-modal motion-top-layer motion-top-layer--fade";
    modal.setAttribute("closedby", "any");
    modal.setAttribute("aria-labelledby", "uTourTitle");
    modal.innerHTML = `
        <div class="u-tour-spotlight" aria-hidden="true"></div>
        <div class="ui-dialog u-tour-card">
            <div class="u-tour-header">
                <div id="uTourSteps" class="u-tour-steps" role="tablist"></div>
                <div class="u-tour-header-end">
                    <p id="uTourProgressLabel" class="u-tour-progress" aria-live="polite"></p>
                    <button class="ui-btn ui-btn--icon ui-btn--ghost ui-dialog__close" type="button" data-action="close">${heroIcon("x-mark", "ui-icon ui-icon--18")}</button>
                </div>
            </div>
            <div id="uTourSlide" class="u-tour-slide" aria-live="polite"></div>
            <div class="u-tour-actions">
                <button class="ui-btn ui-btn--sm ui-btn--ghost u-tour-btn u-tour-btn--skip" type="button" data-action="skip"></button>
                <div class="u-tour-actions-right">
                    <button class="ui-btn ui-btn--sm u-tour-btn" type="button" data-action="prev"></button>
                    <button class="ui-btn ui-btn--sm ui-btn--primary u-tour-btn u-tour-btn--primary" type="button" data-action="next" autofocus></button>
                </div>
            </div>
        </div>
    `;
    document.body.appendChild(modal);
    // The dialog fills the viewport around the spotlight, so a press outside the card dismisses it.
    const card = modal.querySelector(".u-tour-card");
    bindDialogDismiss(modal, {
        isOutside: (event) => {
            const r = card.getBoundingClientRect();
            return event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom;
        },
        onDismiss: () => activeTourCleanup?.(),
    });
    universitiesTourModal = modal;
    return modal;
}

function observePreferencesTourLayout(preferencesPanel, card, onResize) {
    if (!preferencesPanel || !card) return null;
    const observer = new ResizeObserver(onResize);
    observer.observe(card);
    observer.observe(preferencesPanel);
    const summary = preferencesPanel.querySelector("summary");
    if (summary) observer.observe(summary);
    const filterCard = preferencesPanel.closest(".u-filter-card");
    if (filterCard) observer.observe(filterCard);
    const sidebar = preferencesPanel.closest(".u-sidebar");
    if (sidebar) observer.observe(sidebar);
    const workspaceLayout = preferencesPanel.closest(".u-layout");
    if (workspaceLayout) observer.observe(workspaceLayout);
    if (document.body) observer.observe(document.body);
    onResize();
    return observer;
}

/**
 * Open the welcome tour or the UniFit preferences step over the live catalog.
 * @param {{ startStep?: number, preferencesPanel?: HTMLDetailsElement }} [options]
 * @returns {Promise<void>}
 */
export function showUniversitiesTour(options = {}) {
    if (typeof activeTourCleanup === "function") {
        activeTourCleanup({ immediate: true });
    }

    return new Promise((resolve) => {
        const modal = ensureUniversitiesTourModal();
        const card = modal.querySelector(".u-tour-card");
        const slideEl = modal.querySelector("#uTourSlide");
        const stepsEl = modal.querySelector("#uTourSteps");
        const progressLabelEl = modal.querySelector("#uTourProgressLabel");
        const prevBtn = modal.querySelector("[data-action='prev']");
        const nextBtn = modal.querySelector("[data-action='next']");
        const skipBtn = modal.querySelector("[data-action='skip']");
        const closeBtn = modal.querySelector("[data-action='close']");

        const preferencesPanel = options.preferencesPanel || null;
        const singleStep = Boolean(preferencesPanel);
        modal.classList.toggle("u-tour-modal--preferences", singleStep);
        let steps = buildTourSteps(preferencesPanel);
        let idx = clamp(Number(options.startStep) || 0, 0, steps.length - 1);
        let rafId = 0;
        let closed = false;

        const schedulePositionSync = () => {
            if (rafId) window.cancelAnimationFrame(rafId);
            rafId = window.requestAnimationFrame(() => {
                rafId = 0;
                if (closed || !card) return;
                positionSpotlightAndCard(modal, card, steps[idx]);
            });
        };
        const layoutObserver = observePreferencesTourLayout(preferencesPanel, card, schedulePositionSync);

        const renderStep = (direction = "forward", { scrollTarget = true } = {}) => {
            steps = buildTourSteps(preferencesPanel);
            idx = clamp(idx, 0, steps.length - 1);
            const step = steps[idx];
            if (!step || !slideEl || !stepsEl || !progressLabelEl || !prevBtn || !nextBtn || !skipBtn || !card) return;

            if (scrollTarget) {
                const target = step.resolveTarget?.();
                if (target) ensureTargetInViewport(target, singleStep ? "center" : "nearest");
            }

            stepsEl.setAttribute("aria-label", t("tour.steps_label", "Tutorial steps"));
            stepsEl.hidden = singleStep;
            stepsEl.innerHTML = (singleStep ? [] : steps)
                .map((item, i) => `
                    <button
                        class="u-tour-steps__item ${i === idx ? "is-current" : ""} ${i < idx ? "is-complete" : ""}"
                        type="button"
                        role="tab"
                        aria-selected="${i === idx ? "true" : "false"}"
                        tabindex="${i === idx ? "0" : "-1"}"
                        aria-label="${escapeHtml(`${i + 1}. ${item.label}`)}"
                        title="${escapeHtml(item.label)}"
                        data-step-index="${i}"
                    >${i + 1}</button>
                `)
                .join("");

            progressLabelEl.hidden = singleStep;
            progressLabelEl.textContent = singleStep ? "" : tFormat(
                "tour.progress",
                { current: idx + 1, total: steps.length },
                `Step ${idx + 1} of ${steps.length}`
            );

            const kicker = singleStep ? "" : `<p class="u-tour-kicker">${heroIcon(step.icon, "ui-icon ui-icon--16")}<span>${escapeHtml(step.label)}</span></p>`;
            const profileAction = step.action === "open_profile"
                ? `<button class="ui-btn ui-btn--sm u-tour-inline-btn" type="button" data-action="open-profile">${heroIcon("user-circle", "ui-icon ui-icon--16")}<span>${escapeHtml(t("tour.open_profile", "Open Profile"))}</span></button>`
                : "";
            slideEl.innerHTML = `
                <div class="u-tour-step">
                    ${kicker}
                    <h2 id="uTourTitle" class="u-tour-title">${escapeHtml(step.title)}</h2>
                    <p class="u-tour-desc">${escapeHtml(step.desc)}</p>
                    ${profileAction}
                </div>
            `;
            if (direction !== "none") replayMotion(slideEl, direction === "back" ? "motion-tab-back" : "motion-tab-forward", { timeoutMs: 320 });

            prevBtn.hidden = preferencesPanel ? preferencesPanel.open : idx === 0;
            prevBtn.textContent = singleStep
                ? t("universities.unifit.prefs_tip_open", "Open preferences")
                : t("tour.back", "Back");
            const isLast = idx === steps.length - 1;
            nextBtn.textContent = singleStep
                ? t("universities.unifit.prefs_tip_dismiss", "Got it")
                : isLast ? t("tour.finish", "Done") : t("tour.next", "Next");
            skipBtn.textContent = t("tour.skip_all", "Skip");
            skipBtn.hidden = isLast;
            if (closeBtn) {
                const closeLabel = t("tour.close", "Close tutorial");
                closeBtn.title = closeLabel;
                closeBtn.setAttribute("aria-label", closeLabel);
            }

            positionSpotlightAndCard(modal, card, step);
        };

        const cleanup = ({ immediate = false, onClosed = null } = {}) => {
            if (closed) return;
            closed = true;
            activeTourCleanup = null;
            layoutObserver?.disconnect();
            if (rafId) {
                window.cancelAnimationFrame(rafId);
                rafId = 0;
            }
            window.removeEventListener("resize", schedulePositionSync);
            window.removeEventListener("scroll", schedulePositionSync, true);
            window.removeEventListener("languageChanged", onLanguageChanged);
            modal.removeEventListener("close", onNativeClose);
            stepsEl?.removeEventListener("click", onStepsClick);
            stepsEl?.removeEventListener("keydown", onStepsKeydown);
            slideEl?.removeEventListener("click", onSlideClick);
            prevBtn?.removeEventListener("click", onPrev);
            nextBtn?.removeEventListener("click", onNext);
            skipBtn?.removeEventListener("click", onSkip);
            closeBtn?.removeEventListener("click", onSkip);

            if (!singleStep) markUniversitiesTourSeen();

            const finalizeClose = () => {
                modal.classList.remove("has-no-target");
                onClosed?.();
                resolve();
            };

            if (immediate) {
                modal.removeAttribute("data-closing");
                if (modal.open) modal.close();
                finalizeClose();
                return;
            }
            void closeDialog(modal).then(finalizeClose);
        };

        activeTourCleanup = cleanup;

        const onNativeClose = () => {
            if (!closed) cleanup({ immediate: true });
        };

        const onPrev = () => {
            if (preferencesPanel) {
                cleanup({ onClosed: () => {
                    preferencesPanel.open = true;
                    preferencesPanel.querySelector("summary")?.focus({ preventScroll: true });
                } });
                return;
            }
            if (idx > 0) {
                idx -= 1;
                renderStep("back");
            }
        };

        const onNext = () => {
            if (idx < steps.length - 1) {
                idx += 1;
                renderStep("forward");
            } else {
                cleanup();
            }
        };

        const onSkip = () => cleanup();

        const onStepsClick = (event) => {
            const btn = event.target instanceof Element ? event.target.closest("[data-step-index]") : null;
            if (!btn) return;
            const nextIdx = Number.parseInt(btn.getAttribute("data-step-index") || "", 10);
            if (!Number.isInteger(nextIdx) || nextIdx === idx || nextIdx < 0 || nextIdx >= steps.length) return;
            const direction = nextIdx < idx ? "back" : "forward";
            idx = nextIdx;
            renderStep(direction);
        };

        const onStepsKeydown = (event) => {
            if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
            event.preventDefault();
            const delta = event.key === "ArrowRight" ? 1 : -1;
            const nextIdx = (idx + delta + steps.length) % steps.length;
            const direction = delta < 0 ? "back" : "forward";
            idx = nextIdx;
            renderStep(direction);
            stepsEl?.querySelector(`[data-step-index="${idx}"]`)?.focus();
        };

        const onSlideClick = (event) => {
            const profileAction = event.target instanceof Element ? event.target.closest("[data-action='open-profile']") : null;
            if (!profileAction) return;
            safeSessionStorage.set(PROFILE_RETURN_URL_KEY, window.location.href);
            cleanup({
                onClosed: () => {
                    navigateToAppRoute(routeProfile());
                },
            });
        };

        const onLanguageChanged = () => {
            renderStep("none", { scrollTarget: false });
        };

        prevBtn?.addEventListener("click", onPrev);
        nextBtn?.addEventListener("click", onNext);
        skipBtn?.addEventListener("click", onSkip);
        closeBtn?.addEventListener("click", onSkip);
        stepsEl?.addEventListener("click", onStepsClick);
        stepsEl?.addEventListener("keydown", onStepsKeydown);
        slideEl?.addEventListener("click", onSlideClick);
        modal.addEventListener("close", onNativeClose);
        window.addEventListener("resize", schedulePositionSync);
        window.addEventListener("scroll", schedulePositionSync, true);
        window.addEventListener("languageChanged", onLanguageChanged);

        if (preferencesPanel) ensureTargetInViewport(preferencesPanel.querySelector("summary"), "center");
        openDialog(modal);
        renderStep("none", { scrollTarget: !singleStep });
        nextBtn?.focus({ preventScroll: true });
    });
}
