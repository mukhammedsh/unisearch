import { t } from "../i18n.js";
import { escapeHtml, escapeHtmlAttr } from "../utils.js";
import { buildSearchTokenSets, normalizeSearchText } from "../utils/search-match.js";

const kazakhLetters = { ә: "а", ғ: "г", қ: "к", ң: "н", ө: "о", ұ: "у", ү: "у", һ: "х", і: "и" };

function foldKazakh(text) {
  return text.replace(/[әғқңөұүһі]/gu, (letter) => kazakhLetters[letter]);
}

function isOneEditAway(word, token) {
  if (word.length < token.length) return isOneEditAway(token, word);
  if (word.length - token.length > 1) return false;
  const mismatch = [...token].findIndex((letter, index) => letter !== word[index]);
  if (mismatch < 0) return true;
  if (word.length > token.length) return word.slice(mismatch + 1) === token.slice(mismatch);
  if (word.slice(mismatch + 1) === token.slice(mismatch + 1)) return true;
  return word[mismatch] === token[mismatch + 1] && word[mismatch + 1] === token[mismatch]
    && word.slice(mismatch + 2) === token.slice(mismatch + 2);
}

function tokenScore(words, token) {
  if (words.includes(token)) return 4;
  if (token.length >= 2 && words.some((word) => word.startsWith(token))) return 3;
  if (token.length >= 3 && words.some((word) => foldKazakh(word).startsWith(foldKazakh(token)))) return 2;
  if (token.length >= 4 && words.some((word) => isOneEditAway(word, token))) return 1;
  return 0;
}

function wordsIn(text) {
  return normalizeSearchText(text.normalize("NFC")).split(" ").filter(Boolean);
}

function readTopics(page) {
  const topics = [];
  for (const section of page.querySelectorAll(".guide-section[id]")) {
    let topic;
    for (const block of section.querySelectorAll("h2, h3[id], p, li, tr")) {
      if (block.matches("h2, h3[id]")) {
        const id = block.id || section.id;
        const title = block.textContent.trim();
        const aliases = t(`guide.search.aliases.${id.slice("guide-".length)}`, "");
        topic = { id, title, headings: wordsIn(`${title} ${aliases}`), excerpts: [] };
        topics.push(topic);
      } else if (topic && !block.querySelector("h3, p, li, tr")) {
        const text = block.textContent.replace(/\s+/gu, " ").trim();
        if (text) topic.excerpts.push({ text, words: wordsIn(text) });
      }
    }
  }
  return topics;
}

function rankTopics(page, query) {
  const tokenSets = buildSearchTokenSets(query.normalize("NFC"));
  if (!tokenSets.length) return [];
  return readTopics(page).map((topic) => {
    const body = topic.excerpts.flatMap(({ words }) => words);
    const score = Math.max(...tokenSets.map((tokens, index) => {
      const scores = tokens.map((token) => Math.max(
        tokenScore(topic.headings, token) * 5,
        tokenScore(body, token) * 2,
      ));
      return scores.every(Boolean) ? scores.reduce((sum, score) => sum + score, 0) - index : 0;
    }));
    return { ...topic, score };
  }).filter(({ score }) => score > 0).sort((a, b) => b.score - a.score);
}

function excerptFor(excerpts, query) {
  const tokenSets = buildSearchTokenSets(query.normalize("NFC"));
  const relevance = ({ words }) => Math.max(...tokenSets.map((tokens) =>
    tokens.reduce((score, token) => score + tokenScore(words, token), 0)));
  const best = excerpts.reduce((best, excerpt) => !best || relevance(excerpt) > relevance(best) ? excerpt : best, null);
  if (!best) return "";
  const words = [...best.text.matchAll(/[\p{L}\p{N}]+/gu)];
  const match = words.find(({ 0: word }) => tokenSets.some((tokens) => tokens.some((token) =>
    tokenScore(wordsIn(word), token) >= 2)));
  const start = Math.max(0, (match?.index ?? 0) - 32);
  const excerpt = best.text.slice(start, start + 130);
  return `${start ? "…" : ""}${excerpt}${start + excerpt.length < best.text.length ? "…" : ""}`;
}

export function guideSearchResultsHtml(page, query, showAll) {
  const results = rankTopics(page, query);
  if (!results.length) {
    return { hasOptions: false, html: `<div class="navbar-search-empty" role="status"><span class="navbar-search-empty__text">${escapeHtml(t("guide.search.no_results"))}</span></div>` };
  }

  const html = (showAll ? results : results.slice(0, 5)).map(({ id, title, excerpts }) => {
    const excerpt = showAll ? excerptFor(excerpts, query) : "";
    return `<a href="#${escapeHtmlAttr(id)}" id="guide-result-${escapeHtmlAttr(id)}" class="navbar-search-suggestion" role="option" tabindex="-1" aria-selected="false" data-guide-search-result>
      <span class="navbar-search-suggestion__body">
        <span class="navbar-search-suggestion__name">${escapeHtml(title)}</span>
        ${excerpt ? `<span class="navbar-search-suggestion__location">${escapeHtml(excerpt)}</span>` : ""}
      </span>
    </a>`;
  }).join("");
  return { hasOptions: true, html };
}
