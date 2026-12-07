import { escapeHtml, escapeHtmlAttr } from "../../utils/format.js";
import { replayMotion } from "../../utils/runtime.js";
import { getCurrentLanguage, t } from "../../i18n.js";
import { heroIcon } from "../../icons.js";
import { safeUrl } from "../shared/urls.js";
import { createDeadlineIcs, getCalendarCells, parseExactDeadlineDate } from "./deadline-calendar.js";
import { admissionDeadlineTitle } from "./admissions-labels.js";
import { renderTermsFor } from "./admissions-glossary.js";
import { applicantCategoryText } from "./deadline-names.js";

const label = key => t(`university.deadlines.${key}`);

export function renderDeadlineCalendar(deadlines, state = {}, { emptyNote = true } = {}) {
  const dated = deadlines.map((item, index) => ({ item, index, date: item.approximate || item.is_approximate ? null : parseExactDeadlineDate(item.deadline) }))
    .filter(entry => entry.date).sort((left, right) => left.date.localeCompare(right.date));
  // Without an exportable date the calendar is one quiet note, not a titled empty section; a page that already states its
  // dates in words leaves it out.
  if (!dated.length && !emptyNote) return "";
  if (!dated.length) return `<section class="deadline-calendar deadline-calendar--empty" aria-label="${escapeHtmlAttr(label("calendar_title"))}"><p class="admissions-reading__note">${escapeHtml(label("calendar_no_exact"))}</p></section>`;
  const language = getCurrentLanguage();
  const locale = { eng: "en-US", rus: "ru-RU", kaz: "kk-KZ" }[language];
  const today = new Date().toISOString().slice(0, 10);
  const first = dated.find(entry => entry.date >= today) || dated[0];
  const monthKey = state.monthKey || first.date.slice(0, 7);
  const [year, month] = monthKey.split("-").map(Number);
  const monthTitle = language === "kaz" ? `${year} жылғы ${t(`university.admissions.reading.month.${month}`)}`
    : new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, 1)));
  const formatDate = date => language === "kaz" ? `${Number(date.slice(8))} ${t(`university.admissions.reading.month.${Number(date.slice(5, 7))}`)} ${date.slice(0, 4)}`
    : new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
  const monthEvents = dated.filter(entry => entry.date.startsWith(monthKey));
  const activeDay = state.day?.startsWith(monthKey) ? state.day : monthEvents[0]?.date || "";
  const activeEvents = monthEvents.filter(entry => entry.date === activeDay);
  const allDatesStrip = dated.length > 1 && new Set(dated.map(entry => entry.date.slice(0, 7))).size > 1
    ? `<ul class="deadline-calendar__all-dates" role="list">${dated.map(({ item, date }) => {
      const current = date === activeDay;
      return `<li><button type="button" class="deadline-calendar__jump${current ? " is-active" : ""}" data-calendar-jump="${date}" aria-pressed="${current}"><span>${escapeHtml(formatDate(date))}</span><span aria-hidden="true">·</span><span>${escapeHtml(admissionDeadlineTitle(item))}</span></button></li>`;
    }).join("")}</ul>`
    : "";
  const cells = getCalendarCells(year, month - 1).map(day => {
    if (day === null) return '<span aria-hidden="true"></span>';
    const date = `${monthKey}-${String(day).padStart(2, "0")}`;
    const count = monthEvents.filter(entry => entry.date === date).length;
    return count ? `<button type="button" class="ui-btn ui-calendar__day deadline-calendar__day--event" data-calendar-day="${date}" aria-label="${escapeHtmlAttr(formatDate(date))}: ${count} ${escapeHtmlAttr(label("calendar_events"))}" aria-pressed="${date === activeDay}">${day}</button>`
      : `<span class="ui-calendar__day">${day}</span>`;
  }).join("");
  return `<section class="deadline-calendar" aria-label="${escapeHtmlAttr(label("calendar_title"))}">
    <h4 class="deadline-calendar__title">${escapeHtml(label("calendar_title"))}</h4>${allDatesStrip}
    <div class="deadline-calendar__month">
      <div class="ui-calendar__navigation deadline-calendar__navigation">
        <button type="button" class="ui-btn ui-btn--icon" data-calendar-month="previous" aria-label="${escapeHtmlAttr(label("calendar_previous"))}">${heroIcon("chevron-left", "ui-icon ui-icon--18")}</button>
        <strong aria-live="polite">${escapeHtml(monthTitle)}</strong>
        <button type="button" class="ui-btn ui-btn--icon" data-calendar-month="next" aria-label="${escapeHtmlAttr(label("calendar_next"))}">${heroIcon("chevron-right", "ui-icon ui-icon--18")}</button>
      </div>
      <div class="deadline-calendar__grid ui-calendar__grid" role="group" aria-label="${escapeHtmlAttr(monthTitle)}" data-calendar-month-key="${monthKey}">
        ${["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map(day => `<span class="ui-calendar__weekday">${escapeHtml(label(`weekday.${day}`))}</span>`).join("")}${cells}
      </div>
    </div>
    <div class="deadline-calendar__details" aria-live="polite">
      ${activeEvents.length ? `<strong>${escapeHtml(formatDate(activeDay))}</strong><ul>${activeEvents.map(({ item, index }) => {
        const href = item.sourceFactId ? safeUrl(item.sourceUrl) : `#deadline-card-${index}`;
        const exportable = !item.time || Boolean(createDeadlineIcs(item));
        // A past-cycle reference is not a date to meet, so it offers no calendar file.
        const reference = item.publicationStatus === "published_dated_reference";
        return `<li><div>${href ? `<a href="${escapeHtmlAttr(href)}"${item.sourceFactId ? ' target="_blank" rel="noopener noreferrer"' : ""}>${escapeHtml(admissionDeadlineTitle(item))}</a>` : escapeHtml(admissionDeadlineTitle(item))}
          ${item.sourceFactId ? `<small>${escapeHtml(item.time ? [item.time, item.timezone].filter(Boolean).join(" · ") : label("calendar_time_unknown"))}${safeUrl(item.timeSourceUrl) ? ` · <a href="${escapeHtmlAttr(safeUrl(item.timeSourceUrl))}" target="_blank" rel="noopener noreferrer">${escapeHtml(t("university.admissions.reading.official_source"))}</a>` : ""}</small>${item.applicantCategoryLabel ? `<small>${escapeHtml(applicantCategoryText(item.applicantCategoryLabel, { id: item.applicantCategoryId }))}</small>` : ""}` : ""}</div>
          ${renderTermsFor(item.name)}
          ${reference ? "" : `<button type="button" class="ui-btn ui-btn--lg ui-btn--subtle deadline-calendar__export" data-calendar-export="${index}"${exportable ? "" : ` disabled title="${escapeHtmlAttr(label("export_time_unresolved"))}"`}>${escapeHtml(label("export_ics"))}</button>`}</li>`;
      }).join("")}</ul>` : `<p>${escapeHtml(label("calendar_empty_month"))}</p>`}
    </div>${deadlines.length > dated.length ? `<p class="deadline-calendar__note">${escapeHtml(label("calendar_partial_note"))}</p>` : ""}</section>`;
}

/**
 * The calendar-file title of a deadline: its localized title, then the program or route it belongs to. A named round or
 * test is already part of the localized title, so its name is not repeated.
 * @param {{kind?: string, name?: string, title?: string}} item A calendar event.
 * @returns {string}
 */
export function calendarFileTitle(item) {
  if (!item.kind) return item.title || "";
  return [admissionDeadlineTitle(item), item.name ? "" : item.title].filter(Boolean).join(" · ");
}

export function mountDeadlineCalendar(host, deadlines, state = {}, options = {}) {
  if (!host) return;
  const render = ({ monthChanged = false, dayChanged = false } = {}) => {
    host.innerHTML = renderDeadlineCalendar(deadlines, state, options);
    if (monthChanged) replayMotion(host.querySelector(".deadline-calendar__grid"), "motion-panel-enter");
    if (monthChanged || dayChanged) replayMotion(host.querySelector(".deadline-calendar__details"), "motion-panel-enter");
  };
  render();
  host.onclick = event => {
    const button = event.target.closest("button");
    if (!button || !host.contains(button) || button.disabled || button.getAttribute("aria-pressed") === "true") return;
    if (button.dataset.calendarMonth) {
      const monthKey = host.querySelector("[data-calendar-month-key]").dataset.calendarMonthKey;
      const [year, month] = monthKey.split("-").map(Number);
      const date = new Date(Date.UTC(year, month - 1 + (button.dataset.calendarMonth === "next" ? 1 : -1), 1));
      state.monthKey = date.toISOString().slice(0, 7);
      state.day = "";
      const direction = button.dataset.calendarMonth;
      render({ monthChanged: true });
      host.querySelector(`[data-calendar-month="${direction}"]`).focus();
    } else if (button.dataset.calendarDay) {
      state.day = button.dataset.calendarDay;
      render({ dayChanged: true });
      host.querySelector(`[data-calendar-day="${state.day}"]`).focus();
    } else if (button.dataset.calendarJump) {
      const jumpIndex = [...host.querySelectorAll("[data-calendar-jump]")].indexOf(button);
      const previousMonth = host.querySelector("[data-calendar-month-key]").dataset.calendarMonthKey;
      state.monthKey = button.dataset.calendarJump.slice(0, 7);
      state.day = button.dataset.calendarJump;
      render({ monthChanged: previousMonth !== state.monthKey, dayChanged: true });
      (host.querySelectorAll("[data-calendar-jump]")[jumpIndex] || host.querySelector(`[data-calendar-jump="${state.day}"]`))?.focus();
    } else if (button.dataset.calendarExport !== undefined) {
      const item = deadlines[Number(button.dataset.calendarExport)];
      if (!item || item.publicationStatus === "published_dated_reference") return;
      const ics = createDeadlineIcs({ ...item, title: calendarFileTitle(item) }, { uid: globalThis.crypto?.randomUUID?.() || `${item.id || item.deadline}@unisearch` });
      if (!ics) return;
      const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `unisearch-deadline-${parseExactDeadlineDate(item.deadline)}.ics`;
      link.click();
      globalThis.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  };
}
