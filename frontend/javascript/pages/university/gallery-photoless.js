// The cover of a university that has no campus photo: its map, its videos, or a placeholder.
import { heroIcon } from "../../icons.js";
import { adoptCoverHandoff, removeCoverHandoff } from "../../components/cover-transition.js";
import { mountCoverMap } from "./cover-map.js";
import { createCoverModeController } from "./cover-mode-controller.js";
import {
  bindModeSwitch,
  createLazyCoverVideo,
  modeSwitchHtml,
  syncModeSwitchState,
} from "./cover-modes.js";

function createPlaceholder() {
  const element = document.createElement("div");
  element.className = "d-cover-placeholder";
  element.setAttribute("aria-hidden", "true");
  element.innerHTML = heroIcon("building-office-2", "ui-icon ui-icon--24");
  return element;
}

export function mountPhotolessCover(cover, universityId, { coordinates, hasCoordinates, universityName, mapHref }) {
  const listeners = new AbortController();
  let modeSwitch = null;
  const controller = createCoverModeController({
    universityId,
    coverAvailable: false,
    hasCoordinates,
    signal: listeners.signal,
    onModeChange: applyCoverMode,
    onVideosAvailable() {
      if (!hasCoordinates) return;
      cover.insertAdjacentHTML("beforeend", modeSwitchHtml(["map", "video"]));
      modeSwitch = cover.querySelector(".d-cover-mode");
      bindModeSwitch(modeSwitch, { onPick: controller.pickMode, signal: listeners.signal });
    },
  });
  const { getMode, getVideos } = controller;
  if (getMode() === "map") {
    adoptCoverHandoff(cover);
  } else {
    removeCoverHandoff(cover);
  }
  const coverMapController = hasCoordinates
    ? mountCoverMap(cover, { coordinates, universityName, mapHref, onReady: () => removeCoverHandoff(cover) })
    : null;
  const coverVideo = createLazyCoverVideo(cover, universityId, universityName, listeners.signal);

  const empty = hasCoordinates ? null : createPlaceholder();
  if (empty) {
    cover.classList.add("is-photo-missing");
    cover.append(empty);
  }

  function applyCoverMode(coverMode) {
    syncModeSwitchState(modeSwitch, coverMode);
    if (coverMode === "video") {
      removeCoverHandoff(cover);
      coverMapController?.hide();
      if (empty) empty.hidden = true;
      cover.classList.remove("is-photo-missing");
      coverVideo.show(getVideos(), () => getMode() === "video");
      return;
    }
    coverVideo.hide();
    if (hasCoordinates) {
      coverMapController?.show();
    } else if (empty) {
      empty.hidden = false;
      cover.classList.add("is-photo-missing");
    }
  }

  return () => {
    listeners.abort();
    coverMapController?.dispose();
    coverVideo.dispose();
    modeSwitch?.remove();
    cover.classList.remove("is-photo-missing");
    empty?.remove();
  };
}
