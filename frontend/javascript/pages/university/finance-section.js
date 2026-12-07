import { escapeHtml, escapeHtmlAttr, loadProfile, loadProfileForApi, markMotionEnter } from "../../utils.js";
import { t } from "../../i18n.js";
import { formatMoney, formatPrice } from "../../currency.js";
import {
  applyPercentWidths,
  getGrantsFromCategories,
  getTrackFundingType,
  renderTrackFundingBadge,
} from "../../university-detail-helpers.js";
import { translateWord } from "../../university-translations.js";
import { trProgramName, trTrackDescription, trTrackLabel, unknownFieldText } from "../shared/data-labels.js";
import {
  costBreakdownCoverageNote,
  modeAwareBreakdown,
  moneyOrUnknown,
  originalPriceDisclosure,
  translateCostBreakdownLabel,
} from "../shared/finance.js";
import { renderInlineIcon, renderScholarshipLine } from "../shared/ui-format.js";
import { buildCostBreakdown, renderCostLegendDot, renderCostProgressBar } from "./cost-breakdown.js";
import {
  annualCostRangeContext,
  getCommonAnnualCostRange,
  getCourseFinanceWithoutAwardOverride,
  getFinanceChoicesForStudyLevel,
  getFinanceForChoice,
  getProgramTuitionForChoice,
  hasFundingSpecificFinanceOverride,
  modeAwareAnnualCostIfKnown,
  publishedAnnualCostRange,
  publishedAnnualCostRangeForChoice,
} from "./finance-costs.js";
import {
  renderFinanceMetaList,
  renderFinancePolicyOverview,
  renderFundingAwardList,
  renderOneTimeCosts,
  resolveFeeStatusAndAid,
} from "./funding-awards.js";
import {
  GENERAL_PROGRAM_KEY,
  cycleMatches,
  getAdmissionContextProfile,
  safeHttpUrl,
  selectedAdmissionContext,
} from "./section-context.js";

/** The selected program's own published tuition, only when its amount, period and source are all stated. */
function publishedProgramTuition(record, fallbackCurrency) {
  const rawAmount = record?.tuition_year_usd;
  const amount = Number(rawAmount);
  const sourceUrl = safeHttpUrl(record?.tuition_source_url || record?.source_url);
  const cycle = String(record?.tuition_cycle || "").trim();
  if (!record || rawAmount == null || String(rawAmount).trim() === "" || !Number.isFinite(amount) || amount < 0 || !sourceUrl || !cycle) return null;
  return { amount, currency: String(record.currency || fallbackCurrency || "USD"), cycle, sourceUrl };
}

const externalLinkHtml = (url, label) => `<a href="${escapeHtmlAttr(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}</a>`;

const tuitionContextText = (period) => t("university.finance.program_tuition_context", "Published gross tuition for {year}; potential awards are not deducted. Confirm the rate for your entry cycle.").replace("{year}", period);

const originalPriceHtml = (note) => (note ? `<p class="finance-cost-range-context" data-cost-original>${escapeHtml(note)}</p>` : "");

const mutedLine = (icon, text) => renderScholarshipLine(icon, "scholarship-line--muted", text);

function scholarshipsHtml(university, categories, studyLevel, policyData) {
  const awardsHtml = renderFundingAwardList(university.finance, categories, studyLevel, categories);
  const grantsHtml = getGrantsFromCategories(categories).map((grant) => mutedLine(
    "information-circle",
    `${trTrackDescription(university.id, grant.id, grant.name)} · ${t("university.finance.award_not_confirmed", "Award not confirmed")}`,
  )).join("");
  const hasScopedAwards = Array.isArray(university.finance.scholarships_and_funding)
    && university.finance.scholarships_and_funding.length > 0;

  // Without matching awards, say why, falling back from catalogued grants to the aid policy to an explicit gap.
  const noAwardsHtml = () => {
    if (hasScopedAwards) return mutedLine("information-circle", t("university.finance.award_none_for_scope", "No listed awards match this study level and program."));
    if (grantsHtml) return grantsHtml;
    if (policyData.aidBadge) {
      const detail = policyData.thresholds.length ? policyData.thresholds[0].label : policyData.feeStatusBadge || t("placeholder.field.financial_aid", "Financial aid");
      return mutedLine("information-circle", `${policyData.aidBadge}: ${detail}`);
    }
    return mutedLine("question-mark-circle", t("university.finance.aid_not_catalogued", "No grant options are catalogued here. Check the university's official financial aid policy."));
  };
  const nextStepHtml = () => {
    const url = categories.map((category) => safeHttpUrl(category.funding_source_url)).find(Boolean);
    return url
      ? `<div class="scholarship-line scholarship-line--muted">${renderInlineIcon("arrow-top-right-on-square", 16, "scholarship-line-icon")}${externalLinkHtml(url, t("placeholder.field.financial_aid", "Financial aid"))}</div>`
      : "";
  };

  return `
        <p class="finance-awards-disclaimer">${escapeHtml(t("university.finance.awards_not_guaranteed", "These are funding opportunities, not award offers. Estimated costs do not decrease unless aid is officially awarded."))}</p>
        ${awardsHtml || noAwardsHtml()}
        ${awardsHtml ? grantsHtml : nextStepHtml()}
      `;
}

function setPriceCardText(priceEl, titleText, contextText) {
  const card = priceEl.closest?.(".total-price-card");
  const title = card?.querySelector(".price-header");
  const context = card?.querySelector(".price-context");
  if (title) title.textContent = titleText;
  if (context) context.textContent = contextText;
}

/** Headline price: the selected program's tuition, else a range shared by every option, else the lowest estimate. */
function renderSummaryPrice(priceEl, { annualCostForTrack, choices, cycle, programTuition, profileStudyMode, studyLevel, university }) {
  if (programTuition) {
    priceEl.textContent = formatPrice(programTuition.amount, programTuition.currency);
    setPriceCardText(priceEl, t("university.finance.published_tuition_per_year", "Published tuition / year"), programTuition.cycle);
    return;
  }

  const commonRange = getCommonAnnualCostRange(choices, university.finance);
  if (commonRange && (!cycle || cycleMatches(commonRange.academicYear, cycle) === true)) {
    priceEl.textContent = `${formatMoney(commonRange.min, commonRange.currency)}–${formatMoney(commonRange.max, commonRange.currency)}`;
    setPriceCardText(priceEl, t("university.finance.published_range_title", "Published annual cost range"), annualCostRangeContext(commonRange));
    return;
  }

  const prices = choices
    .map((option) => annualCostForTrack(option))
    .filter((price) => price != null && Number.isFinite(Number(price)) && Number(price) >= 0);
  let lowest = studyLevel ? undefined : modeAwareAnnualCostIfKnown(university.finance, profileStudyMode);
  if (prices.length) lowest = Math.min(...prices);
  priceEl.innerHTML = lowest != null && Number.isFinite(Number(lowest))
    ? `<span class="price-prefix">${escapeHtml(translateWord("from", "from"))}</span> ${escapeHtml(formatPrice(lowest, university.finance.currency || "USD"))}`
    : escapeHtml(unknownFieldText("placeholder.field.cost", "Cost"));
  setPriceCardText(
    priceEl,
    t("university.finance.lowest_annual_estimate", "Lowest annual estimate"),
    t("university.finance.estimate_context", "Across published funding options"),
  );
}

function costBreakdownHtml({ items, segments }, currency) {
  if (items.length > 1) {
    return `
              ${renderCostProgressBar(segments)}
              <dl class="cost-legend">
                ${items.map((entry) => `
                  <div class="cost-legend-row">
                    <dt class="cost-legend-label-wrap">
                      ${renderCostLegendDot(entry.label, entry.colorClass)}
                    </dt>
                    <dd class="cost-legend-value">${escapeHtml(formatPrice(entry.value, currency))}</dd>
                  </div>
                `).join("")}
              </dl>
            `;
  }
  if (items.length === 1) {
    return `<div class="cost-legend-single">${escapeHtml(items[0].label)}: <strong>${escapeHtml(formatPrice(items[0].value, currency))}</strong></div>`;
  }
  return `<div class="cost-legend-single">${escapeHtml(unknownFieldText("placeholder.field.cost_breakdown", "Cost breakdown"))}</div>`;
}

function optionCardHtml(option, university, profileStudyMode) {
  const isGrantTrack = getTrackFundingType(option) === "grant";
  // A grant's own override is what remains after the award, so show the course cost before it instead.
  const hasAwardOverride = isGrantTrack && hasFundingSpecificFinanceOverride(university, option);
  let financeData = hasAwardOverride
    ? getCourseFinanceWithoutAwardOverride(university, option)
    : getFinanceForChoice(option, university.finance);
  const programTuition = financeData ? null : getProgramTuitionForChoice(option, university);
  if (programTuition) financeData = programTuition.finance;

  const totalRange = hasAwardOverride
    ? publishedAnnualCostRange(financeData)
    : publishedAnnualCostRangeForChoice(option, university.finance);
  const total = totalRange ? undefined : modeAwareAnnualCostIfKnown(financeData, profileStudyMode);
  const currency = financeData?.currency || university.finance.currency || "USD";
  const totalText = totalRange
    ? `${formatMoney(totalRange.min, totalRange.currency)}–${formatMoney(totalRange.max, totalRange.currency)}`
    : moneyOrUnknown(total, "placeholder.field.total_cost", "Total cost", currency);
  const totalTitle = programTuition
    ? t("university.finance.published_tuition_per_year", "Published tuition / year")
    : isGrantTrack
      ? t("university.finance.cost_before_aid", "Estimated cost before aid")
      : translateWord("total_per_year", "Total / year");

  const originalNote = !totalRange && Number.isFinite(Number(total)) ? originalPriceDisclosure(total, total, currency) : "";
  const rangeContext = annualCostRangeContext(totalRange);
  const rangeNote = totalRange && (financeData?.note || financeData?.costs_breakdown_note);
  const totalNotesHtml = [
    originalPriceHtml(originalNote),
    rangeContext ? `<p class="finance-cost-range-context">${escapeHtml(rangeContext)}</p>` : "",
    rangeNote ? `<p class="finance-cost-range-note">${escapeHtml(rangeNote)}</p>` : "",
    programTuition
      ? `<p class="finance-cost-range-note">${escapeHtml(tuitionContextText(programTuition.year))} ${externalLinkHtml(programTuition.sourceUrl, t("university.finance.official_tuition_source", "Official tuition source"))}</p>`
      : "",
  ].join("");

  const fundingMeta = [
    ["funding_program", t("admission.track.funding_program", "Funding program")],
    ["funding_source", t("admission.track.funding_source", "Funding source")],
  ]
    .filter(([key]) => option[key])
    .map(([key, label]) => [label, trTrackDescription(university.id, option.id, option[key])]);

  const costBreakdown = buildCostBreakdown(
    Object.entries(modeAwareBreakdown(financeData || {}, profileStudyMode) || {}).map(([key, value]) => ({
      label: translateCostBreakdownLabel(key),
      value: Number(value),
    })),
    { total },
  );
  const breakdownNote = costBreakdownCoverageNote(financeData || {}, costBreakdown.items, total);
  const optionLabel = trTrackLabel(option.funding_label || option.label || option.name || option.requirement_profile_label || "");

  return `
            <article class="finance-option-card ${isGrantTrack ? "finance-option-card--grant" : "finance-option-card--paid"}">
              <div class="finance-option-head">
                ${renderTrackFundingBadge(option)}
                ${optionLabel ? `<h4 class="finance-option-label">${escapeHtml(optionLabel)}</h4>` : ""}
              </div>

              <div class="finance-option-total${isGrantTrack ? " finance-option-total--grant" : ""}">
                <span class="finance-option-total__label">${escapeHtml(totalTitle)}</span>
                <strong class="finance-option-total__value">${escapeHtml(totalText)}</strong>
                ${totalNotesHtml}
              </div>

              ${isGrantTrack ? `<p class="finance-aid-note">${escapeHtml(t("university.finance.awards_not_deducted", "A possible award is not subtracted from this amount until it has been officially granted."))}</p>` : ""}

              ${renderFinanceMetaList(fundingMeta)}

              <div class="cost-breakdown-list">
                <div class="finance-breakdown-title">${escapeHtml(t("university.finance.cost_breakdown", "Cost breakdown"))}</div>
                ${costBreakdownHtml(costBreakdown, currency)}
                ${breakdownNote ? `<div class="finance-breakdown-note">${escapeHtml(breakdownNote)}</div>` : ""}
              </div>
            </article>
          `;
}

/** One section per admission category and requirement profile. */
function trackGroupsHtml(choices, university, profileStudyMode) {
  const groups = new Map();
  choices.forEach((choice) => {
    const key = `${choice.category_id || "general"}::${choice.requirement_profile_id || "general"}`;
    if (!groups.has(key)) {
      groups.set(key, {
        categoryLabel: choice.category_label || choice.label || translateWord("general_tuition", "General Tuition"),
        profileLabel: choice.requirement_profile_label || choice.label || "",
        rows: [],
      });
    }
    groups.get(key).rows.push(choice);
  });

  return [...groups.values()].map((group) => {
    const grantOnly = group.rows.every((option) => getTrackFundingType(option) === "grant");
    return `
          <section class="finance-track-group${grantOnly ? " finance-track-group--grant" : ""}">
            <div class="finance-track-group-head">
              <h3>${escapeHtml(trTrackLabel(group.categoryLabel || "") || t("admission.category", "Admission category"))}</h3>
              ${group.profileLabel ? `<p>${escapeHtml(t("admission.profile", "Requirement profile"))}: ${escapeHtml(trTrackLabel(group.profileLabel) || group.profileLabel)}</p>` : ""}
            </div>

            <div class="finance-track-options-title">${escapeHtml(t("admission.funding_options", "Funding options"))}</div>
            <div class="finance-track-options-grid">${group.rows.map((option) => optionCardHtml(option, university, profileStudyMode)).join("")}</div>
          </section>
        `;
  }).join("");
}

/** Stands in for the option cards when a selected program has published tuition but no admission choices. */
function programTuitionReferenceHtml(record, tuition, cycleUnconfirmed) {
  const name = trProgramName(record.name || record.program_name) || record.name || record.program_name || "";
  const cycleNote = cycleUnconfirmed
    ? `<p class="finance-cycle-unknown">${escapeHtml(t("university.finance.program_cycle_unknown", "Cost for the selected entry cycle has not been confirmed. The published amount below is a reference for a different or unclear period."))}</p>`
    : "";
  const originalHtml = originalPriceHtml(originalPriceDisclosure(tuition.amount, tuition.amount, tuition.currency));
  return `
          <article class="finance-option-card finance-program-tuition-reference">
            <div class="finance-option-head"><h4 class="finance-option-label">${escapeHtml(name)}</h4></div>
            <div class="finance-option-total"><span class="finance-option-total__label">${escapeHtml(t("university.finance.published_tuition_per_year", "Published tuition / year"))}</span><strong class="finance-option-total__value">${escapeHtml(formatPrice(tuition.amount, tuition.currency))}</strong>${originalHtml}<p class="finance-cost-range-context">${escapeHtml(tuitionContextText(tuition.cycle))}</p>${cycleNote}${externalLinkHtml(tuition.sourceUrl, t("university.finance.official_tuition_source", "Official tuition source"))}</div>
          </article>`;
}

function renderUnknownFinance({ container, priceEl, scholarshipContainer }) {
  if (scholarshipContainer) {
    scholarshipContainer.innerHTML = mutedLine("question-mark-circle", unknownFieldText("placeholder.field.financial_aid", "Financial aid"));
  }
  if (priceEl) {
    priceEl.textContent = unknownFieldText("placeholder.field.cost", "Cost");
  }
  if (container) {
    container.innerHTML = `<div class="admission-empty-state">${escapeHtml(unknownFieldText("placeholder.field.cost_breakdown", "Cost breakdown"))}</div>`;
    markMotionEnter(container, ".admission-empty-state", { limit: 1 });
  }
}

export function renderFinanceSection({
  annualCostForTrack,
  container,
  priceEl,
  profileStudyMode,
  scholarshipContainer,
  university,
}) {
  if (!university.finance) {
    renderUnknownFinance({ container, priceEl, scholarshipContainer });
    return;
  }

  const profile = loadProfile() || {};
  const context = selectedAdmissionContext(university, getAdmissionContextProfile(university, loadProfileForApi()));
  const isProgramSelected = context.selectedProgram !== GENERAL_PROGRAM_KEY;
  const studyLevel = context.selectedLevel || profile.studyLevel || profile.study_level;
  const choices = getFinanceChoicesForStudyLevel(context.visibleCategories, studyLevel);
  const programRecord = (Array.isArray(university.academics?.programs) ? university.academics.programs : [])
    .find((program) => [program?.id, program?.course_number].some((value) => String(value || "") === String(context.selectedProgramId || "")));
  const programTuition = publishedProgramTuition(programRecord, university.finance.currency);
  const tuitionMatchesCycle = programTuition
    && (!context.cycle || cycleMatches(programTuition.cycle, context.cycle) === true);
  const policyData = resolveFeeStatusAndAid({ university, profile, studyLevel });

  if (scholarshipContainer) {
    scholarshipContainer.innerHTML = scholarshipsHtml(university, context.visibleCategories, studyLevel, policyData);
  }
  if (priceEl) {
    renderSummaryPrice(priceEl, {
      annualCostForTrack,
      choices,
      cycle: context.cycle,
      programTuition: isProgramSelected && !choices.length && tuitionMatchesCycle ? programTuition : null,
      profileStudyMode,
      studyLevel,
      university,
    });
  }
  if (container) {
    const generalTuition = () => translateWord("general_tuition", "General Tuition");
    const cardChoices = choices.length || isProgramSelected || studyLevel
      ? choices
      : [{ label: generalTuition(), finance_override: null, category_label: generalTuition() }];
    const optionsHtml = isProgramSelected && !cardChoices.length && programTuition
      ? programTuitionReferenceHtml(programRecord, programTuition, Boolean(context.cycle) && !tuitionMatchesCycle)
      : trackGroupsHtml(cardChoices, university, profileStudyMode);
    const gridHtml = optionsHtml
      ? `<div class="finance-grid-new">${optionsHtml}</div>`
      : `<div class="admission-empty-state">${escapeHtml(unknownFieldText("placeholder.field.cost_breakdown", "Cost breakdown"))}</div>`;
    container.innerHTML = `${renderFinancePolicyOverview(policyData)}${renderOneTimeCosts(university.finance)}${gridHtml}`;
    applyPercentWidths(container);
    markMotionEnter(container, ".finance-policy-card, .finance-one-time-costs, .finance-track-group, .finance-option-card, .admission-empty-state", { limit: 18, staggerMs: 18 });
  }
}
