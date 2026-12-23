import { videoSources } from "./video-config.js";
import { portraitQuery, selectVideoSource } from "./video-source.js";
const selectedSource = () =>
  selectVideoSource(
    videoSources,
    language,
    window.matchMedia(portraitQuery).matches,
  );
function applySourceLayout(source) {
  const stage = $("#video-stage");
  stage.style.aspectRatio = `${source.width} / ${source.height}`;
  stage.dataset.format =
    source.height > source.width ? "portrait" : "landscape";
}
const $ = (selector) => document.querySelector(selector);
let language = "zh",
  video,
  hls,
  library,
  posterNodes;
let pendingStart = 0,
  loading = false,
  status = "",
  generation = 0;
const messages = {
  zh: {
    loading: "正在加载视频…",
    blocked: "点击播放器中的播放按钮即可观看。",
    error: "视频暂时无法加载，请重试。",
    title: "ThinkDeepWide 中文产品演示",
    poster: "ThinkDeepWide 中文版演示",
  },
  en: {
    loading: "Loading the video…",
    blocked: "Press play in the player to begin.",
    error: "The video could not load. Please try again.",
    title: "ThinkDeepWide English product walkthrough",
    poster: "ThinkDeepWide English walkthrough",
  },
};
function setStatus(next) {
  status = next;
  $("#video-load-status").hidden = !next;
  $("#video-retry").hidden = next !== "error";
  $("#video-load-status").textContent = next ? messages[language][next] : "";
}
function stopVideo() {
  generation++;
  hls?.destroy();
  hls = null;
  if (video) {
    video.pause();
    video.removeAttribute("src");
    video.load();
    video = null;
  }
  loading = false;
}
function showPoster() {
  if (posterNodes) $("#video-stage").replaceChildren(...posterNodes);
  const source = selectedSource();
  applySourceLayout(source);
  const poster = $(".video-poster");
  if (poster) {
    poster.src = new URL(source.poster, import.meta.url).href;
    poster.alt = messages[language].poster;
  }
  $("#video-stage").dataset.language = language;
}
export function setVideoLanguage(next) {
  if (next !== language) {
    stopVideo();
    language = next;
    pendingStart = 0;
    setStatus("");
  }
  if (!video) showPoster();
  document.querySelectorAll("[data-video-start]").forEach((button, i) => {
    button.dataset.videoStart = videoSources[next].chapters[i];
    button.setAttribute("aria-pressed", "false");
  });
}
function loadLibrary() {
  if (!library)
    library = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = new URL(
        "./assets/vendor/hls.light-1.7.3.min.js",
        import.meta.url,
      ).href;
      script.onload = () => resolve(window.Hls);
      script.onerror = () => {
        library = null;
        script.remove();
        reject(new Error("Player library unavailable"));
      };
      document.head.append(script);
    });
  return library;
}
function markChapter(time) {
  const buttons = [...document.querySelectorAll("[data-video-start]")];
  const active = buttons
    .filter((b) => Number(b.dataset.videoStart) <= time)
    .at(-1);
  buttons.forEach((button) =>
    button.setAttribute("aria-pressed", String(button === active)),
  );
}
async function startPlayback(active) {
  try {
    await active.play();
  } catch (error) {
    if (active === video && error.name !== "AbortError") setStatus("blocked");
  }
}
async function playVideo(start = 0) {
  $("#video-stage").scrollIntoView({
    block: "center",
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "auto"
      : "smooth",
  });
  pendingStart = start;
  markChapter(start);
  if (loading) return;
  if (video && !video.error && video.readyState >= 1 && status !== "error") {
    video.currentTime = start;
    hls?.startLoad(start);
    startPlayback(video);
    return;
  }
  stopVideo();
  const currentGeneration = generation;
  const source = selectedSource();
  applySourceLayout(source);
  const active = document.createElement("video");
  video = active;
  active.id = "product-video";
  active.controls = true;
  active.playsInline = true;
  active.preload = "none";
  active.poster = new URL(source.poster, import.meta.url).href;
  active.dataset.language = language;
  active.dataset.format =
    source.height > source.width ? "portrait" : "landscape";
  active.setAttribute("aria-label", messages[language].title);
  active.addEventListener("play", () => {
    if (active === video) hls?.startLoad(active.currentTime);
  });
  active.addEventListener("playing", () => {
    if (active === video) setStatus("");
  });
  active.addEventListener("timeupdate", () => {
    if (active === video) markChapter(active.currentTime);
  });
  active.addEventListener("loadedmetadata", () => {
    if (active !== video) return;
    loading = false;
    active.currentTime = Math.min(
      pendingStart,
      Math.max(0, active.duration - 0.1),
    );
    startPlayback(active);
  });
  active.addEventListener("error", () => {
    if (active === video) {
      loading = false;
      setStatus("error");
    }
  });
  $("#video-stage").replaceChildren(active);
  loading = true;
  setStatus("loading");
  try {
    if (active.canPlayType("application/vnd.apple.mpegurl")) {
      active.src = new URL(source.manifest, import.meta.url).href;
      active.load();
      startPlayback(active);
    } else {
      const Hls = await loadLibrary();
      if (generation !== currentGeneration) return;
      if (!Hls.isSupported()) throw new Error("HLS playback is unsupported");
      const instance = new Hls({
        enableWorker: false,
        startPosition: pendingStart,
        maxBufferLength: 18,
        maxMaxBufferLength: 24,
        maxBufferSize: 4 * 1024 * 1024,
        backBufferLength: 30,
      });
      hls = instance;
      instance.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal && generation === currentGeneration) {
          loading = false;
          instance.stopLoad();
          setStatus("error");
        }
      });
      instance.loadSource(new URL(source.manifest, import.meta.url).href);
      instance.attachMedia(active);
    }
  } catch {
    if (generation === currentGeneration) {
      loading = false;
      setStatus("error");
    }
  }
}
export function mountVideo(initialLanguage) {
  posterNodes = [...$("#video-stage").childNodes];
  language = initialLanguage;
  showPoster();
  window.matchMedia(portraitQuery).addEventListener("change", () => {
    if (!video) showPoster();
  });
  const picker = $("#video-chapter-picker");
  const chapterDesktop = window.matchMedia(
    "(min-width: 761px) and (hover: hover) and (pointer: fine)",
  );
  let mobileChaptersOpen = false;
  function syncChapters() {
    picker.dataset.chapterLayout = chapterDesktop.matches
      ? "desktop"
      : "mobile";
    picker.open = chapterDesktop.matches || mobileChaptersOpen;
  }
  picker.addEventListener("toggle", () => {
    if (!chapterDesktop.matches) mobileChaptersOpen = picker.open;
  });
  chapterDesktop.addEventListener("change", syncChapters);
  syncChapters();
  picker.addEventListener("keydown", (event) => {
    if (event.key === "Escape") picker.classList.add("chapter-tip-dismissed");
  });
  picker.querySelectorAll("[data-video-start]").forEach((button) => {
    for (const event of ["pointerenter", "focus"]) {
      button.addEventListener(event, () =>
        picker.classList.remove("chapter-tip-dismissed"),
      );
    }
  });
  $("#video-play").hidden = false;
  $("#video-play").addEventListener("click", () => playVideo());
  $("#video-retry").addEventListener("click", () => playVideo(pendingStart));
  document.querySelectorAll("[data-video-start]").forEach((button) =>
    button.addEventListener("click", () => {
      playVideo(Number(button.dataset.videoStart));
    }),
  );
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && video) video.pause();
  });
  window.addEventListener("pagehide", () => {
    video?.pause();
    hls?.stopLoad();
  });
}
