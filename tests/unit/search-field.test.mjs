import "./setup.mjs";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  bindSearchFieldControls,
  isImeComposingEnter,
  renderSearchFieldHtml,
} from "../../frontend/javascript/utils/search-field.js";
import {
  flipKeyboardLayout,
  matchesSearchQuery,
  normalizeSearchText,
} from "../../frontend/javascript/utils/search-match.js";
import { filterUniversitySearchEntries } from "../../frontend/javascript/pages/universities/snapshot-filter.js";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function createMockControl(initialValue = "") {
  const listeners = new Map();
  let focused = 0;
  const attrs = new Map();
  return {
    value: initialValue,
    hidden: false,
    dataset: {},
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch(type, event = {}) {
      (listeners.get(type) || []).forEach((fn) => fn(event));
    },
    setAttribute(name, val) {
      attrs.set(name, String(val));
      if (name === "hidden") this.hidden = true;
    },
    removeAttribute(name) {
      attrs.delete(name);
      if (name === "hidden") this.hidden = false;
    },
    hasAttribute(name) {
      return attrs.has(name);
    },
    focus() {
      focused += 1;
    },
    get focusCount() {
      return focused;
    },
  };
}

describe("Shared .ui-search component", () => {
  it("renderSearchFieldHtml outputs unified composite markup, attributes, and clear button state", () => {
    const emptyHtml = renderSearchFieldHtml({
      size: "lg",
      wrapperClass: "program-search",
      id: "admissionsSearch",
      placeholder: "Search programs...",
      clearLabel: "Clear search",
    });
    assert.match(emptyHtml, /class="ui-input-composite ui-search ui-input-composite--lg ui-search--lg program-search"/);
    assert.match(emptyHtml, /class="ui-search__icon"/);
    assert.match(emptyHtml, /class="ui-input ui-search__input"/);
    assert.match(emptyHtml, /type="search"/);
    assert.match(emptyHtml, /autocomplete="off"/);
    assert.match(emptyHtml, /autocorrect="off"/);
    assert.match(emptyHtml, /autocapitalize="none"/);
    assert.match(emptyHtml, /spellcheck="false"/);
    assert.match(emptyHtml, /enterkeyhint="search"/);
    assert.match(emptyHtml, /class="ui-btn ui-btn--icon ui-btn--ghost ui-search__clear"[^>]*hidden>/);

    const filledHtml = renderSearchFieldHtml({
      tag: "form",
      size: "sm",
      value: "Physics",
      clearLabel: "Clear search",
    });
    assert.match(filledHtml, /^<form class="ui-input-composite ui-search ui-search--sm"/);
    assert.match(filledHtml, /value="Physics"/);
    assert.doesNotMatch(filledHtml, /ui-search__clear"[^>]*hidden>/);
  });

  it("bindSearchFieldControls toggles clear button, clears on click and Escape, and restores focus", () => {
    const input = createMockControl("");
    const clearBtn = createMockControl();
    let clearedCount = 0;

    const controls = bindSearchFieldControls({
      input,
      clearBtn,
      onClear: () => { clearedCount += 1; },
    });

    assert.equal(clearBtn.hidden, true);

    input.value = "MIT";
    input.dispatch("input");
    assert.equal(clearBtn.hidden, false);

    let clickStopped = false;
    clearBtn.dispatch("click", { stopPropagation: () => { clickStopped = true; } });
    assert.equal(clickStopped, true);
    assert.equal(input.value, "");
    assert.equal(clearBtn.hidden, true);
    assert.equal(clearedCount, 1);
    assert.equal(input.focusCount, 1);

    // Escape on empty input does not consume the event (so dialogs can still close).
    let emptyEscPrevented = false;
    input.dispatch("keydown", {
      key: "Escape",
      preventDefault: () => { emptyEscPrevented = true; },
      stopPropagation: () => { emptyEscPrevented = true; },
    });
    assert.equal(emptyEscPrevented, false);
    assert.equal(clearedCount, 1);

    // Escape on non-empty input clears the query and stops propagation.
    input.value = "Oxford";
    controls.sync();
    assert.equal(clearBtn.hidden, false);
    let escPrevented = false;
    let escStopped = false;
    input.dispatch("keydown", {
      key: "Escape",
      preventDefault: () => { escPrevented = true; },
      stopPropagation: () => { escStopped = true; },
    });
    assert.equal(escPrevented, true);
    assert.equal(escStopped, true);
    assert.equal(input.value, "");
    assert.equal(clearBtn.hidden, true);
    assert.equal(clearedCount, 2);
  });

  it("isImeComposingEnter detects both standard isComposing and Safari keyCode 229", () => {
    assert.equal(isImeComposingEnter({ isComposing: true, keyCode: 13 }), true);
    assert.equal(isImeComposingEnter({ isComposing: false, keyCode: 229 }), true);
    assert.equal(isImeComposingEnter({ isComposing: false, keyCode: 13 }), false);
  });

  it("matchesSearchQuery normalizes ё/е and flips QWERTY/ЙЦУКЕН keyboard layouts", () => {
    assert.equal(normalizeSearchText("Ёлка, Физ-мат!"), "елка физ мат");
    assert.equal(flipKeyboardLayout("ьше"), "mit");
    assert.equal(matchesSearchQuery("Прикладная математика и информатика", "информатика прикладная"), true);
    assert.equal(matchesSearchQuery("Computer Science", "сщьзгеук"), true);
    assert.equal(matchesSearchQuery("Алматы", "fkvfns"), true);
    assert.equal(matchesSearchQuery("Physics", "Chemistry"), false);
  });

  it("filterUniversitySearchEntries matches abbreviations, aliases, and flipped layout like catalog search", () => {
    const entries = [
      {
        card: {
          id: "mit-usa-cambridge",
          name: "Massachusetts Institute of Technology",
          abbreviations: ["MIT", "МИТ"],
          search_aliases: ["mit", "mass tech"],
          location: { city: "Cambridge", country: "United States" },
        },
        meta: {
          search: {
            names: ["Massachusetts Institute of Technology"],
            cities: ["Cambridge"],
            countries: ["United States"],
          },
        },
      },
      {
        card: {
          id: "nu-kaz-astana",
          name: "Nazarbayev University",
          abbreviations: ["NU", "НУ"],
          search_aliases: ["nu", "назарбаев университет"],
          location: { city: "Astana", country: "Kazakhstan" },
        },
        meta: {
          search: {
            names: ["Nazarbayev University", "Назарбаев Университет"],
            cities: ["Astana", "Астана"],
            countries: ["Kazakhstan", "Казахстан"],
          },
        },
      },
    ];

    assert.deepEqual(
      filterUniversitySearchEntries(entries, "MIT").map((e) => e.card.id),
      ["mit-usa-cambridge"],
    );
    assert.deepEqual(
      filterUniversitySearchEntries(entries, "ьше").map((e) => e.card.id),
      ["mit-usa-cambridge"],
    );
    assert.deepEqual(
      filterUniversitySearchEntries(entries, "НУ").map((e) => e.card.id),
      ["nu-kaz-astana"],
    );
    assert.deepEqual(
      filterUniversitySearchEntries(entries, "астана").map((e) => e.card.id),
      ["nu-kaz-astana"],
    );
  });

  it("every search input across frontend/javascript is rendered through search-field.js", () => {
    const jsDir = path.join(rootDir, "frontend", "javascript");
    const offenders = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
          continue;
        }
        if (!entry.name.endsWith(".js")) continue;
        const rel = path.relative(rootDir, full).replace(/\\/g, "/");
        if (rel === "frontend/javascript/utils/search-field.js") continue;
        const content = fs.readFileSync(full, "utf8");
        if (/type\s*=\s*["']search["']/.test(content)) {
          offenders.push(rel);
        }
      }
    };
    walk(jsDir);
    assert.deepEqual(offenders, [], "Use search-field.js instead of duplicating raw <input type=\"search\"> markup");
  });
});
