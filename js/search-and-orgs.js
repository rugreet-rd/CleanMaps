(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, STATE, esc, cleanHandle, toast } = CM;

  // Inject lightweight highlight styles once so matched updates stand out inside any pin sheet
  (function ensureHighlightStyles() {
    if (document.getElementById("cmSearchHighlightStyles")) return;
    const style = document.createElement("style");
    style.id = "cmSearchHighlightStyles";
    style.textContent = `
      .cm-contrib-highlight {
        outline: 2px solid #0ea5e9;
        background: #f0f9ff !important;
        border-radius: 10px;
        position: relative;
        box-shadow: 0 2px 10px rgba(14, 165, 233, 0.16);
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
    `;
    document.head.appendChild(style);
  })();

  function normalizeRole(role) {
    if (!role || role === "citizen") return "individual";
    return role;
  }

  function getRoleDisplayLabel(role, orgCategory) {
    const r = normalizeRole(role);
    if (r === "government") return orgCategory || "Government Body";
    if (r === "organization") return orgCategory || "Organisation";
    if (r === "worker") return "Worker";
    return "Individual";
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

  // Reusable helper so pin-detail/site-updates modules can also highlight directly if desired
  CM.isEntryMatchedByActiveSearch = function isEntryMatchedByActiveSearch(entry) {
    if (!entry || STATE.activeSearchType !== "handle" || !STATE.activeSearchQuery) {
      return false;
    }
    const prof = entry.byId ? STATE.profilesMap[entry.byId] : null;
    const rawHandle = prof?.handle || entry.byHandle || "";
    return matchesHandleQuery(entry.byId, rawHandle, STATE.activeSearchQuery);
  };

  // Highlight matching updates/work inside the opened pin detail sheet
  CM.highlightActiveContributorInsidePin = function highlightActiveContributorInsidePin() {
    if (STATE.activeSearchType !== "handle" || !STATE.activeSearchQuery) return;
    const q = cleanHandle(STATE.activeSearchQuery);
    if (!q) return;

    const containers = [
      $("pinDetailSheet"),
      $("detailHistory"),
      $("siteHistoryList"),
      $("pinUpdatesList")
    ].filter(Boolean);

    if (!containers.length) return;

    const candidateSelector = [
      ".history-item",
      ".update-card",
      ".site-update-item",
      ".timeline-item",
      "[data-by-handle]",
      "[data-by-id]"
    ].join(",");

    containers.forEach(root => {
      root.querySelectorAll(candidateSelector).forEach(el => {
        if (el.dataset.cmHighlightedFor === q) return;

        const dataHandle = el.dataset.byHandle || "";
        const dataId = el.dataset.byId || "";
        const text = (el.textContent || "").toLowerCase();

        const handleMatch =
          matchesHandleQuery(dataId, dataHandle, q) ||
          text.includes(`@${q}`) ||
          new RegExp(`@[a-z0-9_.-]+\\.${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text);

        if (handleMatch) {
          el.classList.add("cm-contrib-highlight");
          el.dataset.cmHighlightedFor = q;
          if (!el.querySelector(".cm-contrib-pill")) {
            const pill = document.createElement("div");
            pill.className = "cm-contrib-pill";
            pill.textContent = `★ Contributed by @${q}`;
            el.prepend(pill);
          }
        }
      });
    });
  };

  // Watch pin detail sheet mutations so highlights apply automatically when clicking any highlighted pin
  const detailObserver = new MutationObserver(() => {
    if (STATE.activeSearchType === "handle" && STATE.activeSearchQuery) {
      CM.highlightActiveContributorInsidePin();
    }
  });
  document.addEventListener("DOMContentLoaded", () => {
    const sheet = $("pinDetailSheet") || document.body;
    detailObserver.observe(sheet, { childList: true, subtree: true });
  });
  if (document.readyState !== "loading") {
    const sheet = $("pinDetailSheet") || document.body;
    detailObserver.observe(sheet, { childList: true, subtree: true });
  }

  // Build live list of ALL joined contributors (organisations, government bodies, and individuals)
  function collectOrganizations() {
    const entitiesByHandle = new Map();

    // 1. Add all accounts from profilesMap (organization, government, individual)
    Object.entries(STATE.profilesMap).forEach(([userId, prof]) => {
      const role = normalizeRole(prof.role);
      if (role === "worker") return; // Workers roll up under their parent org/gov account
      if (!prof.handle) return;

      const h = cleanHandle(prof.handle);
      if (!h) return;

      entitiesByHandle.set(h, {
        userId,
        role,
        name: prof.displayName || `@${h}`,
        handle: h,
        category: getRoleDisplayLabel(role, prof.orgCategory),
        details: prof.orgDetails || "",
        verified: role === "individual"
          ? Boolean(prof.hasSupporterBadge)
          : Boolean(prof.verified || STATE.verifiedMap?.[userId]),
        pinsCreated: 0,
        siteUpdates: 0,
        cleanedCount: 0,
        uncleanedCount: 0
      });
    });

    // 2. Also include any handles present on pins/updates that aren't in profilesMap yet
    STATE.sites.forEach(site => {
      const cHandle = cleanHandle(STATE.profilesMap[site.byId]?.handle || site.byHandle);
      if (cHandle && !cHandle.includes(".") && !entitiesByHandle.has(cHandle)) {
        entitiesByHandle.set(cHandle, {
          userId: site.byId || null,
          role: "individual",
          name: site.byName || `@${cHandle}`,
          handle: cHandle,
          category: "Individual",
          details: "",
          verified: false,
          pinsCreated: 0,
          siteUpdates: 0,
          cleanedCount: 0,
          uncleanedCount: 0
        });
      }
      (site.history || []).forEach(upd => {
        const uHandle = cleanHandle(STATE.profilesMap[upd.byId]?.handle || upd.byHandle);
        if (uHandle && !uHandle.includes(".") && !entitiesByHandle.has(uHandle)) {
          entitiesByHandle.set(uHandle, {
            userId: upd.byId || null,
            role: "individual",
            name: upd.byName || `@${uHandle}`,
            handle: uHandle,
            category: "Individual",
            details: "",
            verified: false,
            pinsCreated: 0,
            siteUpdates: 0,
            cleanedCount: 0,
            uncleanedCount: 0
          });
        }
      });
    });

    // 3. Tally pins created & site updates (including worker sub-handles @worker.org)
    STATE.sites.forEach(site => {
      const creatorProf = site.byId ? STATE.profilesMap[site.byId] : null;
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
          const updProf = upd.byId ? STATE.profilesMap[upd.byId] : null;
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

    const q = String(filterText || "").trim().toLowerCase().replace(/^@+/, "");
    const list = collectOrganizations().filter(org => {
      if (!q) return true;
      return (
        org.name.toLowerCase().includes(q) ||
        org.handle.includes(q) ||
        org.category.toLowerCase().includes(q) ||
        org.role.toLowerCase().includes(q)
      );
    });

    if (!list.length) {
      container.innerHTML = `<p class="sheet-hint">No accounts matched${q ? ` "${esc(q)}"` : " yet"}.</p>`;
      return;
    }

    container.innerHTML = list
      .map(
        org => `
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
        <div class="org-metrics-row">
          <span>📍 <b>${org.pinsCreated}</b> pins created</span>
          <span>🔄 <b>${org.siteUpdates}</b> updates</span>
          <span>🟢 <b>${org.cleanedCount}</b> cleaned</span>
        </div>
      </article>
    `
      )
      .join("");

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

    // Check if query is a 6-digit Indian PIN code (e.g. 531151, 530001)
    const pinCodeMatch = raw.match(/\b(\d{6})\b/);
    if (pinCodeMatch) {
      const pinCode = pinCodeMatch[1];
      STATE.activeSearchQuery = pinCode;
      STATE.activeSearchType = "pincode";
      STATE.highlightedPinIds = new Set();
      STATE.highlightedUserIds = new Set();

      const matched = STATE.sites.filter(s => {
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

    // Otherwise treat query as @handle search (organisations, government bodies, individuals, and workers)
    const q = cleanHandle(raw);
    STATE.activeSearchQuery = q;
    STATE.activeSearchType = "handle";
    STATE.highlightedUserIds = new Set();
    STATE.highlightedPinIds = new Set();

    Object.entries(STATE.profilesMap).forEach(([uidKey, p]) => {
      const h = cleanHandle(p.handle);
      if (h === q || h.endsWith("." + q)) {
        STATE.highlightedUserIds.add(uidKey);
      }
    });

    let pinsCreated = 0;
    let updatesLogged = 0;
    const matchedPins = [];

    STATE.sites.forEach(site => {
      const pinHandle = cleanHandle(STATE.profilesMap[site.byId]?.handle || site.byHandle);
      const isCreator =
        (site.byId && STATE.highlightedUserIds.has(site.byId)) ||
        pinHandle === q ||
        pinHandle.endsWith("." + q);

      const matchingUpdates = (site.history || []).filter(h => {
        const updHandle = cleanHandle(STATE.profilesMap[h.byId]?.handle || h.byHandle);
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
    CM.highlightActiveContributorInsidePin();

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

  // Wire search input, clear button, and Directory/Organizations button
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
    if ($("orgFilterInput")) $("orgFilterInput").value = "";
    CM.renderOrganizationsList("");
    CM.openSheet("orgsSheet");
  });

  $("orgFilterInput")?.addEventListener("input", e => {
    CM.renderOrganizationsList(e.target.value);
  });
})();
