import { languageForPath } from "./site-paths.js";
import { mountVideo } from "./video.js";
import { mountSubscriptions } from "./subscriptions.js";

const $ = (selector) => document.querySelector(selector);
const language = languageForPath(location.pathname);
const subscriptions = mountSubscriptions();

const videoOnly = matchMedia(
  "(max-width: 760px), (pointer: coarse) and (max-width: 1100px)",
);
let demoModule, demoLoading;

const playgroundLinks = [
  ...document.querySelectorAll('a[href="#interactive-demo"]'),
].map((link) => ({
  link,
  label: link.querySelector("span")?.textContent ?? link.textContent,
}));

playgroundLinks.forEach(({ link }) => {
  link.dataset.playgroundLink = "";
  link.addEventListener("click", (event) => {
    if (
      videoOnly.matches ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    event.preventDefault();
    closeMenu();
    if (location.hash !== "#interactive-demo")
      history.pushState(
        null,
        "",
        location.pathname + location.search + "#interactive-demo",
      );
    routePlaygroundLink("smooth");
  });
});

function routePlaygroundLink(behavior = "instant") {
  if (!["#walkthrough", "#interactive-demo"].includes(location.hash)) return;
  if (videoOnly.matches) {
    history.replaceState(
      null,
      "",
      location.pathname + location.search + "#demo",
    );
    requestAnimationFrame(() => $("#demo")?.scrollIntoView({ block: "start" }));
    return;
  }
  requestAnimationFrame(() => demoModule?.frameDemo({ behavior }));
}

addEventListener("hashchange", () => routePlaygroundLink());
addEventListener("load", () => routePlaygroundLink());

async function syncPresentation() {
  const mobile = videoOnly.matches;
  document.documentElement.classList.toggle("video-first", mobile);
  playgroundLinks.forEach(({ link, label }) => {
    link.href = mobile ? "#demo" : "#interactive-demo";
    const text = link.querySelector("span");
    if (text)
      text.textContent = mobile
        ? language === "zh"
          ? "看产品演示"
          : "Watch the product demo"
        : label;
  });
  if (mobile) {
    demoModule?.setDemoActive(false);
    routePlaygroundLink();
    return;
  }
  demoLoading ??= import("./demo.js");
  demoModule = await demoLoading;
  if (videoOnly.matches) return;
  demoModule.mountDemo(language);
  demoModule.setDemoLanguage(language);
  demoModule.setDemoActive(true);
  routePlaygroundLink();
}

videoOnly.addEventListener("change", () => {
  closeMenu();
  void syncPresentation();
});

function closeMenu(returnFocus = false) {
  $("#mobile-nav").hidden = true;
  $("#menu-toggle").setAttribute("aria-expanded", "false");
  if (returnFocus) $("#menu-toggle").focus();
}

// Keep plain-path href working without JS, while preserving anchor/mail action fragments.
$("#language-toggle")?.addEventListener("click", (event) => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const link = event.currentTarget;
  const fragment = subscriptions.getActionFragment() || location.hash;
  if (!fragment) return;
  event.preventDefault();
  const target = new URL(link.getAttribute("href"), location.origin);
  target.hash = fragment;
  location.assign(target.href);
});

$("#menu-toggle").addEventListener("click", () => {
  const opening = $("#mobile-nav").hidden;
  $("#mobile-nav").hidden = !opening;
  $("#menu-toggle").setAttribute("aria-expanded", String(opening));
});
$("#mobile-nav").addEventListener("click", (event) => {
  if (event.target.closest("a")) closeMenu();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !$("#mobile-nav").hidden) closeMenu(true);
});
matchMedia("(min-width: 1101px)").addEventListener("change", (event) => {
  if (event.matches) closeMenu();
});

const faqItems = [...document.querySelectorAll(".faq-items > details")];
faqItems.forEach((item) =>
  item.addEventListener("toggle", () => {
    if (item.open)
      faqItems.forEach((other) => {
        if (other !== item) other.open = false;
      });
  }),
);

const year = $("#copyright-year");
if (year) year.textContent = String(new Date().getFullYear());

void syncPresentation();
mountVideo(language);
