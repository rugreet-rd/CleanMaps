(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, STATE, esc, cleanHandle, toast } = CM;

  // Build live list of all joined organizations from profilesMap + site activity
  function collectOrganizations() {
    const orgsByHandle = new Map();

    // 1. Add all accounts registered as organizations in profilesMap
    Object.entries(STATE.profilesMap).forEach(([userId, prof]) => {
      if (prof.role === "organization" && prof.handle) {
        const h = cleanHandle(prof.handle);
        orgsByHandle.set(h, {
          userId,
          name: prof.displayName || `@${h}`,
          handle: h,
          category: prof.orgCategory || "Organisation",
          details: prof.orgDetails || "",
          verified: Boolean(prof.verified || STATE.verifiedMap[userId]),
          pinsCreated: 0,
          siteUpdates: 0,
          cleanedCount: 0,
          uncleanedCount: 0
        });
      }
    });

    // 2. Tally pins created & site updates (including worker sub-handles @worker.org)
    STATE.sites.forEach(site => {
      const creatorProf = site.byId ? STATE.profilesMap[site.byId] : null;
      const rawCreatorHandle = cleanHandle(creatorProf?.handle || site.byHandle);

      orgsByHandle.forEach((org, orgHandle) => {
        const isCreatorMatch =
          (site.byId && (site.byId === org.userId || creatorProf?.parentOrgId === org.userId)) ||
          rawCreatorHandle === orgHandle ||
          rawCreatorHandle.endsWith("." + orgHandle);

        if (isCreatorMatch) {
          org.pinsCreated += 1;
          if (site.status === "cleaned") org.cleanedCount += 1;
          else if (site.category !== "dustbin") org.uncleanedCount += 1;
        }

        const matchingUpdates = (site.history || []).filter(upd => {
          const updProf = upd.byId ? STATE.profilesMap[upd.byId] : null;
          const updHandle = cleanHandle(updProf?.handle || upd.byHandle);
          return (
            (upd.byId && (upd.byId === org.userId || updProf?.parentOrgId === org.userId)) ||
            updHandle === orgHandle ||
            updHandle.endsWith("." + orgHandle)
          );
        });

        org.siteUpdates += matchingUpdates.length;
      });
    });

    return Array.from(orgsByHandle.values()).sort(
      (a, b) => b.pinsCreated + b.siteUpdates - (a.pinsCreated + a.siteUpdates)
    );
  }

  CM.renderOrganizationsList = function renderOrganizationsList(filterText = "") {
    const container = $("orgsListContainer");
    if (!container) return;

    const q = String(filterText || "").trim().toLowerCase().replace(/^@+/, "");
    const orgs = collectOrganizations().filter(org => {
      if (!q) return true;
      return (
        org.name.toLowerCase().includes(q) ||
        org.handle.includes(q) ||
        org.category.toLowerCase().includes(q)
      );
    });

    if (!orgs.length) {
      container.innerHTML = `<p class="sheet-hint">No organizations matched${q ? ` "${esc(q)}"` : " yet"}.</p>`;
      return;
    }

    container.innerHTML = orgs
      .map(
        org => `
      <article class="org-item-card" data-select-org="${esc(org.handle)}">
        <div class="org-item-top">
          <div>
            <strong>${esc(org.name)}</strong>
            ${org.verified ? `<span class="v-badge">✓ ${esc(org.category)}</span>` : ""}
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
        // Fallback: geocode PIN code via Nominatim so camera still jumps to that postal area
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

    // Otherwise treat query as @handle search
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
    if ($("searchInput")) $("searchInput").value = "";
    $("clearSearchBtn")?.classList.add("hidden");
    $("activeFilterStrip")?.classList.add("hidden");
    CM.renderMapPins();
  };

  // Wire search input, clear button, and Organizations button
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
