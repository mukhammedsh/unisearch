import "./setup.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { html, joinHtml, raw, setHtml } from "../../frontend/javascript/utils/html.js";

test("html escapes XSS payloads and special characters in text content", () => {
  const payload = `<script>alert("xss" & '1')</script>`;
  const rendered = String(html`<p>${payload}</p>`);
  assert.equal(
    rendered,
    "<p>&lt;script&gt;alert(&quot;xss&quot; &amp; &#039;1&#039;)&lt;/script&gt;</p>",
  );
});

test("html escapes attribute values safely without mutating year codes or URLs", () => {
  const attrBreakout = `" onclick="alert('xss')" data-x="1&2<3>`;
  const renderedAttr = String(html`<button data-id="${attrBreakout}">OK</button>`);
  assert.equal(
    renderedAttr,
    `<button data-id="&quot; onclick=&quot;alert(&#039;xss&#039;)&quot; data-x=&quot;1&amp;2&lt;3&gt;">OK</button>`,
  );

  // Attribute values keep ASCII hyphens for IDs/cycles/URLs while text applies numeric-range typography.
  const optionMarkup = String(html`<option value="${"2026-27"}">${"2026-27"}</option>`);
  assert.equal(optionMarkup, `<option value="2026-27">2026\u201327</option>`);

  const linkMarkup = String(html`<a href="${"https://example.edu/fees/2026-27?a=1&b=2"}">${"Course 6-3"}</a>`);
  assert.equal(
    linkMarkup,
    `<a href="https://example.edu/fees/2026-27?a=1&amp;b=2">Course 6\u20113</a>`,
  );
});

test("html tracks quoted > inside static attributes and HTML comments", () => {
  const withGtAttr = String(html`<div title="a > b" data-code="${"6-3"}">${"6-3"}</div>`);
  assert.equal(withGtAttr, `<div title="a > b" data-code="6-3">6\u20113</div>`);

  const withSingleQuoteAttr = String(html`<div title='a > b' data-code="${"6-3"}">${"6-3"}</div>`);
  assert.equal(withSingleQuoteAttr, `<div title='a > b' data-code="6-3">6\u20113</div>`);

  const withComment = String(html`<!-- <fake-tag> --><span>${"<b>safe</b>"}</span>`);
  assert.equal(withComment, `<!-- <fake-tag> --><span>&lt;b&gt;safe&lt;/b&gt;</span>`);
});

test("html handles null, undefined, false, true, empty string, and numeric values", () => {
  const omittedValues = [null, undefined, false, ""];
  for (const value of omittedValues) {
    assert.equal(String(html`<div>${value}</div>`), "<div></div>");
  }
  assert.equal(String(html`<div>${omittedValues}</div>`), "<div></div>");
  assert.equal(String(html`<span>${0}</span>`), "<span>0</span>");
  assert.equal(String(html`<span>${42}</span>`), "<span>42</span>");
  assert.equal(String(html`<span>${true}</span>`), "<span>true</span>");
  assert.equal(String(html``), "");
});

test("html supports nested html templates and raw trusted markup without double-escaping", () => {
  const inner = html`<strong>${"A & B"}</strong>`;
  const outer = html`<div class="box">${inner}${raw('<svg aria-hidden="true"></svg>')}</div>`;
  assert.equal(outer.toString(), `<div class="box"><strong>A &amp; B</strong><svg aria-hidden="true"></svg></div>`);
  assert.equal(outer.valueOf(), outer.toString());
  assert.equal(`${outer}`, outer.toString());

  // Boolean attributes can be interpolated safely via raw().
  const disabled = true;
  assert.equal(
    String(html`<button type="button" ${disabled ? raw("disabled") : ""}>${"Save"}</button>`),
    `<button type="button" disabled>Save</button>`,
  );
});

test("html recursively flattens arrays while escaping untrusted entries", () => {
  const items = [
    html`<li>${"First"}</li>`,
    null,
    false,
    undefined,
    [html`<li>${"Nested"}</li>`, "<img src=x onerror=alert(1)>"],
  ];
  assert.equal(
    String(html`<ul>${items}</ul>`),
    "<ul><li>First</li><li>Nested</li>&lt;img src=x onerror=alert(1)&gt;</ul>",
  );
});

test("raw handles empty/falsy values and passes through existing SafeHtml", () => {
  assert.equal(String(raw(null)), "");
  assert.equal(String(raw(undefined)), "");
  assert.equal(String(raw(false)), "");
  assert.equal(String(raw("")), "");
  const frag = html`<em>ok</em>`;
  assert.equal(raw(frag), frag);
});

test("plain objects cannot spoof SafeHtml brand", () => {
  const fake = { toString: () => "<script>alert(1)</script>" };
  assert.equal(String(html`<div>${fake}</div>`), "<div>&lt;script&gt;alert(1)&lt;/script&gt;</div>");
});

test("joinHtml joins arrays/iterables, skips null/undefined/false, and escapes untrusted parts", () => {
  assert.equal(String(joinHtml(null)), "");
  assert.equal(String(joinHtml([null, false, undefined], " · ")), "");
  assert.equal(
    String(joinHtml(["MIT <1>", null, false, html`<b>NU</b>`, 0], " & ")),
    "MIT &lt;1&gt; &amp; <b>NU</b> &amp; 0",
  );
  assert.equal(
    String(joinHtml(new Set(["A", "B"]), raw("<wbr>"))),
    "A<wbr>B",
  );
});

test("setHtml writes serialized markup to element.innerHTML and escapes plain untrusted strings", () => {
  const el = { innerHTML: "" };
  const written = setHtml(el, html`<p>${"<xss>"}</p>`);
  assert.equal(written, "<p>&lt;xss&gt;</p>");
  assert.equal(el.innerHTML, "<p>&lt;xss&gt;</p>");

  const untrusted = setHtml(el, "<img onerror=alert(1)>");
  assert.equal(untrusted, "&lt;img onerror=alert(1)&gt;");
  assert.equal(el.innerHTML, "&lt;img onerror=alert(1)&gt;");

  const trusted = setHtml(el, raw("<span>trusted</span>"));
  assert.equal(trusted, "<span>trusted</span>");
  assert.equal(el.innerHTML, "<span>trusted</span>");

  assert.equal(setHtml(null, html`<p>ignored</p>`), "<p>ignored</p>");
});
