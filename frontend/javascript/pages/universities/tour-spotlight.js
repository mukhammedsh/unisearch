import { clamp } from "../../utils/runtime.js";

const VIEWPORT_PADDING_PX = 16;
const SPOTLIGHT_PADDING_PX = 6;
const CARD_OFFSET_PX = 16;
const MOBILE_BREAKPOINT_PX = 768;

export function isElementVisible(element) {
    if (!(element instanceof HTMLElement) || !element.isConnected) return false;
    const style = window.getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden") return false;
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
}

export function ensureTargetInViewport(target, block = "nearest") {
    // The fixed phone tab bar never scrolls into view; scrolling the page for it would only jump the catalog.
    if (!isElementVisible(target) || target.closest("#bottomNav")) return;
    const rect = target.getBoundingClientRect();
    const vh = window.innerHeight || document.documentElement.clientHeight || 800;
    const isMobile = window.innerWidth <= MOBILE_BREAKPOINT_PX;
    const visibleBottomLimit = isMobile ? Math.max(220, vh - 260) : vh - VIEWPORT_PADDING_PX;

    if (block === "nearest" && window.scrollY > 120 && rect.top < VIEWPORT_PADDING_PX) {
        window.scrollTo({ top: 0, behavior: "instant" });
        return;
    }
    if (rect.top < VIEWPORT_PADDING_PX || rect.top > visibleBottomLimit - 60) {
        target.scrollIntoView({ block, inline: "nearest", behavior: "instant" });
    }
}

export function positionSpotlightAndCard(modal, card, step) {
    const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
    const vh = window.innerHeight || document.documentElement.clientHeight || 800;
    const isMobile = vw <= MOBILE_BREAKPOINT_PX;
    const dockCard = isMobile && step.placement !== "adjacent";
    modal.removeAttribute("data-tour-dock");
    const rawTarget = step?.resolveTarget?.() || null;
    const target = isElementVisible(rawTarget) ? rawTarget : null;

    if (!target) {
        modal.classList.add("has-no-target");
        return;
    }

    modal.classList.remove("has-no-target");
    const rect = target.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const cardWidth = cardRect.width || Math.min(400, vw - VIEWPORT_PADDING_PX * 2);
    const cardHeight = cardRect.height || 240;
    // The card docks to the bottom edge, or to the top when the target sits low enough
    // (the tab bar) that a top card clears it entirely.
    const dockTop = dockCard && rect.top >= cardHeight + VIEWPORT_PADDING_PX * 2;
    if (dockCard) modal.setAttribute("data-tour-dock", dockTop ? "top" : "bottom");

    const spotLeft = clamp(rect.left - SPOTLIGHT_PADDING_PX, 8, Math.max(8, vw - 24));
    const spotTop = clamp(rect.top - SPOTLIGHT_PADDING_PX, 8, Math.max(8, vh - 24));
    const maxSpotBottom = dockCard && !dockTop
        ? Math.max(spotTop + 36, Math.min(vh - 8, vh - cardHeight - VIEWPORT_PADDING_PX * 1.5))
        : vh - 8;
    const spotRight = clamp(rect.right + SPOTLIGHT_PADDING_PX, spotLeft + 24, vw - 8);
    const spotBottom = clamp(rect.bottom + SPOTLIGHT_PADDING_PX, spotTop + 24, maxSpotBottom);
    const spotWidth = Math.max(24, spotRight - spotLeft);
    const spotHeight = Math.max(24, spotBottom - spotTop);

    modal.style.setProperty("--tour-spot-left", `${Math.round(spotLeft)}px`);
    modal.style.setProperty("--tour-spot-top", `${Math.round(spotTop)}px`);
    modal.style.setProperty("--tour-spot-width", `${Math.round(spotWidth)}px`);
    modal.style.setProperty("--tour-spot-height", `${Math.round(spotHeight)}px`);

    if (dockCard) return;

    let left;
    let top;
    const spaceRight = vw - spotRight - CARD_OFFSET_PX - VIEWPORT_PADDING_PX;
    const spaceLeft = spotLeft - CARD_OFFSET_PX - VIEWPORT_PADDING_PX;
    const spaceBelow = vh - spotBottom - CARD_OFFSET_PX - VIEWPORT_PADDING_PX;

    if (step.placement === "below-end") {
        left = spotRight - cardWidth;
        top = spaceBelow >= cardHeight || spaceBelow >= spotTop - VIEWPORT_PADDING_PX
            ? spotBottom + CARD_OFFSET_PX
            : spotTop - cardHeight - CARD_OFFSET_PX;
    } else if (spaceRight >= cardWidth) {
        left = spotRight + CARD_OFFSET_PX;
        top = spotTop;
    } else if (spaceLeft >= cardWidth) {
        left = spotLeft - cardWidth - CARD_OFFSET_PX;
        top = spotTop;
    } else if (spaceBelow >= cardHeight) {
        left = spotLeft;
        top = spotBottom + CARD_OFFSET_PX;
    } else {
        left = spotLeft;
        top = spotTop - cardHeight - CARD_OFFSET_PX;
    }

    const clampedLeft = clamp(left, VIEWPORT_PADDING_PX, Math.max(VIEWPORT_PADDING_PX, vw - cardWidth - VIEWPORT_PADDING_PX));
    const clampedTop = clamp(top, VIEWPORT_PADDING_PX, Math.max(VIEWPORT_PADDING_PX, vh - cardHeight - VIEWPORT_PADDING_PX));
    modal.style.setProperty("--tour-card-left", `${Math.round(clampedLeft)}px`);
    modal.style.setProperty("--tour-card-top", `${Math.round(clampedTop)}px`);
}
