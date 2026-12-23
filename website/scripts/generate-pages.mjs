import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import {
  GITHUB_ISSUES_URL,
  GITHUB_LICENSE_URL,
  GITHUB_RELEASES_URL,
  GITHUB_REPO_URL,
  SITE_ORIGIN,
  SUPPORT_EMAIL,
  homeCopy,
  privacyCopy,
} from "./i18n.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));

const escape = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ],
  );

export function validateSubscriptionApiOrigin(raw) {
  if (raw === undefined || raw === null || String(raw).trim() === "") return "";
  const trimmed = String(raw).trim();
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error(`Invalid SUBSCRIPTION_API_ORIGIN: ${trimmed}`);
  }
  const isLocalHttp =
    url.protocol === "http:" &&
    (url.hostname === "127.0.0.1" || url.hostname === "localhost");
  if (url.protocol !== "https:" && !isLocalHttp) {
    throw new Error("SUBSCRIPTION_API_ORIGIN must use https:// (or http://localhost/127.0.0.1)");
  }
  if (url.pathname !== "/" || url.search || url.hash || url.username || url.password) {
    throw new Error("SUBSCRIPTION_API_ORIGIN must be an exact origin without path, query, hash, or credentials");
  }
  return url.origin;
}

function renderFaqItem(iconSvg, question, answerHtml, { open = false, name = ' name="product-faq"' } = {}) {
  return `            <details${name}${open ? " open" : ""}>
              <summary>
                ${iconSvg ? `${iconSvg}\n                ` : ""}<span>${escape(question)}</span>
                <span class="faq-plus" aria-hidden="true"></span>
              </summary>
              <div class="faq-answer">
                ${answerHtml}
              </div>
            </details>`;
}

export function renderHomePage(language, subscriptionApiOrigin = "") {
  const c = homeCopy[language];
  const privacyHref = language === "zh" ? "/zh/privacy/" : "/privacy/";
  const homeHref = language === "zh" ? "/zh/" : "/";
  const canonicalUrl = `${SITE_ORIGIN}${c.canonicalPath}`;
  const navLinks = `<a href="#motivation">${escape(c.navMotivation)}</a><a href="#demo">${escape(c.navVideo)}</a><a href="#interactive-demo">${escape(c.navDemo)}</a><a href="#download">${escape(c.navDownload)}</a><a href="${GITHUB_REPO_URL}" target="_blank" rel="noopener noreferrer">${escape(c.navGithub)}</a>`;
  const pills = c.ossPills
    .map((pill) => `<span class="oss-pill">${escape(pill)}</span>`)
    .join("");
  const faq = [
    renderFaqItem(
      `<svg class="faq-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="3" /><path d="M9 1v5m6-5v5M9 18v5m6-5v5M1 9h5m-5 6h5m12-6h5m-5 6h5" /><rect x="10" y="10" width="4" height="4" rx="1" /></svg>`,
      c.faqDifferenceQuestion,
      `<p>${escape(c.faqDifferenceAnswer11)}<strong>${escape(c.faqDifferenceAnswer12)}</strong></p>
                <p>${escape(c.faqDifferenceAnswer21)}<strong>${escape(c.faqDifferenceAnswer22)}</strong>${escape(c.faqDifferenceAnswer23)}</p>
                <p class="faq-founder">${escape(c.faqDifferenceAnswer31)}<strong>${escape(c.faqDifferenceAnswer32)}</strong>${escape(c.faqDifferenceAnswer33)}<strong>${escape(c.faqDifferenceAnswer34)}</strong>${escape(c.faqDifferenceAnswer35)}</p>
                <p>${escape(c.faqDifferenceAnswer4)}</p>`,
      { open: true },
    ),
    renderFaqItem(
      `<svg class="faq-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><ellipse cx="12" cy="6" rx="8" ry="3" /><path d="M4 6v6c0 4 16 4 16 0V6M4 12v6c0 4 16 4 16 0v-6" /></svg>`,
      c.faqCacheQuestion,
      `<p>${escape(c.faqCacheAnswer11)}<strong>${escape(c.faqCacheAnswer12)}</strong>${escape(c.faqCacheAnswer13)}</p>
                <p>${escape(c.faqCacheAnswer21)}<strong>${escape(c.faqCacheAnswer22)}</strong>${escape(c.faqCacheAnswer23)}</p>`,
    ),
    renderFaqItem(
      `<svg class="faq-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="5" r="2" /><circle cx="6" cy="19" r="2" /><circle cx="18" cy="5" r="2" /><path d="M6 7v10m0-5c7 0 12 0 12-5" /></svg>`,
      c.faqParallelQuestion,
      `<p>${escape(c.faqParallelAnswer11)}<strong>${escape(c.faqParallelAnswer12)}</strong>${escape(c.faqParallelAnswer13)}</p>`,
    ),
    renderFaqItem(
      `<svg class="faq-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="2" width="8" height="6" rx="2" /><rect x="1" y="16" width="8" height="6" rx="2" /><rect x="15" y="16" width="8" height="6" rx="2" /><path d="M12 8v4M5 16v-4h14v4" /></svg>`,
      c.faqContextQuestion,
      `<p>${escape(c.faqContextAnswer11)}<strong>${escape(c.faqContextAnswer12)}</strong>${escape(c.faqContextAnswer13)}</p>
                <p>${escape(c.faqContextAnswer21)}<strong>${escape(c.faqContextAnswer22)}</strong>${escape(c.faqContextAnswer23)}</p>`,
    ),
    renderFaqItem(
      `<svg class="faq-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5C9 2 5 2 2 3v16c3-1 7-1 10 2 3-3 7-3 10-2V3c-3-1-7-1-10 2Zm0 0v16" /></svg>`,
      c.faqNotCodingQuestion,
      `<p>${escape(c.faqNotCodingAnswer11)}<strong>${escape(c.faqNotCodingAnswer12)}</strong>${escape(c.faqNotCodingAnswer13)}</p>
                <p>${escape(c.faqNotCodingAnswer21)}<strong>${escape(c.faqNotCodingAnswer22)}</strong>${escape(c.faqNotCodingAnswer23)}</p>`,
    ),
    renderFaqItem(
      `<svg class="faq-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="10" cy="10" r="7" /><path d="m15 15 6 6M7 10l2 2 4-4" /></svg>`,
      c.faqJudgmentQuestion,
      `<p>${escape(c.faqJudgmentAnswer11)}<strong>${escape(c.faqJudgmentAnswer12)}</strong>${escape(c.faqJudgmentAnswer13)}</p>`,
    ),
    renderFaqItem(
      `<svg class="faq-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="16" rx="3" /><path d="M2 9h20M6 15h4m4 0h4" /></svg>`,
      c.faqAccountQuestion,
      `<p>${escape(c.faqAccountAnswer11)}<strong>${escape(c.faqAccountAnswer12)}</strong>${escape(c.faqAccountAnswer13)}</p>
                <p>${escape(c.faqAccountAnswer21)}<strong>${escape(c.faqAccountAnswer22)}</strong>${escape(c.faqAccountAnswer23)}</p>`,
    ),
    renderFaqItem(
      `<svg class="faq-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 2 8 3v6c0 6-8 11-8 11S4 17 4 11V5Z" /><rect x="9" y="10" width="6" height="6" rx="1" /><path d="M10 10V8a2 2 0 0 1 4 0v2" /></svg>`,
      c.faqFilesQuestion,
      `<p>${escape(c.faqFilesAnswer11)}<strong>${escape(c.faqFilesAnswer12)}</strong>${escape(c.faqFilesAnswer13)}</p>
                <p>${escape(c.faqFilesAnswer21)}<strong>${escape(c.faqFilesAnswer22)}</strong>${escape(c.faqFilesAnswer23)}</p>`,
    ),
    renderFaqItem(
      `<svg class="faq-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="18" rx="3" /><path d="m6 8 4 4-4 4m8 0h4" /></svg>`,
      c.faqSshQuestion,
      `<p>${escape(c.faqSshAnswer11)}<strong>${escape(c.faqSshAnswer12)}</strong>${escape(c.faqSshAnswer13)}</p>`,
    ),
    renderFaqItem(
      `<svg class="faq-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 2H5a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7M14 3h7v7m0-7-10 10" /></svg>`,
      c.faqExportQuestion,
      `<p>${escape(c.faqExportAnswer11)}<strong>${escape(c.faqExportAnswer12)}</strong>${escape(c.faqExportAnswer13)}</p>
                <p>${escape(c.faqExportAnswer21)}<strong>${escape(c.faqExportAnswer22)}</strong>${escape(c.faqExportAnswer23)}</p>`,
    ),
    renderFaqItem(
      "",
      c.faqAvailabilityQuestion,
      `<p>${escape(c.faqAvailabilityAnswer1)}</p>`,
      { name: "" },
    ),
  ].join("\n");

  const subscriptionHidden = subscriptionApiOrigin ? "" : " hidden";

  return `<!doctype html>
<html lang="${c.htmlLang}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="theme-color" content="#f7f8f2" />
    <meta name="description" content="${escape(c.metaDescription)}" />
    <meta name="tdw-subscription-api-origin" content="${escape(subscriptionApiOrigin)}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="ThinkDeepWide" />
    <meta property="og:title" content="${escape(c.title)}" />
    <meta property="og:description" content="${escape(c.ogDescription)}" />
    <meta property="og:locale" content="${language === "zh" ? "zh_CN" : "en_US"}" />
    <meta property="og:locale:alternate" content="${language === "zh" ? "en_US" : "zh_CN"}" />
    <meta property="og:url" content="${canonicalUrl}" />
    <meta property="og:image" content="${SITE_ORIGIN}/assets/og-share.png" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:image" content="${SITE_ORIGIN}/assets/og-share.png" />
    <link rel="canonical" href="${canonicalUrl}" />
    <link rel="alternate" hreflang="en" href="${SITE_ORIGIN}/" />
    <link rel="alternate" hreflang="zh-CN" href="${SITE_ORIGIN}/zh/" />
    <link rel="alternate" hreflang="x-default" href="${SITE_ORIGIN}/" />
    <link rel="icon" href="/assets/app-icon.png" type="image/png" />
    <link rel="apple-touch-icon" href="/assets/app-icon.png" />
    <link rel="stylesheet" href="/styles.css" />
    <link rel="stylesheet" href="/desktop-demo.css" />
    <script type="module" src="/app.js"></script>
    <title>${escape(c.title)}</title>
  </head>
  <body class="homepage-page">
    <a class="skip-link" href="#main">${escape(c.skip)}</a>
    <header class="site-header">
      <div class="container header-inner">
        <a class="brand" href="${homeHref}" aria-label="ThinkDeepWide"><img src="/assets/app-icon.png" alt="" width="36" height="36" /><span>ThinkDeepWide<span class="brand-period">.</span></span></a>
        <nav class="desktop-nav" aria-label="${escape(c.navigation)}">${navLinks}</nav>
        <div class="header-actions">
          <a class="language-button" id="language-toggle" href="${c.switchHref}" lang="${c.switchLang === "zh" ? "zh-CN" : "en"}" hreflang="${c.switchLang === "zh" ? "zh-CN" : "en"}" aria-label="${escape(c.switchAria)}"><span aria-hidden="true">◎</span><span id="language-label">${escape(c.switchLabel)}</span></a>
          <a class="button button-small" href="#demo"><span>${escape(c.heroMobileCTA)}</span><span aria-hidden="true">↗</span></a>
          <button id="menu-toggle" class="menu-toggle" type="button" aria-label="${escape(c.menu)}" aria-expanded="false" aria-controls="mobile-nav"><span></span><span></span></button>
        </div>
      </div>
      <nav id="mobile-nav" class="mobile-nav container" aria-label="${escape(c.mobileNav)}" hidden>${navLinks}</nav>
    </header>
    <main id="main">
      <section class="hero thinking-hero container" aria-labelledby="hero-title">
        <div class="learning-card" id="motivation">
          <div class="learning-story">
            <p class="eyebrow"><span class="section-number">00 /</span><span>${escape(c.motivationEyebrow)}</span></p>
            <h1 id="hero-title"><span>${escape(c.learningTitle1)}</span><br /><span class="learning-title-accent">${escape(c.learningTitle2)}</span></h1>
            <div class="learning-research">
              <p><span>${escape(c.learningResearch1)}</span><strong>${escape(c.learningResearchCondition)}</strong><span>${escape(c.learningResearch2)}</span><strong>${escape(c.learningResearchResult)}</strong><span>${escape(c.learningResearch3)}</span></p>
              <a class="learning-source" href="https://pubmed.ncbi.nlm.nih.gov/40560616/" target="_blank" rel="noopener noreferrer"><span>${escape(c.learningSource)}</span><span aria-hidden="true">↗</span></a>
            </div>
            <div class="learning-concern">
              <p><strong>${escape(c.learningConcernLead)}</strong><span>${escape(c.learningConcern)}</span></p>
              <p><span>${escape(c.learningRisk)}</span><strong class="learning-turn">${escape(c.learningOutsource)}</strong></p>
            </div>
            <div class="learning-process">
              <p class="learning-process-intro"><span>${escape(c.learningProcessIntro)}</span></p>
              <ol class="learning-steps" role="list">
                <li><span class="learning-step-number" aria-hidden="true">1</span><strong>${escape(c.learningStep1)}</strong></li>
                <li><span class="learning-step-number" aria-hidden="true">2</span><strong>${escape(c.learningStep2)}</strong></li>
                <li><span class="learning-step-number" aria-hidden="true">3</span><strong>${escape(c.learningStep3)}</strong></li>
              </ol>
              <p class="learning-outcome"><span>${escape(c.learningOutcome1)}</span><strong>${escape(c.learningOutcome2)}</strong><span>${escape(c.learningOutcome3)}</span></p>
            </div>
            <p class="learning-transition"><span>${escape(c.learningTransition1)}</span><strong>${escape(c.learningTransition2)}</strong><span>${escape(c.learningTransition3)}</span></p>
          </div>
        </div>
        <section class="pain-card" id="thinking-example" aria-labelledby="thinking-example-title">
          <div class="thinking-heading">
            <h2 id="thinking-example-title"><span>${escape(c.heroLine1)}</span><br /><span class="hero-accent">${escape(c.heroLine2)}</span></h2>
          </div>
          <div class="question-approaches">
            <article class="approach-card" aria-labelledby="approach-one-title">
              <h3 id="approach-one-title">${escape(c.approachOneTitle)}</h3>
              <div class="approach-result">
                <p class="result-label"><span aria-hidden="true">↳</span><span>${escape(c.approachResult)}</span></p>
                <p>${escape(c.approachOneResult)}</p>
              </div>
            </article>
            <article class="approach-card" aria-labelledby="approach-two-title">
              <h3 id="approach-two-title">${escape(c.approachTwoTitle)}</h3>
              <div class="approach-result">
                <p class="result-label"><span aria-hidden="true">↳</span><span>${escape(c.approachResult)}</span></p>
                <p>${escape(c.approachTwoResult)}</p>
              </div>
            </article>
          </div>
        </section>
        <div class="thinking-solution">
          <div class="solution-copy">
            <p class="solution-label"><span class="status-dot"></span><span>${escape(c.solutionLabel)}</span></p>
            <h2>${escape(c.solutionTitle)}</h2>
            <div class="solution-paragraphs">
              <p>${escape(c.heroDescription)}</p>
              <p>${escape(c.solutionFocus)}</p>
              <p>${escape(c.solutionReturn)}</p>
            </div>
            <a class="text-link solution-video-link" href="#demo"><span>${escape(c.heroCTA)}</span><span aria-hidden="true">↗</span></a>
          </div>
          <figure class="thinking-map" aria-labelledby="thinking-map-caption">
            <div class="tree-sketch">
              <svg class="sketch-lines" viewBox="0 0 400 370" preserveAspectRatio="none" aria-hidden="true">
                <defs>
                  <marker id="sketch-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                    <path d="M1 1 L7 4 L1 7" fill="none" stroke="currentColor" stroke-width="1.5" />
                  </marker>
                </defs>
                <g class="sketch-edges">
                  <path d="M200 72 C200 100 100 96 100 124" />
                  <path d="M200 72 C200 100 300 96 300 124" />
                  <path d="M100 196 C100 224 50 220 50 248" />
                  <path d="M100 196 C100 224 150 220 150 248" />
                  <path d="M300 196 C300 224 250 220 250 248" />
                  <path d="M300 196 C300 224 350 220 350 248" />
                </g>
                <path class="sketch-return-arrow" d="M368 349 H410 Q424 349 424 335 V172 Q424 160 410 160 H393" marker-end="url(#sketch-arrow)" />
              </svg>
              <div class="sketch-nodes">
                <div class="sketch-node sketch-root"><span>${escape(c.mapRoot)}</span></div>
                <div class="sketch-node sketch-first"><span>${escape(c.mapFirst)}</span></div>
                <div class="sketch-node sketch-second"><span>${escape(c.mapSecond)}</span></div>
                <div class="sketch-node sketch-leaf"><span>${escape(c.mapOneOne)}</span></div>
                <div class="sketch-node sketch-leaf"><span>${escape(c.mapOneTwo)}</span></div>
                <div class="sketch-node sketch-leaf"><span>${escape(c.mapTwoOne)}</span></div>
                <div class="sketch-node sketch-leaf"><span>${escape(c.mapTwoTwo)}</span></div>
              </div>
              <figcaption id="thinking-map-caption">${escape(c.mapCaption)}</figcaption>
            </div>
          </figure>
        </div>
        <div class="thinking-benefits">
          <article>
            <span class="benefit-symbol" aria-hidden="true">↗ ↗</span>
            <div>
              <h2>${escape(c.parallelTitle)}</h2>
              <p>${escape(c.parallelBody)}</p>
              <p>${escape(c.parallelResult)}</p>
            </div>
          </article>
          <article>
            <span class="benefit-symbol" aria-hidden="true">↺</span>
            <div>
              <h2>${escape(c.cacheTitle)}</h2>
              <p>${escape(c.cacheBody)}</p>
            </div>
          </article>
        </div>
      </section>

      <section class="video-section" id="demo" aria-labelledby="video-title">
        <div class="container video-grid">
          <div class="video-copy">
            <p class="eyebrow"><span class="section-number">01 /</span><span>${escape(c.videoEyebrow)}</span></p>
            <h2 id="video-title">${escape(c.videoTitle)}</h2>
          </div>
          <details class="video-chapter-picker" id="video-chapter-picker">
            <summary>
              <span>${escape(c.chapters)}</span>
              <span class="chapter-count">${escape(c.chapterCount)}</span>
              <span class="chapter-chevron" aria-hidden="true"></span>
            </summary>
            <nav class="video-chapters" aria-label="${escape(c.chapters)}">
              <div class="chapter-group chapter-group-explore">
                <p class="chapter-group-label">${escape(c.chapterGroupExplore)}</p>
                <div class="chapter-tiles">
                  <button type="button" data-video-start="0" aria-label="${escape(c.chapter1)}"><span>00:00</span><span class="chapter-name">${escape(c.chapter1)}</span></button>
                  <button type="button" data-video-start="34.15" aria-label="${escape(c.chapter2)}"><span>00:34</span><span class="chapter-name">${escape(c.chapter2)}</span></button>
                  <button type="button" data-video-start="42.35" aria-label="${escape(c.chapter3)}"><span>00:42</span><span class="chapter-name">${escape(c.chapter3)}</span></button>
                  <button type="button" data-video-start="54.15" aria-label="${escape(c.chapter4)}"><span>00:54</span><span class="chapter-name">${escape(c.chapter4)}</span></button>
                </div>
              </div>
              <div class="chapter-group chapter-group-overview">
                <p class="chapter-group-label">${escape(c.chapterGroupOverview)}</p>
                <div class="chapter-tiles">
                  <button type="button" data-video-start="67.4" aria-label="${escape(c.chapter5)}"><span>01:07</span><span class="chapter-name">${escape(c.chapter5)}</span></button>
                  <button type="button" data-video-start="77.75" aria-label="${escape(c.chapter6)}"><span>01:17</span><span class="chapter-name">${escape(c.chapter6)}</span></button>
                  <button type="button" data-video-start="85.55" aria-label="${escape(c.chapter7)}"><span>01:25</span><span class="chapter-name">${escape(c.chapter7)}</span></button>
                </div>
              </div>
              <div class="chapter-group chapter-group-synthesis">
                <p class="chapter-group-label">${escape(c.chapterGroupSynthesis)}</p>
                <div class="chapter-tiles">
                  <button type="button" data-video-start="95.25" aria-label="${escape(c.chapter8)}"><span>01:35</span><span class="chapter-name">${escape(c.chapter8)}</span></button>
                </div>
              </div>
              <div class="chapter-group chapter-group-summary">
                <p class="chapter-group-label">${escape(c.chapterGroupSummary)}</p>
                <div class="chapter-tiles">
                  <button type="button" data-video-start="115" aria-label="${escape(c.chapter9)}"><span>01:55</span><span class="chapter-name">${escape(c.chapter9)}</span></button>
                </div>
              </div>
            </nav>
          </details>
          <div class="video-column">
            <div class="video-frame">
              <div class="video-stage" id="video-stage">
                <img class="video-poster" src="/assets/demo-poster.jpg" width="1920" height="1080" alt="${escape(c.posterAlt)}" loading="lazy" />
                <button type="button" id="video-play" class="video-play" hidden><span class="large-play" aria-hidden="true">▶</span><span>${escape(c.playVideo)}</span></button>
              </div>
            </div>
            <p class="video-load-status" id="video-load-status" role="status" hidden></p>
            <button type="button" id="video-retry" class="text-link video-retry" hidden>${escape(c.retryVideo)}</button>
          </div>
        </div>
      </section>

      <section class="walkthrough-section" id="walkthrough" aria-labelledby="walkthrough-title">
        <div class="container video-grid">
          <div class="video-copy">
            <p class="eyebrow"><span class="section-number">02 /</span><span>${escape(c.walkthrough)}</span></p>
            <h2 id="walkthrough-title">${escape(c.demoKicker)}</h2>
          </div>
          <div class="demo-frame">
            <div class="demo-shell desktop-demo" id="interactive-demo">
              <div class="demo-topbar">
                <span class="desktop-window-dots" aria-hidden="true"><i></i><i></i><i></i></span>
                <span class="workspace-name">${escape(c.workspaceName)}</span>
                <div class="demo-meta">
                  <div id="demo-mode-switch" class="demo-mode-switch" role="group" aria-label="${escape(c.demoMode)}" hidden>
                    <button type="button" data-demo-mode="guided" aria-pressed="true"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 6 5-6 5Z" /></svg><span>${escape(c.guidedMode)}</span></button>
                    <button type="button" data-demo-mode="explore" aria-pressed="false"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2v4m0 0H3v7m5-7h5v7M3 10h10" /></svg><span>${escape(c.freeExploration)}</span></button>
                  </div>
                  <button type="button" id="reset-demo" class="reset-demo"><span aria-hidden="true">↺</span><span>${escape(c.reset)}</span></button>
                </div>
              </div>
              <div class="demo-workspace">
                <section class="conversation-pane" aria-label="${escape(c.conversation)}">
                  <div class="desktop-task-header"><span class="desktop-task-title">${escape(c.workspaceName)}</span></div>
                  <div class="conversation-usage" id="conversation-usage" hidden></div>
                  <div class="conversation-scroll" id="conversation-content" tabindex="0"></div>
                  <div class="composer" id="demo-composer"></div>
                </section>
                <section class="tree-pane" aria-label="${escape(c.conversationTree)}">
                  <div class="desktop-tree-header"><span>${escape(c.conversationTree)}</span><span id="tree-status"></span></div>
                  <div class="tree-map" id="tree-map">
                    <div id="tree-world"><svg class="tree-wires" id="tree-wires" aria-hidden="true"></svg><div id="tree-nodes"></div></div>
                    <div class="desktop-tree-controls">
                      <button type="button" data-zoom="out" aria-label="${escape(c.zoomOut)}">−</button><span id="tree-zoom">100%</span><button type="button" data-zoom="in" aria-label="${escape(c.zoomIn)}">+</button><button type="button" data-zoom="fit" aria-label="${escape(c.fitTree)}">⌗</button>
                    </div>
                  </div>
                </section>
              </div>
              <div id="demo-coach" class="demo-coach" role="note"></div>
              <p id="demo-announcement" class="sr-only" role="status" aria-live="polite"></p>
            </div>
          </div>
        </div>
        <noscript><div class="noscript-note">${escape(c.noscriptDemo)}</div></noscript>
      </section>

      <section class="access-section container" id="get-started" aria-labelledby="access-title">
        <p class="eyebrow"><span class="section-number">03 /</span><span>${escape(c.agentEyebrow)}</span></p>
        <div class="access-intro agent-intro">
          <div class="agent-contrast">
            <p class="agent-contrast-before"><span class="agent-contrast-icon" aria-hidden="true"><svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 5h16a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3H12l-6 4v-4a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3Z" /><path d="M9 11h10M9 15h6" /></svg></span><span>${escape(c.agentContrastBefore)}</span></p>
            <h2 id="access-title"><span class="agent-contrast-icon agent-engine-icon" aria-hidden="true"><svg viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="7" width="14" height="14" rx="3" /><rect x="11" y="11" width="6" height="6" rx="1" /><path d="M10 3v4M18 3v4M10 21v4M18 21v4M3 10h4M3 18h4M21 10h4M21 18h4" /></svg></span><span>${escape(c.accessTitle)}</span></h2>
          </div>
          <p class="coding-plan-tip"><span class="plan-tip-icon" aria-hidden="true">i</span><span>${escape(c.codingPlanTip)}</span></p>
          <p class="agent-lead">${escape(c.accessDescription)}</p>
        </div>
        <div class="agent-capabilities">
          <article class="agent-capability"><svg viewBox="0 0 24 24" width="25" height="25" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 3h10l6 6v12H4z M14 3v6h6 M8 13h8 M8 17h6" /></svg><h3>${escape(c.agent_files_title)}</h3><p>${escape(c.agent_files_body)}</p></article>
          <article class="agent-capability"><svg viewBox="0 0 24 24" width="25" height="25" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h18v14H3z M7 9l3 3-3 3 M13 15h4" /></svg><h3>${escape(c.agent_terminal_title)}</h3><p>${escape(c.agent_terminal_body)}</p></article>
          <article class="agent-capability"><svg viewBox="0 0 24 24" width="25" height="25" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 11a9 9 0 1 0-2 6 M3 11h18 M12 2c-4 5-4 13 0 18 M12 2c2 3 3 6 3 9 M17 16l4 5 M17 16h4 M17 16v5" /></svg><h3>${escape(c.agent_web_title)}</h3><p>${escape(c.agent_web_body)}</p></article>
          <article class="agent-capability"><svg viewBox="0 0 24 24" width="25" height="25" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 3v12 M17 9v12 M7 7c0 6 10 2 10 8 M4 3a3 3 0 1 0 6 0 M14 21a3 3 0 1 0 6 0" /></svg><h3>${escape(c.agent_git_title)}</h3><p>${escape(c.agent_git_body)}</p></article>
          <article class="agent-capability"><svg viewBox="0 0 24 24" width="25" height="25" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4h18v12H3z M8 21h8 M12 16v5 M7 8l3 2-3 2 M13 12h4" /></svg><h3>${escape(c.agent_remote_title)}</h3><p>${escape(c.agent_remote_body)}</p></article>
          <article class="agent-capability"><svg viewBox="0 0 24 24" width="25" height="25" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 8h8v8H8z M10 3v5 M14 3v5 M10 16v5 M14 16v5 M3 10h5 M3 14h5 M16 10h5 M16 14h5" /></svg><h3>${escape(c.agent_tools_title)}</h3><p>${escape(c.agent_tools_body)}</p></article>
          <article class="agent-capability"><svg viewBox="0 0 24 24" width="25" height="25" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 7v5 M5 12h14 M5 12v5 M19 12v5 M9 2h6v5H9z M2 17h6v5H2z M16 17h6v5h-6z" /></svg><h3>${escape(c.agent_agents_title)}</h3><p>${escape(c.agent_agents_body)}</p></article>
          <article class="agent-capability"><svg viewBox="0 0 24 24" width="25" height="25" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2l8 4v6c0 5-8 10-8 10S4 17 4 12V6z M8 12l3 3 5-6" /></svg><h3>${escape(c.agent_control_title)}</h3><p>${escape(c.agent_control_body)}</p></article>
        </div>
      </section>

      <section class="agent-access-bottom container" aria-labelledby="download-qa-title">
        <h2 class="eyebrow" id="download-qa-title"><span class="section-number">04 /</span><span>${escape(c.downloadQaEyebrow)}</span></h2>
        <div class="agent-download" id="download">
          <div class="download-row">
            <div class="download-copy">
              <h3>${escape(c.downloadTitle)}</h3>
              <p>${escape(c.downloadDescription)}</p>
              <div class="oss-pill-row">${pills}</div>
              <p class="release-platforms">${escape(c.platformRoadmap)}</p>
            </div>
            <div class="download-panel" id="release-downloads">
              <p class="download-status" role="status">${escape(c.downloadStatus)}</p>
              <ul class="download-targets">
                <li class="download-target">
                  <div class="download-target-copy">
                    <h4>${escape(c.downloadTargetTitle)}</h4>
                    <p class="download-meta">${escape(c.downloadMeta)}</p>
                    <p class="download-signing">${escape(c.downloadSigningNote)}</p>
                  </div>
                  <div class="download-target-actions">
                    <a class="button button-small button-green" href="${GITHUB_RELEASES_URL}" target="_blank" rel="noopener noreferrer"><span>${escape(c.downloadButton)}</span><span aria-hidden="true">↗</span></a>
                    <a class="download-source-link" href="${GITHUB_REPO_URL}#readme" target="_blank" rel="noopener noreferrer"><span>${escape(c.viewSourceButton)}</span><span aria-hidden="true">↗</span></a>
                  </div>
                </li>
              </ul>
            </div>
          </div>
        </div>
        <div class="faq-list" aria-labelledby="faq-title">
          <h3 id="faq-title">${escape(c.faqTitle)}</h3>
          <div class="faq-items">
${faq}
          </div>
        </div>
      </section>

      <section id="subscription-action" class="subscription-action container" aria-labelledby="subscription-action-title" hidden>
        <h3 id="subscription-action-title" data-subscription-action-title tabindex="-1"></h3>
        <p data-subscription-action-message></p>
        <button class="button button-green" type="button"></button>
        <p class="subscription-status" data-subscription-action-status role="status" aria-live="polite" hidden></p>
      </section>

      <section id="subscription-section" class="subscription-section container" aria-labelledby="subscription-title"${subscriptionHidden}>
        <div class="subscription-card">
          <div class="subscription-copy">
            <p class="eyebrow">${escape(c.subscriptionEyebrow)}</p>
            <h2 id="subscription-title">${escape(c.subscriptionTitle)}</h2>
            <p>${escape(c.subscriptionBody)}</p>
          </div>
          <form id="subscription-form" class="subscription-form" novalidate>
            <label class="subscription-label" for="subscription-email">${escape(c.subscriptionEmailLabel)}</label>
            <div class="subscription-entry">
              <input id="subscription-email" name="email" type="email" autocomplete="email" maxlength="320" placeholder="${escape(c.subscriptionEmailPlaceholder)}" required />
              <button class="button button-green" type="submit">${escape(c.subscriptionSubmit)}</button>
            </div>
            <div class="subscription-honeypot" aria-hidden="true">
              <label for="subscription-website">Website</label>
              <input id="subscription-website" name="website" type="text" tabindex="-1" autocomplete="off" />
            </div>
            <label class="subscription-consent">
              <input name="consent" type="checkbox" required />
              <span>${escape(c.subscriptionConsentPrefix)}<a href="${privacyHref}">${escape(c.subscriptionConsentLink)}</a>${escape(c.subscriptionConsentSuffix)}</span>
            </label>
            <p class="subscription-help">${escape(c.subscriptionHelp)}</p>
            <p class="subscription-status" data-subscription-status role="status" aria-live="polite" hidden></p>
          </form>
        </div>
      </section>
    </main>
    <footer class="container site-footer expanded-footer">
      <div class="footer-top">
        <a class="brand" href="${homeHref}"><span>ThinkDeepWide.</span></a>
        <nav class="footer-links" aria-label="${escape(c.policies)}">
          <a href="${GITHUB_LICENSE_URL}" target="_blank" rel="noopener noreferrer">${escape(c.footerLicense)}</a>
          <a href="${privacyHref}">${escape(c.privacy)}</a>
          <a href="${GITHUB_REPO_URL}" target="_blank" rel="noopener noreferrer">${escape(c.navGithub)}</a>
        </nav>
      </div>
      <div class="footer-bottom">
        <span>© <span id="copyright-year">2026</span> ${escape(c.footerContributors)}</span>
        <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>
        <a href="#main"><span>${escape(c.backToTop)}</span> <span aria-hidden="true">↑</span></a>
      </div>
    </footer>
    <dialog id="notes-dialog" class="notes-dialog" aria-labelledby="notes-title">
      <div class="dialog-toolbar">
        <span class="file-label">looped-transformer-review.md</span>
        <button id="close-notes" class="icon-button" type="button" aria-label="${escape(c.closeNotes)}">×</button>
      </div>
      <div id="notes-content"></div>
      <div class="dialog-footer">
        <a id="download-notes" class="button" download="thinkdeepwide-demo-notes.md"><span data-i18n="exportSample">${escape(c.exportSample)}</span><span aria-hidden="true">↓</span></a>
      </div>
    </dialog>
  </body>
</html>
`;
}

export function renderPrivacyPage(language) {
  const p = privacyCopy[language];
  const h = homeCopy[language];
  const canonicalUrl = `${SITE_ORIGIN}${p.canonicalPath}`;
  const nav = `<a href="${p.homeHref}#motivation">${escape(h.navMotivation)}</a><a href="${p.homeHref}#demo">${escape(h.navVideo)}</a><a href="${p.homeHref}#walkthrough">${escape(h.navDemo)}</a><a href="${p.homeHref}#download">${escape(h.navDownload)}</a><a href="${GITHUB_REPO_URL}" target="_blank" rel="noopener noreferrer">${escape(h.navGithub)}</a>`;
  const toc = p.sections
    .map(([id, title]) => `<a href="#${id}">${escape(title.replace(/^\d+\. /, ""))}</a>`)
    .join("");
  const body = p.sections
    .map(([id, title, content]) => `<section id="${id}"><h2>${escape(title)}</h2>${content}</section>`)
    .join("\n      ");

  return `<!doctype html>
<html lang="${p.htmlLang}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="theme-color" content="#f7f8f2" />
    <title>${escape(p.title)} — ThinkDeepWide</title>
    <meta name="description" content="${escape(p.description)}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="ThinkDeepWide" />
    <meta property="og:title" content="${escape(p.title)} — ThinkDeepWide" />
    <meta property="og:description" content="${escape(p.description)}" />
    <meta property="og:locale" content="${language === "zh" ? "zh_CN" : "en_US"}" />
    <meta property="og:locale:alternate" content="${language === "zh" ? "en_US" : "zh_CN"}" />
    <meta property="og:url" content="${canonicalUrl}" />
    <meta property="og:image" content="${SITE_ORIGIN}/assets/og-share.png" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:image" content="${SITE_ORIGIN}/assets/og-share.png" />
    <link rel="canonical" href="${canonicalUrl}" />
    <link rel="alternate" hreflang="en" href="${SITE_ORIGIN}/privacy/" />
    <link rel="alternate" hreflang="zh-CN" href="${SITE_ORIGIN}/zh/privacy/" />
    <link rel="alternate" hreflang="x-default" href="${SITE_ORIGIN}/privacy/" />
    <link rel="icon" href="/assets/app-icon.png" type="image/png" />
    <link rel="stylesheet" href="/styles.css" />
    <script src="/info.js" defer></script>
  </head>
  <body class="info-page">
    <a class="skip-link" href="#main">${escape(h.skip)}</a>
    <header class="site-header">
      <div class="container header-inner">
        <a class="brand" href="${p.homeHref}" aria-label="ThinkDeepWide"><img src="/assets/app-icon.png" width="36" height="36" alt="" /><span>ThinkDeepWide<span class="brand-period">.</span></span></a>
        <nav class="desktop-nav" aria-label="${escape(h.navigation)}">${nav}</nav>
        <div class="header-actions">
          <a class="language-button" id="info-language" href="${p.switchHref}" lang="${language === "zh" ? "en" : "zh-CN"}" hreflang="${language === "zh" ? "en" : "zh-CN"}" aria-label="${escape(p.switchAria)}"><span aria-hidden="true">◎</span><span>${escape(p.switchLabel)}</span></a>
          <a class="button button-small" href="${p.homeHref}#demo"><span>${escape(h.heroMobileCTA)}</span><span aria-hidden="true">↗</span></a>
          <button id="menu-toggle" class="menu-toggle" type="button" aria-label="${escape(h.menu)}" aria-expanded="false" aria-controls="mobile-nav"><span></span><span></span></button>
        </div>
      </div>
      <nav id="mobile-nav" class="mobile-nav container" aria-label="${escape(h.mobileNav)}" hidden>${nav}</nav>
    </header>
    <main id="main" class="container info-main">
      <div class="info-heading">
        <a class="info-back" href="${p.homeHref}"><span aria-hidden="true">←</span> ${escape(p.backHome)}</a>
        <p class="eyebrow">${escape(p.eyebrow)}</p>
        <h1>${escape(p.heading)}</h1>
        <p class="info-description">${escape(p.description)}</p>
        <p class="effective-date">${escape(p.effectiveLabel)}${escape(p.effectiveDate)}</p>
      </div>
      <div class="document-layout">
        <aside class="document-sidebar">
          <nav aria-label="${escape(p.onThisPage)}">
            <p>${escape(p.onThisPage)}</p>
            ${toc}
          </nav>
          <div class="document-contact">
            <span>${escape(p.contactLead)}</span>
            <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>
            <a href="${GITHUB_ISSUES_URL}" target="_blank" rel="noopener noreferrer">${escape(p.issuesLabel)} ↗</a>
          </div>
        </aside>
        <article class="document-body" aria-label="${escape(p.title)}">
      ${body}
        </article>
      </div>
    </main>
    <footer class="container site-footer expanded-footer">
      <div class="footer-top">
        <a class="brand" href="${p.homeHref}">ThinkDeepWide.</a>
        <nav class="footer-links" aria-label="${escape(h.policies)}">
          <a href="${GITHUB_LICENSE_URL}" target="_blank" rel="noopener noreferrer">${escape(h.footerLicense)}</a>
          <a href="${p.privacyHref}" aria-current="page">${escape(h.privacy)}</a>
          <a href="${GITHUB_REPO_URL}" target="_blank" rel="noopener noreferrer">${escape(h.navGithub)}</a>
        </nav>
      </div>
      <div class="footer-bottom">
        <span>© 2026 ${escape(h.footerContributors)}</span>
        <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a>
        <a href="#main">${escape(h.backToTop)} ↑</a>
      </div>
    </footer>
  </body>
</html>
`;
}

export function renderSitemap() {
  const groups = [
    { en: `${SITE_ORIGIN}/`, zh: `${SITE_ORIGIN}/zh/` },
    { en: `${SITE_ORIGIN}/privacy/`, zh: `${SITE_ORIGIN}/zh/privacy/` },
  ];
  const entries = groups.flatMap(({ en, zh }) => {
    const alternates = [
      `    <xhtml:link rel="alternate" hreflang="en" href="${en}" />`,
      `    <xhtml:link rel="alternate" hreflang="zh-CN" href="${zh}" />`,
      `    <xhtml:link rel="alternate" hreflang="x-default" href="${en}" />`,
    ].join("\n");
    return [en, zh].map(
      (loc) => `  <url>\n    <loc>${loc}</loc>\n${alternates}\n  </url>`,
    );
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${entries.join("\n")}\n</urlset>\n`;
}

export async function generatePages({
  outDir = root,
  check = false,
  subscriptionApiOrigin = "",
} = {}) {
  const origin = validateSubscriptionApiOrigin(subscriptionApiOrigin);
  const outputs = [
    ["index.html", renderHomePage("en", origin)],
    ["zh/index.html", renderHomePage("zh", origin)],
    ["privacy/index.html", renderPrivacyPage("en")],
    ["zh/privacy/index.html", renderPrivacyPage("zh")],
    ["sitemap.xml", renderSitemap()],
  ];
  for (const [relPath, content] of outputs) {
    const dest = join(outDir, relPath);
    if (check) {
      const existing = await readFile(dest, "utf8");
      if (existing !== content) {
        throw new Error(`Generated file is stale: ${relPath}`);
      }
    } else {
      await mkdir(join(dest, ".."), { recursive: true });
      await writeFile(dest, content, "utf8");
    }
  }
  return { count: outputs.length, subscriptionApiOrigin: origin };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes("--check");
  const origin = validateSubscriptionApiOrigin(process.env.SUBSCRIPTION_API_ORIGIN);
  await generatePages({ outDir: root, check, subscriptionApiOrigin: origin });
  console.log(
    `${check ? "Verified" : "Generated"} 4 static bilingual pages (/, /zh/, /privacy/, /zh/privacy/) and sitemap.xml.`,
  );
}
