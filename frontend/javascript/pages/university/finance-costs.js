// Which published cost applies to an admission choice. Pure lookups; rendering lives in finance-section.js.
import { t } from "../../i18n.js";
import {
  getAdmissionChoicesFromCategories,
  getTrackFundingType,
  isPlainObject,
} from "../../university-detail-helpers.js";
import { modeAwareAnnualCost } from "../shared/finance.js";
import { categoryMatchesStudyLevel, getCategoryLevelsList, normalizeLevelKey } from "./section-context.js";

function isGraduateChoice(choice) {
  const levels = getCategoryLevelsList(choice).map(normalizeLevelKey);
  const scope = String(choice?.scope || "").toLowerCase();
  return levels.some((level) => ["master", "mba", "doctorate", "professional"].includes(level))
    || /^(graduate|postgraduate|doctoral)/.test(scope);
}

export function getFinanceChoicesForStudyLevel(categories, studyLevel) {
  const selectedLevelKey = normalizeLevelKey(studyLevel);
  const sourceCategories = Array.isArray(categories) ? categories : [];
  return sourceCategories
    .filter((category) => categoryMatchesStudyLevel(category, selectedLevelKey))
    .flatMap((category) => getAdmissionChoicesFromCategories([category]));
}

export function getFinanceForChoice(choice, universityFinance) {
  if (choice?.finance_override && typeof choice.finance_override === "object") {
    if (getTrackFundingType(choice) === "grant" && choice.__is_funding_option) return null;
    return choice.finance_override;
  }
  return isGraduateChoice(choice) ? null : universityFinance;
}

export function modeAwareAnnualCostIfKnown(finance, studyMode) {
  if (!finance || typeof finance !== "object") return undefined;
  const total = modeAwareAnnualCost(finance, studyMode);
  const publishedTotal = finance.total_cost_year_usd;
  const hasPublishedTotal = publishedTotal != null
    && String(publishedTotal).trim() !== ""
    && Number.isFinite(Number(publishedTotal));
  return !hasPublishedTotal && Number(total) === 0 ? undefined : total;
}

export function publishedAnnualCostRange(finance) {
  if (!finance || typeof finance !== "object") return null;
  const nestedRange = finance.total_cost_year_range && typeof finance.total_cost_year_range === "object"
    ? finance.total_cost_year_range
    : {};
  const minValue = nestedRange.min ?? finance.total_cost_year_min;
  const maxValue = nestedRange.max ?? finance.total_cost_year_max;
  const currency = String(nestedRange.currency || finance.currency || "").trim().toUpperCase();
  if (minValue == null || maxValue == null || String(minValue).trim() === "" || String(maxValue).trim() === "" || !currency) return null;
  const min = Number(minValue);
  const max = Number(maxValue);
  if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max < min) return null;
  return {
    min,
    max,
    currency,
    academicYear: String(nestedRange.academic_year || finance.academic_year || "").trim(),
    feeStatus: String(finance.fee_status || "").trim().toLowerCase(),
    scope: String(finance.scope || "").trim(),
  };
}

export function publishedAnnualCostRangeForChoice(choice, universityFinance) {
  const choiceRange = publishedAnnualCostRange(choice?.finance_override);
  if (choiceRange) return choiceRange;
  const universityRange = publishedAnnualCostRange(universityFinance);
  const categoryScope = String(choice?.category_label || choice?.label || "")
    .split("(")[0]
    .trim()
    .toLowerCase();
  if (!universityRange?.scope || !categoryScope || !universityRange.scope.toLowerCase().includes(categoryScope)) return null;
  return universityRange;
}

export function getCommonAnnualCostRange(choices, universityFinance) {
  if (!choices.length) return null;
  const ranges = choices.map((choice) => publishedAnnualCostRangeForChoice(choice, universityFinance));
  if (ranges.some((range) => !range)) return null;
  const signatures = new Set(ranges.map((range) => JSON.stringify(range)));
  if (signatures.size !== 1) return null;
  const range = ranges[0];
  return range.academicYear && (range.scope || range.feeStatus) ? range : null;
}

export function getProgramTuitionForChoice(choice, university) {
  const programIds = Array.isArray(choice?.program_ids) ? choice.program_ids.map((id) => String(id || "").trim().toLowerCase()) : [];
  const selectedProgramId = String(choice?.program_id || choice?.programId || "").trim().toLowerCase();
  if (!programIds.length && !selectedProgramId) return null;
  const catalogPrograms = Array.isArray(university?.academics?.programs) ? university.academics.programs : [];
  const identifiersFor = (item) => [item?.id, item?.course_number, item?.name, item?.title]
    .map((value) => String(value || "").trim().toLowerCase()).filter(Boolean);
  const selectedProgram = selectedProgramId
    ? catalogPrograms.find((item) => [item?.id, item?.course_number].some((id) => String(id || "").trim().toLowerCase() === selectedProgramId))
    : null;
  if (selectedProgramId && (!selectedProgram || (programIds.length && !identifiersFor(selectedProgram).some((id) => programIds.includes(id))))) return null;
  const resolvedPrograms = selectedProgram ? [selectedProgram] : programIds.map((programId) => {
    return catalogPrograms.find((item) => identifiersFor(item).includes(programId));
  });
  if (!selectedProgram && resolvedPrograms.some((program) => !program)) return null;
  const programs = [...new Set(resolvedPrograms)];
  const pricedPrograms = programs.map((program) => ({
    program,
    amount: Number(program?.tuition_year_usd),
    sourceUrl: String(program?.tuition_source_url || "").trim(),
    currency: String(program?.currency || "USD").trim().toUpperCase(),
    cycle: String(program?.tuition_cycle || "").trim(),
  }));
  if (!pricedPrograms.length || pricedPrograms.some(({ amount, sourceUrl, cycle }) => !Number.isFinite(amount) || amount <= 0 || !sourceUrl || !cycle)) return null;
  const tuitionSignatures = new Set(pricedPrograms.map(({ amount, currency, cycle }) => {
    const year = cycle.match(/\b20\d{2}[-–]\d{2,4}\b/)?.[0] || "";
    return JSON.stringify([amount, currency, year]);
  }));
  const { amount, sourceUrl, currency, cycle } = pricedPrograms[0] || {};
  const year = cycle?.match(/\b20\d{2}[-–]\d{2,4}\b/)?.[0] || "";
  if (tuitionSignatures.size !== 1 || !year) return null;
  return {
    finance: {
      total_cost_year_usd: amount,
      costs_breakdown_year_usd: { Tuition: amount },
      currency,
    },
    year,
    sourceUrl,
  };
}

export function annualCostRangeContext(range) {
  if (!range) return "";
  const applicantCategory = {
    domestic: t("university.finance.range_applicants.domestic", "Domestic applicants"),
    home: t("university.finance.range_applicants.home", "Home-fee applicants"),
    overseas: t("university.finance.range_applicants.overseas", "Overseas applicants"),
    international: t("university.finance.range_applicants.international", "International applicants"),
  }[range.feeStatus] || "";
  const scope = range.scope && range.scope.toLowerCase() !== "program"
    ? `${t("university.finance.range_scope_label", "Applies to")}: ${range.scope}`
    : "";
  const academicYear = range.academicYear
    ? `${t("university.finance.academic_year_label", "Academic year")}: ${range.academicYear}`
    : "";
  return [scope, applicantCategory, academicYear].filter(Boolean).join(" · ");
}

const byId = (items, id) => (Array.isArray(items) ? items : []).find((item) => String(item?.id || "") === String(id || ""));

function findChoiceRecords(university, choice) {
  const category = byId(university?.admission_categories, choice?.category_id);
  return { category, profile: byId(category?.requirement_profiles, choice?.requirement_profile_id) };
}

export function hasFundingSpecificFinanceOverride(university, choice) {
  const { category, profile } = findChoiceRecords(university, choice);
  if (!category) return false;
  const fundingOptions = Array.isArray(profile?.funding_options) && profile.funding_options.length
    ? profile.funding_options
    : category.funding_options;
  return isPlainObject(byId(fundingOptions, choice?.funding_option_id)?.finance_override);
}

export function getCourseFinanceWithoutAwardOverride(university, choice) {
  const { category, profile } = findChoiceRecords(university, choice);
  if (!category) return null;
  if (isPlainObject(profile?.finance_override)) return profile.finance_override;
  if (isPlainObject(category.finance_override)) return category.finance_override;
  return isGraduateChoice(choice) ? null : university?.finance || null;
}
