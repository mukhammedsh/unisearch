import { hasStaticReviewedAdmissions } from "./static-snapshot.js";

/** @type {Map<string, boolean>} */
const observedMembership = new Map();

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
  return observedMembership.get(universityId) ?? hasStaticReviewedAdmissions(universityId);
}
