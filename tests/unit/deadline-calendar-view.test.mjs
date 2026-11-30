import "./setup.mjs";
import { initTestI18n } from "./helpers/i18n-test-loader.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

global.fetch = async url => ({ ok: true, text: () => readFile(new URL(`../../frontend/${String(url).split("?")[0]}`, import.meta.url), "utf8") });
const i18n = await import("../../frontend/javascript/i18n.js");
const { setLanguage } = i18n;
const { renderDeadlineCalendar } = await import("../../frontend/javascript/pages/university/deadline-calendar-view.js");
await initTestI18n(i18n);

test("calendar exposes native date controls, source time and applicant restrictions in each language", () => {
  const events = [{ id: "deadline", kind: "application", deadline: "2027-01-13", name: "Round 2", time: "18:00", timezone: "Europe/London", sourceFactId: "official",
    sourceUrl: "https://example.edu/apply", applicantCategoryLabel: "US citizen; US permanent resident" }];
  for (const [language, title] of [["eng", "Application deadline"], ["rus", "Срок подачи заявления"], ["kaz", "Өтініш беру мерзімі"]]) {
    setLanguage(language, { emit: false });
    const html = renderDeadlineCalendar(events, { monthKey: "2027-01" });
    assert.ok(html.includes(title));
    assert.match(html, /data-calendar-day="2027-01-13"[^>]*aria-pressed="true"/);
    assert.match(html, /data-calendar-month="previous" aria-label=/);
    assert.match(html, /18:00 · Europe\/London/);
    assert.match(html, /US citizen; US permanent resident/);
    assert.ok([...html.matchAll(/\shref="([^"]*)"/g)].some(([, href]) => href === "https://example.edu/apply"));
    assert.match(html, /data-calendar-export="0"/);
  }
});

test("yearless and approximate dates produce an honest empty calendar without export controls", () => {
  setLanguage("eng", { emit: false });
  const html = renderDeadlineCalendar([{ deadline: "November 1" }, { deadline: "2027-01-13", approximate: true }]);
  assert.match(html, /No deadline is confirmed for calendar export/);
  assert.doesNotMatch(html, /data-calendar-day|data-calendar-export/);
});

test("a page that states its dates in words can leave out the empty calendar note", () => {
  setLanguage("eng", { emit: false });
  assert.equal(renderDeadlineCalendar([{ deadline: "November 1" }], {}, { emptyNote: false }), "");
  assert.match(renderDeadlineCalendar([{ deadline: "2027-01-13" }], {}, { emptyNote: false }), /data-calendar-day/);
});
