// Readable names of reviewed deadline entries whose records keep the research key of their source table, and the label of
// a dated reference from an earlier cycle. The record keeps the key; only the page shows the localized name.
import { t, tFormat } from "../../i18n.js";
import { translateAdmissionEntry, translateAdmissionSummary } from "../../university-translations.js";

// Applicant categories that a reviewed fact keeps as a code, checked against the official pages on 2026-12-01.
// Stanford's "external_applicant" is a graduate applicant who is not a current Stanford student (current students apply
// through coterm or by adding a graduate degree); "current_stanford_undergraduate" is a coterminal master's applicant,
// an undergraduate with 120 units; "current_stanford_graduate_student" applies to a master's taken with a doctoral or
// professional degree (Neurosciences MS). MIT's MSMS is for "current students or graduates of an eligible partner or
// affiliate institution", and the Mathematics of Data SM "is only available to current MIT Undergraduates majoring in
// Mathematics" (Course 18 or 18-C).
const APPLICANT_CATEGORY_KEYS = Object.fromEntries([
  "external_applicant", "current_stanford_undergraduate", "current_stanford_graduate_student",
  "transfer_applicant", "transfer_need_based_aid", "graduate_applicant", "doctoral_applicant",
  "partner_or_affiliate_school_student_or_graduate", "current_mit_course_18_or_18_c_undergraduate",
].map(code => [code, code]));

/**
 * The applicant restriction of a calendar date in the reader's language; categories joined with "; " are read one by one.
 * @param {string} label The event's `applicantCategoryLabel`.
 * @param {{translateWording?: boolean}} [options] `translateWording: false` keeps published wording as given and only
 *   replaces coded categories (the comparison PDF lists published wording untranslated).
 * @returns {string}
 */
export function applicantCategoryText(label, { translateWording = true, id = "" } = {}) {
  const text = String(label || "");
  const translate = value => (translateWording
    ? (id ? translateAdmissionSummary(id, { section: "applicant_scope" }) || translateAdmissionEntry(id, value) : translateAdmissionEntry("", value)) || value
    : value);
  const parts = text.split("; ");
  // Published wording keeps its whole-label translation; only a coded category is read part by part.
  if (!parts.some(part => APPLICANT_CATEGORY_KEYS[part])) return text ? translate(text) : "";
  return parts.map(part => APPLICANT_CATEGORY_KEYS[part] ? t(`university.deadlines.applicant_category.${APPLICANT_CATEGORY_KEYS[part]}`) : translate(part)).join("; ");
}

// Nazarbayev University's master's and MD dates by applicant category, as NU's central 2026-2027 announcements define them:
// all grant types (international applicants and citizens of Kazakhstan), the second grant round for international applicants,
// fee-paying international applicants who need a visa before arrival, and all other fee-paying applicants.
const CATEGORY_BY_NAME = {
  grant_application: "grant_all", grant_test_submission: "grant_all",
  paid_international: "paid_visa", paid_kazakhstan: "paid_other",
  paid_prior_visa_application: "paid_visa", paid_prior_visa_test: "paid_visa",
  paid_other_application: "paid_other", paid_other_test: "paid_other",
  grant_kazakhstan_application: "grant_kazakhstan", grant_kazakhstan_test: "grant_kazakhstan",
  grant_international_application: "grant_international", grant_international_test: "grant_international",
};
// MD records name "<category> / <document>" (application, English, MCAT).
const MD_CATEGORY = { paid_prior_visa: "paid_visa", paid_other: "paid_other", grant_all: "grant_all" };
const MD_ENTRY = /^(paid_prior_visa|paid_other|grant_all) \/ (application|English|MCAT)$/;

/**
 * The localized name of a deadline entry kept as a research key, or "" when the name is published wording.
 * @param {string} name The record's `name`.
 * @returns {string}
 */
export function deadlineEntryName(name) {
  const text = String(name || "");
  if (text === "application_deadline") return t("university.admissions.reading.application_deadline");
  if (CATEGORY_BY_NAME[text]) return t(`university.deadlines.entry_name.${CATEGORY_BY_NAME[text]}`);
  const md = text.match(MD_ENTRY);
  if (!md) return "";
  const category = t(`university.deadlines.entry_name.${MD_CATEGORY[md[1]]}`);
  return md[2] === "application" ? category : `${category} · ${md[2] === "English" ? t("university.deadlines.entry_name.english_test") : md[2]}`;
}

/**
 * "Past-cycle reference" with the cycle the dated entry names ("2026–2027"), when it names one.
 * @param {string} [cycle]
 * @param {{ id?: string }} [options]
 * @returns {string}
 */
export function datedReferenceLabel(cycle, { id = "" } = {}) {
  const raw = String(cycle || "").trim();
  const localized = id && raw ? translateAdmissionEntry(id, raw) : raw;
  const text = localized.replace(/^(20\d{2})-(20\d{2})$/, "$1–$2");
  return text ? tFormat("university.deadlines.dated_reference_cycle", { cycle: text }) : t("university.deadlines.dated_reference");
}
