import "./setup.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveBottomNavTab } from "../../frontend/javascript/components/bottom-nav.js";

test("each route marks the tab that owns it", () => {
  const tab = (pathname, search = "") => resolveBottomNavTab({ pathname, search });
  assert.equal(tab("/"), "universities");
  assert.equal(tab("/", "?view=map&page=2"), "universities");
  assert.equal(tab("/", "?saved=1"), "saved");
  assert.equal(tab("/index.html", "?only_saved=1"), "saved");
  assert.equal(tab("/universities/mit-usa-cambridge"), "universities");
  assert.equal(tab("/compare", "?ids=a,b"), "universities");
  // A university opened from the saved list keeps the Saved tab.
  assert.equal(resolveBottomNavTab({ pathname: "/universities/mit-usa-cambridge", search: "" }, "saved"), "saved");
  assert.equal(resolveBottomNavTab({ pathname: "/profile", search: "" }, "saved"), "profile");
  assert.equal(tab("/profile"), "profile");
  assert.equal(tab("/profile.html"), "profile");
  assert.equal(tab("/guide"), null);
  assert.equal(tab("/about"), null);
});
