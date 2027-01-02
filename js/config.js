(() => {
  "use strict";

  const CM = (window.CleanMap = window.CleanMap || {});

  CM.CONFIG = {
    SITES_KEY: "cleanmap_v1_3_sites",
    PROFILES_KEY: "cleanmap_v1_3_profiles",
    ORG_WORKERS_KEY: "cleanmap_v1_3_org_workers",
    PHOTO_BUCKET: "cleanmap-photos",
    MAX_CARD_ROWS: 4,
    MAX_GPS_RADIUS_METERS: 50,
    DEFAULT_CENTER: [17.85, 83.10],
    DEFAULT_ZOOM: 9,
    SUPABASE: window.CLEANMAP_SUPABASE || {
      url: "https://orplmjsucmarrirngcgb.supabase.co",
      anonKey: "sb_publishable_IdP5xAVK7K4OaOlxuTb7yA_O4k8AFlO"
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
    statusFilter: "all",
    activeSearchQuery: "",
    activeSearchType: null,
    highlightedPinIds: new Set(),
    highlightedUserIds: new Set(),
    draftPoint: null,
    draftMarker: null,
    placingPin: false,
    userLocationMarker: null,
    lastDeviceGps: null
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
    } catch (err) {
      if (err && (err.name === "QuotaExceededError" || err.code === 22)) {
        console.warn(`config.js: localStorage quota exceeded for ${key}`);
      }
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
    toast._timer = setTimeout(() => el.classList.remove("show"), 3500);
  };

  // Haversine formula: returns distance in meters between two lat/lng pairs
  CM.distanceMeters = function distanceMeters(lat1, lng1, lat2, lng2) {
    const R = 6371000;
    const toRad = deg => (deg * Math.PI) / 180;
    const dLat = toRad(Number(lat2) - Number(lat1));
    const dLng = toRad(Number(lng2) - Number(lng1));
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(Number(lat1))) *
        Math.cos(toRad(Number(lat2))) *
        Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  };

  // Acquires fresh device GPS and verifies proximity to target coordinates
  CM.verifyWithinRadius = function verifyWithinRadius(targetLat, targetLng, maxMeters = CM.CONFIG.MAX_GPS_RADIUS_METERS) {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        return reject(new Error("GPS is required to upload photos, but Geolocation is unavailable on this device."));
      }
      navigator.geolocation.getCurrentPosition(
        pos => {
          const deviceLat = pos.coords.latitude;
          const deviceLng = pos.coords.longitude;
          CM.STATE.lastDeviceGps = {
            lat: deviceLat,
            lng: deviceLng,
            accuracy: pos.coords.accuracy,
            ts: Date.now()
          };
          const dist = CM.distanceMeters(deviceLat, deviceLng, targetLat, targetLng);
          if (dist > maxMeters) {
            return reject(
              new Error(`Blocked: You are ${Math.round(dist)}m away. Move within ${maxMeters}m of the pin location to upload.`)
            );
          }
          resolve({ deviceLat, deviceLng, distance: Math.round(dist) });
        },
        err => {
          if (err.code === 1) {
            reject(new Error("Location permission denied. Enable GPS access to verify proximity."));
          } else {
            reject(new Error("Unable to lock GPS signal. Step outdoors and try again."));
          }
        },
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
      );
    });
  };

  CM.STATE.sites = CM.loadJson(CM.CONFIG.SITES_KEY, []);
  CM.STATE.profilesMap = CM.loadJson(CM.CONFIG.PROFILES_KEY, {});
  CM.STATE.orgWorkersList = CM.loadJson(CM.CONFIG.ORG_WORKERS_KEY, []);
})();
