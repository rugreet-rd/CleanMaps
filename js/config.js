/* CleanMap Shared Config, State, Helpers & Auth Header */
(() => {
"use strict";

const SITES_KEY = "cleanmap_v1_3_sites";
const PROFILES_KEY = "cleanmap_v1_3_profiles";
const ORG_WORKERS_KEY = "cleanmap_v1_3_org_workers";
const PHOTO_BUCKET = "cleanmap-photos";

const $ = id => document.getElementById(id);
const labels = {
  dustbin: "Public dustbin",
  litter: "Illegal littering spot",
  drainage: "Drainage waste",
  dumping: "Dumping ground"
};

function loadJson(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key) || JSON.stringify(fallback)); }
  catch (e) { return fallback; }
}
function saveJson(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); return true; }
  catch (e) { return false; }
}
function uid(prefix = "CM-") {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}
function cleanHandle(h) {
  return String(h || "").trim().replace(/^@+/, "").toLowerCase();
}
function toast(s) {
  const el = $("toast");
  if (!el) return;
  el.textContent = s;
  el.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove("show"), 3200);
}
function timeStr(ts) {
  return ts ? new Date(ts).toLocaleString() : new Date().toLocaleString();
}
function daysSince(ts) {
  if (!ts) return null;
  return Math.max(0, Math.floor((Date.now() - Number(ts)) / 86400000));
}
function pinShareUrl(pinId) {
  const base = location.pathname.endsWith("index.html") || location.pathname.endsWith("/")
    ? location.pathname.replace(/index\.html$/, "")
    : location.pathname.replace(/[^/]+$/, "");
  return `${location.origin}${base}?pin=${encodeURIComponent(pinId)}`;
}

function imageData(file, max = 1400, q = .72) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith("image/")) return reject(Error("Choose an image file."));
    const rd = new FileReader();
    rd.onerror = () => reject(Error("Could not read image"));
    rd.onload = () => {
      const im = new Image();
      im.onerror = () => reject(Error("Invalid image"));
      im.onload = () => {
        const scale = Math.min(1, max / Math.max(im.width, im.height));
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(im.width * scale));
        c.height = Math.max(1, Math.round(im.height * scale));
        c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
        resolve(c.toDataURL("image/jpeg", q));
      };
      im.src = rd.result;
    };
    rd.readAsDataURL(file);
  });
}

function dataUrlToBlob(dataUrl) {
  const [header, base64] = dataUrl.split(",");
  const mime = (header.match(/data:(.*?);base64/) || [])[1] || "image/jpeg";
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

async function uploadPhotoToSupabase(dataUrl, userId) {
  const blob = dataUrlToBlob(dataUrl);
  const filePath = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`;
  const { error } = await CM.supabase.storage.from(PHOTO_BUCKET).upload(filePath, blob, { contentType: "image/jpeg", upsert: false });
  if (error) throw error;
  return CM.supabase.storage.from(PHOTO_BUCKET).getPublicUrl(filePath).data.publicUrl;
}

const CM = {
  SITES_KEY,
  PROFILES_KEY,
  ORG_WORKERS_KEY,
  PHOTO_BUCKET,
  labels,
  $,
  loadJson,
  saveJson,
  uid,
  esc,
  cleanHandle,
  toast,
  timeStr,
  daysSince,
  pinShareUrl,
  imageData,
  uploadPhotoToSupabase,
  supabase: null,
  currentUser: null,
  sites: loadJson(SITES_KEY, []),
  profilesMap: loadJson(PROFILES_KEY, {}),
  verifiedMap: {},
  selectedPinId: null,
  searchState: { activeHandle: null, userIds: new Set(), pinIds: new Set() },
  listeners: [],
  on(evt, fn) { this.listeners.push({ evt, fn }); },
  emit(evt, payload) { this.listeners.filter(x => x.evt === evt).forEach(x => x.fn(payload)); }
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

CM.daysStatusBadge = function (site) {
  const d = daysSince(getStreakAnchorTs(site));
  if (d === null) return "";
  if (site.status === "cleaned") {
    return `<span class="days-pill ok">Cleaned ${d === 0 ? "today" : `${d} day${d === 1 ? "" : "s"} ago`}</span>`;
  }
  return `<span class="days-pill warn">Not cleaned for ${d === 0 ? "less than 1 day" : `${d} day${d === 1 ? "" : "s"}`}</span>`;
};

CM.authorMarkup = function (userId, fallbackName, fallbackHandle) {
  const prof = (userId && CM.profilesMap[userId]) || {};
  const v = userId ? CM.verifiedMap[userId] : null;
  const name = prof.displayName || v?.display_name || fallbackName || "Community contributor";
  const h = prof.handle || fallbackHandle || "";
  const handleTag = h ? ` <span style="color:var(--muted)">@${esc(h)}</span>` : "";
  const badge = (prof.verified || v)
    ? `<span class="v-badge">✓ ${esc(prof.orgCategory || v?.badge_label || (prof.role === "worker" ? "Verified Worker" : "Verified"))}</span>`
    : "";
  return `<b>${esc(name)}</b>${handleTag}${badge}`;
};

CM.loadAllData = async function () {
  if (!CM.supabase) return;
  const [
    { data: siteRows, error: siteErr },
    { data: updateRows, error: updErr },
    { data: profRows },
    { data: verRows }
  ] = await Promise.all([
    CM.supabase.from("sites").select("*").order("created_at", { ascending: true }),
    CM.supabase.from("site_updates").select("*").order("created_at", { ascending: true }),
    CM.supabase.from("profiles").select("*"),
    CM.supabase.from("verified_contributors").select("*")
  ]);
  if (siteErr || updErr) { toast("Could not load shared pins."); return; }

  CM.verifiedMap = {};
  (verRows || []).forEach(v => { CM.verifiedMap[v.user_id] = v; });

  const freshProfiles = {};
  (profRows || []).forEach(p => {
    freshProfiles[p.user_id] = {
      displayName: p.display_name || "",
      handle: cleanHandle(p.handle),
      role: p.account_role || "citizen",
      orgCategory: p.org_category || "Youth Group",
      orgDetails: p.org_details || "",
      pendingReview: Boolean(p.pending_review),
      verified: Boolean(p.verified),
      parentOrgId: p.parent_org_id || null
    };
  });
  CM.profilesMap = freshProfiles;
  saveJson(PROFILES_KEY, CM.profilesMap);

  const historyBySite = {};
  (updateRows || []).forEach(u => {
    const ts = new Date(u.created_at).getTime();
    const liveProf = u.submitted_by ? CM.profilesMap[u.submitted_by] : null;
    historyBySite[u.site_id] = historyBySite[u.site_id] || [];
    historyBySite[u.site_id].push({
      id: u.id,
      type: (u.update_kind === "cleanup" || u.stage) ? "cleanup" : "condition",
      title: (u.update_kind === "cleanup" || u.stage) ? "Before / Mid / After cleanup" : "Site condition update",
      condition: u.condition || (u.stage === "after" ? "cleaned" : "reported"),
      photo: u.photo_path,
      stages: u.stages || null,
      by: liveProf?.displayName || u.submitted_by_name || "Community contributor",
      byHandle: liveProf?.handle || u.submitted_by_handle || "",
      byId: u.submitted_by || null,
      time: timeStr(ts),
      created: ts
    });
  });

  CM.sites = (siteRows || []).map(row => {
    const ts = new Date(row.created_at).getTime();
    const liveProf = row.submitted_by ? CM.profilesMap[row.submitted_by] : null;
    return {
      id: row.id,
      name: row.name,
      category: row.category,
      landmark: row.landmark || "",
      area: row.area || "",
      address: row.address || "",
      lat: row.lat,
      lng: row.lng,
      photo: row.initial_photo_path || "",
      by: liveProf?.displayName || row.submitted_by_name || "Community contributor",
      byHandle: liveProf?.handle || row.submitted_by_handle || "",
      byId: row.submitted_by || null,
      created: timeStr(ts),
      createdTs: ts,
      status: row.status || "reported",
      history: historyBySite[row.id] || []
    };
  });

  CM.emit("data:loaded", CM.sites);
};

async function applyAuth(session) {
  CM.currentUser = session?.user || null;
  const btn = $("loginBtn");
  const contribLink = $("navContributions");
  if (CM.currentUser) {
    if (btn) { btn.textContent = "Sign out"; btn.title = `Signed in as ${CM.currentUser.email || "user"}`; }
    if (contribLink) contribLink.classList.remove("hidden");
  } else {
    if (btn) { btn.textContent = "Sign in with Google"; btn.title = "Sign in with Google"; }
    if (contribLink) contribLink.classList.add("hidden");
  }
  CM.emit("auth:changed", CM.currentUser);
}

document.addEventListener("DOMContentLoaded", () => {
  if ($("year")) $("year").textContent = new Date().getFullYear();
  document.querySelectorAll("[data-close]").forEach(b => {
    b.onclick = () => $(b.dataset.close)?.close();
  });

  const loginBtn = $("loginBtn");
  if (loginBtn) {
    loginBtn.onclick = async () => {
      if (!CM.supabase) { $("loginDialog")?.showModal(); return; }
      if (CM.currentUser) {
        const { error } = await CM.supabase.auth.signOut();
        if (error) toast(error.message);
        else { await applyAuth(null); toast("Signed out."); }
        return;
      }
      const { error } = await CM.supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: location.origin + location.pathname }
      });
      if (error) toast(error.message);
    };
  }

  const cfg = window.CLEANMAP_SUPABASE || {};
  if (cfg.url && cfg.anonKey && window.supabase) {
    CM.supabase = window.supabase.createClient(cfg.url, cfg.anonKey);
    CM.supabase.auth.getSession().then(({ data }) => applyAuth(data.session));
    CM.supabase.auth.onAuthStateChange((_ev, session) => applyAuth(session));
  }
});

window.CM = CM;
})();
