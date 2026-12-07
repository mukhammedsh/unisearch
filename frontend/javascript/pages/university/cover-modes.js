// The parts every cover shares: the view switch, the preferred-view setting and the lazily loaded video.
import { heroIcon } from "../../icons.js";
import { t } from "../../i18n.js";
import { escapeHtmlAttr } from "../../utils.js";
import { loadUniversityVideos } from "./cover-video-data.js";
import { resolveInitialCoverMode, writeUniversityCoverMode } from "./cover-video-storage.js";
import { SETTING_PREFERRED_COVER, getPreferredCoverPriority } from "../../settings.js";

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

/** Reports a different view picked on the switch, after remembering it for this university. */
export function bindModeSwitch(modeSwitch, { universityId, getMode, onPick, signal }) {
  modeSwitch?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-cover-mode]");
    if (!button) return;
    const nextMode = button.dataset.coverMode;
    if (nextMode === getMode()) return;
    writeUniversityCoverMode(universityId, nextMode);
    onPick(nextMode);
  }, { signal });
}

/** Calls back once when this university turns out to have videos. */
export function whenUniversityVideos(universityId, signal, onVideos) {
  loadUniversityVideos().then((videosMap) => {
    if (signal.aborted || !videosMap) return;
    const entries = videosMap[universityId];
    if (Array.isArray(entries) && entries.length) onVideos(entries);
  }).catch((error) => console.warn("gallery_videos_render_failed", error));
}

/** Whether videos arriving should switch the cover to them: only if the applicant has not chosen a view. */
export function prefersVideoCover({ savedMode, coverAvailable, hasCoordinates }) {
  return resolveInitialCoverMode({
    savedMode, priority: getPreferredCoverPriority(), coverAvailable, hasCoordinates, hasVideos: true,
  }) === "video";
}

export function bindPreferredCoverSettingChange({ coverAvailable, hasCoordinates, getHasVideos, getMode, setMode, signal }) {
  window.addEventListener("settingsChanged", (event) => {
    const key = event?.detail?.key;
    if (key !== SETTING_PREFERRED_COVER && key !== "reset") return;
    const nextMode = resolveInitialCoverMode({
      savedMode: null, priority: getPreferredCoverPriority(), coverAvailable, hasCoordinates, hasVideos: getHasVideos(),
    });
    if (nextMode !== getMode()) setMode(nextMode);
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
