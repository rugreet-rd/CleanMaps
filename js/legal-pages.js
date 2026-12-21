(() => {
  "use strict";

  const LEGAL_ROUTES = {
    privacy: "privacy.html",
    terms: "terms.html",
    subscription: "terms.html#subscription"
  };

  function unlockPageScroll() {
    const isAppShellPage = Boolean(document.getElementById("appShell"));
    if (isAppShellPage) return;

    document.documentElement.style.height = "auto";
    document.documentElement.style.minHeight = "100%";
    document.documentElement.style.overflowY = "auto";
    document.documentElement.style.overflowX = "hidden";
    document.documentElement.style.position = "static";

    document.body.style.height = "auto";
    document.body.style.minHeight = "100dvh";
    document.body.style.overflowY = "auto";
    document.body.style.overflowX = "hidden";
    document.body.style.position = "static";
    document.body.style.webkitOverflowScrolling = "touch";
  }

  function scrollToHashTarget() {
    const rawHash = location.hash ? location.hash.slice(1) : "";
    if (!rawHash) return;

    const target =
      document.getElementById(rawHash) ||
      document.querySelector(`[data-section="${CSS.escape(rawHash)}"]`);

    if (target) {
      requestAnimationFrame(() => {
        target.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  }

  function bindLegalNavLinks() {
    document.querySelectorAll("[data-legal-page]").forEach(el => {
      el.addEventListener("click", e => {
        const key = el.getAttribute("data-legal-page");
        const href = LEGAL_ROUTES[key] || el.getAttribute("href");
        if (!href) return;
        e.preventDefault();
        location.href = href;
      });
    });

    const backBtn = document.getElementById("legalBackBtn");
    if (backBtn) {
      backBtn.addEventListener("click", () => {
        if (history.length > 1 && document.referrer.includes(location.origin)) {
          history.back();
        } else {
          location.href = "index.html";
        }
      });
    }
  }

  function initReadingProgress() {
    const bar = document.getElementById("readingProgressBar");
    if (!bar || document.getElementById("appShell")) return;

    const update = () => {
      const doc = document.documentElement;
      const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
      const pct = Math.min(100, Math.max(0, (window.scrollY / maxScroll) * 100));
      bar.style.width = `${pct}%`;
    };

    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update, { passive: true });
    update();
  }

  function init() {
    unlockPageScroll();
    bindLegalNavLinks();
    initReadingProgress();
    scrollToHashTarget();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  window.addEventListener("hashchange", scrollToHashTarget);
  window.CleanMapLegal = { unlockPageScroll, scrollToHashTarget };
})();
