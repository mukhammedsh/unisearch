/* frontend/javascript/pages/shared/admissions-stats.js */

import { escapeHtml, escapeHtmlAttr } from "../../utils.js";
import { heroIcon } from "../../icons.js";
import { badgeClass } from "../../components/badge.js";
import { t, tPlural } from "../../i18n.js";
import { humanizeMachineLabel } from "../../university-translations.js";
import { trFactSource, trProgramName, unknownFieldText } from "./data-labels.js";
import { formatUiNumber, toFiniteNumber } from "./ui-format.js";
import { safeUrl } from "./urls.js";

const PERCENT_FORMAT = { minimumFractionDigits: 0, maximumFractionDigits: 2 };

export function formatAdmissionsPercent(value) {
  const n = toFiniteNumber(value);
  if (n === null) return "";
  return `${formatUiNumber(n, PERCENT_FORMAT)}%`;
}

export function admissionsStatusTone(status) {
  const key = String(status || "").trim().toLowerCase();
  if (key === "official_rate" || key === "official_counts" || key === "official_signals") return "accent";
  if (key === "competition_ratio_only") return "success";
  if (key === "verified_null_only") return "muted";
  return "warn";
}

export function admissionsStatusLabel(status) {
  const key = String(status || "").trim().toLowerCase();
  if (key === "official_rate") return t("university.admissions.status.official_rate", "Official rate");
  if (key === "official_counts") return t("university.admissions.status.official_counts", "Official counts");
  if (key === "official_signals") return t("university.admissions.status.official_signals", "Official signals");
  if (key === "competition_ratio_only") return t("university.admissions.status.competition_ratio_only", "Official competition ratio");
  if (key === "verified_null_only") return t("university.admissions.status.verified_null_only", "No separate admissions data");
  if (key === "no_official_source") return t("university.admissions.status.no_official_source", "No official source");
  return t("university.admissions.status.reviewed", "Officially reviewed");
}

export function rankingStatusLabel(status) {
  const key = String(status || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!key) return unknownFieldText("placeholder.field.global_rank", "Global Rank");
  if (key === "not_published") return t("common.na", "N/A");

  const fallback = humanizeMachineLabel(key, key);
  return t(`ranking.source_status.${key}`, fallback);
}

function objectOrEmpty(value) {
  return value && typeof value === "object" ? value : {};
}

export function admissionsDataTypeKey(row) {
  const explicit = String(row?.data_type || "").trim().toLowerCase();
  if (explicit) return explicit;
  if (toFiniteNumber(row?.acceptance_rate_percent) !== null) return "acceptance_rate";
  const unit = String(row?.metric_unit || "").trim().toLowerCase();
  if (unit === "places") return "capacity";
  if (unit === "points") return "cutoff";
  if (unit === "grade_profile") return "entry_standard";
  const counts = objectOrEmpty(row?.counts);
  if (counts.applicants != null && (counts.admitted != null || counts.offers != null)) return "counts";
  return "official_signal";
}

export function admissionsDataTypeLabel(typeKey) {
  const key = String(typeKey || "").trim().toLowerCase();
  if (key === "acceptance_rate") return t("university.admissions.metric.acceptance_rate", "Acceptance rate");
  if (key === "capacity") return t("university.admissions.metric.capacity", "Capacity");
  if (key === "entry_standard") return t("university.admissions.metric.entry_standard", "Entry standard");
  if (key === "cutoff") return t("university.admissions.metric.cutoff", "Cutoff");
  if (key === "counts") return t("university.admissions.metric.counts", "Applicants / offers");
  if (key === "competition_ratio") return t("university.admissions.metric.competition_ratio", "Competition ratio");
  if (key === "verified-null") return t("university.admissions.metric.verified_null", "No program-specific admissions data");
  return t("university.admissions.metric.official_signal", "Official signal");
}

function admissionsRateLabel(row) {
  const status = String(row?.status || "").trim().toLowerCase();
  const counts = objectOrEmpty(row?.counts);
  const hasCountBasis = toFiniteNumber(counts.applicants) !== null
    && (toFiniteNumber(counts.admitted) !== null || toFiniteNumber(counts.offers) !== null);
  if (status === "official_counts" && hasCountBasis) {
    return t("university.admissions.metric.rate_from_counts", "Rate from official counts");
  }
  return t("university.admissions.metric.acceptance_rate", "Acceptance rate");
}

export function admissionsSignalSummary(row, { institutionWideOnly = false } = {}) {
  const typeKey = admissionsDataTypeKey(row);
  if (typeKey === "acceptance_rate") return t("university.admissions.signal.rate", "Official rate from published counts.");
  if (typeKey === "capacity") return t("university.admissions.signal.capacity", "Official published capacity or places.");
  if (typeKey === "entry_standard") return t("university.admissions.signal.entry_standard", "Official published grade profile or entry standard.");
  if (typeKey === "cutoff") return t("university.admissions.signal.cutoff", "Official published cutoff or direct-admit threshold.");
  if (typeKey === "counts") return t("university.admissions.signal.counts", "Official published applicants, offers, or admitted counts.");
  if (typeKey === "competition_ratio") return t("university.admissions.signal.competition_ratio", "Official published competition-ratio style signal.");
  if (typeKey === "verified-null" && institutionWideOnly) {
    return t(
      "university.admissions.signal.institution_wide_only",
      "Applicants are considered at university level, so separate admission statistics by program are not published.",
    );
  }
  if (typeKey === "verified-null") {
    return t(
      "university.admissions.signal.verified_null",
      "The university does not publish a separate acceptance rate or admissions counts for this program.",
    );
  }
  return t("university.admissions.signal.official", "Official published admissions signal.");
}

function sourceLink(url, rawLabel) {
  const label = String(rawLabel || "").trim();
  return {
    url,
    label: (label ? trFactSource(label) : "") || t("university.admissions.official_source", "Official source"),
  };
}

export function admissionsPrimarySource(entry) {
  const provenanceUrl = safeUrl(entry?.provenance?.source_url);
  if (provenanceUrl) return sourceLink(provenanceUrl, entry?.provenance?.source);
  const sources = Array.isArray(entry?.sources) ? entry.sources : [];
  for (const source of sources) {
    const href = safeUrl(source?.url);
    if (href) return sourceLink(href, source?.label);
  }
  return null;
}

function metricChip(metricValue, metricUnit) {
  if (metricUnit === "places") {
    return `${formatUiNumber(metricValue)} ${t("university.admissions.counts.places", "places")}`;
  }
  if (metricUnit === "points") {
    return `${formatUiNumber(metricValue)} ${t("university.admissions.unit.points", "points")}`;
  }
  return `${formatUiNumber(metricValue)} ${metricUnit || t("university.admissions.metric.official_signal", "Official signal")}`.trim();
}

/**
 * Formats a 10th-90th percentile pair as one value or a "lo-hi" range; empty when both ends are missing.
 * @template T
 * @param {T|null} lo
 * @param {T|null} hi
 * @param {(value: T) => string} format
 * @returns {string}
 */
function percentileRange(lo, hi, format) {
  const hasLo = lo !== null && lo !== "";
  const hasHi = hi !== null && hi !== "";
  if (hasLo && hasHi) return lo === hi ? format(lo) : `${format(lo)}-${format(hi)}`;
  if (hasLo) return format(lo);
  if (hasHi) return format(hi);
  return "";
}

export function admissionsFactChips(row) {
  const chips = [];
  const counts = objectOrEmpty(row?.counts);
  const basis = objectOrEmpty(row?.provenance?.basis);
  const rate = toFiniteNumber(row?.acceptance_rate_percent);
  const metricValue = toFiniteNumber(row?.metric_value);
  const metricUnit = String(row?.metric_unit || "").trim().toLowerCase();

  if (rate !== null) {
    chips.push({ tone: "accent", text: `${formatAdmissionsPercent(rate)} ${admissionsRateLabel(row)}` });
  }
  if (metricValue !== null) {
    chips.push({ tone: "accent", text: metricChip(metricValue, metricUnit) });
  }

  const countKeys = [
    ["applicants", t("university.admissions.counts.applicants", "Applicants")],
    ["admitted", t("university.admissions.counts.admitted", "Admitted")],
    ["offers", t("university.admissions.counts.offers", "Offers")],
    ["enrolled", t("university.admissions.counts.enrolled", "Enrolled")],
    ["places", t("university.admissions.counts.places", "Places")],
  ];
  countKeys.forEach(([key, label]) => {
    const value = toFiniteNumber(counts[key]);
    if (value === null) return;
    chips.push({ tone: "neutral", text: `${label} ${formatUiNumber(value)}` });
  });

  const aLevel = percentileRange(
    String(counts.a_level_10th_percentile || "").trim(),
    String(counts.a_level_90th_percentile || "").trim(),
    (value) => value,
  );
  if (aLevel) {
    chips.push({ tone: "neutral", text: `${t("university.admissions.a_level", "A-Level")} ${aLevel}` });
  }

  const polyGpa = percentileRange(
    toFiniteNumber(counts.polytechnic_gpa_10th_percentile),
    toFiniteNumber(counts.polytechnic_gpa_90th_percentile),
    (value) => formatUiNumber(value, PERCENT_FORMAT),
  );
  if (polyGpa) {
    chips.push({ tone: "neutral", text: `${t("university.admissions.poly_gpa", "Poly GPA")} ${polyGpa}` });
  }

  const cycle = String(counts.cycle || basis.cycle || "").trim();
  if (cycle) {
    chips.push({ tone: "neutral", text: `${t("university.admissions.cycle", "Cycle")}: ${cycle}` });
  }

  const approxRange = String(basis.approximate_admission_range || "").trim();
  if (approxRange) {
    chips.push({ tone: "neutral", text: `${t("university.admissions.range", "Approx. range")} ${approxRange}` });
  }

  if (basis.supplementary_application_required) {
    chips.push({ tone: "warn", text: t("university.admissions.supplementary_required", "Supplementary required") });
  }

  return chips;
}

export function renderAdmissionsChipRow(chips) {
  const items = Array.isArray(chips) ? chips.filter((chip) => chip && String(chip.text || "").trim()) : [];
  if (!items.length) return "";
  return `
    <div class="admissions-chip-row">
      ${items.map((chip) => `
        <span class="${badgeClass(chip.tone)}">${escapeHtml(String(chip.text || ""))}</span>
      `).join("")}
    </div>
  `;
}

export function renderAdmissionsSourceLink(entry, { explainsAbsence = false } = {}) {
  const source = admissionsPrimarySource(entry);
  if (!source?.url) return "";
  const genericLabel = t("university.admissions.official_source", "Official source");
  const sourceLabel = String(source.label || "").trim();
  let sourceTitle = sourceLabel;
  if (!sourceTitle || sourceTitle === genericLabel) {
    try {
      sourceTitle = new URL(source.url).hostname.replace(/^www\./, "");
    } catch {
      sourceTitle = genericLabel;
    }
  }
  const actionLabel = explainsAbsence
    ? t("university.admissions.source_explains_absence", "Why this data is unavailable")
    : t("university.admissions.view_source", "View source");
  return `
    <a
      class="admissions-source-link"
      href="${escapeHtmlAttr(source.url)}"
      target="_blank"
      rel="noopener noreferrer"
    >
      ${heroIcon("document-text", "ui-icon ui-icon--18 admissions-source-link__icon")}
      <span class="admissions-source-link__copy">
        <span class="admissions-source-link__eyebrow">${escapeHtml(genericLabel)}</span>
        <span class="admissions-source-link__title">${escapeHtml(sourceTitle)}</span>
      </span>
      <span class="admissions-source-link__action">${escapeHtml(actionLabel)}</span>
    </a>
  `;
}

function renderCheckedMeta(checked) {
  return checked
    ? `<div class="admissions-summary-meta">${escapeHtml(t("university.admissions.checked", "Checked"))}: ${escapeHtml(checked)}</div>`
    : "";
}

function isInstitutionWideOnly(programLevel) {
  return String(programLevel?.kind || "").trim().toLowerCase() === "institution_wide_only";
}

function programLevelNote(programStatus) {
  if (programStatus === "official_counts") {
    return t("university.admissions.signal.counts", "Official published applicants, offers, or admitted counts.");
  }
  if (programStatus === "official_signals") {
    return t("university.admissions.signal.entry_standard", "Official published grade profile or entry standard.");
  }
  if (programStatus === "competition_ratio_only") {
    return t("university.admissions.signal.competition_ratio", "Official published competition-ratio style signal.");
  }
  return "";
}

function renderUniversityWideCard(data) {
  const universityWide = objectOrEmpty(data.university_wide);
  const universityRate = toFiniteNumber(universityWide.acceptance_rate_percent);
  const universitySub = universityRate !== null
    ? admissionsRateLabel(universityWide)
    : t("university.admissions.no_university_rate", "No official university-wide acceptance rate published.");
  const universityChecked = String(universityWide.provenance?.verified_at || data.status_date || "").trim();
  const chips = admissionsFactChips(universityWide)
    .filter((chip) => !(universityRate !== null && String(chip.text || "").includes("%")));

  return `
        <article class="admissions-summary-card">
          <div class="admissions-summary-top">
            <div class="admissions-summary-eyebrow">${escapeHtml(t("university.admissions.university_wide", "University-wide"))}</div>
            <span class="${badgeClass(admissionsStatusTone(universityWide.status))}">${escapeHtml(admissionsStatusLabel(universityWide.status))}</span>
          </div>
          ${universityRate !== null ? `<div class="admissions-summary-value">${escapeHtml(formatAdmissionsPercent(universityRate))}</div>` : ""}
          <div class="admissions-summary-sub">${escapeHtml(universitySub)}</div>
          ${renderAdmissionsChipRow(chips)}
          ${renderCheckedMeta(universityChecked)}
          ${renderAdmissionsSourceLink(universityWide, { explainsAbsence: universityRate === null })}
        </article>`;
}

function renderProgramLevelCard(data) {
  const programLevel = objectOrEmpty(data.program_level);
  const programRows = Array.isArray(data.programs) ? data.programs.filter((row) => row && typeof row === "object") : [];
  const publishedCount = programRows.filter((row) => admissionsDataTypeKey(row) !== "verified-null").length;
  const programStatus = String(programLevel.status || "").trim().toLowerCase();
  const hasProgramMetrics = programStatus === "official_counts" || programStatus === "official_signals" || programStatus === "competition_ratio_only";

  let programSub;
  if (hasProgramMetrics) {
    programSub = tPlural("university.admissions.rows_count", publishedCount, { count: formatUiNumber(publishedCount) }, `${publishedCount} official rows`);
  } else if (isInstitutionWideOnly(programLevel)) {
    programSub = t(
      "university.admissions.institution_wide_only",
      "Applicants are considered at university level, so separate admission statistics by program are not published.",
    );
  } else {
    programSub = t(
      "university.admissions.no_program_metrics",
      "The university does not publish separate acceptance rates or admissions counts for individual programs.",
    );
  }
  const programNote = programLevelNote(programStatus);

  return `
        <article class="admissions-summary-card">
          <div class="admissions-summary-top">
            <div class="admissions-summary-eyebrow">${escapeHtml(t("university.admissions.program_level", "Program-level"))}</div>
            <span class="${badgeClass(admissionsStatusTone(programLevel.status))}">${escapeHtml(admissionsStatusLabel(programLevel.status))}</span>
          </div>
          ${hasProgramMetrics ? `<div class="admissions-summary-value">${escapeHtml(formatUiNumber(publishedCount))}</div>` : ""}
          <div class="admissions-summary-sub">${escapeHtml(programSub)}</div>
          ${programNote ? `<p class="admissions-summary-note">${escapeHtml(programNote)}</p>` : ""}
          ${renderCheckedMeta(String(data.status_date || "").trim())}
          ${renderAdmissionsSourceLink(programLevel, { explainsAbsence: !hasProgramMetrics })}
        </article>`;
}

export function renderAdmissionsOverview(admissions) {
  if (!admissions || typeof admissions !== "object") return "";

  return `
    <section class="admissions-overview">
      <div class="admissions-section-title">${escapeHtml(t("university.official_admissions_data", "Official admissions data"))}</div>
      <p class="admissions-section-note">${escapeHtml(t("university.official_admissions_note", "UniSearch shows only official published admissions metrics. If a university does not publish a rate, we keep it empty instead of guessing."))}</p>
      <div class="admissions-summary-grid">
${renderUniversityWideCard(admissions)}
${renderProgramLevelCard(admissions)}
      </div>
    </section>
  `;
}

export function renderProgramAdmissionsSignals(admissions) {
  const rows = Array.isArray(admissions?.programs) ? admissions.programs.filter((row) => row && typeof row === "object") : [];
  if (!rows.length) return "";
  const institutionWideOnly = isInstitutionWideOnly(objectOrEmpty(admissions?.program_level));

  return `
    <section class="admissions-programs-block">
      <div class="admissions-section-title">${escapeHtml(t("university.admissions.program_signals", "Official program-level signals"))}</div>
      <p class="admissions-section-note">${escapeHtml(t("university.admissions.program_signals_note", "These rows may be rate, applicants/offers, capacity, cutoff, grade profile, or verified-null when the university does not publish a separate program metric."))}</p>
      <div class="admissions-program-grid">
        ${rows.map((row) => {
          const typeKey = admissionsDataTypeKey(row);
          const checked = String(row?.provenance?.verified_at || admissions?.status_date || "").trim();
          return `
            <article class="admissions-program-card">
              <div class="admissions-program-head">
                <span class="${badgeClass(typeKey === "verified-null" ? "muted" : "accent")}">${escapeHtml(admissionsDataTypeLabel(typeKey))}</span>
              </div>
              <div class="admissions-program-title">${escapeHtml(trProgramName(row?.program_name || "") || t("placeholder.field.program_name", "Program name"))}</div>
              ${renderAdmissionsChipRow(admissionsFactChips(row))}
              <p class="admissions-program-note">${escapeHtml(admissionsSignalSummary(row, { institutionWideOnly }))}</p>
              ${renderCheckedMeta(checked)}
              ${renderAdmissionsSourceLink(row, { explainsAbsence: typeKey === "verified-null" })}
            </article>
          `;
        }).join("")}
      </div>
    </section>
  `;
}
