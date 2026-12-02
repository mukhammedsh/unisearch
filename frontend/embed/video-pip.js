// @ts-check
/* video-pip.js - Same-origin YouTube embed wrapper for Document Picture-in-Picture (preserves HTTP Referer) */

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const LANG_RE = /^[a-z]{2,3}(?:-[A-Z]{2})?$/;
const YOUTUBE_EMBED_ORIGIN = "https://www.youtube-nocookie.com";
const YOUTUBE_ORIGINS = new Set(["https://www.youtube-nocookie.com", "https://www.youtube.com"]);

const search = new URLSearchParams(window.location.search);
const videoId = String(search.get("v") || "").trim();

if (YOUTUBE_ID_RE.test(videoId)) {
  const hl = String(search.get("hl") || "en").trim();
  const ccLang = String(search.get("cc_lang") || "").trim();
  const ccLoad = search.get("cc") === "1";
  const start = Math.max(0, Math.floor(Number(search.get("start") || 0) || 0));
  const widgetId = Math.max(1, Math.floor(Number(search.get("widgetId") || 1) || 1));
  const title = String(search.get("title") || "YouTube video").slice(0, 200);
  const rawPlaylist = String(search.get("playlist") || "")
    .split(",")
    .map((item) => item.trim())
    .filter((id) => YOUTUBE_ID_RE.test(id) && id !== videoId)
    .slice(0, 25);

  document.title = title;

  const params = new URLSearchParams({
    autoplay: "1",
    rel: "0",
    playsinline: "1",
    enablejsapi: "1",
    hl: LANG_RE.test(hl) ? hl : "en",
  });
  if (/^https?:\/\//i.test(window.location.origin)) {
    params.set("origin", window.location.origin);
  }
  if (ccLoad && LANG_RE.test(ccLang)) {
    params.set("cc_lang_pref", ccLang);
    params.set("cc_load_policy", "1");
  }
  if (start > 0) {
    params.set("start", String(start));
  }
  if (rawPlaylist.length) {
    params.set("playlist", rawPlaylist.join(","));
  }

  const iframe = document.createElement("iframe");
  iframe.className = "video-pip-frame";
  iframe.src = `${YOUTUBE_EMBED_ORIGIN}/embed/${encodeURIComponent(videoId)}?${params.toString()}`;
  iframe.title = title;
  iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen";
  iframe.referrerPolicy = "strict-origin-when-cross-origin";
  iframe.allowFullscreen = true;

  const sendListening = () => {
    try {
      iframe.contentWindow?.postMessage(
        JSON.stringify({ event: "listening", id: widgetId, channel: "widget" }),
        YOUTUBE_EMBED_ORIGIN,
      );
    } catch {
      // Cross-origin frame may still be loading.
    }
  };

  /** @type {number | null} */
  let retryTimer = null;
  iframe.addEventListener("load", () => {
    sendListening();
    retryTimer = window.setTimeout(sendListening, 450);
  });

  window.addEventListener("message", (event) => {
    if (event.source !== iframe.contentWindow) return;
    if (event.origin && !YOUTUBE_ORIGINS.has(event.origin)) return;
    if (typeof event.data !== "string") return;
    /** @type {Record<string, unknown> | null} */
    let payload = null;
    try {
      payload = JSON.parse(event.data);
    } catch {
      return;
    }
    if (!payload || payload.event !== "infoDelivery" || !payload.info || typeof payload.info !== "object") return;
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
    const info = /** @type {Record<string, unknown>} */ (payload.info);
    const videoData = info.videoData && typeof info.videoData === "object"
      ? /** @type {Record<string, unknown>} */ (info.videoData)
      : null;
    const activeVideoId = typeof videoData?.video_id === "string" && YOUTUBE_ID_RE.test(videoData.video_id)
      ? videoData.video_id
      : null;
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(
        {
          type: "unisearch-pip-yt",
          videoId: activeVideoId,
          currentTime: typeof info.currentTime === "number" && Number.isFinite(info.currentTime) ? info.currentTime : null,
          playerState: typeof info.playerState === "number" ? info.playerState : null,
        },
        window.location.origin,
      );
    }
  });

  document.body.append(iframe);
}
