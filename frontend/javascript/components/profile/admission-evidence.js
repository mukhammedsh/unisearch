import { escapeHtml, initCustomSelect, showToast } from "../../utils.js";
import { t } from "../../i18n.js";
import { evidenceFormHtml, localizedOptions, optionRows, renderLists } from "./admission-evidence-markup.js";
import {
  CREDENTIALS,
  PROGRAMS,
  SUPPORTED_EVIDENCE,
  readInstitutionRow,
  readLanguageRow,
} from "./admission-evidence-rows.js";

const EVIDENCE_SELECT_IDS = [
  "languageEvidenceKind",
  "languageEvidenceQualification",
  "languageEvidenceStatus",
  "languageEvidenceEntirely",
  "institutionEvidenceUniversity",
  "institutionEvidenceKind",
  "institutionEvidenceProgram",
  "institutionEvidenceEnrollmentStatus",
  "institutionEvidenceMetric",
  "institutionEvidenceCredential",
  "institutionEvidenceCredentialStatus",
];

// What each "add" button saves, how much of it, and which controls it clears afterwards.
const EVIDENCE_FORMS = [
  {
    buttonId: "addLanguageEvidence",
    listKey: "languageEvidence",
    readRow: readLanguageRow,
    limit: 10,
    limitMessage: () => t("profile.evidence.error.max_language", "You can save up to 10 language evidence records."),
    limitFieldId: "languageEvidenceKind",
    reset: {
      languageEvidenceCountry: "",
      languageEvidenceQualification: "",
      languageEvidenceStarted: "",
      languageEvidenceCompleted: "",
      languageEvidenceStatus: "unknown",
      languageEvidenceEntirely: "",
      languageEvidenceKind: "",
    },
  },
  {
    buttonId: "addInstitutionEvidence",
    listKey: "institutionalEvidence",
    readRow: readInstitutionRow,
    limit: 20,
    limitMessage: () => t("profile.evidence.error.max_institution", "You can save up to 20 institution evidence records."),
    limitFieldId: "institutionEvidenceUniversity",
    reset: {
      institutionEvidenceCredentialScore: "",
      institutionEvidenceProgram: "",
      institutionEvidenceUnits: "",
      institutionEvidenceMajorUnits: "",
      institutionEvidenceMajorSubjects: "",
      institutionEvidenceExpectedCompletion: "",
      institutionEvidenceValue: "",
      institutionEvidenceScale: "",
      institutionEvidenceTerm: "",
      institutionEvidenceCredential: "",
      institutionEvidenceCredentialDate: "",
    },
  },
];

function reportError(message, target) {
  target?.focus();
  showToast(message, "error");
}

/** Shows only the controls that apply to the current choices and keeps them in step as the choices change. */
function bindFieldVisibility(container) {
  const langKind = container.querySelector("#languageEvidenceKind");
  const institution = container.querySelector("#institutionEvidenceUniversity");
  const institutionKind = container.querySelector("#institutionEvidenceKind");
  const credentialSelect = container.querySelector("#institutionEvidenceCredential");

  const updateLanguageFields = () => {
    const showDetails = langKind.value && langKind.value !== "primary_language";
    container.querySelectorAll("[data-language-evidence-detail]").forEach((node) => { node.hidden = !showDetails; });
    container.querySelector("#addLanguageEvidence").hidden = !langKind.value;
  };
  const populateInstitutionOptions = () => {
    const universityId = institution.value;
    const kinds = SUPPORTED_EVIDENCE[universityId] || [];
    const programSuggestions = localizedOptions(PROGRAMS[universityId] || []);
    const credentialSuggestions = localizedOptions(CREDENTIALS[universityId] || []);
    const currentKind = institutionKind.value;
    const allowedKind = kinds.includes(currentKind) ? currentKind : "";
    institutionKind.innerHTML = `<option value="">${escapeHtml(t("profile.applicant_context.optional", "Not specified"))}</option>${optionRows(kinds.map((kind) => [kind, t(`profile.evidence.institution_kind.${kind}`, kind)]), allowedKind)}`;
    const programSelect = container.querySelector("#institutionEvidenceProgram");
    programSelect.innerHTML = `<option value="">${escapeHtml(t("profile.applicant_context.optional", "Not specified"))}</option>${optionRows(programSuggestions)}`;
    credentialSelect.innerHTML = `<option value="">${escapeHtml(t("profile.applicant_context.optional", "Not specified"))}</option>${optionRows(credentialSuggestions)}`;
  };
  const updateInstitutionFields = () => {
    container.querySelector("[data-institution-kind-field]").hidden = !institution.value;
    container.querySelector("#addInstitutionEvidence").hidden = !institutionKind.value;
    container.querySelectorAll("[data-institution-evidence-kind]").forEach((node) => { node.hidden = node.dataset.institutionEvidenceKind !== institutionKind.value; });
    container.querySelectorAll("[data-institution-evidence-field='program_id']").forEach((node) => { node.hidden = !institutionKind.value || institutionKind.value === "credential"; });
    container.querySelectorAll("[data-major-evidence-for]").forEach((node) => {
      const visible = institution.value === "mit-usa-cambridge"
        && institutionKind.value === "enrollment"
        && container.querySelector("#institutionEvidenceProgram").value === node.dataset.majorEvidenceFor;
      node.hidden = !visible;
      if (!visible) {
        const input = node.querySelector("input");
        if (input) input.value = "";
      }
    });
    const scoreField = container.querySelector("#institutionEvidenceCredentialScoreField");
    if (scoreField) {
      scoreField.hidden = credentialSelect.value !== "sc0x-course-credential" || institutionKind.value !== "credential";
      if (scoreField.hidden) container.querySelector("#institutionEvidenceCredentialScore").value = "";
    }
  };

  langKind.addEventListener("change", updateLanguageFields);
  institution.addEventListener("change", () => {
    populateInstitutionOptions();
    updateInstitutionFields();
  });
  institutionKind.addEventListener("change", updateInstitutionFields);
  container.querySelector("#institutionEvidenceProgram").addEventListener("change", updateInstitutionFields);
  credentialSelect.addEventListener("change", updateInstitutionFields);
  updateLanguageFields();
  populateInstitutionOptions();
  updateInstitutionFields();

  const languageStarted = container.querySelector("#languageEvidenceStarted");
  languageStarted.addEventListener("change", () => {
    const completed = container.querySelector("#languageEvidenceCompleted");
    if (languageStarted.value) completed.min = languageStarted.value;
    else completed.removeAttribute("min");
  });
}

// Delegated once per container; the latest profile and callback are read from the container at click time.
function bindDeleteButtons(container) {
  if (container.dataset.bound === "1") return;
  container.dataset.bound = "1";
  container.addEventListener("click", (event) => {
    const languageDelete = event.target.closest("[data-remove-language-evidence]");
    const institutionDelete = event.target.closest("[data-remove-institutional-evidence]");
    if (!languageDelete && !institutionDelete) return;
    const current = container._admissionEvidenceState;
    if (!current) return;
    const currentProfile = current.profile;
    const key = languageDelete ? "languageEvidence" : "institutionalEvidence";
    const index = Number((languageDelete || institutionDelete).dataset.removeLanguageEvidence
      ?? (languageDelete || institutionDelete).dataset.removeInstitutionalEvidence);
    if (!Number.isInteger(index) || index < 0 || index >= (currentProfile[key] || []).length) return;
    currentProfile[key].splice(index, 1);
    renderLists(container, currentProfile);
    current.onChange(currentProfile);
  });
}

function bindAddButtons(container, profile, onChange) {
  const field = (id) => container.querySelector(`#${id}`);
  const read = (id) => field(id).value;
  // Programmatic .value changes do not fire the select's own change event, so the custom control is told to re-read it.
  const setValue = (id, value) => {
    field(id).value = value;
    if (EVIDENCE_SELECT_IDS.includes(id)) field(id).dispatchEvent(new Event("change"));
  };

  EVIDENCE_FORMS.forEach(({ buttonId, listKey, readRow, limit, limitMessage, limitFieldId, reset }) => {
    field(buttonId).addEventListener("click", () => {
      const { row, error } = readRow(read);
      if (error) {
        reportError(error.message, field(error.fieldId));
        return;
      }
      profile[listKey] = Array.isArray(profile[listKey]) ? profile[listKey] : [];
      if (profile[listKey].length >= limit) {
        reportError(limitMessage(), field(limitFieldId));
        return;
      }
      profile[listKey].push(row);
      Object.entries(reset).forEach(([id, value]) => setValue(id, value));
      renderLists(container, profile);
      onChange(profile);
    });
  });
}

export function renderAdmissionEvidence(container, profile, onChange) {
  if (!container) return;
  container._admissionEvidenceState = { profile, onChange };
  // The previous render's custom selects hold window listeners; release them before the markup is replaced.
  (container._evidenceSelectCleanups || []).forEach((cleanup) => cleanup?.());
  container.innerHTML = evidenceFormHtml();
  container._evidenceSelectCleanups = EVIDENCE_SELECT_IDS.map((id) => initCustomSelect(id));
  bindFieldVisibility(container);
  renderLists(container, profile);
  bindDeleteButtons(container);
  bindAddButtons(container, profile, onChange);
}
