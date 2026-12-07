import { heroIcon } from "../../icons.js";
import { t } from "../../i18n.js";
import { escapeHtml, escapeHtmlAttr } from "../../utils.js";
import { buildApiUrl, safePathSegment, uniThumbnailSrc } from "../shared/urls.js";
import { adoptCoverHandoff, removeCoverHandoff } from "../../components/cover-transition.js";
import { staticSnapshotAssetUrl } from "../../utils/static-snapshot.js";
import { coverCreditHtml, loadPhotoCredits } from "./cover-credit.js";
import { mountCoverMap, parseCoverCoordinates } from "./cover-map.js";
import {
  bindModeSwitch,
  bindPreferredCoverSettingChange,
  createLazyCoverVideo,
  modeButtonHtml,
  modeSwitchHtml,
  prefersVideoCover,
  syncModeSwitchState,
  whenUniversityVideos,
} from "./cover-modes.js";
import { readUniversityCoverMode, resolveInitialCoverMode } from "./cover-video-storage.js";
import { mountPhotolessCover } from "./gallery-photoless.js";
import { createPhotoViewer, displayPhoto, navigationHtml, photoPosition } from "./gallery-viewer.js";
import { getPreferredCoverPriority } from "../../settings.js";

function bindTouchGalleryButtons(gallery, preview, step, signal) {
  let press = null;
  let pendingClick = null;
  let suppressClick = null;

  function cancelPendingClick() {
    clearTimeout(pendingClick?.timer);
    pendingClick = null;
  }

  gallery.addEventListener("pointerdown", (event) => {
    cancelPendingClick();
    suppressClick = event.pointerType === "touch" && !event.isPrimary ? press?.button : null;
    const button = event.target.closest("button");
    press = button && event.pointerType === "touch" && event.isPrimary
      ? { button, id: event.pointerId, x: event.clientX, y: event.clientY, moved: false }
      : null;
  }, { signal });

  gallery.addEventListener("pointermove", (event) => {
    if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) {
      press.moved = true;
    }
  }, { signal });

  gallery.addEventListener("pointercancel", (event) => {
    if (press?.id !== event.pointerId) return;
    suppressClick = press.button;
    press = null;
  }, { signal });

  gallery.addEventListener("pointerup", (event) => {
    if (press?.id !== event.pointerId) return;
    const { button, x, y, moved } = press;
    press = null;
    const dx = event.clientX - x;
    const dy = event.clientY - y;
    if (moved || Math.hypot(dx, dy) > 10 || !button.contains(document.elementFromPoint(event.clientX, event.clientY))) {
      suppressClick = button;
      if (button === preview && Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy)) step(dx < 0 ? 1 : -1);
      return;
    }

    // Let native clicks take priority. Chromium can omit one after a swipe.
    const timer = setTimeout(() => {
      pendingClick = null;
      if (!button.getClientRects().length || button.disabled || button.getAttribute("aria-disabled") === "true") return;
      suppressClick = button;
      button.click();
    }, 100);
    pendingClick = { button, timer };
  }, { signal });

  gallery.addEventListener("click", (event) => {
    const button = event.target.closest("button");
    if (button && pendingClick?.button === button) cancelPendingClick();
    if (button && suppressClick === button && event.detail) event.stopImmediatePropagation();
  }, { capture: true, signal });

  return cancelPendingClick;
}

/** Adds the campus photos listed in the credits file to the main cover photo. */
function addCreditedPhotos(photos, universityId, credits) {
  photos[0].credit = credits.photos?.[universityId];
  for (const [filename, credit] of Object.entries(credits.gallery?.[universityId] || {})) {
    if (!/^[a-z0-9-]+\.jpg$/.test(filename) || !credit?.license) continue;
    const relPath = `gallery/${safePathSegment(universityId)}/${filename}`;
    const src = staticSnapshotAssetUrl(relPath) || buildApiUrl(`universities/assets/${relPath}`);
    photos.push({ src, credit });
  }
}

function coverControlsHtml(openLabel, hasCoordinates) {
  return `<div class="d-cover-placeholder" hidden role="status">
    ${heroIcon("building-office-2", "ui-icon ui-icon--24")}
    <span>${escapeHtml(t("universities.card.photo_unavailable"))}</span>
  </div>
  <button type="button" class="d-gallery-preview" aria-haspopup="dialog" aria-label="${escapeHtmlAttr(openLabel)}">
    <span class="d-gallery-preview-media"></span>
  </button>
    <div class="d-gallery-cover-credit"></div>
    ${navigationHtml()}
    ${hasCoordinates ? modeSwitchHtml(["photo", "map"]) : ""}
    <span class="d-gallery-status sr-only" role="status"></span>`;
}

/**
 * The photo on the cover itself. While another view is showing, loading results are only remembered.
 * @param {{ cover: HTMLElement, preview: HTMLElement, placeholder: HTMLElement, photos: Array<object>, isShowing: () => boolean }} parts
 */
function createCoverPhoto({ cover, preview, placeholder, photos, isShowing }) {
  const media = preview.querySelector(".d-gallery-preview-media");
  const status = { unavailable: false, previewHidden: false };

  function render(photo, { isPrimaryCover = false } = {}) {
    status.unavailable = false;
    status.previewHidden = false;
    if (isShowing()) {
      preview.hidden = false;
      placeholder.hidden = true;
      cover.classList.remove("is-photo-missing");
    }
    displayPhoto(media, photo, "", {
      isPrimaryCover,
      // The card photo carried in by the route transition stays underneath until the cover photo is ready.
      onLoad: () => {
        if (isShowing()) removeCoverHandoff(cover);
      },
      onUnavailable: () => {
        if (isShowing()) removeCoverHandoff(cover);
        status.unavailable = true;
        status.previewHidden = photos.length === 1 && !photos[0].credit;
        if (isShowing()) {
          placeholder.hidden = false;
          cover.classList.toggle("is-photo-missing", photos.length === 1);
          if (status.previewHidden) preview.hidden = true;
        }
      },
    });
  }

  return { render, status };
}

/** Left and right arrows step through photos, or through videos while the cover plays them. */
function bindGalleryKeys({ gallery, dialog, getMode, step, coverVideo, signal }) {
  for (const area of [gallery, dialog]) {
    area.addEventListener("keydown", (event) => {
      const mode = getMode();
      if (area === gallery && mode !== "photo" && mode !== "video") return;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.target.closest("a, select, input")) return;
      const direction = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
      const handled = mode === "video" && area === gallery
        ? coverVideo.step(direction)
        : Boolean(direction && step(direction));
      if (direction && handled) {
        event.preventDefault();
        event.stopPropagation();
      }
    }, { signal });
  }
}

export function mountUniversityGallery(
  cover,
  universityId,
  { coverAvailable = true, coordinates = null, universityName = "", mapHref = "" } = {},
) {
  if (!cover) return null;

  const hasCoordinates = Boolean(parseCoverCoordinates(coordinates));
  if (!coverAvailable) {
    return mountPhotolessCover(cover, universityId, { coordinates, hasCoordinates, universityName, mapHref });
  }

  const gallery = cover.parentElement;
  const label = t("university.gallery.label", "Campus photos");
  const openLabel = t("university.gallery.open", "Enlarge photo");
  const photos = [{
    src: uniThumbnailSrc(universityId, { forceFull: true }),
    fallback: uniThumbnailSrc(universityId, { forceFull: true, format: "jpg" }),
  }];
  let current = 0;
  const savedCoverMode = readUniversityCoverMode(universityId);
  let coverMode = resolveInitialCoverMode({
    savedMode: savedCoverMode,
    priority: getPreferredCoverPriority(),
    coverAvailable: true,
    hasCoordinates,
    hasVideos: false,
  });
  let userChangedMode = false;
  let coverMapController = null;
  let universityVideos = [];
  const listeners = new AbortController();
  const coverVideo = createLazyCoverVideo(cover, universityId, universityName, listeners.signal);
  adoptCoverHandoff(cover);

  cover.insertAdjacentHTML("beforeend", coverControlsHtml(openLabel, hasCoordinates));

  const preview = cover.querySelector(".d-gallery-preview");
  const placeholder = cover.querySelector(".d-cover-placeholder");
  const coverCredit = gallery.querySelector(".d-gallery-cover-credit");
  const coverNavigation = gallery.querySelector(".d-gallery-navigation");
  let modeSwitch = cover.querySelector(".d-cover-mode");
  const coverStatus = gallery.querySelector(".d-gallery-status");
  const viewer = createPhotoViewer(cover, {
    label,
    getPhoto: () => photos[current],
    getAlt: () => (photos.length > 1 ? photoPosition(current, photos.length) : label),
    onSwipe: step,
  });
  const coverPhoto = createCoverPhoto({ cover, preview, placeholder, photos, isShowing: () => coverMode === "photo" });
  const navigation = [coverNavigation, viewer.navigation];
  const counters = navigation.map((group) => group.querySelector(".d-gallery-count"));

  function applyCoverMode() {
    syncModeSwitchState(modeSwitch, coverMode);
    if (coverMode === "map") {
      coverVideo.hide();
      preview.hidden = true;
      placeholder.hidden = true;
      coverCredit.hidden = true;
      coverNavigation.hidden = true;
      cover.classList.remove("is-photo-missing");
      if (!coverMapController) {
        coverMapController = mountCoverMap(cover, {
          coordinates,
          universityName,
          mapHref,
          onReady: () => removeCoverHandoff(cover),
        });
      } else {
        coverMapController.show();
      }
      return;
    }
    if (coverMode === "video") {
      coverMapController?.hide();
      preview.hidden = true;
      placeholder.hidden = true;
      coverCredit.hidden = true;
      coverNavigation.hidden = true;
      cover.classList.remove("is-photo-missing");
      coverVideo.show(universityVideos, () => coverMode === "video");
      return;
    }
    coverMapController?.hide();
    coverVideo.hide();
    preview.hidden = coverPhoto.status.previewHidden;
    placeholder.hidden = !coverPhoto.status.unavailable;
    coverCredit.hidden = false;
    coverNavigation.hidden = photos.length <= 1;
    cover.classList.toggle("is-photo-missing", coverPhoto.status.unavailable && photos.length === 1);
  }

  function updateLabels() {
    const position = photos.length > 1 ? photoPosition(current, photos.length) : "";
    preview.setAttribute("aria-label", position ? `${openLabel} · ${position}` : openLabel);
    const credit = coverCreditHtml(photos[current].credit);
    coverCredit.innerHTML = credit;
    viewer.credit.innerHTML = credit;
    for (const counter of counters) counter.textContent = `${current + 1} / ${photos.length}`;
  }

  function selectPhoto(index) {
    if (index === current) return;
    current = index;
    coverPhoto.render(photos[current], { isPrimaryCover: false });
    updateLabels();
    if (viewer.dialog.open) viewer.render();
    const status = viewer.dialog.open ? viewer.status : coverStatus;
    status.textContent = photoPosition(current, photos.length);
  }

  function step(direction) {
    if (photos.length === 1) return false;
    selectPhoto((current + direction + photos.length) % photos.length);
    return true;
  }

  bindGalleryKeys({ gallery, dialog: viewer.dialog, getMode: () => coverMode, step, coverVideo, signal: listeners.signal });

  const setMode = (nextMode) => {
    coverMode = nextMode;
    applyCoverMode();
  };
  const bindCoverSwitch = () => bindModeSwitch(modeSwitch, {
    universityId,
    getMode: () => coverMode,
    onPick: (nextMode) => { userChangedMode = true; setMode(nextMode); },
    signal: listeners.signal,
  });
  bindCoverSwitch();

  const cancelGalleryTap = bindTouchGalleryButtons(gallery, preview, step, listeners.signal);
  preview.addEventListener("click", () => {
    if (viewer.dialog.open || !preview.isConnected || preview.hidden) return;
    preview.focus({ preventScroll: true });
    viewer.open();
  });

  coverPhoto.render(photos[current], { isPrimaryCover: true });
  if (coverMode === "map") {
    if (!cover.querySelector(".d-cover-handoff--map")) removeCoverHandoff(cover);
    applyCoverMode();
  }
  loadPhotoCredits().then((credits) => {
    if (listeners.signal.aborted || !credits) return;
    addCreditedPhotos(photos, universityId, credits);
    if (photos.length > 1) {
      for (const area of navigation) {
        area.hidden = area === coverNavigation && coverMode !== "photo";
        area.querySelector(".d-gallery-button--previous").addEventListener("click", () => step(-1));
        area.querySelector(".d-gallery-button--next").addEventListener("click", () => step(1));
      }
    }
    updateLabels();
  }).catch((error) => console.warn("gallery_credits_render_failed", error));

  whenUniversityVideos(universityId, listeners.signal, (videos) => {
    universityVideos = videos;
    if (!modeSwitch) {
      cover.insertAdjacentHTML("beforeend", modeSwitchHtml(["photo", "video"]));
      modeSwitch = cover.querySelector(".d-cover-mode");
      bindCoverSwitch();
    } else if (!modeSwitch.querySelector('[data-cover-mode="video"]')) {
      modeSwitch.insertAdjacentHTML("beforeend", modeButtonHtml("video"));
    }
    if (!userChangedMode && coverMode !== "video" && prefersVideoCover({ savedMode: savedCoverMode, coverAvailable: true, hasCoordinates })) {
      removeCoverHandoff(cover);
      setMode("video");
    }
  });

  bindPreferredCoverSettingChange({
    coverAvailable: true, hasCoordinates, getHasVideos: () => universityVideos.length > 0, getMode: () => coverMode,
    setMode: (nextMode) => { removeCoverHandoff(cover); setMode(nextMode); }, signal: listeners.signal,
  });

  return () => {
    listeners.abort();
    cancelGalleryTap();
    coverMapController?.dispose();
    coverVideo.dispose();
    viewer.dispose();
    coverNavigation.remove();
    coverCredit.remove();
    coverStatus.remove();
    modeSwitch?.remove();
    preview.remove();
    placeholder.remove();
  };
}
