// Photo loading, the gallery controls and the full-screen photo viewer.
import { heroIcon } from "../../icons.js";
import { t, tFormat } from "../../i18n.js";
import { escapeHtml, escapeHtmlAttr } from "../../utils.js";
import { bindDialogDismiss, openDialog } from "../../components/dialog.js";
import { bindGalleryZoom, isPointInVisiblePhoto } from "./gallery-zoom.js";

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

export function photoPosition(index, total) {
  return tFormat("university.gallery.position", { current: index + 1, total }, `Photo ${index + 1} of ${total}`);
}

function galleryButton(action, icon, label) {
  const actionClass = action === "close" ? "d-gallery-button--close" : `d-gallery-button--${action}`;
  const closeCommand = action === "close" ? " data-dialog-close" : "";
  return `<button type="button" class="d-gallery-button ${actionClass}" aria-label="${escapeHtmlAttr(label)}"${closeCommand}${action === "close" ? " autofocus" : ""}>
    ${heroIcon(icon, "ui-icon ui-icon--20")}
  </button>`;
}

export function navigationHtml() {
  return `<div class="d-gallery-navigation" hidden>
    ${galleryButton("previous", "chevron-left", t("university.gallery.previous", "Previous photo"))}
    ${galleryButton("next", "chevron-right", t("university.gallery.next", "Next photo"))}
    <span class="d-gallery-count" aria-hidden="true"></span>
  </div>`;
}

export function displayPhoto(host, photo, alt, { onLoad, onUnavailable, retry, isPrimaryCover = false } = {}) {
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

/**
 * @param {HTMLElement} cover The dialog is inserted after it.
 * @param {{ getPhoto: () => object, getAlt: () => string, onSwipe: (direction: number) => void }} source
 */
export function createPhotoViewer(cover, { label, getPhoto, getAlt, onSwipe }) {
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
  const dialog = cover.parentElement.querySelector(".d-photo-viewer");
  const canvas = dialog.querySelector(".d-photo-canvas");
  const close = dialog.querySelector(".d-gallery-button--close");
  const zoom = bindGalleryZoom({
    canvas,
    dialog,
    zoomIn: dialog.querySelector(".d-gallery-button--zoom-in"),
    zoomOut: dialog.querySelector(".d-gallery-button--zoom-out"),
    onSwipe,
  });

  function render() {
    zoom.setImage(null);
    dialog.style.removeProperty("--photo-fit-height");
    displayPhoto(canvas, getPhoto(), getAlt(), {
      onLoad: (image) => {
        zoom.setImage(image);
        const heightRatio = image.naturalHeight / image.naturalWidth;
        dialog.style.setProperty("--photo-fit-height",
          `min(${image.naturalHeight}px, calc((100vw - 2 * var(--photo-stage-gutter)) * ${heightRatio}), 100%)`);
      },
      retry: () => {
        close.focus();
        render();
      },
    });
  }

  // The viewer fills the viewport: a tap on the dark area around the photo and controls closes it.
  const cancelBackdropDismiss = bindDialogDismiss(dialog, {
    isOutside: (event) => isDismissibleDarkArea(dialog, canvas, event.clientX, event.clientY),
  });
  dialog.addEventListener("close", () => {
    if (!dialog.open) zoom.setImage(null);
  });

  return {
    dialog,
    navigation: dialog.querySelector(".d-gallery-navigation"),
    credit: dialog.querySelector(".d-gallery-viewer-credit"),
    status: dialog.querySelector("[role=status]"),
    render,
    open() {
      render();
      openDialog(dialog);
    },
    dispose() {
      cancelBackdropDismiss();
      zoom.dispose();
      dialog.close();
      dialog.remove();
    },
  };
}
