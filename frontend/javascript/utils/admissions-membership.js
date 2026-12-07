import { API_BASE } from "./runtime.js";
import { safeSessionStorage } from "./safe-storage.js";
import { hasStaticReviewedAdmissions, isStaticSnapshotReady, loadStaticSnapshotManifest } from "./static-snapshot.js";

const SESSION_KEY = `unisearch_reviewed_admissions_v1:${API_BASE}`;
const REQUEST_TIMEOUT_MS = 75_000;
/** @type {Set<string> | null} */
let liveReviewedIds = null;
/** @type {Promise<void> | null} */
let liveRequest = null;

/** @type {Map<string, boolean>} */
const observedMembership = new Map();

/** @param {unknown} ids */
function acceptLiveReviewedIds(ids) {
  if (!Array.isArray(ids) || !ids.every(id => typeof id === "string" && id.trim())) return false;
  liveReviewedIds = new Set(ids);
  return true;
}

async function loadLiveReviewedIds() {
  try {
    const response = await fetch(`${API_BASE}/universities/admissions/reviewed-ids`, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) return;
    const payload = await response.json();
    if (acceptLiveReviewedIds(payload?.reviewed_ids)) {
      safeSessionStorage.setJson(SESSION_KEY, payload.reviewed_ids);
    }
  } catch {
    // Keep choices for universities whose membership could not be confirmed.
    return;
  }
}

export async function ensureAdmissionsMembership() {
  if (await loadStaticSnapshotManifest()) return;
  if (liveReviewedIds || acceptLiveReviewedIds(safeSessionStorage.getJson(SESSION_KEY))) return;
  // Share one request across route initialization. A later route can recover from an outage.
  liveRequest ??= loadLiveReviewedIds().finally(() => { liveRequest = null; });
  await liveRequest;
}

/** @param {{id?: string, admissions_catalog?: {availability?: string}} | null | undefined} university */
export function rememberAdmissionsMembership(university) {
  const id = university?.id;
  const availability = university?.admissions_catalog?.availability;
  if (id && (availability === "reviewed" || availability === "legacy_unreviewed")) {
    observedMembership.set(id, availability === "reviewed");
  }
}

/** @param {string} universityId */
export function isReviewedAdmissionsId(universityId) {
  if (isStaticSnapshotReady()) return hasStaticReviewedAdmissions(universityId);
  return liveReviewedIds?.has(universityId) ?? observedMembership.get(universityId) ?? false;
}

/**
 * Whether a university payload (card, map point or detail) carries the reviewed admissions contract.
 * @param {{admissions_catalog?: {availability?: string}} | null | undefined} university
 */
export function hasReviewedAdmissions(university) {
  return university?.admissions_catalog?.availability === "reviewed";
}
