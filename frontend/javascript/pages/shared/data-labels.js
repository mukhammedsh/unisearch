/* frontend/javascript/pages/shared/data-labels.js */

import { getCurrentLanguage, t } from "../../i18n.js";
import {
  humanizeMachineLabel,
  translateAdmissionText,
  translateDataValue,
  translateFactSource,
  translateFactStatus,
  translateProgramName,
  translateTrackLabel,
  translateUniversityDescription,
  translateUniversityName,
  translateUnknownField,
  translateUnknownWord,
} from "../../university-translations.js";

const STUDY_LEVEL_DISPLAY_ORDER = ["bachelor", "master", "doctorate", "professional", "mba"];
const STUDY_LEVEL_LABEL_DEFAULTS = {
  bachelor: ["profile.option.study_level_bachelor", "Bachelor's"],
  master: ["profile.option.study_level_master", "Master's"],
  doctorate: ["profile.option.study_level_doctorate", "Doctorate / PhD"],
};

export function formatStudyLevelCounts(counts, { mbaKey, professionalKey }) {
  const out = [];
  STUDY_LEVEL_DISPLAY_ORDER.forEach((key) => {
    if (!counts.has(key)) return;
    let label = "";
    if (STUDY_LEVEL_LABEL_DEFAULTS[key]) {
      const [i18nKey, fallback] = STUDY_LEVEL_LABEL_DEFAULTS[key];
      label = t(i18nKey, fallback);
    } else if (key === "mba") {
      label = t(mbaKey, "MBA");
    } else {
      label = t(professionalKey, "Professional");
    }
    out.push({ key, label, count: counts.get(key) });
  });
  return out;
}

export function formatCampusSizeValue(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const translated = translateDataValue("campus_size", raw, raw);
  if (getCurrentLanguage() === "eng") return humanizeMachineLabel(translated, raw);
  return translated;
}

export function trCountry(value) {
  return translateDataValue("country", value, value);
}

export function trCity(value) {
  return translateDataValue("city", value, value);
}

export function trState(value) {
  return translateDataValue("state", value, value);
}

export function trProgramLanguage(value) {
  return translateDataValue("language", value, value);
}

export function trStudyLevel(value) {
  return translateDataValue("study_level", value, value);
}

export function trStudyMode(value) {
  return translateDataValue("study_mode", value, value);
}

export function trUniversityName(u) {
  return translateUniversityName(u?.id, String(u?.name || ""));
}

export function trUniversityDescription(u) {
  return translateUniversityDescription(u, String(u?.description || ""));
}

/**
 * Trims `value` and translates it with `translate(raw, raw)`; blank input stays blank.
 * @param {unknown} value
 * @param {(raw: string, fallback: string) => string} translate
 * @returns {string}
 */
function translateTrimmed(value, translate) {
  const raw = String(value || "").trim();
  return raw ? translate(raw, raw) : "";
}

export function trTrackLabel(label) {
  return translateTrimmed(label, translateTrackLabel);
}

/**
 * The university and track ids are part of the shared call signature but the text translation does not use them.
 * @param {unknown} _universityId
 * @param {unknown} _trackId
 * @param {unknown} value
 * @returns {string}
 */
export function trTrackDescription(_universityId, _trackId, value) {
  return translateTrimmed(value, translateAdmissionText);
}

export function trProgramName(value) {
  return translateTrimmed(value, translateProgramName);
}

export function trFactSource(value) {
  return translateTrimmed(value, translateFactSource);
}

export function trFactStatus(value) {
  return translateTrimmed(value, translateFactStatus);
}

export function unknownFieldText(fieldKey, fallbackField) {
  return translateUnknownWord(fieldKey, fallbackField);
}

export function unknownLabelText(fieldLabel, fallbackField = "") {
  return translateUnknownField(fieldLabel, fallbackField);
}

export function textOrUnknown(value, fieldKey, fallbackField) {
  const text = String(value ?? "").trim();
  return text || unknownFieldText(fieldKey, fallbackField);
}

export function ruPlural(n, one, few, many) {
  const abs = Math.abs(Number(n)) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return many;
  if (last > 1 && last < 5) return few;
  if (last === 1) return one;
  return many;
}

export function localizeDuration(rawValue) {
  const raw = String(rawValue || "").trim();
  if (!raw) return raw;

  const lang = getCurrentLanguage();
  if (lang === "rus") {
    return raw
      .replace(/\bor\b/gi, "или")
      .replace(/\bregular terms\b/gi, "обычных семестра")
      .replace(/\b(\d+)\s*(years?|yrs?)\b/gi, (_, n) => `${n} ${ruPlural(Number(n), "год", "года", "лет")}`)
      .replace(/\b(\d+)\s*months?\b/gi, (_, n) => `${n} ${ruPlural(Number(n), "месяц", "месяца", "месяцев")}`)
      .replace(/\b(\d+)\s*weeks?\b/gi, (_, n) => `${n} ${ruPlural(Number(n), "неделя", "недели", "недель")}`)
      .replace(/\b(\d+)\s*days?\b/gi, (_, n) => `${n} ${ruPlural(Number(n), "день", "дня", "дней")}`)
      .replace(/\b(\d+)\s*semesters?\b/gi, (_, n) => `${n} ${ruPlural(Number(n), "семестр", "семестра", "семестров")}`);
  }

  if (lang === "kaz") {
    return raw
      .replace(/\bor\b/gi, "немесе")
      .replace(/\bregular terms\b/gi, "қалыпты оқу мерзімі")
      .replace(/\b(\d+)\s*(years?|yrs?)\b/gi, "$1 жыл")
      .replace(/\b(\d+)\s*months?\b/gi, "$1 ай")
      .replace(/\b(\d+)\s*weeks?\b/gi, "$1 апта")
      .replace(/\b(\d+)\s*days?\b/gi, "$1 күн")
      .replace(/\b(\d+)\s*semesters?\b/gi, "$1 семестр");
  }

  return raw;
}
