/* frontend/javascript/pages/universities/compare-specs.js */

import {
  escapeHtml,
  escapeHtmlAttr,
  moneyUSD,
  getExamDisplayName,
  canonicalizeExamId,
  formatExamValue,
} from "../../utils.js";

import { trTrackDescription } from "../shared/data-labels.js";
import { formatStudentCount, formatUiNumber, toFiniteNumber } from "../shared/ui-format.js";

import {
  translateWord,
  translateFactSource,
  humanizeMachineLabel,
} from "../../university-translations.js";

import { getTrackFundingType } from "../../university-detail-helpers.js";
import { t, tFormat } from "../../i18n.js";

import {
  compareScopeLabel,
  compareLocationText,
  compareAidText,
  comparePublishedAdmission,
  compareProgramSummary,
  compareProgramTitle,
  compareStudyModeText,
  compareUndergraduateStructureText,
  compareAdmissionOptionEntries,
  compareSelectedAdmissionEntry,
  compareSelectedAdmissionOption,
  compareSelectedAnnualCost,
  compareSelectedCostContext,
  compareTrackLabel,
  compareFundingChoiceText,
  compareRequirementsText,
  compareAverageScoreText,
  compareLanguageProofText,
  compareExtraRequirementsText,
  compareSourceMeta,
  compareDataConfidenceText,
  compareCountText,
  comparePercentText,
  compareScoreText,
  compareCampusAreaText,
  compareBachelorProgramCount,
  compareLanguageCount,
  compareStudyFormatCount,
  compareStudyFormatSource,
  compareMajorTagCount,
  compareAidScore,
  compareCostBreakdownText,
  formatCompareCostRange,
  hasReviewedAdmissions,
} from "./compare-helpers.js";

export const compareSlotLabel = (index) => tFormat(
  "universities.compare.pair_slot",
  { number: String(index + 1) },
  `University ${index + 1}`
);

export function hasUnconfirmedGrantPrice(university, choices = null) {
    const selectedFunding = compareSelectedAdmissionOption(university, choices);
    return getTrackFundingType(selectedFunding) === "grant"
        && Boolean(selectedFunding?.__is_funding_option)
        && selectedFunding?.finance_override
        && typeof selectedFunding.finance_override === "object";
}

export function compareCostContextForDisplay(university, choices = null) {
    if (hasUnconfirmedGrantPrice(university, choices)) {
        return {
            min: null,
            max: null,
            currency: String(university?.finance?.currency || "USD").trim().toUpperCase(),
            academicYear: "",
            feeStatus: "",
            scope: "",
            source: "",
            sourceUrl: "",
            verifiedAt: "",
        };
    }
    return compareSelectedCostContext(university, choices);
}

/** A fact source counts as verified when it names both its official URL and the date it was checked. */
export const hasVerifiedSource = (meta) => Boolean(String(meta?.url || "").trim() && String(meta?.verifiedAt || "").trim());

/** @param {unknown} value @returns {Record<string, any>} */
const asObject = (value) => (value && typeof value === "object" ? value : {});

/** Finite numeric values of an exam-keyed map whose key names the same exam as `examId`. */
const examValues = (map, examId) => {
    const target = canonicalizeExamId(examId);
    return Object.entries(asObject(map))
        .filter(([key]) => canonicalizeExamId(key) === target)
        .map(([, value]) => toFiniteNumber(value))
        .filter((n) => n !== null);
};

const selectedLanguageRequirementMaps = (u) => {
    const option = compareSelectedAdmissionOption(u);
    return (Array.isArray(option?.language_requirements) ? option.language_requirements : [])
        .map((entry) => asObject(entry?.requirements));
};

function compareAnnualCostForDisplay(university, choices = null) {
    return hasUnconfirmedGrantPrice(university, choices)
        ? null
        : compareSelectedAnnualCost(university, choices);
}

export const compareOptionFundingDeltaPreview = (entry, entries) => {
    const option = entry?.option || {};
    if (getTrackFundingType(option) !== "grant") return "";
    const sameRoute = (candidate) => (
        String(candidate?.option?.category_id || "") === String(option?.category_id || "")
        && String(candidate?.option?.requirement_profile_id || "") === String(option?.requirement_profile_id || "")
    );
    const paidBaseline = (Array.isArray(entries) ? entries : [])
        .find((candidate) => candidate?.key !== entry?.key && sameRoute(candidate) && getTrackFundingType(candidate.option) === "paid");
    const paidRequirements = paidBaseline?.option?.requirements;
    const baseline = paidRequirements && typeof paidRequirements === "object" ? paidRequirements : asObject(option?.base_requirements);
    const req = asObject(option?.requirements);
    const fundingReq = asObject(option?.funding_requirements);
    const keys = Object.keys(req).filter((key) => {
        if (Object.prototype.hasOwnProperty.call(fundingReq, key)) return true;
        return baseline[key] !== undefined && String(baseline[key]) !== String(req[key]);
    });
    const rows = keys
        .filter((key) => req[key] !== null && req[key] !== undefined && req[key] !== "")
        .map((key) => {
            const baseValue = baseline[key];
            const currentVal = formatExamValue(key, req[key]);
            const current = `${getExamDisplayName(key)} ${currentVal}`;
            const formattedBase = formatExamValue(key, baseValue);
            return baseValue !== null && baseValue !== undefined && baseValue !== "" && String(baseValue) !== String(req[key])
                ? tFormat(
                    "universities.compare.configure.funding_delta_from",
                    { value: current, base: formattedBase },
                    `${current} (standard ${formattedBase})`
                )
                : current;
        });
    return rows.length
        ? rows.slice(0, 3).join(", ")
        : t("universities.compare.configure.no_funding_delta", "No separate funding-specific score cutoff in the data");
};

export const compareFundingRequirementsText = (u) => {
    const entry = compareSelectedAdmissionEntry(u);
    if (!entry) return t("common.na", "N/A");
    const entries = compareAdmissionOptionEntries(u);
    const delta = compareOptionFundingDeltaPreview(entry, entries);
    if (delta) return delta;

    const option = entry.option || {};
    const fundingProgram = String(option?.funding_program || "").trim();
    const fundingSource = String(option?.funding_source || "").trim();
    const parts = [];
    if (fundingProgram) parts.push(trTrackDescription(String(u?.id || ""), option.id, fundingProgram));
    if (fundingSource) parts.push(trTrackDescription(String(u?.id || ""), option.id, fundingSource));
    return parts.length ? parts.join(" - ") : t("common.na", "N/A");
};



export const compareTrackRequirementValues = (u, examId) => examValues(compareSelectedAdmissionOption(u)?.requirements, examId);

export const compareSelectedRequirementKeys = (u) => Object.keys(asObject(compareSelectedAdmissionOption(u)?.requirements))
    .filter((key) => compareRequirementValue(u, key) !== null);

export const compareSelectedAverageKeys = (u) => Object.keys(asObject(compareSelectedAdmissionOption(u)?.stats_avg))
    .filter((key) => compareAverageScoreValue(u, key) !== null);

export const compareSelectedLanguageRequirementKeys = (u) => selectedLanguageRequirementMaps(u)
    .flatMap((req) => Object.keys(req).filter((key) => compareLanguageRequirementValue(u, key) !== null));

export const compareRequirementValue = (u, examId) => {
    const values = compareTrackRequirementValues(u, examId);
    return values.length ? Math.min(...values) : null;
};

export const compareAverageScoreValue = (u, examId) => {
    const values = examValues(compareSelectedAdmissionOption(u)?.stats_avg, examId);
    return values.length ? Math.max(...values) : null;
};

export const compareLanguageRequirementValue = (u, examId) => {
    const values = selectedLanguageRequirementMaps(u).flatMap((req) => examValues(req, examId));
    return values.length ? Math.min(...values) : null;
};

export const collectCompareExamKeys = (universities, getter) => {
    const byKey = new Map();
    universities.forEach((u) => {
        const entries = getter(u);
        const seen = new Set();
        entries.forEach((key) => {
            const clean = canonicalizeExamId(key);
            if (!clean || seen.has(clean)) return;
            seen.add(clean);
            byKey.set(clean, (byKey.get(clean) || 0) + 1);
        });
    });
    return Array.from(byKey.entries())
        .map(([key]) => key)
        .slice(0, 8);
};

export const compareSpecSections = () => ({
    overview: t("universities.compare.section.overview", "Overview"),
    programs: t("universities.compare.section.programs", "Programs"),
    admissions: t("universities.compare.section.admissions", "Admissions"),
    finance: t("universities.compare.section.finance", "Finance"),
    outcomes: t("universities.compare.section.outcomes", "Outcomes"),
    data: t("universities.compare.section.data", "Data confidence"),
    context: t("universities.compare.section.context", "Context"),
});

const getBaseCompareSpecs = () => [
        {
            key: "location",
            section: "overview",
            label: t("universities.compare.row.location", "Location"),
            type: "text",
            direction: "neutral",
            getter: compareLocationText,
        },
        {
            key: "rank",
            section: "overview",
            label: translateWord("global_rank", "Global Rank"),
            type: "number",
            direction: "neutral",
            getter: (u) => {
                const rank = toFiniteNumber(u?.rank);
                return rank !== null && rank > 0 ? rank : null;
            },
            formatter: (value) => `#${formatUiNumber(value, { maximumFractionDigits: 0 })}`,
            sourceKey: "rank",
        },
        {
            key: "student_count",
            section: "overview",
            label: t("universities.compare.row.student_count", "Students"),
            type: "number",
            direction: "neutral",
            getter: (u) => toFiniteNumber(u?.student_count),
            formatter: formatStudentCount,
            sourceKey: "student_count",
        },
        {
            key: "program_count",
            section: "programs",
            label: t("universities.compare.row.program_count", "Bachelor programs"),
            type: "number",
            direction: "neutral",
            getter: compareBachelorProgramCount,
            formatter: compareCountText,
        },
        {
            key: "major_tags",
            section: "programs",
            label: t("universities.compare.row.major_tags", "Academic fields"),
            type: "number",
            direction: "neutral",
            getter: compareMajorTagCount,
            formatter: compareCountText,
        },
        {
            key: "study_formats",
            section: "programs",
            label: t("universities.compare.row.study_formats", "Study formats"),
            type: "number",
            direction: "neutral",
            getter: compareStudyFormatCount,
            formatter: compareCountText,
            sourceGetter: compareStudyFormatSource,
        },
        {
            key: "program_languages",
            section: "programs",
            label: t("universities.compare.row.language", "Program language"),
            type: "number",
            direction: "neutral",
            getter: compareLanguageCount,
            formatter: compareCountText,
        },
        {
            key: "programs",
            section: "programs",
            label: t("universities.compare.row.programs", "Programs shown"),
            type: "text",
            direction: "neutral",
            getter: compareProgramSummary,
            titleGetter: compareProgramTitle,
        },
        {
            key: "study_mode",
            section: "programs",
            label: t("universities.compare.row.study_mode", "Study mode"),
            type: "text",
            direction: "neutral",
            getter: compareStudyModeText,
        },
        {
            key: "undergraduate_structure",
            section: "programs",
            label: t("universities.compare.row.undergraduate_structure", "Undergraduate structure"),
            type: "text",
            direction: "neutral",
            getter: compareUndergraduateStructureText,
        },
        {
            key: "acceptance",
            section: "admissions",
            label: t("universities.compare.row.published_selectivity", "Published admission rate"),
            type: "number",
            direction: "neutral",
            getter: (u) => comparePublishedAdmission(u).value,
            formatter: comparePercentText,
            sourceGetter: comparePublishedAdmission,
        },
        {
            key: "selected_route",
            section: "admissions",
            label: t("universities.compare.row.selected_route", "Selected route"),
            type: "text",
            direction: "neutral",
            getter: compareTrackLabel,
        },
        {
            key: "funding_choice",
            section: "admissions",
            label: t("universities.compare.row.funding_choice", "Selected funding"),
            type: "text",
            direction: "neutral",
            getter: (university) => {
                const selectedFunding = compareSelectedAdmissionOption(university);
                const label = compareFundingChoiceText(university);
                return getTrackFundingType(selectedFunding) === "grant"
                    ? `${label} · ${t("universities.compare.funding.not_awarded", "Potential award; not confirmed")}`
                    : label;
            },
        },
        {
            key: "requirements",
            section: "admissions",
            label: t("universities.compare.row.academic_minimums", "Academic minimums"),
            type: "text",
            direction: "neutral",
            getter: compareRequirementsText,
        },
        {
            key: "avg_scores",
            section: "admissions",
            label: t("universities.compare.row.avg_scores", "Admitted score context"),
            type: "text",
            direction: "neutral",
            getter: compareAverageScoreText,
        },
        {
            key: "funding_requirements",
            section: "admissions",
            label: t("universities.compare.row.funding_requirements", "Funding-specific requirements"),
            type: "text",
            direction: "neutral",
            getter: compareFundingRequirementsText,
        },
        {
            key: "language_proof",
            section: "admissions",
            label: t("universities.compare.row.language_proof", "Language proof"),
            type: "text",
            direction: "neutral",
            getter: compareLanguageProofText,
        },
        {
            key: "extra_requirements",
            section: "admissions",
            label: t("universities.compare.row.application_materials", "Documents / interview / portfolio"),
            type: "text",
            direction: "neutral",
            getter: compareExtraRequirementsText,
        },
        {
            key: "total_cost",
            section: "finance",
            label: t("universities.compare.row.total_cost", "Total / year"),
            type: "number",
            direction: "lower",
            getter: compareAnnualCostForDisplay,
            formatter: (_value, u) => formatCompareCostRange(compareCostContextForDisplay(u)),
            sourceGetter: compareCostContextForDisplay,
            materiality: 0.1,
            comparable: (rows) => compareCostContextsComparable(
                rows.map((row) => compareCostContextForDisplay(row.university))
            ),
        },
        {
            key: "tuition_fees",
            section: "finance",
            label: t("universities.compare.row.tuition_fees", "Tuition + fees"),
            type: "text",
            direction: "neutral",
            getter: (u) => hasUnconfirmedGrantPrice(u) ? t("common.na", "N/A") : compareCostBreakdownText(u, "tuition"),
        },
        {
            key: "living_costs",
            section: "finance",
            label: t("universities.compare.row.living_costs", "Living cost items"),
            type: "text",
            direction: "neutral",
            getter: (u) => hasUnconfirmedGrantPrice(u) ? t("common.na", "N/A") : compareCostBreakdownText(u, "living"),
        },
        {
            key: "aid",
            section: "finance",
            label: t("universities.compare.row.aid", "Aid"),
            type: "number",
            direction: "neutral",
            getter: compareAidScore,
            formatter: (value, u) => compareAidText(u),
        },
        {
            key: "salary",
            section: "outcomes",
            label: t("universities.compare.row.salary", "Early career salary"),
            type: "number",
            direction: "higher",
            getter: (u) => toFiniteNumber(u?.outcomes?.early_career_salary_usd),
            formatter: (value) => moneyUSD(value),
            sourceKey: "early_career_salary",
            materiality: 0.1,
            comparable: (rows) => rows.every((row) => hasVerifiedSource(compareSourceMeta(row.university, "early_career_salary"))),
        },
        {
            key: "data_quality",
            section: "data",
            label: t("universities.compare.row.data_quality", "Verified data"),
            type: "text",
            direction: "neutral",
            getter: compareDataConfidenceText,
        },
        {
            key: "campus_area",
            section: "context",
            label: t("universities.compare.row.campus_area", "Campus area"),
            type: "number",
            direction: "neutral",
            getter: (u) => toFiniteNumber(u?.student_life?.campus_area_m2),
            formatter: compareCampusAreaText,
            sourceGetter: (u) => ({
                source: u?.student_life?.size_source_title || "",
                sourceUrl: u?.student_life?.size_source_url || "",
                verifiedAt: u?.student_life?.size_checked_at || "",
                scope: u?.student_life?.size_scope || "",
            }),
        },
];

const examScoreText = (examId) => (value) => (canonicalizeExamId(examId) === "GPA" ? formatExamValue("GPA", value) : compareScoreText(value));

/** One numeric row per exam the pair publishes: minimums, admitted-score context, then language minimums. */
const DYNAMIC_EXAM_SPEC_KINDS = [
    { prefix: "req", keys: compareSelectedRequirementKeys, value: compareRequirementValue, labelKey: "universities.compare.row.exam_requirement", fallback: "requirement", formatter: examScoreText },
    { prefix: "avg", keys: compareSelectedAverageKeys, value: compareAverageScoreValue, labelKey: "universities.compare.row.exam_average", fallback: "admitted score", formatter: examScoreText },
    { prefix: "lang", keys: compareSelectedLanguageRequirementKeys, value: compareLanguageRequirementValue, labelKey: "universities.compare.row.language_exam_requirement", fallback: "language minimum", formatter: () => compareScoreText },
];

const getDynamicExamCompareSpecs = (universities) => DYNAMIC_EXAM_SPEC_KINDS.flatMap((kind) => (
    collectCompareExamKeys(universities, kind.keys).map((examId) => {
        const exam = getExamDisplayName(examId);
        return {
            key: `${kind.prefix}_${examId}`,
            section: "admissions",
            label: tFormat(kind.labelKey, { exam }, `${exam} ${kind.fallback}`),
            type: "number",
            direction: "neutral",
            getter: (u) => kind.value(u, examId),
            formatter: kind.formatter(examId),
        };
    })
));

const COMPARE_EMPTY_CELL = "\u2014";

const isEmptyCompareText = (value) => {
    const clean = String(value || "").trim();
    return !clean || clean === COMPARE_EMPTY_CELL || clean === t("common.na", "N/A");
};

export const buildCompareSpecs = (universities) => {
    const specs = [
        ...getBaseCompareSpecs(),
        ...getDynamicExamCompareSpecs(universities),
    ];

    return specs.filter((spec) => {
        const values = universities.map((u) => compareSpecRawValue(spec, u));
        if (spec.type === "text") {
            return values.some((value) => !isEmptyCompareText(value));
        }
        return values.some((value) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)));
    }).map((spec, index) => ({ ...spec, order: index }));
};

export const compareSpecRawValue = (spec, u) => {
    if (hasReviewedAdmissions(u) && ["admissions", "finance", "outcomes"].includes(spec.section)) return null;
    try {
        const value = spec.getter(u);
        if (spec.type === "number") return toFiniteNumber(value);
        if (spec.type === "boolean") return !!value;
        return value;
    } catch (error) {
        console.warn(`Compare spec "${spec?.key || "unknown"}" failed for "${u?.id || "unknown"}":`, error);
        return spec.type === "number" ? null : "";
    }
};

export const compareSpecRows = (universities, spec) => universities
    .map((u) => ({
        university: u,
        id: String(u?.id || ""),
        value: compareSpecRawValue(spec, u),
    }))
    .filter((row) => row.id && row.value !== null && row.value !== undefined && row.value !== "" && (spec.type !== "number" || Number.isFinite(row.value)));

export const compareBestIdsForSpec = (universities, spec) => {
    if (spec.reason === false || spec.score === false) return new Set();
    if (!["higher", "lower"].includes(spec.direction)) return new Set();
    const rows = compareSpecRows(universities, spec);
    if (rows.length < 2) return new Set();
    if (typeof spec.comparable === "function" && !spec.comparable(rows)) return new Set();
    const sorted = rows.toSorted((a, b) => spec.direction === "higher" ? b.value - a.value : a.value - b.value);
    const best = sorted[0]?.value;
    if (!Number.isFinite(best)) return new Set();
    const bestRows = sorted.filter((row) => Math.abs(row.value - best) <= 0.000001);
    if (bestRows.length !== 1) return new Set();
    const baseline = sorted.find((row) => row.id !== bestRows[0].id);
    const materiality = Number(spec.materiality || 0);
    if (baseline && materiality > 0) {
        const denominator = Math.max(Math.abs(Number(baseline.value)), 0.000001);
        const relativeDifference = Math.abs(Number(best) - Number(baseline.value)) / denominator;
        if (relativeDifference < materiality) return new Set();
    }
    return new Set([bestRows[0].id]);
};

export const compareMetrics = (universities) => {
    const specs = buildCompareSpecs(universities);
    const bestBySpec = new Map(specs.map((spec) => [spec.key, compareBestIdsForSpec(universities, spec)]));
    const firstBestId = (key) => Array.from(bestBySpec.get(key) || [])[0] || "";
    return {
        specs,
        bestBySpec,
        bestRankId: firstBestId("rank"),
        lowestCostId: firstBestId("total_cost"),
        highestAcceptanceId: firstBestId("acceptance"),
    };
};

export const compareCell = (text, opts = {}) => {
    const empty = isEmptyCompareText(text);
    const displayText = empty ? COMPARE_EMPTY_CELL : text;
    const tone = opts.tone ? ` compare-cell--${opts.tone}` : (empty ? " compare-cell--empty" : "");
    const sub = opts.subHtml || (opts.sub ? `<small>${escapeHtml(opts.sub)}</small>` : "");
    const titleAttr = opts.title ? ` title="${escapeHtmlAttr(opts.title)}"` : "";
    return `<td class="compare-cell${tone}"${titleAttr}><span>${escapeHtml(displayText)}</span>${sub}</td>`;
};

export const compareSectionRow = (label, kind, universities) => `
    <tr class="compare-table__section-row" data-section="${escapeHtmlAttr(kind)}">
        <td colspan="${universities.length + 1}">${escapeHtml(label)}</td>
    </tr>
`;

export const compareDataRow = (label, universities, renderValue, section = "") => {
    const renderedCells = universities.map((u) => {
        const value = renderValue(u);
        if (value && typeof value === "object") return value;
        return { text: String(value || ""), tone: "", sub: "", title: "" };
    });
    const isIdentical = renderedCells.length > 1 && renderedCells.every((c) => (
        String(c.text || "").trim().toLowerCase() === String(renderedCells[0]?.text || "").trim().toLowerCase()
    ));
    const identicalClass = isIdentical ? " compare-row--identical" : "";
    const sectionAttr = section ? ` data-row-section="${escapeHtmlAttr(section)}"` : "";
    return `
        <tr class="compare-table__row${identicalClass}"${sectionAttr}>
            <th scope="row">${escapeHtml(label)}</th>
            ${renderedCells.map((c) => compareCell(c.text, c)).join("")}
        </tr>
    `;
};

export const compareSpecValue = (spec, u, metrics) => {
    const raw = compareSpecRawValue(spec, u);
    const text = raw === null || raw === undefined || raw === ""
        ? COMPARE_EMPTY_CELL
        : (spec.formatter ? spec.formatter(raw, u) : String(raw));
    const bestIds = metrics.bestBySpec?.get(spec.key) || new Set();
    const sourceMeta = spec.sourceGetter
        ? spec.sourceGetter(u)
        : (spec.sourceKey ? compareSourceMeta(u, spec.sourceKey) : null);
    const sourceLabel = translateFactSource(String(sourceMeta?.source || sourceMeta?.text || "").trim());
    const sourceUrl = String(sourceMeta?.sourceUrl || sourceMeta?.url || "").trim();
    const verifiedAt = String(sourceMeta?.verifiedAt || "").trim();
    const sourceScope = compareScopeLabel(sourceMeta?.scope);
    const checkedLabel = verifiedAt ? `${t("university.admissions.checked", "Checked")}: ${verifiedAt}` : "";
    const sourceParts = [sourceLabel, sourceScope, checkedLabel].filter(Boolean);
    const sourceText = sourceParts.join(" · ");
    const sourceHtml = sourceText
        ? `<small>${sourceUrl
            ? `<a class="compare-source-link" href="${escapeHtmlAttr(sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(sourceText)}</a>`
            : escapeHtml(sourceText)}</small>`
        : "";
    return {
        text,
        tone: bestIds.has(String(u?.id || "")) ? "best" : "",
        sub: "",
        subHtml: sourceHtml,
        title: spec.titleGetter ? spec.titleGetter(u) : "",
    };
};

export const compareRowsHtml = (universities, metrics) => {
    const sections = compareSpecSections();
    const sectionOrder = ["overview", "programs", "admissions", "finance", "outcomes", "data", "context"];
    const orderedSpecs = (metrics.specs || []).toSorted((a, b) => {
        const left = sectionOrder.includes(a.section) ? sectionOrder.indexOf(a.section) : sectionOrder.length;
        const right = sectionOrder.includes(b.section) ? sectionOrder.indexOf(b.section) : sectionOrder.length;
        if (left !== right) return left - right;
        return (a.order || 0) - (b.order || 0);
    });
    let currentSection = "";
    return orderedSpecs.map((spec) => {
        const sectionHtml = spec.section !== currentSection
            ? compareSectionRow(sections[spec.section] || humanizeMachineLabel(spec.section, spec.section), spec.section, universities)
            : "";
        currentSection = spec.section;
        return `${sectionHtml}${compareDataRow(spec.label, universities, (u) => compareSpecValue(spec, u, metrics), spec.section)}`;
    }).join("");
};

export const compareCostContextsComparable = (contexts) => {
    if (!Array.isArray(contexts) || contexts.length < 2) return false;
    const valid = contexts.every((context) => (
        context?.min !== null
        && context?.min !== undefined
        && context?.min !== ""
        && Number.isFinite(Number(context.min))
        && String(context?.academicYear || "").trim()
        && String(context?.feeStatus || "").trim()
    ));
    if (!valid) return false;
    const first = contexts[0];
    return contexts.every((context) => (
        String(context.academicYear).trim().toLowerCase() === String(first.academicYear).trim().toLowerCase()
        && String(context.feeStatus).trim().toLowerCase() === String(first.feeStatus).trim().toLowerCase()
    ));
};
