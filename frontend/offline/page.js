const languages = { eng: "en", rus: "ru", kaz: "kk" };
const requested = new URLSearchParams(location.search).get("lang");
const browserLanguage = navigator.language.split("-")[0];
const language = languages[requested] ?? browserLanguage;
const sections = document.querySelectorAll("main section[lang]");
const selected = [...sections].find((section) => section.lang === language) ?? sections[0];

for (const section of sections) {
  section.hidden = section !== selected;
}
document.documentElement.lang = selected.lang;
document.title = selected.querySelector("h1").textContent;

selected.querySelector(".retry").addEventListener("click", (event) => {
  event.preventDefault();
  location.reload();
});
