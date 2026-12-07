import { heroIcon } from "../../icons.js";
import { t, tFormat } from "../../i18n.js";
import { escapeHtml, escapeHtmlAttr } from "../../utils.js";
import { buildApiUrl, safePathSegment, uniThumbnailSrc } from "../shared/urls.js";
import { adoptCoverHandoff, removeCoverHandoff } from "../../components/cover-transition.js";
import { staticSnapshotAssetUrl } from "../../utils/static-snapshot.js";
import { coverCreditHtml, loadPhotoCredits } from "./cover-credit.js";
import { mountCoverMap, parseCoverCoordinates } from "./cover-map.js";
import { loadUniversityVideos } from "./cover-video-data.js";
import { readUniversityCoverMode, resolveInitialCoverMode, writeUniversityCoverMode } from "./cover-video-storage.js";
import { bindGalleryZoom, isPointInVisiblePhoto } from "./gallery-zoom.js";
import { bindDialogDismiss, openDialog } from "../../components/dialog.js";
import { SETTING_PREFERRED_COVER, getPreferredCoverPriority } from "../../settings.js";

const VIEWER_DIALOG_ID = "university-photo-viewer";
const NON_DISMISS_SELECTOR = [
  "button",
  "a",
  ".d-cover-credit",
  ".d-gallery-navigation",
  ".d-photo-zoom-controls",
  ".d-gallery-error",
  ".ui-spinner",
].join(", ");

function isDismissibleDarkArea(dialog, canvas, clientX, clientY) {
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return false;
  const hitTarget = document.elementFromPoint(clientX, clientY);
  if (!(hitTarget instanceof Element) || !dialog.contains(hitTarget)) return false;
  if (hitTarget.closest(NON_DISMISS_SELECTOR)) return false;
  return !isPointInVisiblePhoto(canvas, clientX, clientY);
}

function photoPosition(index, total) {
  return tFormat("university.gallery.position", { current: index + 1, total }, `Photo ${index + 1} of ${total}`);
}

function galleryButton(action, icon, label) {
  const actionClass = action === "close" ? "d-gallery-button--close" : `d-gallery-button--${action}`;
  const closeCommand = action === "close" ? " data-dialog-close" : "";
  return `<button type="button" class="d-gallery-button ${actionClass}" aria-label="${escapeHtmlAttr(label)}"${closeCommand}${action === "close" ? " autofocus" : ""}>
    ${heroIcon(icon, "ui-icon ui-icon--20")}
  </button>`;
}

function navigationHtml() {
  return `<div class="d-gallery-navigation" hidden>
    ${galleryButton("previous", "chevron-left", t("university.gallery.previous", "Previous photo"))}
    ${galleryButton("next", "chevron-right", t("university.gallery.next", "Next photo"))}
    <span class="d-gallery-count" aria-hidden="true"></span>
  </div>`;
}

function displayPhoto(host, photo, alt, { onLoad, onUnavailable, retry, isPrimaryCover = false } = {}) {
  const image = new Image();
  image.alt = alt;
  image.draggable = false;
  image.hidden = true;
  if (isPrimaryCover) image.classList.add("d-cover-primary");
  host.innerHTML = `<progress class="ui-spinner" aria-label="${escapeHtmlAttr(t("common.loading", "Loading"))}"></progress>
    <span class="d-gallery-error" hidden role="status">${escapeHtml(t("university.gallery.unavailable", "Photo unavailable"))}</span>`;
  const [spinner, error] = host.children;
  image.addEventListener("load", () => {
    if (!host.contains(image)) return;
    const reveal = () => {
      if (!host.contains(image)) return;
      image.hidden = false;
      spinner.hidden = true;
      onLoad?.(image);
    };
    if (typeof image.decode === "function") {
      void image.decode().then(reveal, reveal);
    } else {
      reveal();
    }
  });
  image.addEventListener("error", () => {
    if (!host.contains(image)) return;
    if (photo.fallback && image.getAttribute("src") !== photo.fallback) {
      image.src = photo.fallback;
      return;
    }
    spinner.hidden = true;
    if (onUnavailable) onUnavailable();
    else error.hidden = false;
    if (retry) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "d-gallery-button d-gallery-retry";
      button.textContent = t("error.retry", "Retry");
      button.addEventListener("click", retry);
      host.append(button);
    }
  });
  host.prepend(image);
  image.src = photo.src;
}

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

function syncModeSwitchState(modeSwitch, coverMode) {
  if (!modeSwitch) return;
  for (const button of modeSwitch.querySelectorAll("[data-cover-mode]")) {
    const active = button.dataset.coverMode === coverMode;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
  }
}

function bindPreferredCoverSettingChange({ coverAvailable, hasCoordinates, getHasVideos, getMode, setMode, signal }) {
  window.addEventListener("settingsChanged", (event) => {
    const key = event?.detail?.key;
    if (key !== SETTING_PREFERRED_COVER && key !== "reset") return;
    const nextMode = resolveInitialCoverMode({
      savedMode: null, priority: getPreferredCoverPriority(), coverAvailable, hasCoordinates, hasVideos: getHasVideos(),
    });
    if (nextMode !== getMode()) setMode(nextMode);
  }, { signal });
}

function createLazyCoverVideo(cover, universityId, universityName, signal) {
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

export function mountUniversityGallery(
  cover,
  universityId,
  { coverAvailable = true, coordinates = null, universityName = "", mapHref = "" } = {},
) {
  if (!cover) return null;

  const gallery = cover.parentElement;
  const hasCoordinates = Boolean(parseCoverCoordinates(coordinates));

  if (!coverAvailable) {
    const noCoverListeners = new AbortController();
    const savedNoCoverMode = readUniversityCoverMode(universityId);
    let userChangedNoCoverMode = false;
    let modeSwitch = null;
    let empty = null;
    let universityVideos = [];
    let coverMode = resolveInitialCoverMode({
      savedMode: savedNoCoverMode,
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
    const coverVideo = createLazyCoverVideo(cover, universityId, universityName, noCoverListeners.signal);

    if (!hasCoordinates) {
      cover.classList.add("is-photo-missing");
      empty = document.createElement("div");
      empty.className = "d-cover-placeholder";
      empty.setAttribute("aria-hidden", "true");
      empty.innerHTML = heroIcon("building-office-2", "ui-icon ui-icon--24");
      cover.append(empty);
    }

    function applyNoCoverMode() {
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

    loadUniversityVideos().then((videosMap) => {
      if (noCoverListeners.signal.aborted || !videosMap) return;
      const entries = videosMap[universityId];
      if (!Array.isArray(entries) || !entries.length) return;
      universityVideos = entries;
      if (!hasCoordinates) {
        coverMode = "video";
        applyNoCoverMode();
        return;
      }
      const mapLabel = t("university.action.map", "Map");
      const videoLabel = t("university.cover.video", "Video");
      cover.insertAdjacentHTML("beforeend", `<div class="ui-segmented d-cover-mode" role="group" aria-label="${escapeHtmlAttr(t("university.cover.view_switch", "Cover view"))}">
        <button type="button" class="ui-segmented__item active" data-cover-mode="map" title="${escapeHtmlAttr(mapLabel)}" aria-label="${escapeHtmlAttr(mapLabel)}" aria-pressed="true">${heroIcon("map", "ui-icon ui-icon--16")}</button>
        <button type="button" class="ui-segmented__item" data-cover-mode="video" title="${escapeHtmlAttr(videoLabel)}" aria-label="${escapeHtmlAttr(videoLabel)}" aria-pressed="false">${heroIcon("video-camera", "ui-icon ui-icon--16")}</button>
      </div>`);
      modeSwitch = cover.querySelector(".d-cover-mode");
      modeSwitch?.addEventListener("click", (event) => {
        const button = event.target.closest("[data-cover-mode]");
        if (!button) return;
        const nextMode = button.dataset.coverMode === "video" ? "video" : "map";
        if (nextMode === coverMode) return;
        userChangedNoCoverMode = true;
        coverMode = nextMode;
        writeUniversityCoverMode(universityId, nextMode);
        applyNoCoverMode();
      }, { signal: noCoverListeners.signal });
      const resolvedWithVideos = resolveInitialCoverMode({
        savedMode: savedNoCoverMode,
        priority: getPreferredCoverPriority(),
        coverAvailable: false,
        hasCoordinates,
        hasVideos: true,
      });
      if (!userChangedNoCoverMode && resolvedWithVideos === "video" && coverMode !== "video") {
        coverMode = "video";
        applyNoCoverMode();
      }
    }).catch((error) => console.warn("gallery_videos_render_failed", error));

    bindPreferredCoverSettingChange({
      coverAvailable: false, hasCoordinates, getHasVideos: () => universityVideos.length > 0, getMode: () => coverMode,
      setMode: (nextMode) => { coverMode = nextMode; applyNoCoverMode(); }, signal: noCoverListeners.signal,
    });

    return () => {
      noCoverListeners.abort();
      coverMapController?.dispose();
      coverVideo.dispose();
      modeSwitch?.remove();
      cover.classList.remove("is-photo-missing");
      empty?.remove();
    };
  }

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
  let photoUnavailable = false;
  let photoPreviewHidden = false;
  const listeners = new AbortController();
  const coverVideo = createLazyCoverVideo(cover, universityId, universityName, listeners.signal);
  adoptCoverHandoff(cover);

  const photoLabel = t("university.cover.photo", "Photo");
  const mapLabel = t("university.action.map", "Map");
  const modeSwitchHtml = hasCoordinates
    ? `<div class="ui-segmented d-cover-mode" role="group" aria-label="${escapeHtmlAttr(t("university.cover.view_switch", "Cover view"))}">
        <button type="button" class="ui-segmented__item active" data-cover-mode="photo" title="${escapeHtmlAttr(photoLabel)}" aria-label="${escapeHtmlAttr(photoLabel)}" aria-pressed="true">${heroIcon("photo", "ui-icon ui-icon--16")}</button>
        <button type="button" class="ui-segmented__item" data-cover-mode="map" title="${escapeHtmlAttr(mapLabel)}" aria-label="${escapeHtmlAttr(mapLabel)}" aria-pressed="false">${heroIcon("map", "ui-icon ui-icon--16")}</button>
      </div>`
    : "";

  cover.insertAdjacentHTML("beforeend", `<div class="d-cover-placeholder" hidden role="status">
    ${heroIcon("building-office-2", "ui-icon ui-icon--24")}
    <span>${escapeHtml(t("universities.card.photo_unavailable"))}</span>
  </div>
  <button type="button" class="d-gallery-preview" aria-haspopup="dialog" aria-label="${escapeHtmlAttr(openLabel)}">
    <span class="d-gallery-preview-media"></span>
  </button>
    <div class="d-gallery-cover-credit"></div>
    ${navigationHtml()}
    ${modeSwitchHtml}
    <span class="d-gallery-status sr-only" role="status"></span>`);
  cover.insertAdjacentHTML("afterend", `<dialog id="${VIEWER_DIALOG_ID}" class="d-photo-viewer motion-top-layer motion-top-layer--fade" closedby="any" aria-label="${escapeHtmlAttr(label)}">
      ${galleryButton("close", "arrow-left", t("common.close", "Close"))}
      <div class="d-gallery-viewer-credit"></div>
      <div class="d-photo-zoom-controls">
        ${galleryButton("zoom-out", "minus", t("university.gallery.zoom_out", "Zoom out"))}
        ${galleryButton("zoom-in", "plus", t("university.gallery.zoom_in", "Zoom in"))}
      </div>
      <div class="d-photo-stage"><div class="d-photo-canvas"></div></div>
      ${navigationHtml()}
      <span class="sr-only" role="status"></span>
    </dialog>`);

  const preview = cover.querySelector(".d-gallery-preview");
  const placeholder = cover.querySelector(".d-cover-placeholder");
  const previewMedia = preview.querySelector(".d-gallery-preview-media");
  const coverCredit = gallery.querySelector(".d-gallery-cover-credit");
  const coverNavigation = gallery.querySelector(".d-gallery-navigation");
  let modeSwitch = cover.querySelector(".d-cover-mode");
  const coverStatus = gallery.querySelector(".d-gallery-status");
  const dialog = gallery.querySelector(".d-photo-viewer");
  const canvas = dialog.querySelector(".d-photo-canvas");
  const close = dialog.querySelector(".d-gallery-button--close");
  const viewerCredit = dialog.querySelector(".d-gallery-viewer-credit");
  const viewerStatus = dialog.querySelector("[role=status]");
  const navigation = [coverNavigation, dialog.querySelector(".d-gallery-navigation")];
  const counters = navigation.map((group) => group.querySelector(".d-gallery-count"));
  const zoom = bindGalleryZoom({
    canvas,
    dialog,
    zoomIn: dialog.querySelector(".d-gallery-button--zoom-in"),
    zoomOut: dialog.querySelector(".d-gallery-button--zoom-out"),
    onSwipe: step,
  });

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
    preview.hidden = photoPreviewHidden;
    placeholder.hidden = !photoUnavailable;
    coverCredit.hidden = false;
    coverNavigation.hidden = photos.length <= 1;
    cover.classList.toggle("is-photo-missing", photoUnavailable && photos.length === 1);
  }

  function renderPreview({ initialMount = false } = {}) {
    photoUnavailable = false;
    photoPreviewHidden = false;
    if (coverMode === "photo") {
      preview.hidden = false;
      placeholder.hidden = true;
      cover.classList.remove("is-photo-missing");
    }
    displayPhoto(previewMedia, photos[current], "", {
      isPrimaryCover: initialMount && current === 0,
      // The card photo carried in by the route transition stays underneath until the cover photo is ready.
      onLoad: () => {
        if (coverMode === "photo") removeCoverHandoff(cover);
      },
      onUnavailable: () => {
        if (coverMode === "photo") removeCoverHandoff(cover);
        photoUnavailable = true;
        photoPreviewHidden = photos.length === 1 && !photos[0].credit;
        if (coverMode === "photo") {
          placeholder.hidden = false;
          cover.classList.toggle("is-photo-missing", photos.length === 1);
          if (photoPreviewHidden) preview.hidden = true;
        }
      },
    });
  }

  function renderViewer() {
    zoom.setImage(null);
    dialog.style.removeProperty("--photo-fit-height");
    displayPhoto(canvas, photos[current], photos.length > 1 ? photoPosition(current, photos.length) : label, {
      onLoad: (image) => {
        zoom.setImage(image);
        const heightRatio = image.naturalHeight / image.naturalWidth;
        dialog.style.setProperty("--photo-fit-height",
          `min(${image.naturalHeight}px, calc((100vw - 2 * var(--photo-stage-gutter)) * ${heightRatio}), 100%)`);
      },
      retry: () => {
        close.focus();
        renderViewer();
      },
    });
  }

  function updateLabels() {
    const position = photos.length > 1 ? photoPosition(current, photos.length) : "";
    preview.setAttribute("aria-label", position ? `${openLabel} · ${position}` : openLabel);
    const credit = coverCreditHtml(photos[current].credit);
    coverCredit.innerHTML = credit;
    viewerCredit.innerHTML = credit;
    for (const counter of counters) counter.textContent = `${current + 1} / ${photos.length}`;
  }

  function selectPhoto(index) {
    if (index === current) return;
    current = index;
    renderPreview();
    updateLabels();
    if (dialog.open) renderViewer();
    const status = dialog.open ? viewerStatus : coverStatus;
    status.textContent = photoPosition(current, photos.length);
  }

  function step(direction) {
    if (photos.length === 1) return false;
    selectPhoto((current + direction + photos.length) % photos.length);
    return true;
  }

  for (const area of [gallery, dialog]) {
    area.addEventListener("keydown", (event) => {
      if (area === gallery && coverMode !== "photo" && coverMode !== "video") return;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.target.closest("a, select, input")) return;
      const direction = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
      const handled = coverMode === "video" && area === gallery
        ? coverVideo.step(direction)
        : Boolean(direction && step(direction));
      if (direction && handled) {
        event.preventDefault();
        event.stopPropagation();
      }
    }, { signal: listeners.signal });
  }

  function bindModeSwitch(element) {
    element?.addEventListener("click", (event) => {
      const button = event.target.closest("[data-cover-mode]");
      if (!button) return;
      const raw = button.dataset.coverMode;
      const nextMode = raw === "map" ? "map" : raw === "video" ? "video" : "photo";
      if (nextMode === coverMode) return;
      userChangedMode = true;
      coverMode = nextMode;
      writeUniversityCoverMode(universityId, nextMode);
      applyCoverMode();
    }, { signal: listeners.signal });
  }

  bindModeSwitch(modeSwitch);

  const cancelGalleryTap = bindTouchGalleryButtons(gallery, preview, step, listeners.signal);
  // The viewer fills the viewport: a tap on the dark area around the photo and controls closes it.
  const cancelBackdropDismiss = bindDialogDismiss(dialog, {
    isOutside: (event) => isDismissibleDarkArea(dialog, canvas, event.clientX, event.clientY),
  });
  preview.addEventListener("click", () => {
    if (dialog.open || !preview.isConnected || preview.hidden) return;
    renderViewer();
    preview.focus({ preventScroll: true });
    openDialog(dialog);
  });
  dialog.addEventListener("close", () => {
    if (!dialog.open) zoom.setImage(null);
  });

  renderPreview({ initialMount: true });
  if (coverMode === "map") {
    if (!cover.querySelector(".d-cover-handoff--map")) removeCoverHandoff(cover);
    applyCoverMode();
  }
  loadPhotoCredits().then((credits) => {
    if (listeners.signal.aborted || !credits) return;
    photos[0].credit = credits.photos?.[universityId];
    for (const [filename, credit] of Object.entries(credits.gallery?.[universityId] || {})) {
      if (!/^[a-z0-9-]+\.jpg$/.test(filename) || !credit?.license) continue;
      const relPath = `gallery/${safePathSegment(universityId)}/${filename}`;
      const src = staticSnapshotAssetUrl(relPath) || buildApiUrl(`universities/assets/${relPath}`);
      photos.push({ src, credit });
    }
    if (photos.length > 1) {
      for (const area of navigation) {
        area.hidden = area === coverNavigation && coverMode !== "photo";
        area.querySelector(".d-gallery-button--previous").addEventListener("click", () => step(-1));
        area.querySelector(".d-gallery-button--next").addEventListener("click", () => step(1));
      }
    }
    updateLabels();
  }).catch((error) => console.warn("gallery_credits_render_failed", error));

  loadUniversityVideos().then((videosMap) => {
    if (listeners.signal.aborted || !videosMap) return;
    const entries = videosMap[universityId];
    if (!Array.isArray(entries) || !entries.length) return;
    universityVideos = entries;
    const videoLabel = t("university.cover.video", "Video");
    const videoBtnHtml = `<button type="button" class="ui-segmented__item" data-cover-mode="video" title="${escapeHtmlAttr(videoLabel)}" aria-label="${escapeHtmlAttr(videoLabel)}" aria-pressed="false">${heroIcon("video-camera", "ui-icon ui-icon--16")}</button>`;
    if (modeSwitch) {
      if (!modeSwitch.querySelector('[data-cover-mode="video"]')) {
        modeSwitch.insertAdjacentHTML("beforeend", videoBtnHtml);
      }
    } else {
      cover.insertAdjacentHTML("beforeend", `<div class="ui-segmented d-cover-mode" role="group" aria-label="${escapeHtmlAttr(t("university.cover.view_switch", "Cover view"))}">
        <button type="button" class="ui-segmented__item active" data-cover-mode="photo" title="${escapeHtmlAttr(photoLabel)}" aria-label="${escapeHtmlAttr(photoLabel)}" aria-pressed="true">${heroIcon("photo", "ui-icon ui-icon--16")}</button>
        ${videoBtnHtml}
      </div>`);
      modeSwitch = cover.querySelector(".d-cover-mode");
      bindModeSwitch(modeSwitch);
    }
    const resolvedWithVideos = resolveInitialCoverMode({
      savedMode: savedCoverMode,
      priority: getPreferredCoverPriority(),
      coverAvailable: true,
      hasCoordinates,
      hasVideos: true,
    });
    if (!userChangedMode && resolvedWithVideos === "video" && coverMode !== "video") {
      removeCoverHandoff(cover);
      coverMode = "video";
      applyCoverMode();
    }
  }).catch((error) => console.warn("gallery_videos_render_failed", error));

  bindPreferredCoverSettingChange({
    coverAvailable: true, hasCoordinates, getHasVideos: () => universityVideos.length > 0, getMode: () => coverMode,
    setMode: (nextMode) => { removeCoverHandoff(cover); coverMode = nextMode; applyCoverMode(); }, signal: listeners.signal,
  });

  return () => {
    listeners.abort();
    cancelGalleryTap();
    cancelBackdropDismiss();
    coverMapController?.dispose();
    coverVideo.dispose();
    zoom.dispose();
    dialog.close();
    dialog.remove();
    coverNavigation.remove();
    coverCredit.remove();
    coverStatus.remove();
    modeSwitch?.remove();
    preview.remove();
    placeholder.remove();
  };
}
