const { test, expect } = require("./helpers/coverage-test.cjs");

test("Guide search suggests topics and opens full-text matches with the keyboard", async ({ page }) => {
  await page.goto("/guide.html");
  await expect(page.locator("#guide-start.is-active")).toBeVisible();
  const search = page.getByRole("combobox", { name: "Search the guide" });
  await search.fill("annual budegt");
  const budget = page.getByRole("option", { name: "Annual budget" });
  await expect(budget).toBeVisible();
  await search.press("ArrowDown");
  await expect(search).toHaveAttribute("aria-activedescendant", "guide-result-guide-unifit-budget");
  await search.press("Enter");
  await expect(page).toHaveURL(/#guide-unifit-budget$/);
  await expect(page.getByRole("heading", { name: "Annual budget" })).toBeFocused();

  await search.fill("first-year places");
  await search.press("Enter");
  const preferences = page.getByRole("option", { name: /Preference sliders.*first-year places/i });
  await expect(preferences).toBeVisible();
  await preferences.click();
  await expect(page).toHaveURL(/#guide-unifit-preferences$/);

  await search.fill("zzzxxyy");
  await expect(page.getByRole("status").filter({ hasText: "No matching topics" })).toBeVisible();
  await page.getByRole("button", { name: "Clear search" }).click();
  await expect(search).toBeEmpty();
  await page.getByRole("link", { name: "About Us", exact: true }).first().click();
  await expect(page.locator("#qInput")).toHaveAttribute("placeholder", "Search university...");
});

test.describe("Guide search on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  const cases = [
    { language: "rus", label: "Поиск по руководству", query: "айлтс", result: "Языковые экзамены", anchor: "guide-language-exams" },
    { language: "kaz", label: "Нұсқаулықтан іздеу", query: "жылдык бюджет", result: "Жылдық бюджет", anchor: "guide-unifit-budget" },
  ];

  for (const { language, label, query, result, anchor } of cases) {
    test(`finds localized topics in ${language}`, async ({ page }) => {
      await page.addInitScript((code) => localStorage.setItem("unisearch_ui_language_v1", code), language);
      await page.goto("/guide.html");
      await expect(page.locator("#guide-start.is-active")).toBeAttached();
      await page.getByRole("button", { name: label, exact: true }).tap();
      const search = page.getByRole("combobox", { name: label });
      await expect(search).toBeFocused();
      await search.fill(query);
      await page.getByRole("option", { name: result, exact: true }).tap();
      await expect(page).toHaveURL(new RegExp(`#${anchor}$`));
      await expect(page.getByRole("heading", { name: result, exact: true })).toBeVisible();
      await expect(search).toBeHidden();
    });
  }
});
