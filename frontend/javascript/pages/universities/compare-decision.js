/* frontend/javascript/pages/universities/compare-decision.js */
// Decision-support signals for an earlier-format comparison pair: independent themes that explain fit and
// trade-offs without declaring one university universally better.

import { escapeHtml, escapeHtmlAttr, moneyUSD } from "../../utils.js";
import { renderInlineIcon, toFiniteNumber } from "../shared/ui-format.js";
import { translateFactSource } from "../../university-translations.js";
import { t } from "../../i18n.js";
import { badgeClass } from "../../components/badge.js";
import {
  compareAidPolicyText,
  compareCostContextText,
  comparePercentText,
  comparePublishedAdmission,
  compareRankText,
  compareRequirementsText,
  compareSourceMeta,
  compareUndergraduateStructureText,
  compareUniversityName,
  formatCompareCostRange,
  hasReviewedAdmissions,
} from "./compare-helpers.js";
import {
  compareCostContextForDisplay,
  compareCostContextsComparable,
  compareSlotLabel,
  hasUnconfirmedGrantPrice,
  hasVerifiedSource,
} from "./compare-specs.js";

export const comparePublishedAdmissionsComparable = (rows) => {
    if (!Array.isArray(rows) || rows.length < 2) return false;
    const valid = rows.every((row) => (
        row?.value !== null
        && row?.value !== undefined
        && row?.value !== ""
        && Number.isFinite(Number(row.value))
        && String(row?.scope || "").trim()
        && String(row?.audience || "").trim()
        && String(row?.cycle || "").trim()
    ));
    if (!valid) return false;
    const first = rows[0];
    return rows.every((row) => (
        String(row.scope).trim().toLowerCase() === String(first.scope).trim().toLowerCase()
        && String(row.audience).trim().toLowerCase() === String(first.audience).trim().toLowerCase()
        && String(row.cycle).trim().toLowerCase() === String(first.cycle).trim().toLowerCase()
    ));
};

/** Badge tone per decision status; parity and missing data stay neutral. */
const COMPARE_DECISION_TONES = Object.freeze({ advantage: "success", tradeoff: "warning", incomparable: "accent" });

const compareDecisionStatusLabel = (status) => {
    const labels = {
        advantage: t("universities.compare.status.advantage", "Comparable advantage"),
        tradeoff: t("universities.compare.status.tradeoff", "Trade-off"),
        parity: t("universities.compare.status.parity", "No clear leader"),
        incomparable: t("universities.compare.status.incomparable", "Not directly comparable"),
        missing: t("universities.compare.status.missing", "Data missing"),
    };
    return labels[status] || labels.missing;
};

const compareDecisionSource = (meta) => {
    const source = translateFactSource(String(meta?.source || meta?.text || "").trim());
    const sourceUrl = String(meta?.sourceUrl || meta?.source_url || "").trim();
    const verifiedAt = String(meta?.verifiedAt || meta?.verified_at || "").trim();
    if (!source && !verifiedAt) return null;
    return { source, sourceUrl, verifiedAt };
};

const compareDecisionFact = (label, value, source = null) => ({ label, value, source });

const compareAdmissionTheme = (universities, context) => {
    const published = universities.map((university) => comparePublishedAdmission(university, context?.choices));
    const publishedAvailable = published.every((row) => (
        row?.value !== null
        && row?.value !== undefined
        && row?.value !== ""
        && Number.isFinite(Number(row.value))
    ));
    const comparable = comparePublishedAdmissionsComparable(published);
    const status = !publishedAvailable ? "missing" : (comparable ? "parity" : "incomparable");
    const summary = !publishedAvailable
        ? t("universities.compare.admissions.missing", "Published admission data is incomplete, so no selectivity comparison is made.")
        : (comparable
            ? t("universities.compare.admissions.comparable", "Published acceptance rates are institution or course statistics; they are separate from your requirements fit score.")
            : t("universities.compare.admissions.incomparable", "The published rates use different course or institution scopes, audiences, or cycles."));

    return {
        key: "admissions",
        icon: "academic-cap",
        title: t("universities.compare.admissions.title", "Admission and requirements fit"),
        status,
        summary,
        universities: universities.map((university, index) => {
            const admission = published[index];
            const scopeKey = admission.scope === "program"
                ? "universities.compare.scope.program"
                : "universities.compare.scope.institution";
            const scopeFallback = admission.scope === "program" ? "course-specific" : "institution-wide";
            const publishedValue = admission.value !== null && Number.isFinite(Number(admission.value))
                ? `${comparePercentText(admission.value)} · ${t(scopeKey, scopeFallback)}${admission.cycle ? ` · ${admission.cycle}` : ""}`
                : t("common.na", "N/A");
            return {
                id: String(university?.id || ""),
                name: compareUniversityName(university),
                facts: [
                    compareDecisionFact(
                        t("universities.compare.published_rate", "Published selectivity"),
                        publishedValue,
                        compareDecisionSource(admission)
                    ),
                    compareDecisionFact(t("universities.compare.requirements_fit", "Requirements"), compareRequirementsText(university, context?.choices)),
                ],
            };
        }),
    };
};

const compareFinanceTheme = (universities, context) => {
    const costs = universities.map((university) => compareCostContextForDisplay(university, context?.choices));
    const available = costs.every((cost) => (
        cost?.min !== null
        && cost?.min !== undefined
        && cost?.min !== ""
        && Number.isFinite(Number(cost.min))
    ));
    const comparable = available && compareCostContextsComparable(costs);
    let status = "missing";
    let summary = t("universities.compare.finance.missing", "Comparable cost data is missing; unknown values are not treated as zero.");
    if (available && !comparable) {
        status = "incomparable";
        summary = t("universities.compare.finance.incomparable", "Sticker costs use different academic years or fee statuses, so they are shown without a winner.");
    } else if (comparable) {
        status = "tradeoff";
        summary = t("universities.compare.finance.tradeoff", "Compare the published sticker cost with each university's aid policy; neither alone is the final net price.");
    }
    if (universities.some((university) => hasUnconfirmedGrantPrice(university, context?.choices))) {
        summary = t("universities.compare.finance.grant_unconfirmed", "A selected grant is only a potential award. Its amount is not a confirmed cost or discount until formally awarded.");
    }
    return {
        key: "finance",
        icon: "banknotes",
        title: t("universities.compare.finance.title", "Cost and financial aid"),
        status,
        summary,
        universities: universities.map((university, index) => {
            const cost = costs[index];
            const contextText = compareCostContextText(cost);
            const aid = hasReviewedAdmissions(university) ? {} : university?.finance?.financial_aid || {};
            return {
                id: String(university?.id || ""),
                name: compareUniversityName(university),
                facts: [
                    compareDecisionFact(t("universities.compare.sticker_cost", "Sticker cost"), formatCompareCostRange(cost), compareDecisionSource(cost)),
                    compareDecisionFact(t("universities.compare.cost_context", "Cost context"), contextText),
                    compareDecisionFact(
                        t("universities.compare.aid_policy", "Aid policy"),
                        compareAidPolicyText(university),
                        compareDecisionSource(aid)
                    ),
                ],
            };
        }),
    };
};

const compareAcademicsTheme = (universities) => {
    const structures = universities.map((university) => hasReviewedAdmissions(university) ? {} : university?.academics?.undergraduate_structure || {});
    const hasStructures = structures.some((structure) => Object.keys(structure).length > 0);
    const ranks = universities.map((university) => toFiniteNumber(university?.rank)).filter((value) => value !== null);
    const closeRanks = ranks.length === universities.length && Math.max(...ranks) - Math.min(...ranks) <= 3;
    return {
        key: "academics",
        icon: "book-open",
        title: t("universities.compare.academics.title", "Program and learning model"),
        status: hasStructures ? "tradeoff" : (closeRanks ? "parity" : "missing"),
        summary: hasStructures
            ? t("universities.compare.academics.tradeoff", "These are different undergraduate models and preference trade-offs, not proof that one offers higher academic quality.")
            : t("universities.compare.academics.parity", "A small rank difference is informational and does not establish a prestige or quality winner."),
        universities: universities.map((university, index) => ({
            id: String(university?.id || ""),
            name: compareUniversityName(university),
            facts: [
                compareDecisionFact(
                    t("universities.compare.published_rank", "Published rank"),
                    compareRankText(university),
                    compareDecisionSource(compareSourceMeta(university, "rank"))
                ),
                compareDecisionFact(
                    t("universities.compare.learning_model", "Learning model"),
                    compareUndergraduateStructureText(university),
                    compareDecisionSource(structures[index])
                ),
            ],
        })),
    };
};

const compareOutcomesTheme = (universities) => {
    const rows = universities.map((university) => {
        if (hasReviewedAdmissions(university)) return { university, earlySalary: null, medianEarnings: null, earlySource: null, medianSource: null };
        const earlySource = compareSourceMeta(university, "early_career_salary");
        const earlySalary = hasVerifiedSource(earlySource)
            ? toFiniteNumber(university?.outcomes?.early_career_salary_usd)
            : null;
        const medianSource = compareSourceMeta(university, "median_earnings_10yr");
        const medianEarnings = hasVerifiedSource(medianSource)
            ? toFiniteNumber(university?.outcomes?.median_earnings_10yr_usd)
            : null;
        return {
            university,
            earlySalary,
            medianEarnings,
            earlySource,
            medianSource,
        };
    });
    const complete = rows.every((row) => row.earlySalary !== null);
    return {
        key: "outcomes",
        icon: "chart-bar",
        title: t("universities.compare.outcomes.title", "Graduate outcomes"),
        status: complete ? "tradeoff" : "missing",
        summary: complete
            ? t("universities.compare.outcomes.available", "Published salary is shown as context; ROI requires comparable verified cost and outcome data.")
            : t("universities.compare.outcomes.missing", "Verified comparable salary or ROI data is incomplete, so no outcome winner is selected."),
        universities: rows.map((row) => {
            const facts = [];
            if (row.earlySalary !== null) {
                facts.push(compareDecisionFact(
                    t("universities.compare.verified_salary", "Verified early-career salary"),
                    moneyUSD(row.earlySalary),
                    compareDecisionSource(row.earlySource)
                ));
            } else if (row.medianEarnings !== null) {
                facts.push(compareDecisionFact(
                    t("universities.compare.median_earnings_10yr", "10-year post-entry median earnings (Scorecard)"),
                    moneyUSD(row.medianEarnings),
                    compareDecisionSource(row.medianSource)
                ));
            } else {
                facts.push(compareDecisionFact(
                    t("universities.compare.verified_salary", "Verified early-career salary"),
                    t("common.na", "N/A"),
                    null
                ));
            }
            return {
                id: String(row.university?.id || ""),
                name: compareUniversityName(row.university),
                facts,
            };
        }),
    };
};

export const buildCompareDecisionSignals = (universities, context = {}) => [
    compareAdmissionTheme(universities, context),
    compareFinanceTheme(universities, context),
    compareAcademicsTheme(universities),
    compareOutcomesTheme(universities),
];

const compareDecisionSourceHtml = (source) => {
    if (!source) return "";
    const text = [source.source, source.verifiedAt].filter(Boolean).join(" · ");
    if (!text) return "";
    const body = source.sourceUrl
        ? `<a href="${escapeHtmlAttr(source.sourceUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(text)}</a>`
        : escapeHtml(text);
    return `<span class="compare-decision-source">${body}</span>`;
};

export const buildCompareDecisionSupportHtml = (universities, context = {}) => {
    const themes = buildCompareDecisionSignals(universities, context);
    return `
        <section class="compare-analysis-block compare-decision-support" aria-labelledby="compareDecisionTitle">
            <div class="compare-block-head">
                <div class="compare-block-icon">${renderInlineIcon("adjustments-horizontal", 20, "compare-block-icon-svg")}</div>
                <div>
                    <h2 id="compareDecisionTitle">${escapeHtml(t("universities.compare.decision.title", "What matters for your choice"))}</h2>
                    <p>${escapeHtml(t("universities.compare.decision.subtitle", "Independent signals explain fit and trade-offs without declaring one university universally better."))}</p>
                </div>
            </div>
            <div class="compare-decision-list">
                ${themes.map((theme) => `
                    <article class="compare-decision-theme" data-theme-key="${escapeHtmlAttr(theme.key)}" data-status="${escapeHtmlAttr(theme.status)}">
                        <header class="compare-decision-theme__head">
                            <span class="compare-decision-theme__icon">${renderInlineIcon(theme.icon, 18, "compare-decision-theme__icon-svg")}</span>
                            <div>
                                <h3>${escapeHtml(theme.title)}</h3>
                                <p>${escapeHtml(theme.summary)}</p>
                            </div>
                            <span class="${badgeClass(COMPARE_DECISION_TONES[theme.status], "compare-decision-status")}">${escapeHtml(compareDecisionStatusLabel(theme.status))}</span>
                        </header>
                        <div class="compare-decision-pair">
                            ${theme.universities.map((row, index) => `
                                <section class="compare-decision-side" data-compare-slot="${index + 1}">
                                    <span class="compare-decision-side__slot">${escapeHtml(compareSlotLabel(index))}</span>
                                    <h4>${escapeHtml(row.name)}</h4>
                                    <dl>
                                        ${row.facts.map((fact) => `
                                            <div class="compare-decision-fact">
                                                <dt>${escapeHtml(fact.label)}</dt>
                                                <dd>${escapeHtml(fact.value || t("common.na", "N/A"))}${compareDecisionSourceHtml(fact.source)}</dd>
                                            </div>
                                        `).join("")}
                                    </dl>
                                </section>
                            `).join("")}
                        </div>
                    </article>
                `).join("")}
            </div>
        </section>
    `;
};
