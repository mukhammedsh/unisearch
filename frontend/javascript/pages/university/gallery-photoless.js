// The cover of a university that has no campus photo: its map, its videos, or a placeholder.
import { heroIcon } from "../../icons.js";
import { adoptCoverHandoff, removeCoverHandoff } from "../../components/cover-transition.js";
import { getPreferredCoverPriority } from "../../settings.js";
import { mountCoverMap } from "./cover-map.js";
import {
  bindModeSwitch,
  bindPreferredCoverSettingChange,
  createLazyCoverVideo,
  modeSwitchHtml,
  prefersVideoCover,
  syncModeSwitchState,
  whenUniversityVideos,
} from "./cover-modes.js";
import { readUniversityCoverMode, resolveInitialCoverMode } from "./cover-video-storage.js";

function createPlaceholder() {
  const element = document.createElement("div");
  element.className = "d-cover-placeholder";
  element.setAttribute("aria-hidden", "true");
  element.innerHTML = heroIcon("building-office-2", "ui-icon ui-icon--24");
  return element;
}

export function mountPhotolessCover(cover, universityId, { coordinates, hasCoordinates, universityName, mapHref }) {
  const listeners = new AbortController();
  const savedMode = readUniversityCoverMode(universityId);
  let userChangedMode = false;
  let modeSwitch = null;
  let universityVideos = [];
  let coverMode = resolveInitialCoverMode({
    savedMode,
    priority: getPreferredCoverPriority(),
    coverAvailable: false,
    hasCoordinates,
    hasVideos: false,
  });
  if (hasCoordinates && coverMode === "map") {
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

  function setMode(nextMode) {
    coverMode = nextMode;
    syncModeSwitchState(modeSwitch, coverMode);
    if (coverMode === "video") {
      removeCoverHandoff(cover);
      coverMapController?.hide();
      if (empty) empty.hidden = true;
      cover.classList.remove("is-photo-missing");
      coverVideo.show(universityVideos, () => coverMode === "video");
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

  whenUniversityVideos(universityId, listeners.signal, (videos) => {
    universityVideos = videos;
    if (!hasCoordinates) {
      setMode("video");
      return;
    }
    cover.insertAdjacentHTML("beforeend", modeSwitchHtml(["map", "video"]));
    modeSwitch = cover.querySelector(".d-cover-mode");
    bindModeSwitch(modeSwitch, {
      universityId,
      getMode: () => coverMode,
      onPick: (nextMode) => { userChangedMode = true; setMode(nextMode); },
      signal: listeners.signal,
    });
    if (!userChangedMode && coverMode !== "video" && prefersVideoCover({ savedMode, coverAvailable: false, hasCoordinates })) {
      setMode("video");
    }
  });

  bindPreferredCoverSettingChange({
    coverAvailable: false, hasCoordinates, getHasVideos: () => universityVideos.length > 0, getMode: () => coverMode,
    setMode, signal: listeners.signal,
  });

  return () => {
    listeners.abort();
    coverMapController?.dispose();
    coverVideo.dispose();
    modeSwitch?.remove();
    cover.classList.remove("is-photo-missing");
    empty?.remove();
  };
}
