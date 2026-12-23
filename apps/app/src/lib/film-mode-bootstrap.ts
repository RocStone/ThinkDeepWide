// This session-only capture mode runs in the isolated video renderer's browser.
// Restore any pre-existing preferences when an interactive preview is closed.
const film =
  typeof window !== "undefined" &&
  window.location.hostname === "127.0.0.1" &&
  new URLSearchParams(window.location.search).get("film") ===
    "thinkdeepwide-sample";
if (film) {
  const previousTitle = document.documentElement.dataset.filmTitle;
  const filmTitle = new URLSearchParams(window.location.search)
    .get("filmTitle")
    ?.trim();
  if (filmTitle)
    document.documentElement.dataset.filmTitle = filmTitle.slice(0, 180);
  const keys: Record<string, string> = {
    "thinkdeepwide.tutorial.dismissed": "true",
    "bb.experimental.threadSecondaryPanel.active": JSON.stringify(
      "chat-tree/logical-tree",
    ),
  };
  const previous = new Map(
    Object.keys(keys).map((key) => [key, localStorage.getItem(key)]),
  );
  for (const [key, value] of Object.entries(keys))
    localStorage.setItem(key, value);
  window.addEventListener(
    "pagehide",
    () => {
      if (previousTitle === undefined)
        delete document.documentElement.dataset.filmTitle;
      else document.documentElement.dataset.filmTitle = previousTitle;
      for (const [key, value] of previous) {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      }
    },
    { once: true },
  );
  document.documentElement.dataset.filmMode = "thinkdeepwide-sample";
}
export {};
