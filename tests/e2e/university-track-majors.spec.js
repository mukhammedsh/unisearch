const { test, expect } = require("./helpers/coverage-test.cjs");
const { personas, seedProfile } = require("./helpers/personas");
const { setNativeSelect, openDisclosureParents, openAdmissionSelectionEditor, revealRestrictedProgram } = require("./helpers/selectors");

const MIT = "mit-usa-cambridge";
const STANFORD = "stanford-university-usa-ca";
const IMPERIAL = "imperial-college-london-uk";

async function openCatalog(page, university = MIT, { width = 1280, language = "eng", theme = "light", url } = {}) {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript(({ language, theme }) => {
    localStorage.setItem("unisearch_ui_language_v1", language);
    localStorage.setItem("unisearch_theme", theme);
    localStorage.setItem("unisearch_universities_tour_seen_v1", "1");
  }, { language, theme });
  await page.goto(url || `/university.html?id=${university}`);
  await expect(page.locator("body")).toHaveAttribute("data-page", "university");
  await expect(page.locator("#detailName")).not.toBeEmpty();
  if (!url) await expect(page.locator("#tab-general")).toHaveClass(/active/);
  if (url && new URL(url, "http://localhost").searchParams.has("admission_application_route")) await openAdmission(page);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

async function openAdmission(page) {
  // A route the server filled in is shown but left out of the link.
  const route = new URL(page.url()).searchParams.get("admission_application_route");
  if (route) await expect(page.locator("#admissionsRoute")).toHaveValue(route);
  await expect(page.locator("#admissionsContext")).toHaveAttribute("data-state", "ready");
  await openTab(page, "admission");
}

async function openAdvanced(page) {
  await openAdmissionSelectionEditor(page);
  const advanced = page.locator("#admissionsAdvanced");
  if (await advanced.count() && !(await advanced.evaluate((node) => node.open))) await advanced.locator(":scope > summary").click();
}

async function openAssessment(page) {
  // How each condition was checked sits inside the tab's closed "Sources" disclosure, below the key-facts answer.
  const sources = page.locator("#detailRequirements details[data-all-records]");
  if (await sources.count() && !(await sources.evaluate((node) => node.open))) await sources.locator(":scope > summary").click();
  const details = page.locator("#detailRequirements details.admissions-catalog__assessment-detail");
  if (await details.count() && !(await details.evaluate((node) => node.open))) await details.locator(":scope > summary").click();
  return page.locator("#detailRequirements");
}

async function openTab(page, name) {
  await page.locator(`.d-tab-btn[data-tab="tab-${name}"]`).click();
  await expect(page.locator(`#tab-${name}`)).toHaveClass(/active/);
}

async function searchOptions(page, query, level = "") {
  await openTab(page, "programs");
  await setNativeSelect(page, "admissionsStudyLevel", level);
  await page.locator("#admissionsSearch").fill(query);
  const response = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname.endsWith("/study-options") && response.request().method() === "GET"
      && url.searchParams.get("search") === query && url.searchParams.get("study_level") === level;
  });
  await page.locator("#admissionsSearch").press("Enter");
  expect((await response).ok()).toBe(true);
  await expect(page.locator("#admissionsProgramList")).not.toHaveAttribute("aria-busy", "true");
}

async function chooseOption(page, id, query, level) {
  await searchOptions(page, query, level);
  const option = page.locator(`#admissionsProgramList [data-study-option="${id}"]`);
  await revealRestrictedProgram(option);
  await expect(option).toBeVisible();
  const title = await option.locator(".admissions-programs__option-title").innerText();
  await option.click();
  const response = page.waitForResponse((response) => response.url().endsWith("/admissions-context") && response.request().method() === "POST");
  await option.locator("xpath=..").locator("[data-select-study-option]").click();
  expect((await response).ok()).toBe(true);
  await expect(page.locator("#tab-admission")).toHaveClass(/active/);
  await openTab(page, "programs");
  await expect(page.locator("#admissionsStudyDetails")).toBeVisible();
  await expect(page.locator("#admissionsStudyDetails > .admissions-context__heading > h3")).toHaveText(title);
  await expect(page.locator("#admissionsViewRequirements")).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get("admission_option")).toBe(id);
}

async function applyContext(page, route, cycle = "", fee = "unknown") {
  await openAdmission(page);
  await setNativeSelect(page, "admissionsRoute", route);
  await expect(page.locator("#admissionsContext")).toHaveAttribute("data-state", "ready");
  await openAdmissionSelectionEditor(page);
  if (await page.locator("#admissionsAdvanced").isVisible()) {
    await openAdvanced(page);
    if (await page.locator("select#admissionsFee").count()) await setNativeSelect(page, "admissionsFee", fee);
    const cycleField = page.locator("#admissionsCycle");
    if (await cycleField.getAttribute("type") === "text") {
      await expect(cycleField).toBeVisible();
      await cycleField.fill(cycle);
    } else cycle = null;
    await page.locator("#admissionsContextApply").click();
    await expect(page.locator("#admissionsContext")).toHaveAttribute("data-state", "ready");
  } else {
    // A path with one intake and no fee classes asks for neither, so the requested year is not part of its reading.
    cycle = null;
  }
  await openAdmission(page);
  await expect(page.locator("#admissionsRoute")).toHaveValue(route);
  if (cycle !== null) await expect(page.locator("#admissionsCycle")).toHaveValue(cycle);
  expect(["", route]).toContain(new URL(page.url()).searchParams.get("admission_application_route"));
}

async function openFact(page, tab, id) {
  if (tab === "admission") await openAdmission(page);
  else await openTab(page, tab);
  const detailsFact = page.locator(`#tab-${tab} details.admissions-catalog__fact[data-admissions-fact="${id}"]`);
  const fact = (await detailsFact.count() ? detailsFact : page.locator(`#tab-${tab} [data-admissions-fact="${id}"]`)).first();
  await openDisclosureParents(fact);
  const group = fact.locator("xpath=ancestor::details[@data-admissions-group][1]");
  if (await group.count() && !(await group.evaluate((node) => node.open))) await group.locator(":scope > summary").click();
  await expect(fact).toBeVisible();
  const isDetails = await fact.evaluate((node) => node.tagName === "DETAILS");
  if (isDetails && !(await fact.evaluate((node) => node.open))) await fact.locator(":scope > summary").click();
  const evidence = fact.locator("details.admissions-catalog__evidence").first();
  if (await evidence.count() && !(await evidence.evaluate((node) => node.open))) await evidence.locator(":scope > summary").click();
  const unknowns = fact.locator("details.admissions-catalog__unknowns").first();
  if (await unknowns.count() && !(await unknowns.evaluate((node) => node.open))) await unknowns.locator(":scope > summary").click();
  return fact;
}

async function noFitPercentage(page) {
  await openAdmission(page);
  const assessment = await openAssessment(page);
  await expect(assessment).toBeVisible();
  await expect(assessment.locator("[data-key-fact='requirements'] .admissions-key-facts__value")).not.toContainText(/\d+(?:[.,]\d+)?\s*%/);
  await expect(assessment).toContainText(/not.*probability|не вероятность (?:поступления|зачисления)/i);
}

async function fitsViewport(page, width) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
}

for (const [id, width, query, description] of [
  ["mit-bs-6-5", 1280, "Electrical Engineering with Computing", /programming|программирование/i],
  ["mit-bs-21e", 390, "Humanities and Engineering", /humanities|гуманитарную область/i],
]) {
  test(`MIT ${id} retains sourced study content and Russian interface with shared admission`, async ({ page }) => {
    await openCatalog(page, MIT, { width, language: "rus" });
    await openAdmission(page);
    await expect(page.locator("#admissionsContext h2")).toHaveText("Как поступить");
    await chooseOption(page, id, query, "undergraduate");
    await openAdmission(page);
    await expect(page.locator('#admissionsRoute option[value="mit-first-year"]')).toHaveCount(1);
    await expect(page.locator('#admissionsRoute option[value="mit-transfer"]')).toHaveCount(1);
    await applyContext(page, "mit-first-year", "Fall 2027");
    const fact = await openFact(page, "programs", `${id}-description`);
    await expect(fact).toContainText(description);
    await expect(fact.locator('a[href*="catalog.mit.edu/degree-charts/"]')).toBeVisible();
    await expect(page.locator("#admissionsStudyDetails")).toContainText("Источник и дата");
    await fitsViewport(page, width);
  });
}

for (const [id, width, language, query] of [
  ["mit-course-6-7p-meng", 1280, "eng", "Computer Science and Molecular Biology"],
  ["mit-course-6-14p-meng", 390, "rus", "Computer Science, Economics, and Data Science"],
]) {
  test(`MIT ${id} opens the internal EECS MEng route`, async ({ page }) => {
    await openCatalog(page, MIT, { width, language });
    await chooseOption(page, id, query, "masters");
    await openAdmission(page);
    await expect(page.locator("#admissionsRoute option[value='mit-first-year']")).toHaveCount(0);
    await applyContext(page, "mit_eecs_meng_admissions");
    const description = await openFact(page, "programs", `${id}-description`);
    await expect(description).toContainText(/related MIT Course|бакалаврскую степень MIT по Course/i);
    await expect(description.locator('a[href*="catalog.mit.edu/degree-charts/"]')).toBeVisible();
    const preparation = await openFact(page, "admission", "eecs-meng-preparation");
    await expect(preparation).toContainText("apply before graduation");
    await expect(page.locator("#detailRequirements [data-admissions-fact='ug-sat-act-presence']")).toHaveCount(0);
    await noFitPercentage(page);
    await fitsViewport(page, width);
  });
}

for (const [width, language, theme] of [[1280, "eng", "light"], [390, "rus", "dark"]]) {
  test(`MIT Course 6-9P retains distinct internal GPA minimums at ${width}px in ${language} ${theme}`, async ({ page }) => {
    await openCatalog(page, MIT, { width, language, theme });
    await chooseOption(page, "mit-course-6-9p-meng", "Computation and Cognition", "masters");
    await applyContext(page, "mit_bcs_meng_admissions");
    const fact = await openFact(page, "admission", "bcs-meng-entry-conditions");
    await expect(fact).toContainText(language === "rus" ? "4,25" : "4.25");
    await expect(fact).toContainText(/Overall|общий/i);
    await expect(fact).toContainText("102");
    await expect(page.locator("#admissionsRoute option[value='mit_eecs_meng_admissions']")).toHaveCount(0);
    await noFitPercentage(page);
    await expect(page.locator("#detailRequirements [data-requirements-match]")).toContainText(/Evidence missing|Сведений нет|Не хватает необходимых|Добавьте свои результаты|Add your results/i);
    await fitsViewport(page, width);
  });
}

test("MIT Sloan MSMS keeps partner-school eligibility and its own deadline", async ({ page }) => {
  await openCatalog(page, MIT, { width: 390, language: "rus" });
  await chooseOption(page, "mit-sloan-msms", "Management Studies", "masters");
  await applyContext(page, "mit_sloan_msms_admissions", "Fall 2027 entry");
  const eligibility = await openFact(page, "admission", "mit_sloan_msms_admissions-extra-requirements");
  await expect(eligibility).toContainText(/partner or affiliate|списка партнёров MIT Sloan/i);
  await expect(eligibility).toContainText(/Only current students or graduates|действующие студенты или выпускники/i);
  await expect(page.locator("#admissionsRoute option[value='mit_sloan_mban_admissions']")).toHaveCount(0);
  const dates = await openFact(page, "deadlines", "mit_sloan_msms_admissions-deadlines");
  await expect(dates).toContainText(/2027[-\u2011]02[-\u2011]18/);
  await expect(dates).toContainText("America/New_York");
  const price = await openFact(page, "finance", "mit-sloan-msms-price-1");
  await expect(price).toContainText(/Unknown|Неизвестно/);
  await expect(page.locator("#detailFinance")).toContainText("не установлена");
  await expect(page.locator("#detailFinance")).not.toContainText(/\$0\b/);
  await fitsViewport(page, 390);
});

test("MITILI Linguistics SM keeps its shared PhD procedure and separate scholarship scope", async ({ page }) => {
  await openCatalog(page, MIT, { width: 390, language: "rus" });
  await chooseOption(page, "mit-linguistics-sm-mit-grad-linguistics", "Linguistics", "masters");
  await applyContext(page, "mit_mitili_sm_admissions");
  const procedure = await openFact(page, "admission", "mit_mitili_sm_admissions-extra-requirements");
  await expect(procedure).toContainText(/Linguistics PhD application procedure|процедуру приёма на программу PhD по лингвистике/i);
  await expect(procedure).toContainText("Statement of Objectives");
  const funding = await openFact(page, "finance", "mit_mitili_sm_admissions-funding-0-0");
  await expect(funding).toContainText(/health insurance|медицинскую страховку/i);
  await expect(funding).toContainText(/MITILI Full Scholarship|Полная стипендия MITILI/i);
  await expect(page.locator("#detailFinance")).toContainText("Не гарантируется");
  await expect(page.locator("#admissionsRoute option[value='mit_linguistics_doctoral_admissions']")).toHaveCount(0);
  await fitsViewport(page, 390);
});

test("MIT Mathematics of Data SM keeps its internal route and unassessed GPA", async ({ page }) => {
  await openCatalog(page, MIT, { width: 390, language: "rus" });
  await chooseOption(page, "mit-mathematics-of-data-sm-mit-grad-mathematics", "Mathematics of Data", "masters");
  await applyContext(page, "mit_mathematics_of_data_sm_admissions");
  const eligibility = await openFact(page, "admission", "mathematics-of-data-eligibility");
  await expect(eligibility).toContainText("4,8");
  await expect(eligibility).toContainText("MIT 5.0");
  const procedure = await openFact(page, "admission", "mit_mathematics_of_data_sm_admissions-description");
  await expect(procedure).toContainText(/current MIT Mathematics undergraduates|действующих студентов MIT по математике/i);
  await noFitPercentage(page);
  const deadline = await openFact(page, "deadlines", "mit_mathematics_of_data_sm_admissions-deadlines");
  await expect(deadline).toContainText(/2026[-\u2011]12[-\u2011]01/);
  await fitsViewport(page, 390);
});

test("MIT Business Analytics profile interest keeps source title readable without selecting a route", async ({ page }) => {
  await seedProfile(page, { major: "Business Analytics (Course 15-2)", studyLevel: "Bachelor" });
  await openCatalog(page, MIT, { language: "rus", theme: "dark" });
  await searchOptions(page, "Business Analytics", "undergraduate");
  const option = page.locator('[data-study-option="mit-bs-15-2"]');
  await expect(option).toContainText(/Business Analytics \(Course 15[-\u2011]2\)/);
  await expect(option).toContainText("Бакалавриат");
  // A profile interest never chooses a program; the Admission tab keeps reading the default first-year path.
  expect(new URL(page.url()).searchParams.get("admission_option") || "").toBe("");
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(option).toBeVisible();
  await fitsViewport(page, 390);
});

for (const width of [1280, 390]) {
  for (const theme of ["light", "dark"]) {
    test(`MIT Business Analytics curriculum and admission journey at ${width}px in ${theme}`, async ({ page }) => {
      await openCatalog(page, MIT, { width, language: "rus", theme });
      await chooseOption(page, "mit-bs-15-2", "Business Analytics", "undergraduate");
      await applyContext(page, "mit-first-year", "Fall 2027");
      const curriculum = await openFact(page, "programs", "mit-bs-15-2-description");
      await expect(curriculum).toContainText(/data modeling|моделирование данных/i);
      await expect(curriculum).toContainText(/degree requirements, not admission prerequisites|требования для получения степени, а не условия поступления/i);
      await expect(curriculum.locator('a[href*="business-analytics-course-15-2"]')).toBeVisible();
      const exam = await openFact(page, "admission", "ug-sat-act-presence");
      await expect(exam).toContainText("SAT");
      await expect(exam).toContainText("ACT");
      await expect(exam.locator('a[href^="https://mitadmissions.org/"]').first()).toBeVisible();
      await expect(page.locator("#detailRequirements [data-admissions-fact='mit-transfer-description']")).toHaveCount(0);
      await noFitPercentage(page);
      await page.locator("#admissionsSaveChoice").click();
      await expect(page.locator("#admissionsSaveStatus")).toContainText("запомнен");
      const saved = await page.evaluate((uid) => JSON.parse(localStorage.getItem("unisearch_profile")).selectedAdmissionChoices[uid], MIT);
      expect(saved.studyOptionId).toBe("mit-bs-15-2");
      expect(saved.applicationRouteId).toBe("mit-first-year");
      // First-year asks for no entry year, so none is saved with the path.
      expect(saved.intendedEntryCycle).toBe("");
      await page.reload();
      await openAdmission(page);
      await expect(page.locator("#admissionsRoute")).toHaveValue("mit-first-year");
      await expect(page.locator("#admissionsCycle")).toHaveValue("");
      await fitsViewport(page, width);
    });
  }
}

test("reviewed MIT program levels use Russian labels while source names remain disclosed", async ({ page }) => {
  await openCatalog(page, MIT, { language: "rus" });
  await searchOptions(page, "Computer Science and Engineering", "undergraduate");
  const program = page.locator('[data-study-option="mit-course-6-3-bachelor"]');
  await expect(program).toContainText("Бакалавриат");
  await expect(program).toContainText("Computer Science and Engineering");
  await expect(page.locator("#tab-programs")).toContainText("Программа или предмет");
});

test("MIT program requires an explicit admission route and keeps funding separate", async ({ page }) => {
  await openCatalog(page);
  await openAdmission(page);
  // Without a program the shared application explains itself once, above its paths.
  await expect(page.locator("#admissionsContext")).toContainText("These undergraduate programmes share an application route. Choose the programme options you want to apply for; requirements can vary by programme.");
  // The first-year path is read by default; the shared paths stay one "change" away.
  await expect(page.locator('[data-shared-route="mit-first-year"]')).toHaveCount(1);
  await chooseOption(page, "mit-course-6-3-bachelor", "Computer Science and Engineering", "undergraduate");
  await openAdmission(page);
  await expect(page.locator("#admissionsContext")).toContainText("Choose a published path to open its requirements and process. No profile is needed.");
  await expect(page.locator("#admissionsRoute option[value='mit-first-year']")).toHaveCount(1);
  await expect(page.locator("#admissionsRoute option[value='mit-transfer']")).toHaveCount(1);
  await expect(page.locator("#admissionsRoute option")).toHaveCount(3);
  await applyContext(page, "mit-first-year", "Fall 2027");
  await noFitPercentage(page);
  const tests = await openFact(page, "deadlines", "first-year-test-windows");
  await expect(tests).toContainText("December 31");
  await expect(tests).not.toContainText("Application fee");
  await openTab(page, "finance");
  await expect(page.locator('#detailFinance [data-tab-answers="finance"] [data-key-fact="funding"]')).toBeVisible();
  await chooseOption(page, "mit-physics-phd-course-8", "Physics", "doctoral");
  await applyContext(page, "mit_physics_phd_admissions");
  await expect(page.locator("#detailRequirements [data-admissions-fact='ug-sat-act-presence']")).toHaveCount(0);
  await expect(page.locator("#admissionsRoute option[value='mit-first-year']")).toHaveCount(0);
});

test("MIT transfer deadlines preserve Spring-cycle applicant restrictions after reload", async ({ page }) => {
  await openCatalog(page);
  await chooseOption(page, "mit-course-6-3-bachelor", "Computer Science and Engineering", "undergraduate");
  await applyContext(page, "mit-transfer", "Spring 2027 entry");
  await page.reload();
  await openAdmission(page);
  await expect(page.locator("#admissionsCycle")).toHaveValue("Spring 2027 entry");
  const deadlines = await openFact(page, "deadlines", "transfer-2027-windows");
  await expect(deadlines).toContainText(/2026[-\u2011]10[-\u2011]15/);
  await expect(deadlines).toContainText("US citizen");
  await expect(deadlines).toContainText("US permanent resident");
  const route = await openFact(page, "admission", "mit-transfer-extra-requirements");
  await expect(route).toContainText("Spring transfer entry is only open to U.S. citizens and U.S. permanent residents");
});

test("MIT Course 6-3 first-year publishes no invented minimum or fit percentage and separates history", async ({ page }) => {
  await seedProfile(page, {
    studyLevel: "Bachelor", intendedEntryCycle: "Fall 2027",
    exams: [{ exam: "SAT", score: 1500 }],
  });
  await openCatalog(page, MIT, { width: 390, language: "rus", theme: "dark" });
  await chooseOption(page, "mit-course-6-3-bachelor", "Computer Science and Engineering", "undergraduate");
  await applyContext(page, "mit-first-year", "Fall 2027");
  await noFitPercentage(page);
  const exam = await openFact(page, "admission", "ug-sat-act-presence");
  await expect(exam).toContainText(/Cutoff|порог/i);
  await expect(exam).not.toContainText("1500");
  await expect(page.locator("#detailRequirements .admissions-catalog__check").filter({ hasText: "Допустимые варианты обязательного теста" })).toContainText("Выполнено");
  await openTab(page, "general");
  await expect(page.locator("#admissionsUniversityInfo")).toHaveCount(0);
  await expect(page.locator("#detailRequirements [data-admissions-fact='mit-first-year-profile-0']")).toHaveCount(0);
  await fitsViewport(page, 390);
});

test("MIT graduate override is request-local and ignores the delayed prior program response", async ({ page }) => {
  await seedProfile(page, { studyLevel: "Bachelor", intendedEntryCycle: "Fall 2027", gpa: 3.82, gpaScale: 4 });
  let releaseDelayed;
  let signalFetched;
  const gate = new Promise((resolve) => { releaseDelayed = resolve; });
  const fetched = new Promise((resolve) => { signalFetched = resolve; });
  const requests = [];
  await page.route("**/admissions-context", async (route) => {
    const body = route.request().postDataJSON();
    requests.push(body);
    if (body.context.study_option_id === "mit-course-6-3-bachelor" && body.context.application_route_id === "mit-first-year") {
      const response = await route.fetch();
      signalFetched();
      await gate;
      await route.fulfill({ response });
      return;
    }
    await route.continue();
  });
  await openCatalog(page);
  await chooseOption(page, "mit-course-6-3-bachelor", "Computer Science and Engineering", "undergraduate");
  await openAdmission(page);
  const routeBtn = page.locator('[data-read-route="mit-first-year"]');
  if (await routeBtn.isVisible()) {
    await routeBtn.click();
  } else {
    await openAdmissionSelectionEditor(page);
    await setNativeSelect(page, "admissionsRoute", "mit-first-year");
  }
  await fetched;
  try {
    await chooseOption(page, "mit-physics-phd-course-8", "Physics", "doctoral");
    await applyContext(page, "mit_physics_phd_admissions");
    // The program's only way in is filled in by the server, so its reads name the program rather than the route.
    const matching = requests.filter((request) => request.context.study_option_id === "mit-physics-phd-course-8");
    const current = matching[matching.length - 1];
    expect(current.context.study_level).toBe("doctoral");
    expect(current.context).not.toHaveProperty("applicant_route");
    expect(current.context.intended_entry_cycle).toBe("");
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("unisearch_profile")));
    expect(saved.studyLevel).toBe("Bachelor");
    expect(saved.applicantRoute).toBeUndefined();
    expect(saved.intendedEntryCycle).toBeUndefined();
    releaseDelayed();
    await expect(page.locator("#admissionsRoute")).toHaveValue("mit_physics_phd_admissions");
    await expect(page.locator("#detailRequirements [data-admissions-fact='ug-sat-act-presence']")).toHaveCount(0);
    await page.goBack();
    await openAdmission(page);
    await expect(page.locator("#admissionsRoute")).toHaveValue("mit_physics_phd_admissions");
    // Back from the physics program (its only route is read in place) returns to the first-year reading.
    await page.goBack();
    await openAdmission(page);
    await expect(page.locator("#admissionsRoute")).toHaveValue("mit-first-year");
    expect(new URL(page.url()).searchParams.get("admission_option")).toBe("mit-course-6-3-bachelor");
  } finally {
    releaseDelayed();
  }
});

test("Stanford Computer Science opens its institutional first-year context without JD facts", async ({ page }) => {
  await seedProfile(page, { studyLevel: "Bachelor", intendedEntryCycle: "Fall 2027", gpa: 3.78, exams: [{ exam: "SAT", score: 1510 }] });
  await openCatalog(page, STANFORD);
  await chooseOption(page, "stanford-option-cs-bs", "Computer Science", "undergraduate");
  await applyContext(page, "undergraduate-shared-evidence:stanford-first-year", "Fall 2027");
  const exam = await openFact(page, "admission", "undergraduate-shared-evidence:stanford-firstyear-standardized-tests");
  await expect(exam).toContainText(/SAT|ACT/);
  await expect(page.locator("#detailRequirements [data-admissions-fact='undergraduate-shared-evidence:stanford-transfer-standardized-tests']")).toHaveCount(0);
  await noFitPercentage(page);
  await openTab(page, "finance");
  await expect(page.locator("#detailFinance")).not.toContainText(/Stanford Law School|Juris Doctor|JD Admission/);
  await expect(page.locator('#detailFinance [data-tab-answers="finance"] [data-key-fact="funding"]')).toBeVisible();
});

for (const [id, award] of [["imperial-option-computing-beng", "BEng"], ["imperial-option-computing-meng", "MEng"]]) {
  test(`Imperial Computing ${award} keeps its 2027 undergraduate course rules and source fee scope`, async ({ page }) => {
    await seedProfile(page, { studyLevel: "Bachelor", intendedEntryCycle: "2027 entry", gpa: 3.8, gpaScale: 4 });
    await openCatalog(page, IMPERIAL);
    await chooseOption(page, id, "Computing", "undergraduate");
    await applyContext(page, `procedure-computing-${award.toLowerCase()}`, "2027 entry");
    const rule = await openFact(page, "admission", `imperial-computing-${award.toLowerCase()}-admission`);
    await expect(rule).toContainText("TMUA");
    await expect(rule).toContainText(/A\*A\*A|A\*AAA/);
    await expect(rule).toContainText("41 points");
    const deadline = await openFact(page, "deadlines", "imperial-ucas-2027-window");
    await expect(deadline).toContainText(/2027[-\u2011]01[-\u2011]13/);
    await expect(deadline).toContainText("18:00");
    await expect(deadline).toContainText("Europe/London");
    const profile = await openFact(page, "finance", `imperial-computing-${award.toLowerCase()}-course-profile`);
    await expect(profile).toContainText(award);
    await expect(profile).toContainText("Home fee");
    await expect(profile).toContainText("Overseas fee");
    await expect(profile).toContainText("£10,050 per year");
    await expect(page.locator('#detailFinance [data-tab-answers="finance"] [data-key-fact="cost"]')).toBeVisible();
    await expect(page.locator("#detailFinance")).not.toContainText(/\$0\b/);
    await noFitPercentage(page);
  });
}

test("Stanford CS transfer keeps its Common Application route separate from first-year and JD", async ({ page }) => {
  await seedProfile(page, { studyLevel: "Bachelor", intendedEntryCycle: "Fall 2027", major: "Computer Science" });
  await openCatalog(page, STANFORD);
  await chooseOption(page, "stanford-option-cs-bs", "Computer Science", "undergraduate");
  await applyContext(page, "undergraduate-shared-evidence:stanford-transfer", "Fall 2027");
  const route = await openFact(page, "admission", "undergraduate-shared-evidence:stanford-transfer-eligibility-route");
  await expect(route).toContainText("transfer route");
  const testRule = await openFact(page, "admission", "undergraduate-shared-evidence:stanford-transfer-standardized-tests");
  await expect(testRule).toContainText("ACT or SAT");
  const dates = await openFact(page, "deadlines", "undergraduate-shared-evidence:stanford-transfer-deadline");
  await expect(dates).toContainText("Common Application");
  await expect(dates).toContainText("autumn/fall");
  await expect(page.locator("#detailRequirements [data-admissions-fact='undergraduate-shared-evidence:stanford-firstyear-standardized-tests']")).toHaveCount(0);
  await expect(page.locator("#detailRequirements")).not.toContainText(/Juris Doctor|JD Admission|Stanford Law School/);
});

test("MIT catalog Architecture shares institutional first-year and transfer routes", async ({ page }) => {
  await openCatalog(page);
  await chooseOption(page, "mit-bs-4", "Architecture", "undergraduate");
  await expect(page.locator("#tab-programs")).toHaveClass(/active/);
  await expect(page.locator("#admissionsStudySources a[href^='https://']")).not.toHaveCount(0);
  await openAdmission(page);
  await expect(page.locator("#admissionsRoute option[value='mit-first-year']")).toHaveCount(1);
  await expect(page.locator("#admissionsRoute option[value='mit-transfer']")).toHaveCount(1);
  await applyContext(page, "mit-transfer", "Fall 2027");
  const description = await openFact(page, "admission", "mit-transfer-description");
  await expect(description).toContainText("apply to MIT as a whole");
});

test("MIT Architecture retains official course number with localized study level", async ({ page }) => {
  await openCatalog(page, MIT, { language: "rus" });
  await searchOptions(page, "Architecture", "undergraduate");
  const architecture = page.locator('[data-study-option="mit-bs-4"]');
  await expect(architecture).toContainText("Architecture (Course 4)");
  await expect(architecture).toContainText("Бакалавриат");
  await expect(page.locator("#tab-programs")).toContainText("Программа или предмет");
});

test("MIT transfer context localizes interface and preserves the scoped original source rule", async ({ page }) => {
  await openCatalog(page, MIT, { language: "rus" });
  await chooseOption(page, "mit-course-6-3-bachelor", "Computer Science and Engineering", "undergraduate");
  await applyContext(page, "mit-transfer", "Fall 2027");
  await expect(page.locator("#admissionsReferenceSummary")).toContainText("Перевод из другого вуза");
  const fact = await openFact(page, "admission", "transfer-eligibility");
  await expect(fact).toContainText("At least two full-time terms");
  await expect(fact).toContainText("committee review required");
  await openTab(page, "programs");
  await expect(page.locator("#admissionsStudyDetails")).toContainText("Источник и дата");
});

test("MIT MFin hides raw identifiers and first-year statistics while retaining its own study rules", async ({ page }) => {
  await openCatalog(page, MIT, { language: "rus" });
  await chooseOption(page, "mit-sloan-mfin", "Master of Finance", "masters");
  await applyContext(page, "mit_sloan_mfin_admissions", "2027 entry");
  const description = await openFact(page, "programs", "mit-sloan-mfin-description");
  await expect(description).toContainText(/12- or 18-month|12 или 18 месяцев/i);
  await expect(description).not.toContainText("[object Object]");
  const admission = await openFact(page, "admission", "mit_sloan_mfin_admissions-extra-requirements");
  await expect(admission).toContainText(/Python proficiency is preferred|Владение Python желательно/i);
  await expect(admission).not.toContainText(/source-[a-f0-9]+|ADMISSION ROUTE ID|PRICE FACTS|Class of 2029/);
  await expect(page.locator("#detailRequirements [data-admissions-fact='ug-sat-act-presence']")).toHaveCount(0);
});

test("MIT admission context and source finance fit a narrow dark-theme screen", async ({ page }) => {
  await openCatalog(page, MIT, { width: 390, theme: "dark" });
  await chooseOption(page, "mit-course-6-3-bachelor", "Computer Science and Engineering", "undergraduate");
  await applyContext(page, "mit-first-year");
  await openAdmissionSelectionEditor(page);
  // First-year asks for no entry year or fee status, so there is nothing to apply.
  await expect(page.locator("#admissionsContextApply")).toBeHidden();
  const bounds = await page.locator("#admissionsContext").boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  await openTab(page, "deadlines");
  await openDisclosureParents(page.locator("#detailDeadlines [data-admissions-fact]").first());
  await expect(page.locator("#detailDeadlines [data-admissions-fact]").first()).toBeVisible();
  await openTab(page, "finance");
  for (const domain of ["costs", "funding"]) {
    const section = page.locator(`#detailFinance [data-admissions-domain='${domain}']`).first();
    await openDisclosureParents(section);
    await expect(section).toBeVisible();
  }
  await expect(page.locator('#detailFinance [data-tab-answers="finance"] [data-key-fact="funding"]')).toBeVisible();
  await fitsViewport(page, 390);
});

test("reviewed programs search filters the full inventory and shows localized empty state", async ({ page }) => {
  await openCatalog(page, MIT, { language: "rus" });
  await searchOptions(page, "Physics", "undergraduate");
  await expect(page.locator("#admissionsProgramList [data-study-option]")).toHaveCount(1);
  await expect(page.locator("#admissionsProgramList [data-study-option]")).toContainText("Physics");
  await searchOptions(page, "", "undergraduate");
  await expect(page.locator("#admissionsProgramList [data-study-option]")).toHaveCount(8);
  await expect(page.locator("#admissionsProgramCount")).toContainText("55");
  await expect(page.locator("#admissionsNext")).toBeEnabled();
  await page.locator("#admissionsNext").click();
  await expect(page.locator("#admissionsProgramList [data-study-option]")).toHaveCount(8);
  await expect(page.locator("#admissionsProgramCount")).toContainText("9");
  await page.locator("#admissionsNext").click();
  await expect(page.locator("#admissionsProgramList [data-study-option]")).toHaveCount(8);
  await expect(page.locator("#admissionsProgramCount")).toContainText("17");
  await expect(page.locator("#admissionsNext")).toBeEnabled();
  await searchOptions(page, "zzz-no-such-program", "undergraduate");
  await expect(page.locator("#admissionsProgramList .admissions-state")).toHaveText("По этим фильтрам программы не найдены.");
  await expect(page.locator("#admissionsProgramList [data-study-option]")).toHaveCount(0);
});

test("profile major remains available through explicit catalogue search without choosing eligibility", async ({ page }) => {
  await seedProfile(page, personas.ruStemGrant.profile);
  await openCatalog(page);
  await openAdmission(page);
  await searchOptions(page, "Computer Science and Engineering", "undergraduate");
  await expect(page.locator('[data-study-option="mit-course-6-3-bachelor"]')).toBeVisible();
  // The default first-year path is read, not chosen: no program is selected and nothing is saved to the profile.
  expect(new URL(page.url()).searchParams.get("admission_option") || "").toBe("");
  await openAdmission(page);
  await expect(page.locator('#admissionsContext [data-shared-route="mit-first-year"]')).toHaveCount(1);
  await expect(page.locator("#admissionsRoute")).toHaveValue("mit-first-year");
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("unisearch_profile")));
  expect(saved.major).toBe(personas.ruStemGrant.profile.major);
  expect(saved.selectedAdmissionChoices?.["mit-usa-cambridge"]).toBeUndefined();
});

test("admission categories omit redundant program selector and tab jump actions", async ({ page }) => {
  await page.goto("/university.html?id=astana-it-university-kaz-astana");

  await expect(page.locator("#detailCard")).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute("data-page", "university");
  await expect(page.locator("#detailName")).not.toBeEmpty();
  await page.click(".d-tab-btn[data-tab='tab-admission']");

  await expect(page.locator("#tab-admission .admission-category-card").first()).toBeVisible();
  await expect(page.locator("#tab-admission [data-admission-program]")).toHaveCount(0);
  await expect(page.locator("#tab-admission [data-admission-open-tab]")).toHaveCount(0);
});

test("programs tab localizes legacy program names in russian and admission omits selector", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("unisearch_ui_language_v1", "rus");
  });
  await page.goto("/university.html?id=astana-it-university-kaz-astana");

  await expect(page.locator("#detailCard")).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute("data-page", "university");
  await expect(page.locator("#detailName")).not.toBeEmpty();
  await page.click(".d-tab-btn[data-tab='tab-programs']");

  await expect(page.locator("#detailPrograms .program-card__title", { hasText: "Компьютерные науки" }).first()).toBeVisible();
  await page.click(".d-tab-btn[data-tab='tab-admission']");
  await expect(page.locator("#tab-admission [data-admission-program]")).toHaveCount(0);
  await expect(page.locator("#tab-admission [data-admission-open-tab]")).toHaveCount(0);
});

test("nazarbayev university keeps regular admission separate from financial support", async ({ page }) => {
  const university = "nazarbayev-university-kaz-astana";
  const regularOption = "nu-a-study-bachelor-of-science-in-computer-science";
  const regularRoute = "nu-a-route-regular-foundation-undergraduate";
  const supportRoute = "nu-a-route-financial-support";
  const params = new URLSearchParams({ id: university, admission_option: regularOption,
    admission_application_route: regularRoute, admission_level: "undergraduate", admission_route: "first_year", admission_cycle: "2027/28" });
  const regularResponse = page.waitForResponse(response => response.url().endsWith("/admissions-context")
    && response.request().method() === "POST"
    && response.request().postDataJSON()?.context?.study_option_id === regularOption
    && response.request().postDataJSON()?.context?.application_route_id === regularRoute);
  await openCatalog(page, university, { url: `/university.html?${params}` });
  const regular = await (await regularResponse).json();
  await expect(page.locator("#admissionsRoute")).toHaveValue(regularRoute);
  await expect(page.locator(".admission-category-card, .requirement-profile-tabs [role='tab'], .admission-funding-option")).toHaveCount(0);
  expect(regular.assessment.activeChoice).toBeTruthy();
  expect(regular.assessment.choices).toBeUndefined();
  const academic = regular.facts.find(row => row.id === "nu-a-fact-ug-academic-alternatives");
  expect(academic.value.routes.find(row => row.id === "sat_act").minimum).toEqual({ digital_sat: 1240, act: 26 });
  expect(regular.facts.some(row => row.id === "nu-a-fact-nuet-support")).toBe(false);
  await openAssessment(page);
  await expect(page.locator("#detailRequirements [data-requirements-match]")).toHaveCount(1);

  const supportResponse = page.waitForResponse(response => response.url().endsWith("/admissions-context")
    && response.request().method() === "POST" && response.request().postDataJSON().context.application_route_id === supportRoute);
  // The funding application is opened from the key facts; it is not offered among the ways to apply.
  await expect(page.locator(`#admissionsRoute option[value='${supportRoute}']`)).toHaveCount(0);
  await page.locator(`#detailRequirements [data-key-facts-route='${supportRoute}']`).click();
  const support = await (await supportResponse).json();
  expect(support.selected_option.id).toBe(regular.selected_option.id);
  expect(support.selected_route.id).toBe(supportRoute);
  expect(support.assessment.activeChoice).toBeTruthy();
  expect(support.assessment.choices).toBeUndefined();
  expect(support.assessment.chancePercent).toBeNull();
  expect(support.assessment.reason).toBe("funding_selection_separate");
  expect(support.facts.find(row => row.id === "nu-a-fact-nuet-support").value.NUET_total).toBe(120);
  expect(support.facts.some(row => row.id === "nu-a-fact-financial-sequence")).toBe(true);
  await openAssessment(page);
  await expect(page.locator("#detailRequirements")).toContainText("Funding selection is separate from admission");
  await expect(page.locator("#detailRequirements [data-requirements-match]")).toHaveCount(1);
  await expect(page.locator(".admission-funding-option .admission-requirement-grid")).toHaveCount(0);
  // The grant application says it is not a way in and leads back to the path it was opened from.
  const back = page.locator(`#detailRequirements [data-funding-route-notice] [data-key-facts-route='${regularRoute}']`);
  await expect(back).toBeVisible();
  await back.click();
  await expect(page.locator("#admissionsRoute")).toHaveValue(regularRoute);
  await expect(page.locator("#detailRequirements [data-funding-route-notice]")).toHaveCount(0);
});

test("tsinghua admission tab keeps paid and grant options visible when profile prefers grant", async ({ page }) => {
  await seedProfile(page, personas.ruStemGrant.profile);
  await page.goto("/university.html?id=tsinghua-university-cn-beijing");

  await expect(page.locator("#detailCard")).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute("data-page", "university");
  await expect(page.locator("#detailName")).not.toBeEmpty();
  await page.click(".d-tab-btn[data-tab='tab-admission']");

  const optionCards = page.locator(".admission-funding-option");
  await expect(optionCards).toHaveCount(2);
  await expect(optionCards).toContainText(["Paid", "Grant"]);
});

test("oxford admission selector narrows program-specific categories without duplicate profile cards", async ({ page }) => {
  await page.goto("/university.html?id=university-of-oxford-uk-oxford");

  await expect(page.locator("#detailCard")).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute("data-page", "university");
  await expect(page.locator("#detailName")).not.toBeEmpty();
  await expect(page.locator("#detailName")).not.toBeEmpty();
  await page.click(".d-tab-btn[data-tab='tab-admission']");

  const categories = page.locator(".admission-category-card");
  await expect(categories.first()).toBeVisible();
  const initialCategoryIds = await categories.evaluateAll((nodes) => nodes.map((node) => node.dataset.admissionCategory));
  expect(initialCategoryIds.length).toBeGreaterThan(3);
  expect(new Set(initialCategoryIds).size).toBe(initialCategoryIds.length);

  await page.locator('.d-tab-btn[data-tab="tab-programs"]').click();
  const csCard = page.locator("#detailPrograms .program-card").filter({
    has: page.locator(".program-card__title", { hasText: /^Computer Science$/ }),
  }).first();
  await expect(csCard).toBeVisible();
  await csCard.locator("[data-program-toggle]").click();
  await csCard.locator("[data-program-admission]").click();
  await expect(page.locator("#tab-admission")).toHaveClass(/active/);
  await page.locator('.d-tab-btn[data-tab="tab-programs"]').click();
  await expect(csCard.locator("[data-selected-program]")).toBeVisible();
  await expect(csCard.locator("[data-program-admission]")).toBeVisible();
  await csCard.locator("[data-program-admission]").click();
  await expect(page.locator("#tab-admission")).toHaveClass(/active/);
  await expect(page.locator("#tab-admission [data-admission-program]")).toHaveCount(0);
  await expect(categories).toHaveCount(1);
  const selectedCategoryIds = await categories.evaluateAll((nodes) => nodes.map((node) => node.dataset.admissionCategory).sort());
  expect(selectedCategoryIds).toEqual([
    "university_of_oxford_uk_oxford_computer_science_undergraduate",
  ]);
  const selectedProfiles = page.locator(".requirement-profile-tabs [role='tab']");
  await expect(selectedProfiles).toHaveCount(3);
  const profileIds = await selectedProfiles.evaluateAll((nodes) => nodes.map((node) => node.dataset.requirementProfile));
  expect(new Set(profileIds).size).toBe(profileIds.length);
  await expect(page.locator(".requirement-profile-tabs [role='tab']")).toContainText(["A-Level", "IB", "SAT"]);
});

test("requirement profile tabs follow the keyboard and keep focus through the re-render", async ({ page }) => {
  await page.goto("/university.html?id=university-of-oxford-uk-oxford");
  await expect(page.locator("#detailCard")).toHaveClass(/is-mounted/);
  await page.locator('.d-tab-btn[data-tab="tab-programs"]').click();
  const csCard = page.locator("#detailPrograms .program-card").filter({
    has: page.locator(".program-card__title", { hasText: /^Computer Science$/ }),
  }).first();
  await csCard.locator("[data-program-toggle]").click();
  await csCard.locator("[data-program-admission]").click();
  await expect(page.locator("#tab-admission")).toHaveClass(/active/);

  const tabs = page.locator(".requirement-profile-tabs [role='tab']");
  const panel = page.locator(".requirement-profile-panel[role='tabpanel']");
  await expect(tabs).toHaveCount(3);
  await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
  // One tab stop: only the selected tab is in the Tab order.
  expect(await tabs.evaluateAll((nodes) => nodes.map((node) => node.tabIndex))).toEqual([0, -1, -1]);

  await tabs.nth(0).focus();
  await page.keyboard.press("ArrowRight");
  // The section re-renders; focus lands on the newly selected tab in the new markup.
  await expect(tabs.nth(1)).toBeFocused();
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(panel).toHaveAttribute("aria-labelledby", (await tabs.nth(1).getAttribute("id")) || "missing-id");

  await page.keyboard.press("End");
  await expect(tabs.nth(2)).toBeFocused();
  await expect(tabs.nth(2)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowRight");
  await expect(tabs.nth(0)).toBeFocused();
  await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(tabs.nth(2)).toBeFocused();
  await page.keyboard.press("Home");
  await expect(tabs.nth(0)).toBeFocused();
  expect(await tabs.evaluateAll((nodes) => nodes.map((node) => node.tabIndex))).toEqual([0, -1, -1]);
});

test("abai university admission card layout invariants", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("unisearch_ui_language_v1", "rus");
    localStorage.setItem("unisearch_theme", "dark");
  });
  await page.goto("/university.html?id=abai-kazakh-national-pedagogical-university-kaz-almaty");
  await expect(page.locator("#detailCard")).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute("data-page", "university");
  await expect(page.locator("#detailName")).not.toBeEmpty();
  await page.click(".d-tab-btn[data-tab='tab-admission']");

  await expect(page.locator("#tab-admission [data-admission-program]")).toHaveCount(0);
  await expect(page.locator("#tab-admission [data-admission-open-tab]")).toHaveCount(0);

  const fundingOption = page.locator(".admission-funding-option").first();
  await expect(fundingOption).toBeVisible();

  const header = fundingOption.locator(".admission-funding-option-header");
  await expect(header).toBeVisible();

  const side = header.locator(".admission-funding-option-side");
  await expect(side).toBeVisible();

  await expect(fundingOption.locator(".admission-funding-option-main")).toHaveCount(0);
  const fundingMain = page.locator(".admission-funding-option").nth(1).locator(".admission-funding-option-main");
  await expect(fundingMain).toBeVisible();
  const mainHeight = await fundingMain.evaluate((el) => el.getBoundingClientRect().height);
  expect(mainHeight).toBeLessThan(150);

});

test("abai university general tab layout invariants and spacing", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("unisearch_ui_language_v1", "rus");
    localStorage.setItem("unisearch_theme", "dark");
  });
  await page.goto("/university.html?id=abai-kazakh-national-pedagogical-university-kaz-almaty");
  await expect(page.locator("#detailCard")).toBeVisible();
  await expect(page.locator("body")).toHaveAttribute("data-page", "university");
  await expect(page.locator("#detailName")).not.toBeEmpty();

  const generalTab = page.locator("#tab-general");
  await expect(generalTab).toBeVisible();

  // About the university (description + key facts), then key admission facts: two borderless boxes with one shared rhythm.
  const boxes = generalTab.locator(".d-box");
  await expect(boxes).toHaveCount(2);
  await expect(boxes.nth(0).locator("#detailExtra")).toHaveCount(1);
  await expect(boxes.nth(0).locator("#detailRecommendations")).toHaveCount(1);
  await expect(boxes.nth(1)).toHaveAttribute("data-overview-summary", "");

  const borderTop = await boxes.nth(1).evaluate((el) => window.getComputedStyle(el).borderTopWidth);
  expect(borderTop).toBe("0px");
  // The previous box already pads its bottom by 24px, so the next one adds 8px: 32px between sections.
  const paddingTop = await boxes.nth(1).evaluate((el) => window.getComputedStyle(el).paddingTop);
  expect(paddingTop).toBe("8px");

});
