// Shared calendar helpers: exact-date parsing for the legacy university pages, ICS export and month grids. The reviewed
// admissions dates come from strict date records (reviewed-dates.js), never from parsing here.

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

export function parseExactDeadlineDate(value) {
  const text = String(value || "").trim();
  let year;
  let month;
  let day;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (iso) {
    year = Number(iso[1]);
    month = Number(iso[2]);
    day = Number(iso[3]);
  } else {
    const named = /^([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})$/.exec(text);
    const dayFirst = /^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})(?:\s+at\b.*)?$/.exec(text);
    if (!named && !dayFirst) return null;
    year = Number(named ? named[3] : dayFirst[3]);
    month = MONTHS.indexOf((named ? named[1] : dayFirst[2]).toLowerCase()) + 1;
    day = Number(named ? named[2] : dayFirst[1]);
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function escapeIcsText(value) {
  return String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function publishedInstant(date, time, timezone) {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time || "") || !timezone) return null;
  const aliases = { ET: "America/New_York", EST: "Etc/GMT+5", GMT: "Etc/GMT", BST: "Etc/GMT-1", "UK time": "Europe/London" };
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat("en-GB", { timeZone: aliases[timezone] || timezone, numberingSystem: "latn",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  } catch { return null; }
  const wallTime = Date.parse(`${date}T${time}:00Z`);
  const localAsUtc = instant => {
    const parts = Object.fromEntries(formatter.formatToParts(instant).filter(part => part.type !== "literal").map(part => [part.type, Number(part.value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  };
  const candidates = new Set();
  for (const offset of [-86400000, 0, 86400000]) {
    const sample = wallTime + offset;
    const candidate = wallTime - (localAsUtc(sample) - sample);
    if (localAsUtc(candidate) === wallTime) candidates.add(candidate);
  }
  // A skipped or repeated local time cannot establish one unambiguous deadline instant.
  return candidates.size === 1 ? new Date([...candidates][0]).toISOString().replace(/[-:]/g, "").replace(/\.000Z$/, "Z") : null;
}

export function createDeadlineIcs(item, { now = new Date(), uid = "" } = {}) {
  const date = parseExactDeadlineDate(item?.deadline);
  if (!date || item?.approximate === true || item?.is_approximate === true) return null;
  const dateCompact = date.replaceAll("-", "");
  const nextDate = new Date(`${date}T00:00:00Z`);
  nextDate.setUTCDate(nextDate.getUTCDate() + 1);
  const endDate = nextDate.toISOString().slice(0, 10).replaceAll("-", "");
  const instant = item.time ? publishedInstant(date, item.time, item.timezoneId || item.timezone) : null;
  if (item.time && !instant) return null;
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
  const sourceValue = String(item.sourceUrl || item.source_url || "").trim();
  let source = "";
  try {
    const parsedSource = new URL(sourceValue);
    if (["https:", "http:"].includes(parsedSource.protocol)) source = sourceValue;
  } catch { /* A missing or invalid source is omitted from the calendar event. */ }
  const safeUid = uid || `${date}-${String(item.title || "deadline").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "deadline"}@unisearch`;
  const details = [
    `Original deadline: ${item.deadline}`,
    item.time ? `${item.time} ${item.timezone}` : "",
    item.cycle ? `Admissions cycle: ${item.cycle}` : "",
    item.scope || item.level ? `Scope: ${item.scope || item.level}` : "",
    item.applicantCategoryLabel || "",
    item.applicabilityLabel || "",
    item.title ? `Deadline: ${item.title}` : "",
    source ? `Source: ${source}` : "",
    item.timeSourceUrl ? `Time source: ${item.timeSourceUrl}` : "",
    "Confirm exact time and rules with the university.",
  ].filter(Boolean).join("\n");
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//UniSearch//Admissions Deadline//EN",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${escapeIcsText(safeUid)}`,
    `DTSTAMP:${stamp}`,
    ...(instant ? [`DTSTART:${instant}`] : [`DTSTART;VALUE=DATE:${dateCompact}`, `DTEND;VALUE=DATE:${endDate}`]),
    `SUMMARY:${escapeIcsText(item.title || "Application deadline")}`,
    `DESCRIPTION:${escapeIcsText(details)}`,
    ...(source ? [`URL:${source.replace(/[\r\n]/g, "")}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ];
  const fold = (line) => {
    let output = "";
    let current = "";
    let octets = 0;
    for (const character of line) {
      const size = new TextEncoder().encode(character).length;
      if (octets + size > 75) {
        output += `${current}\r\n `;
        current = "";
        octets = 1;
      }
      current += character;
      octets += size;
    }
    return output + current;
  };
  return lines.map(fold).join("\r\n");
}

export function getCalendarCells(year, monthIndex) {
  const firstWeekday = (new Date(Date.UTC(year, monthIndex, 1)).getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  return [...Array(firstWeekday).fill(null), ...Array.from({ length: daysInMonth }, (_, index) => index + 1)];
}
