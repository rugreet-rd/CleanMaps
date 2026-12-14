(() => {
  "use strict";

      SUPABASE: window.CLEANMAP_SUPABASE || {
      url: "https://orplmjsucmarrirngcgb.supabase.co",
      anonKey: "sb_publishable_IdP5xAVK7K4OaOlxuTb7yA_O4k8AFlO"
    }

  const CM = (window.CleanMap = window.CleanMap || {});

  CM.CONFIG = {
    SITES_KEY: "cleanmap_v1_3_sites",
    PROFILES_KEY: "cleanmap_v1_3_profiles",
    ORG_WORKERS_KEY: "cleanmap_v1_3_org_workers",
    PHOTO_BUCKET: "cleanmap-photos",
    MAX_CARD_ROWS: 4,
    DEFAULT_CENTER: [17.85, 83.10],
    DEFAULT_ZOOM: 9,
    SUPABASE: window.CLEANMAP_SUPABASE || {
      url: "https://orplmjsucmarrirngcgb.supabase.co",
      anonKey: ""
    }
  };

  CM.LABELS = {
    dustbin: "Public dustbin",
    litter: "Illegal littering spot",
    drainage: "Drainage waste",
    dumping: "Dumping ground"
  };

  CM.STATE = {
    sites: [],
    profilesMap: {},
    orgWorkersList: [],
    verifiedMap: {},
    supabaseClient: null,
    currentUser: null,
    selectedSiteId: null,
    statusFilter: "all", // "all" | "reported" | "cleaned"
    activeSearchQuery: "",
    activeSearchType: null, // "handle" | "pincode" | null
    highlightedPinIds: new Set(),
    highlightedUserIds: new Set(),
    draftPoint: null,
    draftMarker: null,
    placingPin: false,
    userLocationMarker: null
  };

  CM.$ = id => document.getElementById(id);

  CM.loadJson = function loadJson(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(key) || JSON.stringify(fallback));
    } catch (_) {
      return fallback;
    }
  };

  CM.saveJson = function saveJson(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
      return true;
    } catch (_) {
      return false;
    }
  };

  CM.uid = function uid(prefix = "CM-") {
    return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  };

  CM.esc = function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, c => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    }[c]));
  };

  CM.cleanHandle = function cleanHandle(h) {
    return String(h || "").trim().replace(/^@+/, "").toLowerCase();
  };

  CM.timeStr = function timeStr(ts) {
    return ts ? new Date(ts).toLocaleString() : new Date().toLocaleString();
  };

  CM.daysSince = function daysSince(ts) {
    if (!ts) return null;
    return Math.max(0, Math.floor((Date.now() - Number(ts)) / 86400000));
  };

  CM.pinShareUrl = function pinShareUrl(pinId) {
    return `${location.origin}${location.pathname}?pin=${encodeURIComponent(pinId)}`;
  };

  CM.toast = function toast(msg) {
    const el = CM.$("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => el.classList.remove("show"), 3200);
  };

  // Initialize persisted local caches immediately
  CM.STATE.sites = CM.loadJson(CM.CONFIG.SITES_KEY, []);
  CM.STATE.profilesMap = CM.loadJson(CM.CONFIG.PROFILES_KEY, {});
  CM.STATE.orgWorkersList = CM.loadJson(CM.CONFIG.ORG_WORKERS_KEY, []);
})();
