(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, CONFIG, LABELS, STATE, esc, cleanHandle, daysSince, toast } = CM;

  let map = null;
  let markersById = {};

  CM.getMap = () => map;

  CM.panToCoords = function panToCoords(lat, lng, zoom = 16) {
    if (!map) return;
    map.setView([Number(lat), Number(lng)], zoom, { animate: true });
  };

  function getStreakAnchorTs(site) {
    const events = [];
    if (site.createdTs) events.push({ ts: Number(site.createdTs), condition: "reported" });
    (site.history || []).forEach(h => {
      if (h.created) {
        events.push({
          ts: Number(h.created),
          condition: (h.type === "cleanup" || h.condition === "cleaned") ? "cleaned" : "reported"
        });
      }
    });
    events.sort((a, b) => a.ts - b.ts);
    if (!events.length) return site.createdTs || Date.now();
    const currentCond = site.status === "cleaned" ? "cleaned" : "reported";
    let anchorTs = events[events.length - 1].ts;
    for (let i = events.length - 1; i >= 0; i--) {
      if (events[i].condition === currentCond) anchorTs = events[i].ts;
      else break;
    }
    return anchorTs;
  }

  CM.daysStatusBadge = function daysStatusBadge(site) {
    const d = daysSince(getStreakAnchorTs(site));
    if (d === null) return "";
    if (site.status === "cleaned") {
      return `<span class="status-pill green">Cleaned ${d === 0 ? "today" : `${d}d ago`}</span>`;
    }
    return `<span class="status-pill red">Not cleaned ${d === 0 ? "<1d" : `${d}d`}</span>`;
  };

  CM.getProfileForUser = function getProfileForUser(userId, fallbackName) {
    if (userId && STATE.profilesMap[userId]) return STATE.profilesMap[userId];
    return {
      displayName: fallbackName || "Community contributor",
      handle: "",
      role: "citizen",
      verified: false
    };
  };

  CM.authorMarkup = function authorMarkup(userId, fallbackName, fallbackHandle) {
    const prof = CM.getProfileForUser(userId, fallbackName);
    const ver = userId ? STATE.verifiedMap[userId] : null;
    const name = prof.displayName || ver?.display_name || fallbackName || "Community contributor";
    const h = prof.handle || fallbackHandle || "";
    const handleHtml = h ? ` <span style="color:#5f6368">@${esc(h)}</span>` : "";
    const badgeHtml = (prof.verified || ver)
      ? `<span class="v-badge">✓ ${esc(prof.orgCategory || ver?.badge_label || "Verified")}</span>`
      : "";
    return `<b>${esc(name)}</b>${handleHtml}${badgeHtml}`;
  };

  function createPinIcon(site) {
    const hasFilter = Boolean(STATE.activeSearchQuery);
    const isMatch = STATE.highlightedPinIds.has(site.id);
    const dimmed = hasFilter && !isMatch ? "opacity:0.3;" : "";
    const highlight = hasFilter && isMatch ? "outline:3px solid #1a73e8;outline-offset:2px;" : "";

    if (site.category === "dustbin") {
      return L.divIcon({
        className: "",
        html: `<span style="font-size:24px;${dimmed}">🗑️</span>`,
        iconSize: [28, 30],
        iconAnchor: [14, 15]
      });
    }

    const bg = site.status === "cleaned" ? "#188038" : "#d93025";
    return L.divIcon({
      className: "",
      html: `<span style="display:block;width:18px;height:18px;border:3px solid #fff;border-radius:50%;background:${bg};box-shadow:0 2px 6px rgba(0,0,0,0.35);${highlight}${dimmed}"></span>`,
      iconSize: [24, 24],
      iconAnchor: [12, 12]
    });
  }

  function updateCounterChips() {
    const baseList = STATE.activeSearchQuery
      ? STATE.sites.filter(s => STATE.highlightedPinIds.has(s.id))
      : STATE.sites;

    const wasteSites = baseList.filter(s => s.category !== "dustbin");
    const cleanedCount = wasteSites.filter(s => s.status === "cleaned").length;
    const uncleanedCount = wasteSites.filter(s => s.status !== "cleaned").length;

    if ($("reportedCount")) $("reportedCount").textContent = String(wasteSites.length);
    if ($("cleanedCount")) $("cleanedCount").textContent = String(cleanedCount);
    if ($("uncleanedCount")) $("uncleanedCount").textContent = String(uncleanedCount);
  }

  CM.renderMapPins = function renderMapPins() {
    if (!map) return;
    Object.values(markersById).forEach(m => map.removeLayer(m));
    markersById = {};

    updateCounterChips();

    const filtered = STATE.sites.filter(site => {
      if (STATE.statusFilter === "cleaned") return site.status === "cleaned";
      if (STATE.statusFilter === "reported") return site.status !== "cleaned";
      return true;
    });

    filtered.forEach(site => {
      const marker = L.marker([site.lat, site.lng], { icon: createPinIcon(site) }).addTo(map);
      marker.on("click", () => {
        if (typeof CM.openSiteDetail === "function") {
          CM.openSiteDetail(site.id);
        }
      });
      markersById[site.id] = marker;
    });
  };

  function setupStatusChips() {
    document.querySelectorAll(".chip[data-status-filter]").forEach(chip => {
      chip.addEventListener("click", () => {
        const nextFilter = chip.dataset.statusFilter;
        STATE.statusFilter = nextFilter;
        document.querySelectorAll(".chip[data-status-filter]").forEach(c => {
          c.classList.toggle("active", c.dataset.statusFilter === nextFilter);
        });
        CM.renderMapPins();
      });
    });
  }

  function setupLocateButton() {
    const locateBtn = $("locateBtn");
    if (!locateBtn) return;

    locateBtn.addEventListener("click", () => {
      if (!navigator.geolocation) {
        return toast("Geolocation is not supported on this device.");
      }
      toast("Getting your GPS location…");
      navigator.geolocation.getCurrentPosition(
        pos => {
          const latlng = [pos.coords.latitude, pos.coords.longitude];
          map.setView(latlng, 16, { animate: true });
          if (STATE.userLocationMarker) {
            map.removeLayer(STATE.userLocationMarker);
          }
          STATE.userLocationMarker = L.circleMarker(latlng, {
            radius: 8,
            color: "#ffffff",
            weight: 2.5,
            fillColor: "#1a73e8",
            fillOpacity: 0.95
          }).addTo(map).bindPopup("Your current location").openPopup();
        },
        () => toast("Could not fetch GPS location. Check location permission."),
        { enableHighAccuracy: true, timeout: 10000 }
      );
    });
  }

  async function initMapApp() {
    map = L.map("map", {
      zoomControl: false,
      doubleClickZoom: false // Reserved for quick pin creation with half-screen popup
    }).setView(CONFIG.DEFAULT_CENTER, CONFIG.DEFAULT_ZOOM);

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).addTo(map);

    // Double-tap on map drops a pin at those coordinates and opens the half-screen popup
    map.on("dblclick", e => {
      if (typeof CM.openCreatePinAtPoint === "function") {
        CM.openCreatePinAtPoint(e.latlng, { panForHalfSheet: true });
      }
    });

    // Single tap while placing mode is active moves the draft pin
    map.on("click", e => {
      if (STATE.placingPin && typeof CM.setDraftPoint === "function") {
        CM.setDraftPoint(e.latlng);
      }
    });

    setupStatusChips();
    setupLocateButton();
    CM.renderMapPins();
    CM.configureSupabase();

    if (STATE.supabaseClient) {
      await CM.loadSitesFromSupabase();
    }

    const pinParam = new URLSearchParams(location.search).get("pin");
    if (pinParam) {
      const match = STATE.sites.find(s => s.id === pinParam);
      if (match) {
        map.setView([match.lat, match.lng], 16);
        if (typeof CM.openSiteDetail === "function") {
          CM.openSiteDetail(match.id);
        }
      }
    }
  }

  initMapApp();
})();
