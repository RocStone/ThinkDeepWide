// Content and language links work without JavaScript; this only enhances navigation.
const language = document.documentElement.lang.startsWith("zh") ? "zh" : "en";
const menu = document.querySelector("#mobile-nav");
const toggle = document.querySelector("#menu-toggle");

function closeMenu(focus = false) {
  menu.hidden = true;
  toggle.setAttribute("aria-expanded", "false");
  if (focus) toggle.focus();
}

toggle.addEventListener("click", () => {
  menu.hidden = !menu.hidden;
  toggle.setAttribute("aria-expanded", String(!menu.hidden));
});
menu.addEventListener("click", (event) => {
  if (event.target.closest("a")) closeMenu();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !menu.hidden) closeMenu(true);
});
matchMedia("(min-width: 801px)").addEventListener("change", (event) => {
  if (event.matches) closeMenu();
});

// On narrow touch viewports, send walkthrough links straight to the product video.
const videoOnly = matchMedia(
  "(max-width: 760px), (pointer: coarse) and (max-width: 1100px)",
);
const playgroundLinks = [
  ...document.querySelectorAll('a[href$="#walkthrough"]'),
].map((link) => ({
  link,
  href: link.getAttribute("href"),
  html: link.innerHTML,
}));

function updateDemoLinks() {
  for (const { link, href, html } of playgroundLinks) {
    link.href = videoOnly.matches
      ? href.replace("#walkthrough", "#demo")
      : href;
    link.hidden = videoOnly.matches && Boolean(link.closest("nav"));
    link.innerHTML = html;
    if (videoOnly.matches && !link.hidden) {
      const label = link.firstChild;
      if (label)
        label.textContent =
          language === "zh" ? "看产品演示" : "Watch the product demo";
    }
  }
}

videoOnly.addEventListener("change", updateDemoLinks);
updateDemoLinks();
