// These accepted records name application documents verbatim.
export const DOCUMENT_LABEL_KEYS = {
  "MIT application including essays/activities/academics": "document_application",
  "Secondary School Report with transcript": "document_school",
  "Two teacher recommendations": "document_references",
  "SAT or ACT": "document_tests",
};

export const TEST_ONLY_DOCUMENT = /^(?:SAT|ACT)(?: or (?:SAT|ACT))*$/i;
