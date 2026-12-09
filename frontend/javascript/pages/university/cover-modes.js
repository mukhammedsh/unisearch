// Shared cover switch and lazy video rendering.
import { heroIcon } from "../../icons.js";
import { t } from "../../i18n.js";
import { escapeHtmlAttr } from "../../utils.js";
import { isCoverMode } from "../../utils/cover-mode.js";

const COVER_MODES = {
  photo: { icon: "photo", label: () => t("university.cover.photo", "Photo") },
  map: { icon: "map", label: () => t("university.action.map", "Map") },
  video: { icon: "video-camera", label: () => t("university.cover.video", "Video") },
};

export function modeButtonHtml(mode, active = false) {
  const { icon, label } = COVER_MODES[mode];
  const text = escapeHtmlAttr(label());
  return `<button type="button" class="ui-segmented__item${active ? " active" : ""}" data-cover-mode="${mode}" title="${text}" aria-label="${text}" aria-pressed="${active}">${heroIcon(icon, "ui-icon ui-icon--16")}</button>`;
}

/** The first mode listed starts as the active one. */
export function modeSwitchHtml(modes) {
  return `<div class="ui-segmented d-cover-mode" role="group" aria-label="${escapeHtmlAttr(t("university.cover.view_switch", "Cover view"))}">
        ${modes.map((mode, index) => modeButtonHtml(mode, index === 0)).join("")}
      </div>`;
}

export function syncModeSwitchState(modeSwitch, coverMode) {
  if (!modeSwitch) return;
  for (const button of modeSwitch.querySelectorAll("[data-cover-mode]")) {
    const active = button.dataset.coverMode === coverMode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
  }
}

export function bindModeSwitch(modeSwitch, { onPick, signal }) {
  modeSwitch?.addEventListener("click", (event) => {
    const nextMode = event.target.closest("[data-cover-mode]")?.dataset.coverMode;
    if (isCoverMode(nextMode)) onPick(nextMode);
  }, { signal });
}

export function createLazyCoverVideo(cover, universityId, universityName, signal) {
  let controller = null;
  let promise = null;
  return {
    show(videos, isActive) {
      if (controller) {
        controller.show();
        return;
      }
      if (!videos.length || promise) return;
      promise = import("./cover-video.js")
        .then(({ mountCoverVideo }) => {
          if (signal.aborted) return;
          controller = mountCoverVideo(cover, { universityId, videos, universityName });
          if (isActive()) controller.show();
        })
        .catch((error) => {
          promise = null;
          console.warn("cover_video_init_failed", error);
        });
    },
    hide() {
      controller?.hide();
    },
    step(direction) {
      return Boolean(controller?.step(direction));
    },
    dispose() {
      controller?.dispose();
    },
  };
}
