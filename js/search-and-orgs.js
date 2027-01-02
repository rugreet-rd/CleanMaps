(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, STATE, esc, cleanHandle, toast } = CM;

  const CATEGORY_FILTERS = [
    { id: "all", label: "All" },
    { id: "Individual", label: "Individual" },
    { id: "Youth Group", label: "Youth Group" },
    { id: "Organisation / NGO", label: "Organisation / NGO" },
    { id: "Municipal Corporation", label: "Municipal Corporation" },
    { id: "Municipality", label: "Municipality" },
    { id: "Nagar Panchayat", label: "Nagar Panchayat" },
    { id: "Grama Panchayat", label: "Grama Panchayat" },
    { id: "Other Govt. Department", label: "Other Govt. Dept." }
  ];

  let activeCategoryFilter = "all";
  let highlightRafId = null;
  let initialDeepLinkHandled = false;

  (function ensureStyles() {
    if (document.getElementById("cmSearchHighlightStyles")) return;
    const style = document.createElement("style");
    style.id = "cmSearchHighlightStyles";
    style.textContent = `
      .cm-cat-bar {
        display: flex;
        flex-wrap: nowrap;
        gap: 6px;
        overflow-x: auto;
        padding: 4px 2px 10px;
        margin-bottom: 8px;
        -webkit-overflow-scrolling: touch;
        scrollbar-width: thin;
      }
      .cm-cat-btn {
        flex: 0 0 auto;
        border: 1px solid #cbd5e1;
        background: #f8fafc;
        color: #1e293b;
        border-radius: 999px;
        padding: 6px 12px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        white-space: nowrap;
        touch-action: manipulation;
      }
      .cm-cat-btn.is-active {
        background: #0f766e;
        border-color: #0f766e;
        color: #ffffff;
      }
      .cm-contrib-highlight {
        outline: 2px solid #0284c7;
        background: #f0f9ff !important;
        border-radius: 10px;
        position: relative;
        box-shadow: 0 2px 10px rgba(2, 132, 199, 0.18);
      }
      .cm-contrib-pill {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 11px;
        font-weight: 700;
        color: #0369a1;
        background: #e0f2fe;
        border: 1px solid #bae6fd;
        border-radius: 999px;
        padding: 2px 8px;
        margin-bottom: 6px;
      }
      .cm-role-tag {
        display: inline-block;
        font-size: 10px;
        font-weight: 600;
        padding: 2px 6px;
        border-radius: 999px;
        background: #f1f5f9;
        color: #334155;
        margin-left: 6px;
      }
      .cm-share-btn {
        margin-left: auto;
        display: inline-flex;
        align-items: center;
        gap: 4px;
        border: 1px solid #0f766e;
        background: #f0fdfa;
        color: #0f766e;
        border-radius: 999px;
        padding: 4px 10px;
        font-size: 11px;
        font-weight: 700;
        cursor: pointer;
        white-space: nowrap;
        touch-action: manipulation;
      }
      .cm-share-btn.is-locked {
        border-color: #cbd5e1;
        background: #f1f5f9;
        color: #64748b;
      }
    `;
    document.head.appendChild(style);
  })();

  function normalizeRole(role) {
    if (!role || role === "citizen") return "individual";
    return role;
  }

  function normalizeCategory(role, orgCategory) {
    const r = normalizeRole(role);
    if (r === "individual") return "Individual";
    const raw = String(orgCategory || "").trim();
    if (!raw) return r === "government" ? "Other Govt. Department" : "Organisation / NGO";
    if (/^organi[sz]ation\s*\/\s*ngo$/i.test(raw)) return "Organisation / NGO";
    if (/^youth\s*group$/i.test(raw)) return "Youth Group";
    if (/^municipal\s*corporation$/i.test(raw)) return "Municipal Corporation";
    if (/^municipality$/i.test(raw)) return "Municipality";
    if (/^nagar\s*panchayat$/i.test(raw)) return "Nagar Panchayat";
    if (/^grama?\s*panchayat$/i.test(raw)) return "Grama Panchayat";
    if (/other\s*govt/i.test(raw)) return "Other Govt. Department";
    return raw;
  }

  function canShareHandle(org) {
    if (!org) return false;
    if (org.role === "individual") return Boolean(org.hasSupporterBadge);
    return Boolean(org.hasPaidSubscription);
  }

  function buildShareUrl(handle) {
    const clean = cleanHandle(handle);
    const url = new URL(window.location.href);
    url.searchParams.delete("pin");
    url.searchParams.set("handle", clean);
    return url.toString();
  }

  async function shareOrgHandle(org) {
    if (!canShareHandle(org)) {
      toast(
        org.role === "individual"
          ? "Shareable profile link requires a Supporter badge subscription."
          : "Shareable organisation link requires a paid subscription."
      );
      return;
    }

    const shareUrl = buildShareUrl(org.handle);
    const shareTitle = `${org.name} (@${org.handle}) on CleanMaps`;
    const shareText = `${org.name} has logged ${org.pinsCreated} pins, ${org.siteUpdates} updates, and ${org.cleanedCount} cleanups on CleanMaps.`;

    try {
      if (navigator.share) {
        await navigator.share({
          title: shareTitle,
          text: shareText,
          url: shareUrl
        });
        return;
      }
    } catch (err) {
      if (err && err.name === "AbortError") return;
    }

    try {
      await navigator.clipboard.writeText(shareUrl);
      toast(`Copied share link for @${org.handle}`);
    } catch (_) {
      window.prompt("Copy this CleanMaps link:", shareUrl);
    }
  }

  function matchesHandleQuery(userId, rawHandle, q) {
    if (!q) return false;
    const cleanQ = cleanHandle(q);
    if (!cleanQ) return false;
    if (userId && STATE.highlightedUserIds?.has(userId)) return true;
    const h = cleanHandle(rawHandle);
    if (!h) return false;
    return h === cleanQ || h.endsWith("." + cleanQ);
  }

  function ensureCategoryFilterBar() {
    const container = $("orgsListContainer");
    if (!container || !container.parentNode) return null;

    let bar = $("orgCategoryFilterBar");
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "orgCategoryFilterBar";
      bar.className = "cm-cat-bar";
      bar.setAttribute("role", "tablist");
      bar.setAttribute("aria-label", "Filter accounts by category");
      container.parentNode.insertBefore(bar, container);
    }

    const entities = collectOrganizations();
    bar.innerHTML = CATEGORY_FILTERS.map(cat => {
      const count = cat.id === "all"
        ? entities.length
        : entities.filter(e => e.category === cat.id).length;
      const active = activeCategoryFilter === cat.id ? "is-active" : "";
      return `
        <button
          type="button"
          class="cm-cat-btn ${active}"
          data-cat-filter="${esc(cat.id)}"
          aria-pressed="${activeCategoryFilter === cat.id}"
        >${esc(cat.label)} (${count})</button>
      `;
    }).join("");

    bar.querySelectorAll("[data-cat-filter]").forEach(btn => {
      btn.addEventListener("click", () => {
        activeCategoryFilter = btn.dataset.catFilter || "all";
        CM.renderOrganizationsList($("orgFilterInput")?.value || "");
      });
    });

    return bar;
  }

  CM.isEntryMatchedByActiveSearch = function isEntryMatchedByActiveSearch(entry) {
    if (!entry || STATE.activeSearchType !== "handle" || !STATE.activeSearchQuery) {
      return false;
    }
    const prof = entry.byId ? STATE.profilesMap[entry.byId] : null;
    const rawHandle = prof?.handle || entry.byHandle || "";
    return matchesHandleQuery(entry.byId, rawHandle, STATE.activeSearchQuery);
  };

  function getOpenDetailRoots() {
    const candidates = [
      $("pinDetailSheet"),
      $("detailSheet"),
      $("siteDetailSheet"),
      $("sheetOverlay")
    ].filter(Boolean);

    const visible = candidates.filter(el => {
      if (el.classList.contains("hidden")) return false;
      const style = window.getComputedStyle(el);
      return style.display !== "none" && style.visibility !== "hidden";
    });

    return visible.length ? visible : [];
  }

  CM.highlightActiveContributorInsidePin = function highlightActiveContributorInsidePin() {
    if (STATE.activeSearchType !== "handle" || !STATE.activeSearchQuery) return;
    const q = cleanHandle(STATE.activeSearchQuery);
    if (!q) return;

    const roots = getOpenDetailRoots();
    if (!roots.length) return;

    const escapedQ = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const subHandleRegex = new RegExp(`@[a-z0-9_.-]+\\.${escapedQ}\\b`, "i");

    const selectors = [
      ".history-item",
      ".update-card",
      ".site-update-item",
      ".timeline-item",
      ".pin-update",
      ".creator-card",
      ".submitted-by",
      "article",
      "li",
      "[data-by-handle]",
      "[data-by-id]"
    ].join(",");

    roots.forEach(root => {
      const elements = Array.from(root.querySelectorAll(selectors));

      const matched = elements.filter(el => {
        if (el.id === "orgsListContainer" || el.closest("#orgsSheet")) return false;
        const hasNestedMatch = elements.some(child => child !== el && el.contains(child) && isElementMatch(child, q, subHandleRegex));
        if (hasNestedMatch) return false;
        return isElementMatch(el, q, subHandleRegex);
      });

      matched.forEach(el => {
        if (el.dataset.cmHighlightedFor === q) return;
        el.classList.add("cm-contrib-highlight");
        el.dataset.cmHighlightedFor = q;
        if (!el.querySelector(".cm-contrib-pill")) {
          const pill = document.createElement("div");
          pill.className = "cm-contrib-pill";
          pill.textContent = `★ Contributed by @${q}`;
          el.prepend(pill);
        }
      });
    });
  };

  function isElementMatch(el, q, subHandleRegex) {
    const dataHandle = el.dataset?.byHandle || "";
    const dataId = el.dataset?.byId || "";
    if (matchesHandleQuery(dataId, dataHandle, q)) return true;

    const text = (el.textContent || "").toLowerCase();
    if (!text.includes("@")) return false;
    return text.includes(`@${q}`) || subHandleRegex.test(text);
  }

  function scheduleHighlightPass() {
    if (STATE.activeSearchType !== "handle" || !STATE.activeSearchQuery) return;
    if (highlightRafId) return;
    highlightRafId = window.requestAnimationFrame(() => {
      highlightRafId = null;
      CM.highlightActiveContributorInsidePin();
    });
  }
  const sheetObserver = new MutationObserver(() => {
    scheduleHighlightPass();
  });

  function attachObservers() {
    const targets = [
      $("pinDetailSheet"),
      $("detailSheet"),
      $("siteDetailSheet"),
      $("sheetOverlay")
    ].filter(Boolean);

    targets.forEach(el => {
      sheetObserver.observe(el, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["class"]
      });
    });
  }

  

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", attachObservers);
  } else {
    attachObservers();
  }

  if (typeof CM.openSheet === "function" && !CM.openSheet._cmSearchWrapped) {
    const origOpenSheet = CM.openSheet;
    const wrappedOpenSheet = function (...args) {
      const res = origOpenSheet.apply(this, args);
      scheduleHighlightPass();
      return res;
    };
    wrappedOpenSheet._cmSearchWrapped = true;
    CM.openSheet = wrappedOpenSheet;
  }

  function collectOrganizations() {
    const entitiesByHandle = new Map();

    Object.entries(STATE.profilesMap || {}).forEach(([userId, prof]) => {
      const role = normalizeRole(prof.role);
      if (role === "worker") return;
      const h = cleanHandle(prof.handle);
      if (!h) return;

      entitiesByHandle.set(h, {
        userId,
        role,
        name: prof.displayName || `@${h}`,
        handle: h,
        category: normalizeCategory(role, prof.orgCategory),
        details: prof.orgDetails || "",
        hasSupporterBadge: Boolean(prof.hasSupporterBadge),
        hasPaidSubscription: Boolean(prof.hasPaidSubscription),
        verified: role === "individual"
          ? Boolean(prof.hasSupporterBadge)
          : Boolean(prof.verified || STATE.verifiedMap?.[userId]),
        pinsCreated: 0,
        siteUpdates: 0,
        cleanedCount: 0,
        uncleanedCount: 0
      });
    });

    (STATE.sites || []).forEach(site => {
      const cHandle = cleanHandle(STATE.profilesMap?.[site.byId]?.handle || site.byHandle);
      if (cHandle && !cHandle.includes(".") && !entitiesByHandle.has(cHandle)) {
        entitiesByHandle.set(cHandle, {
          userId: site.byId || null,
          role: "individual",
          name: site.by || site.byName || `@${cHandle}`,
          name: upd.by || upd.byName || `@${uHandle}`,

          handle: cHandle,
          category: "Individual",
          details: "",
          hasSupporterBadge: false,
          hasPaidSubscription: false,
          verified: false,
          pinsCreated: 0,
          siteUpdates: 0,
          cleanedCount: 0,
          uncleanedCount: 0
        });
      }
      (site.history || []).forEach(upd => {
        const uHandle = cleanHandle(STATE.profilesMap?.[upd.byId]?.handle || upd.byHandle);
        if (uHandle && !uHandle.includes(".") && !entitiesByHandle.has(uHandle)) {
          entitiesByHandle.set(uHandle, {
            userId: upd.byId || null,
            role: "individual",
            name: upd.byName || `@${uHandle}`,
            handle: uHandle,
            category: "Individual",
            details: "",
            hasSupporterBadge: false,
            hasPaidSubscription: false,
            verified: false,
            pinsCreated: 0,
            siteUpdates: 0,
            cleanedCount: 0,
            uncleanedCount: 0
          });
        }
      });
    });

    (STATE.sites || []).forEach(site => {
      const creatorProf = site.byId ? STATE.profilesMap?.[site.byId] : null;
      const rawCreatorHandle = cleanHandle(creatorProf?.handle || site.byHandle);

      entitiesByHandle.forEach((entity, entityHandle) => {
        const isCreatorMatch =
          (site.byId && entity.userId && (site.byId === entity.userId || creatorProf?.parentOrgId === entity.userId)) ||
          rawCreatorHandle === entityHandle ||
          rawCreatorHandle.endsWith("." + entityHandle);

        if (isCreatorMatch) {
          entity.pinsCreated += 1;
          if (site.status === "cleaned") entity.cleanedCount += 1;
          else if (site.category !== "dustbin") entity.uncleanedCount += 1;
        }

        const matchingUpdates = (site.history || []).filter(upd => {
          const updProf = upd.byId ? STATE.profilesMap?.[upd.byId] : null;
          const updHandle = cleanHandle(updProf?.handle || upd.byHandle);
          return (
            (upd.byId && entity.userId && (upd.byId === entity.userId || updProf?.parentOrgId === entity.userId)) ||
            updHandle === entityHandle ||
            updHandle.endsWith("." + entityHandle)
          );
        });

        entity.siteUpdates += matchingUpdates.length;
      });
    });

    return Array.from(entitiesByHandle.values()).sort(
      (a, b) => b.pinsCreated + b.siteUpdates - (a.pinsCreated + a.siteUpdates)
    );
  }

  CM.renderOrganizationsList = function renderOrganizationsList(filterText = "") {
    const container = $("orgsListContainer");
    if (!container) return;

    ensureCategoryFilterBar();

    const q = String(filterText || "").trim().toLowerCase().replace(/^@+/, "");
    const list = collectOrganizations().filter(org => {
      const matchesCat = activeCategoryFilter === "all" || org.category === activeCategoryFilter;
      if (!matchesCat) return false;
      if (!q) return true;
      return (
        org.name.toLowerCase().includes(q) ||
        org.handle.includes(q) ||
        org.category.toLowerCase().includes(q) ||
        org.role.toLowerCase().includes(q)
      );
    });

    if (!list.length) {
      const label = activeCategoryFilter === "all" ? "accounts" : activeCategoryFilter;
      container.innerHTML = `<p class="sheet-hint">No ${esc(label)} matched${q ? ` "${esc(q)}"` : " yet"}.</p>`;
      return;
    }

    const byHandle = new Map(list.map(o => [o.handle, o]));

    container.innerHTML = list
      .map(org => {
        const shareUnlocked = canShareHandle(org);
        return `
      <article class="org-item-card" data-select-org="${esc(org.handle)}">
        <div class="org-item-top">
          <div>
            <strong>${esc(org.name)}</strong>
            ${
              org.verified
                ? `<span class="v-badge">✓ ${esc(org.category)}</span>`
                : `<span class="cm-role-tag">${esc(org.category)}</span>`
            }
          </div>
          <span class="org-handle-tag">@${esc(org.handle)}</span>
        </div>
        ${org.details ? `<p class="sheet-hint" style="margin:4px 0 0">${esc(org.details)}</p>` : ""}
        <div class="org-metrics-row" style="align-items:center;flex-wrap:wrap;">
          <span>📍 <b>${org.pinsCreated}</b> pins created</span>
          <span>🔄 <b>${org.siteUpdates}</b> updates</span>
          <span>🟢 <b>${org.cleanedCount}</b> cleaned</span>
          <button
            type="button"
            class="cm-share-btn ${shareUnlocked ? "" : "is-locked"}"
            data-share-org="${esc(org.handle)}"
            title="${shareUnlocked ? "Share handle link" : "Requires active subscription"}"
          >${shareUnlocked ? "🔗 Share" : "🔒 Share"}</button>
        </div>
      </article>
    `;
      })
      .join("");

    container.querySelectorAll("[data-share-org]").forEach(btn => {
      btn.addEventListener("click", e => {
        e.stopPropagation();
        const org = byHandle.get(btn.dataset.shareOrg);
        if (org) shareOrgHandle(org);
      });
    });

    container.querySelectorAll("[data-select-org]").forEach(card => {
      card.addEventListener("click", () => {
        const handle = card.dataset.selectOrg;
        if ($("searchInput")) $("searchInput").value = `@${handle}`;
        CM.closeSheet("orgsSheet");
        CM.runUnifiedSearch(`@${handle}`);
      });
    });
  };

  CM.runUnifiedSearch = async function runUnifiedSearch(rawInput) {
    const raw = String(rawInput ?? $("searchInput")?.value ?? "").trim();
    if (!raw) {
      CM.clearUnifiedSearch();
      return;
    }

    $("clearSearchBtn")?.classList.remove("hidden");
    const strip = $("activeFilterStrip");

    const pinCodeMatch = raw.match(/\b(\d{6})\b/);
    if (pinCodeMatch) {
      const pinCode = pinCodeMatch[1];
      STATE.activeSearchQuery = pinCode;
      STATE.activeSearchType = "pincode";
      STATE.highlightedPinIds = new Set();
      STATE.highlightedUserIds = new Set();

      const matched = (STATE.sites || []).filter(s => {
        const hay = `${s.area || ""} ${s.address || ""} ${s.landmark || ""} ${s.name || ""}`;
        return hay.includes(pinCode);
      });
      matched.forEach(s => STATE.highlightedPinIds.add(s.id));

      if (strip) {
        strip.classList.remove("hidden");
        strip.innerHTML = `
          <span>📮 PIN Code <b>${esc(pinCode)}</b> · <b>${matched.length}</b> pin${matched.length === 1 ? "" : "s"} found</span>
          <button type="button" class="mini-link-btn" id="stripClearBtn">Reset</button>
        `;
        $("stripClearBtn").onclick = CM.clearUnifiedSearch;
      }

      CM.renderMapPins();
      if (matched.length) {
        CM.panToCoords(matched[0].lat, matched[0].lng, 14);
      } else {
        try {
          const res = await fetch(
            `https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=in&postalcode=${pinCode}&limit=1`
          );
          const geo = await res.json();
          if (geo?.[0]) {
            CM.panToCoords(Number(geo[0].lat), Number(geo[0].lon), 13);
            toast(`Centered map on PIN code ${pinCode}`);
          } else {
            toast(`No pins recorded in ${pinCode} yet.`);
          }
        } catch (_) {
          toast(`No local pins matched PIN code ${pinCode}.`);
        }
      }
      return;
    }

    const q = cleanHandle(raw);
    STATE.activeSearchQuery = q;
    STATE.activeSearchType = "handle";
    STATE.highlightedUserIds = new Set();
    STATE.highlightedPinIds = new Set();

    Object.entries(STATE.profilesMap || {}).forEach(([uidKey, p]) => {
      const h = cleanHandle(p.handle);
      if (h === q || h.endsWith("." + q)) {
        STATE.highlightedUserIds.add(uidKey);
      }
    });

    let pinsCreated = 0;
    let updatesLogged = 0;
    const matchedPins = [];

    (STATE.sites || []).forEach(site => {
      const pinHandle = cleanHandle(STATE.profilesMap?.[site.byId]?.handle || site.byHandle);
      const isCreator =
        (site.byId && STATE.highlightedUserIds.has(site.byId)) ||
        pinHandle === q ||
        pinHandle.endsWith("." + q);

      const matchingUpdates = (site.history || []).filter(h => {
        const updHandle = cleanHandle(STATE.profilesMap?.[h.byId]?.handle || h.byHandle);
        return (
          (h.byId && STATE.highlightedUserIds.has(h.byId)) ||
          updHandle === q ||
          updHandle.endsWith("." + q)
        );
      });

      if (isCreator) pinsCreated += 1;
      updatesLogged += matchingUpdates.length;

      if (isCreator || matchingUpdates.length > 0) {
        STATE.highlightedPinIds.add(site.id);
        matchedPins.push(site);
      }
    });

    if (strip) {
      strip.classList.remove("hidden");
      strip.innerHTML = `
        <span><b>@${esc(q)}</b> · ${pinsCreated} pins · ${updatesLogged} updates</span>
        <button type="button" class="mini-link-btn" id="stripClearBtn">Reset</button>
      `;
      $("stripClearBtn").onclick = CM.clearUnifiedSearch;
    }

    CM.renderMapPins();
    scheduleHighlightPass();

    if (matchedPins.length) {
      CM.panToCoords(matchedPins[0].lat, matchedPins[0].lng, 14);
    } else {
      toast(`No pins or updates found for @${q}`);
    }
  };

  CM.clearUnifiedSearch = function clearUnifiedSearch() {
    STATE.activeSearchQuery = "";
    STATE.activeSearchType = null;
    STATE.highlightedPinIds.clear();
    STATE.highlightedUserIds.clear();
    document.querySelectorAll(".cm-contrib-highlight").forEach(el => {
      el.classList.remove("cm-contrib-highlight");
      delete el.dataset.cmHighlightedFor;
      el.querySelector(".cm-contrib-pill")?.remove();
    });
    if ($("searchInput")) $("searchInput").value = "";
    $("clearSearchBtn")?.classList.add("hidden");
    $("activeFilterStrip")?.classList.add("hidden");
    CM.renderMapPins();
  };

  CM.searchByHandle = function searchByHandle(rawHandle) {
    const clean = cleanHandle(rawHandle);
    if (!clean) return;
    if ($("searchInput")) $("searchInput").value = `@${clean}`;
    CM.closeSheet?.("orgsSheet");
    CM.runUnifiedSearch(`@${clean}`);
  };

  // Auto-apply ?handle=... deep links once sites are loaded
  function tryApplyDeepLink() {
    if (initialDeepLinkHandled) return;
    const params = new URLSearchParams(window.location.search);
    const rawHandle = params.get("handle") || params.get("org");
    if (!rawHandle) {
      initialDeepLinkHandled = true;
      return;
    }
    if (!STATE.sites || !STATE.sites.length) return;

    initialDeepLinkHandled = true;
    const q = cleanHandle(rawHandle);
    if (!q) return;
    if ($("searchInput")) $("searchInput").value = `@${q}`;
    CM.runUnifiedSearch(`@${q}`);
  }

  // Try immediately and poll briefly in case Supabase loads sites asynchronously
  let deepLinkAttempts = 0;
  const deepLinkTimer = window.setInterval(() => {
    deepLinkAttempts += 1;
    tryApplyDeepLink();
    if (initialDeepLinkHandled || deepLinkAttempts >= 25) {
      window.clearInterval(deepLinkTimer);
    }
  }, 400);

  const searchInput = $("searchInput");
  if (searchInput) {
    searchInput.addEventListener("keydown", e => {
      if (e.key === "Enter") {
        e.preventDefault();
        CM.runUnifiedSearch(searchInput.value);
      }
    });
    searchInput.addEventListener("input", () => {
      const val = searchInput.value.trim();
      $("clearSearchBtn")?.classList.toggle("hidden", !val);
      if (!val && STATE.activeSearchQuery) {
        CM.clearUnifiedSearch();
      }
    });
  }

  $("clearSearchBtn")?.addEventListener("click", CM.clearUnifiedSearch);

  $("orgsBtn")?.addEventListener("click", () => {
    activeCategoryFilter = "all";
    if ($("orgFilterInput")) $("orgFilterInput").value = "";
    CM.renderOrganizationsList("");
    CM.openSheet("orgsSheet");
  });

  $("orgFilterInput")?.addEventListener("input", e => {
    CM.renderOrganizationsList(e.target.value);
  });
})();
