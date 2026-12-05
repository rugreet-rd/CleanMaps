/* CleanMap V1.3: Supabase-synced profiles & @handles across all devices,
   login-gated My Contributions (filtered to logged-in user/org),
   Pin sharing, Handle search highlighting, Days since cleaned/not cleaned,
   and Before / Mid / After cleanup records. */
(() => {
"use strict";

const SITES_KEY = "cleanmap_v1_3_sites";
const PROFILES_KEY = "cleanmap_v1_3_profiles";
const ORG_WORKERS_KEY = "cleanmap_v1_3_org_workers";
const PHOTO_BUCKET = "cleanmap-photos";
const MAX_CARD_ROWS = 4;

const $ = id => document.getElementById(id);
const labels = {
  dustbin: "Public dustbin",
  litter: "Illegal littering spot",
  drainage: "Drainage waste",
  dumping: "Dumping ground"
};

let sites = loadJson(SITES_KEY, []);
let profilesMap = loadJson(PROFILES_KEY, {});
let orgWorkersList = loadJson(ORG_WORKERS_KEY, []);
let verifiedMap = {};
let map, markers = {}, placing = false, draftMarker = null, draftPoint = null;
let selected = null, updateId = null, cleanupId = null;
let supabaseClient = null, currentUser = null;
let activeSearchHandle = null, highlightedUserIds = new Set(), highlightedPinIds = new Set();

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

function getStreakAnchorTs(site) {
  const events = [];
  if (site.createdTs) {
    events.push({ ts: Number(site.createdTs), condition: "reported" });
  }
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

function daysStatusBadge(site) {
  const d = daysSince(getStreakAnchorTs(site));
  if (d === null) return "";
  if (site.status === "cleaned") {
    return `<span class="days-pill ok">Cleaned ${d === 0 ? "today" : `${d} day${d === 1 ? "" : "s"} ago`}</span>`;
  }
  return `<span class="days-pill warn">Not cleaned for ${d === 0 ? "less than 1 day" : `${d} day${d === 1 ? "" : "s"}`}</span>`;
}

function getProfileForUser(userId, fallbackName) {
  if (userId && profilesMap[userId]) return profilesMap[userId];
  return {
    displayName: fallbackName || "Community contributor",
    handle: "",
    role: "citizen",
    verified: false
  };
}

function authorMarkup(userId, fallbackName, fallbackHandle) {
  const prof = getProfileForUser(userId, fallbackName);
  const v = userId ? verifiedMap[userId] : null;
  const name = prof.displayName || v?.display_name || fallbackName || "Community contributor";
  const h = prof.handle || fallbackHandle || "";
  const handleTag = h ? ` <span style="color:var(--muted)">@${esc(h)}</span>` : "";
  const badge = (prof.verified || v)
    ? `<span class="v-badge">✓ ${esc(prof.orgCategory || v?.badge_label || (prof.role === "worker" ? "Verified Worker" : "Verified"))}</span>`
    : "";
  return `<b>${esc(name)}</b>${handleTag}${badge}`;
}

function markerIcon(site) {
  const isDimmed = activeSearchHandle && !highlightedPinIds.has(site.id);
  const ring = (activeSearchHandle && highlightedPinIds.has(site.id))
    ? "outline:3px solid #0b63ce;outline-offset:2px;"
    : "";
  const opacity = isDimmed ? "opacity:0.35;" : "";
  const html = site.category === "dustbin"
    ? `<span style="font-size:25px;${opacity}">🗑️</span>`
    : `<span style="display:block;width:19px;height:19px;border:3px solid white;border-radius:50%;background:${site.status === "cleaned" ? "#16784b" : "#d4473f"};box-shadow:0 1px 6px #0008;${ring}${opacity}"></span>`;
  return L.divIcon({ className: "", html, iconSize: [28, 32], iconAnchor: [14, 16] });
}

async function init() {
  map = L.map("map").setView([17.05, 82.15], 7);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);
  map.on("click", e => { if (placing) setPoint(e.latlng); });

  render();
  renderContributionsTable();
  configureSupabase();
  if (supabaseClient) await loadSitesFromSupabase();

  const pinParam = new URLSearchParams(location.search).get("pin");
  if (pinParam && sites.some(s => s.id === pinParam)) {
    select(pinParam);
    const target = sites.find(s => s.id === pinParam);
    if (target) map.setView([target.lat, target.lng], 16);
  }
}

function render() {
  Object.values(markers).forEach(m => map.removeLayer(m));
  markers = {};
  const f = $("filter").value;

  sites.filter(s => f === "all" || s.category === f).forEach(s => {
    const m = L.marker([s.lat, s.lng], { icon: markerIcon(s) }).addTo(map);
    m.bindPopup(`
      <div class="site-popup">
        <h3>${esc(s.name)}</h3>
        <p>${esc(labels[s.category])}</p>
        <p>${s.status === "cleaned" ? "Cleaned" : "Not cleaned"}</p>
        <p>${daysStatusBadge(s)}</p>
        <p style="font-size:11px;color:#53645a">By ${authorMarkup(s.byId, s.by, s.byHandle)}</p>
        <button class="popup-link" onclick="window.cmSelect('${esc(s.id)}')">View site →</button>
      </div>
    `);
    m.on("click", () => select(s.id));
    markers[s.id] = m;
  });

  const nonDustbin = sites.filter(s => s.category !== "dustbin");
  $("reportedCount").textContent = nonDustbin.length;
  $("cleanedCount").textContent = nonDustbin.filter(s => s.status === "cleaned").length;
  $("uncleanedCount").textContent = nonDustbin.filter(s => s.status !== "cleaned").length;
}
window.cmSelect = select;

/* --- Handle Search (Works logged-in or logged-out across all devices) --- */
async function runHandleSearch() {
  const raw = $("handleSearchInput").value;
  const q = cleanHandle(raw);
  if (!q) return toast("Enter a @handle to search.");

  // Refresh profiles & sites from Supabase first so latest handles appear everywhere
  if (supabaseClient) await loadSitesFromSupabase();

  activeSearchHandle = q;
  highlightedUserIds = new Set();
  highlightedPinIds = new Set();

  Object.entries(profilesMap).forEach(([uidKey, p]) => {
    const h = cleanHandle(p.handle);
    if (h === q || h.endsWith("." + q)) {
      highlightedUserIds.add(uidKey);
    }
  });

  let pinsTouched = 0;
  let updatesCount = 0;
  let cleanupsCount = 0;
  const matchedPins = [];

  sites.forEach(s => {
    const pinHandle = cleanHandle(profilesMap[s.byId]?.handle || s.byHandle);
    const pinCreatedMatch =
      (s.byId && highlightedUserIds.has(s.byId)) ||
      pinHandle === q ||
      pinHandle.endsWith("." + q);

    const matchingUpdates = (s.history || []).filter(h => {
      const updHandle = cleanHandle(profilesMap[h.byId]?.handle || h.byHandle);
      return (h.byId && highlightedUserIds.has(h.byId)) ||
        updHandle === q ||
        updHandle.endsWith("." + q);
    });

    updatesCount += matchingUpdates.length;
    cleanupsCount += matchingUpdates.filter(h => h.type === "cleanup" || h.condition === "cleaned").length;

    if (pinCreatedMatch || matchingUpdates.length > 0) {
      highlightedPinIds.add(s.id);
      pinsTouched += 1;
      matchedPins.push(s);
    }
  });

  $("clearHandleBtn").classList.remove("hidden");
  const banner = $("handleResultBanner");
  banner.classList.remove("hidden");
  banner.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
      <div><b>Handle Results: @${esc(q)}</b> <span class="hint">(Click a pin chip or map pin to inspect highlighted rows)</span></div>
    </div>
    <div class="handle-stats">
      <div class="mini-stat"><strong>${pinsTouched}</strong><span>Pins contributed</span></div>
      <div class="mini-stat"><strong>${updatesCount}</strong><span>Site updates</span></div>
      <div class="mini-stat"><strong>${cleanupsCount}</strong><span>Cleanups logged</span></div>
    </div>
    <div class="pin-chip-list">
      ${matchedPins.length
        ? matchedPins.map(p => `<button type="button" class="pin-chip" onclick="window.cmFocusPin('${esc(p.id)}')">📍 ${esc(p.name)} (${p.status === "cleaned" ? "Cleaned" : "Not cleaned"})</button>`).join("")
        : `<span class="hint">No pins matched @${esc(q)} yet.</span>`
      }
    </div>
  `;

  render();
  if (selected && highlightedPinIds.has(selected)) select(selected);
}

window.cmFocusPin = function (pinId) {
  const s = sites.find(x => x.id === pinId);
  if (!s) return;
  map.setView([s.lat, s.lng], 16);
  select(pinId);
  if (markers[pinId]) markers[pinId].openPopup();
};

function clearHandleSearch() {
  activeSearchHandle = null;
  highlightedUserIds.clear();
  highlightedPinIds.clear();
  $("handleSearchInput").value = "";
  $("clearHandleBtn").classList.add("hidden");
  $("handleResultBanner").classList.add("hidden");
  render();
  if (selected) select(selected);
}

/* --- Pin Creation & Address --- */
function setPoint(ll) {
  draftPoint = ll;
  if (!draftMarker) {
    draftMarker = L.marker(ll, { draggable: true }).addTo(map);
    draftMarker.on("dragend", () => { draftPoint = draftMarker.getLatLng(); addressLookup(); });
  } else {
    draftMarker.setLatLng(ll);
  }
  addressLookup();
}

async function addressLookup() {
  if (!draftPoint) return;
  $("coords").textContent = `${draftPoint.lat.toFixed(6)}, ${draftPoint.lng.toFixed(6)}`;
  $("address").value = "Looking up approximate address…";
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${draftPoint.lat}&lon=${draftPoint.lng}`, {
      headers: { "Accept-Language": "en" }
    });
    if (!r.ok) throw Error();
    const d = await r.json();
    $("address").value = d.display_name || "Address unavailable. Enter local area above.";
  } catch (e) {
    $("address").value = "Address lookup unavailable. Enter village / ward / local area above.";
  }
}

function start() {
  placing = true;
  $("pinForm").classList.remove("hidden");
  $("placeHint").textContent = "Click the map to place the pin. Drag the marker to adjust before saving.";
  toast("Click the map to choose a location.");
}

function cancelPin() {
  placing = false;
  draftPoint = null;
  if (draftMarker) { map.removeLayer(draftMarker); draftMarker = null; }
  $("pinForm").reset();
  $("preview").innerHTML = "";
  $("pinForm").classList.add("hidden");
  $("coords").textContent = "Not selected";
  $("address").value = "";
  $("placeHint").textContent = "After selecting this option, click the map to place the pin. You can move it before saving.";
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
  const { error } = await supabaseClient.storage.from(PHOTO_BUCKET).upload(filePath, blob, { contentType: "image/jpeg", upsert: false });
  if (error) throw error;
  return supabaseClient.storage.from(PHOTO_BUCKET).getPublicUrl(filePath).data.publicUrl;
}

/* --- Load Sites, Updates, and All Public Profiles from Supabase --- */
async function loadSitesFromSupabase() {
  if (!supabaseClient) return;
  const [
    { data: siteRows, error: siteErr },
    { data: updateRows, error: updErr },
    { data: profRows },
    { data: verRows }
  ] = await Promise.all([
    supabaseClient.from("sites").select("*").order("created_at", { ascending: true }),
    supabaseClient.from("site_updates").select("*").order("created_at", { ascending: true }),
    supabaseClient.from("profiles").select("*"),
    supabaseClient.from("verified_contributors").select("*")
  ]);

  if (siteErr || updErr) { toast("Could not load shared pins."); return; }

  verifiedMap = {};
  (verRows || []).forEach(v => { verifiedMap[v.user_id] = v; });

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
  profilesMap = freshProfiles;
  saveJson(PROFILES_KEY, profilesMap);

  const historyBySite = {};
  (updateRows || []).forEach(u => {
    const ts = new Date(u.created_at).getTime();
    const liveProf = u.submitted_by ? profilesMap[u.submitted_by] : null;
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

  sites = (siteRows || []).map(row => {
    const ts = new Date(row.created_at).getTime();
    const liveProf = row.submitted_by ? profilesMap[row.submitted_by] : null;
    const hist = historyBySite[row.id] || [];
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
      history: hist
    };
  });

  render();
  renderContributionsTable();
  if (selected && sites.some(x => x.id === selected)) select(selected);
}

function isRowHighlighted(item) {
  if (!activeSearchHandle) return false;
  const itemHandle = cleanHandle(profilesMap[item.byId]?.handle || item.byHandle);
  return (item.byId && highlightedUserIds.has(item.byId)) ||
    itemHandle === activeSearchHandle ||
    itemHandle.endsWith("." + activeSearchHandle);
}

function historyMarkup(s) {
  return (s.history || []).slice().sort((a, b) => (b.created || 0) - (a.created || 0)).map(h => {
    const hi = isRowHighlighted(h) ? "highlighted-row" : "";
    const statusText = h.type === "cleanup"
      ? "Before / Mid / After cleanup logged"
      : (h.condition === "cleaned" ? "Status update: Site is clean (remained clean)" : "Status update: Not cleaned");
    const stageImgs = h.stages
      ? `<div class="history-images">
          <figure><img src="${esc(h.stages.before)}" alt="Before"><figcaption>Before</figcaption></figure>
          <figure><img src="${esc(h.stages.mid)}" alt="Mid"><figcaption>Mid</figcaption></figure>
          <figure><img src="${esc(h.stages.after)}" alt="After"><figcaption>After</figcaption></figure>
        </div>`
      : (h.photo ? `<img class="history-photo" src="${esc(h.photo)}" alt="Site photograph">` : "");
    return `<div class="history-item ${hi}"><h4>${esc(h.title)}</h4><p>${esc(statusText)} · By ${authorMarkup(h.byId, h.by, h.byHandle)} · ${esc(h.time)}</p>${stageImgs}</div>`;
  }).join("");
}

function pinShareUrl(pinId) {
  return `${location.origin}${location.pathname}?pin=${encodeURIComponent(pinId)}`;
}

function select(id) {
  const s = sites.find(x => x.id === id);
  if (!s) return;
  selected = id;
  $("status").textContent = s.status === "cleaned" ? "Cleaned" : "Not cleaned";
  $("status").className = "pill " + (s.status === "cleaned" ? "future" : "");

  $("details").innerHTML = `
    <h3>${esc(s.name)}</h3>
    <p>${daysStatusBadge(s)}</p>
    <p><b>Type:</b> ${esc(labels[s.category])}</p>
    <p><b>Landmark:</b> ${esc(s.landmark || "Not provided")}</p>
    <p><b>Village / ward / area:</b> ${esc(s.area || "Not provided")}</p>
    <p><b>Address:</b> ${esc(s.address || "Not available")}</p>
    <p><b>Coordinates:</b> ${s.lat.toFixed(6)}, ${s.lng.toFixed(6)}</p>
    <p><b>Created by:</b> ${authorMarkup(s.byId, s.by, s.byHandle)}</p>
    <p><b>Created:</b> ${esc(s.created)}</p>
    ${s.photo ? `<img class="history-photo" src="${esc(s.photo)}" alt="Initial location photo">` : ""}
    <div class="detail-actions">
      <button class="small-btn" type="button" id="updateSite">＋ Update site status</button>
      <button class="small-btn" type="button" id="recordCleanup">🧹 Before / Mid / After</button>
      <button class="small-btn" type="button" id="sharePinBtn">🔗 Share pin</button>
    </div>
    <h3>Site history (newest first)</h3>
    ${historyMarkup(s) || '<p class="hint">No updates yet.</p>'}
  `;

  $("updateSite").onclick = () => openUpdate(s.id);
  $("recordCleanup").onclick = () => openCleanup(s.id);
  $("sharePinBtn").onclick = async () => {
    const url = pinShareUrl(s.id);
    try { await navigator.clipboard.writeText(url); toast("Pin link copied: " + url); }
    catch (e) { prompt("Copy pin link:", url); }
  };
}

function openUpdate(id) {
  updateId = id;
  const s = sites.find(x => x.id === id);
  $("cleanupWrap").classList.add("hidden");
  $("updateTitle").textContent = "Status update: " + s.name;
  $("updateForm").reset();
  $("updatePreview").innerHTML = "";
  $("updateWrap").classList.remove("hidden");
  $("updateWrap").scrollIntoView({ behavior: "smooth", block: "center" });
}
function closeUpdate() {
  updateId = null;
  $("updateForm").reset();
  $("updatePreview").innerHTML = "";
  $("updateWrap").classList.add("hidden");
}

function openCleanup(id) {
  cleanupId = id;
  const s = sites.find(x => x.id === id);
  $("updateWrap").classList.add("hidden");
  $("cleanupTitle").textContent = "Before / Mid / After cleanup: " + s.name;
  $("cleanupForm").reset();
  $("cleanupPreview").innerHTML = "";
  $("cleanupWrap").classList.remove("hidden");
  $("cleanupWrap").scrollIntoView({ behavior: "smooth", block: "center" });
}
function closeCleanup() {
  cleanupId = null;
  $("cleanupForm").reset();
  $("cleanupPreview").innerHTML = "";
  $("cleanupWrap").classList.add("hidden");
}

function activeActorMeta() {
  if (currentUser) {
    const prof = profilesMap[currentUser.id] || {};
    const name = prof.displayName || currentUser.user_metadata?.full_name || currentUser.email?.split("@")[0] || "Contributor";
    return { id: currentUser.id, name, handle: cleanHandle(prof.handle) };
  }
  return { id: null, name: "Community contributor", handle: "" };
}

$("sitePhoto").addEventListener("change", async () => {
  const f = $("sitePhoto").files[0];
  $("preview").innerHTML = "";
  if (f) try { $("preview").innerHTML = `<img src="${await imageData(f)}" alt="Photo preview">`; } catch (e) { toast(e.message); }
});

$("pinForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (!draftPoint) return toast("Select a location on the map first.");
  const file = $("sitePhoto").files[0];
  if (!file) return toast("A photo is required.");

  try {
    const compressed = await imageData(file);
    const name = $("name").value.trim(), category = $("category").value;
    const landmark = $("landmark").value.trim(), area = $("area").value.trim(), address = $("address").value.trim();
    const actor = activeActorMeta();
    const nowTs = Date.now();

    if (supabaseClient) {
      if (!currentUser) return toast("Sign in with Google to publish shared pins.");
      const pinId = uid();
      const photoUrl = await uploadPhotoToSupabase(compressed, currentUser.id);
      const { error: insErr } = await supabaseClient.from("sites").insert({
        id: pinId, name, category, landmark, area, address,
        lat: draftPoint.lat, lng: draftPoint.lng,
        initial_photo_path: photoUrl, status: "reported",
        submitted_by: currentUser.id, submitted_by_name: actor.name, submitted_by_handle: actor.handle
      });
      if (insErr) throw insErr;
      await supabaseClient.from("site_updates").insert({
        site_id: pinId, update_kind: "condition", condition: "reported", photo_path: photoUrl,
        submitted_by: currentUser.id, submitted_by_name: actor.name, submitted_by_handle: actor.handle
      });
      cancelPin();
      await loadSitesFromSupabase();
      select(pinId);
      map.setView([draftPoint.lat, draftPoint.lng], 16);
      toast("Pin published.");
    } else {
      const s = {
        id: uid(), name, category, landmark, area, address,
        lat: draftPoint.lat, lng: draftPoint.lng, photo: compressed,
        by: actor.name, byHandle: actor.handle, byId: actor.id,
        created: timeStr(nowTs), createdTs: nowTs,
        status: "reported", history: []
      };
      sites.push(s);
      saveJson(SITES_KEY, sites);
      cancelPin();
      render();
      renderContributionsTable();
      select(s.id);
      map.setView([s.lat, s.lng], 16);
      toast("Pin saved.");
    }
  } catch (err) { toast(err.message || "Could not save pin."); }
});

$("updatePhoto").addEventListener("change", async () => {
  const f = $("updatePhoto").files[0];
  $("updatePreview").innerHTML = "";
  if (f) try { $("updatePreview").innerHTML = `<img src="${await imageData(f, 1200, .68)}" alt="Update preview">`; } catch (e) { toast(e.message); }
});

$("updateForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (!updateId) return;
  const file = $("updatePhoto").files[0];
  if (!file) return toast("Choose a photograph.");
  const s = sites.find(x => x.id === updateId);
  if (!s) return;

  try {
    const condition = $("updateCondition").value;
    const compressed = await imageData(file, 1200, .68);
    const actor = activeActorMeta();
    const nowTs = Date.now();

    if (supabaseClient) {
      if (!currentUser) return toast("Sign in with Google to post updates.");
      const photoUrl = await uploadPhotoToSupabase(compressed, currentUser.id);
      const { error: updErr } = await supabaseClient.from("site_updates").insert({
        site_id: s.id, update_kind: "condition", condition, photo_path: photoUrl,
        submitted_by: currentUser.id, submitted_by_name: actor.name, submitted_by_handle: actor.handle
      });
      if (updErr) throw updErr;
      await supabaseClient.from("sites").update({ status: condition }).eq("id", s.id);
      const id = s.id;
      closeUpdate();
      await loadSitesFromSupabase();
      select(id);
      toast("Site status update published.");
    } else {
      s.history = s.history || [];
      s.history.push({
        id: uid("UP-"), type: "condition", title: "Site condition update",
        condition, photo: compressed, by: actor.name, byHandle: actor.handle, byId: actor.id,
        time: timeStr(nowTs), created: nowTs
      });
      s.status = condition;
      saveJson(SITES_KEY, sites);
      const id = s.id;
      closeUpdate();
      render();
      renderContributionsTable();
      select(id);
      toast("Site status update saved.");
    }
  } catch (err) { toast(err.message || "Could not save update."); }
});

$("cleanupForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (!cleanupId) return;
  const bFile = $("beforePhoto").files[0], mFile = $("midPhoto").files[0], aFile = $("afterPhoto").files[0];
  if (!bFile || !mFile || !aFile) return toast("Before, Mid, and After photos are all required.");
  const s = sites.find(x => x.id === cleanupId);
  if (!s) return;

  try {
    const [bImg, mImg, aImg] = await Promise.all([
      imageData(bFile, 1200, .68),
      imageData(mFile, 1200, .68),
      imageData(aFile, 1200, .68)
    ]);
    const actor = activeActorMeta();
    const nowTs = Date.now();

    if (supabaseClient) {
      if (!currentUser) return toast("Sign in with Google to log cleanup.");
      const [bUrl, mUrl, aUrl] = await Promise.all([
        uploadPhotoToSupabase(bImg, currentUser.id),
        uploadPhotoToSupabase(mImg, currentUser.id),
        uploadPhotoToSupabase(aImg, currentUser.id)
      ]);
      await supabaseClient.from("site_updates").insert({
        site_id: s.id, update_kind: "cleanup", stage: "after", condition: "cleaned", photo_path: aUrl,
        stages: { before: bUrl, mid: mUrl, after: aUrl },
        actor_label: $("actor")?.value || "",
        submitted_by: currentUser.id, submitted_by_name: actor.name, submitted_by_handle: actor.handle
      });
      await supabaseClient.from("sites").update({ status: "cleaned" }).eq("id", s.id);
      const id = s.id;
      closeCleanup();
      await loadSitesFromSupabase();
      select(id);
      toast("Before / Mid / After cleanup published.");
    } else {
      s.history = s.history || [];
      s.history.push({
        id: uid("CL-"), type: "cleanup", title: "Before / Mid / After cleanup",
        condition: "cleaned", photo: aImg, stages: { before: bImg, mid: mImg, after: aImg },
        by: actor.name, byHandle: actor.handle, byId: actor.id,
        time: timeStr(nowTs), created: nowTs
      });
      s.status = "cleaned";
      saveJson(SITES_KEY, sites);
      const id = s.id;
      closeCleanup();
      render();
      renderContributionsTable();
      select(id);
      toast("Cleanup record saved.");
    }
  } catch (err) { toast(err.message || "Could not save cleanup."); }
});

/* --- My Contributions (Strictly Login-Gated & Filtered to Logged-In Account) --- */
function collectUserContributionRows() {
  if (!currentUser) return [];

  // Include currentUser.id plus any workers linked under currentUser (if organization)
  const allowedUserIds = new Set([currentUser.id]);
  Object.entries(profilesMap).forEach(([uidKey, p]) => {
    if (p.parentOrgId === currentUser.id) allowedUserIds.add(uidKey);
  });

  const rows = [];
  sites.forEach(s => {
    if (s.byId && allowedUserIds.has(s.byId)) {
      const hName = profilesMap[s.byId]?.handle || s.byHandle;
      rows.push({
        id: s.id,
        locationName: s.name,
        lat: s.lat.toFixed(6),
        lng: s.lng.toFixed(6),
        pinLink: pinShareUrl(s.id),
        imageLink: s.photo || "",
        thumb: s.photo || "",
        handle: hName ? `@${hName}` : s.by,
        stage: "Initial Pin",
        time: s.created
      });
    }
    (s.history || []).forEach(h => {
      if (h.byId && allowedUserIds.has(h.byId)) {
        const hName = profilesMap[h.byId]?.handle || h.byHandle;
        rows.push({
          id: h.id || s.id,
          locationName: s.name,
          lat: s.lat.toFixed(6),
          lng: s.lng.toFixed(6),
          pinLink: pinShareUrl(s.id),
          imageLink: h.photo || h.stages?.after || "",
          thumb: h.photo || h.stages?.after || "",
          handle: hName ? `@${hName}` : h.by,
          stage: h.type === "cleanup" ? "Before/Mid/After" : (h.condition === "cleaned" ? "Cleaned" : "Not cleaned"),
          time: h.time
        });
      }
    });
  });
  return rows;
}

function renderContributionsTable() {
  const section = $("contributionsSection");
  const box = $("contributionsTableContainer");

  if (!currentUser) {
    if (section) section.classList.add("hidden");
    $("contribCountPill").textContent = "Sign in required";
    box.innerHTML = `<p class="hint">Sign in with Google to view your private contributions and export cards or sheets.</p>`;
    return;
  }

  if (section) section.classList.remove("hidden");
  const rows = collectUserContributionRows();
  $("contribCountPill").textContent = `${rows.length} items`;

  if (!rows.length) {
    box.innerHTML = `<p class="hint">No contributions recorded under your account yet.</p>`;
    return;
  }

  box.innerHTML = `
    <table class="contrib-table">
      <thead>
        <tr>
          <th>Select</th>
          <th>Photo</th>
          <th>Location</th>
          <th>Coordinates</th>
          <th>Handle</th>
          <th>Links</th>
        </tr>
      </thead>
      <tbody>
        ${rows.map((r, idx) => `
          <tr>
            <td><input type="checkbox" class="contrib-check" data-idx="${idx}"></td>
            <td>${r.thumb ? `<img class="contrib-thumb" src="${esc(r.thumb)}" alt="Thumb">` : "—"}</td>
            <td><b>${esc(r.locationName)}</b><br><span class="hint">${esc(r.stage)} · ${esc(r.time)}</span></td>
            <td>${esc(r.lat)}, ${esc(r.lng)}</td>
            <td>${esc(r.handle)}</td>
            <td>
              <a href="${esc(r.pinLink)}" target="_blank" rel="noopener">Pin</a>
              ${r.imageLink ? ` · <a href="${esc(r.imageLink)}" target="_blank" rel="noopener">Image</a>` : ""}
            </td>
          </tr>
        `).join("")}
      </tbody>
    </table>
  `;

  document.querySelectorAll(".contrib-check").forEach(cb => {
    cb.addEventListener("change", () => {
      const checked = document.querySelectorAll(".contrib-check:checked");
      if (checked.length > MAX_CARD_ROWS) {
        cb.checked = false;
        toast(`You can select at most ${MAX_CARD_ROWS} rows for a social media card.`);
      }
    });
  });
}

function getSelectedContributionRows() {
  if (!currentUser) return [];
  const all = collectUserContributionRows();
  const idxs = Array.from(document.querySelectorAll(".contrib-check:checked")).map(el => Number(el.dataset.idx));
  return idxs.map(i => all[i]).filter(Boolean);
}

$("makeCardBtn").onclick = async () => {
  if (!currentUser) return toast("Sign in first.");
  const picked = getSelectedContributionRows();
  if (!picked.length) return toast("Check 1 to 4 rows first to create a card.");
  if (picked.length > MAX_CARD_ROWS) return toast(`Select up to ${MAX_CARD_ROWS} rows for a social media card.`);

  const canvas = $("shareCardCanvas");
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#f4faf6";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = "#16784b";
  ctx.fillRect(0, 0, canvas.width, 130);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 42px system-ui, sans-serif";
  ctx.fillText("CleanMap — Proof of Work", 44, 72);
  ctx.font = "22px system-ui, sans-serif";
  ctx.fillText("Clean Streets. Clean Feed.", 44, 108);

  let y = 175;
  for (const item of picked) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(44, y, canvas.width - 88, 190);
    ctx.strokeStyle = "#d5e8dc";
    ctx.lineWidth = 2;
    ctx.strokeRect(44, y, canvas.width - 88, 190);

    if (item.thumb) {
      try {
        const img = await new Promise((res, rej) => {
          const im = new Image();
          im.crossOrigin = "anonymous";
          im.onload = () => res(im);
          im.onerror = rej;
          im.src = item.thumb;
        });
        ctx.drawImage(img, 62, y + 18, 190, 154);
      } catch (e) {}
    }

    ctx.fillStyle = "#18251f";
    ctx.font = "bold 26px system-ui, sans-serif";
    ctx.fillText(item.locationName.slice(0, 34), 274, y + 54);
    ctx.fillStyle = "#53645a";
    ctx.font = "20px system-ui, sans-serif";
    ctx.fillText(`${item.handle} · ${item.stage}`, 274, y + 92);
    ctx.fillText(`${item.lat}, ${item.lng}`, 274, y + 126);
    ctx.fillStyle = "#16784b";
    ctx.font = "18px system-ui, sans-serif";
    ctx.fillText(item.pinLink.slice(0, 48), 274, y + 160);
    y += 210;
  }

  $("cardOutputWrap").classList.remove("hidden");
  $("downloadCardLink").href = canvas.toDataURL("image/png");
  toast("Social media card generated.");
};

function triggerDownload(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

$("exportJsonBtn").onclick = () => {
  const picked = getSelectedContributionRows();
  if (!picked.length) return toast("Check at least one row to export.");
  triggerDownload("cleanmap-contributions.json", JSON.stringify(picked, null, 2), "application/json");
};

$("exportCsvBtn").onclick = () => {
  const picked = getSelectedContributionRows();
  if (!picked.length) return toast("Check at least one row to export.");
  const headers = ["locationName", "lat", "lng", "pinLink", "imageLink", "handle", "stage", "time"];
  const lines = [
    headers.join(","),
    ...picked.map(r => headers.map(h => `"${String(r[h] ?? "").replace(/"/g, '""')}"`).join(","))
  ];
  triggerDownload("cleanmap-contributions.csv", lines.join("\n"), "text/csv;charset=utf-8;");
};

$("exportPdfBtn").onclick = () => {
  const picked = getSelectedContributionRows();
  if (!picked.length) return toast("Check at least one row to export.");
  const win = window.open("", "_blank");
  if (!win) return toast("Allow pop-ups to print/save PDF.");
  win.document.write(`
    <html><head><title>CleanMap Proof of Work</title>
    <style>body{font-family:system-ui,sans-serif;padding:24px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #ccc;padding:8px;font-size:12px;text-align:left}</style></head>
    <body><h2>CleanMap Proof of Work</h2>
    <table><thead><tr><th>Location</th><th>Coordinates</th><th>Handle</th><th>Stage</th><th>Pin Link</th><th>Image Link</th></tr></thead>
    <tbody>${picked.map(r => `<tr><td>${esc(r.locationName)}</td><td>${esc(r.lat)}, ${esc(r.lng)}</td><td>${esc(r.handle)}</td><td>${esc(r.stage)}</td><td>${esc(r.pinLink)}</td><td>${esc(r.imageLink)}</td></tr>`).join("")}</tbody></table>
    <script>window.print();<\/script></body></html>
  `);
  win.document.close();
};

/* --- Profile Synced with Supabase Across Devices --- */
async function loadCurrentUserProfile() {
  if (!supabaseClient || !currentUser) return;
  const { data } = await supabaseClient
    .from("profiles")
    .select("*")
    .eq("user_id", currentUser.id)
    .maybeSingle();

  if (data) {
    profilesMap[currentUser.id] = {
      displayName: data.display_name || "",
      handle: cleanHandle(data.handle),
      role: data.account_role || "citizen",
      orgCategory: data.org_category || "Youth Group",
      orgDetails: data.org_details || "",
      pendingReview: Boolean(data.pending_review),
      verified: Boolean(data.verified),
      parentOrgId: data.parent_org_id || null
    };
    saveJson(PROFILES_KEY, profilesMap);
  }
}

async function fetchOrgWorkersFromSupabase() {
  if (!supabaseClient || !currentUser) return;
  const { data } = await supabaseClient
    .from("organization_workers")
    .select("*")
    .eq("org_user_id", currentUser.id)
    .order("created_at", { ascending: true });

  if (data) {
    orgWorkersList = data.map(w => ({
      id: w.id,
      orgUserId: w.org_user_id,
      orgHandle: w.org_handle,
      workerName: w.worker_name,
      subPrefix: w.sub_prefix,
      fullSubHandle: w.full_sub_handle,
      workerEmail: w.worker_email,
      linkedUserId: w.linked_user_id
    }));
    saveJson(ORG_WORKERS_KEY, orgWorkersList);
  }
}

function renderWorkerRows(orgHandle) {
  const suffix = cleanHandle(orgHandle) || "org";
  $("orgSuffixDisplay").textContent = suffix;
  const box = $("workerListBox");
  box.innerHTML = "";
  const list = orgWorkersList.filter(w => cleanHandle(w.orgHandle) === suffix);
  list.forEach(w => {
    const card = document.createElement("div");
    card.className = "worker-card";
    card.innerHTML = `
      <div><b>@${esc(w.subPrefix)}.${esc(suffix)}</b> · Worker: ${esc(w.workerName)} · Email: ${esc(w.workerEmail)}</div>
      <div class="hint">Status: ${w.linkedUserId ? "Verified & linked" : "Awaiting worker verification"}</div>
    `;
    box.appendChild(card);
  });
}

async function openProfileModal() {
  if (!currentUser) return toast("Sign in with Google first.");
  await loadCurrentUserProfile();
  await fetchOrgWorkersFromSupabase();

  const prof = profilesMap[currentUser.id] || {
    displayName: currentUser.user_metadata?.full_name || "",
    handle: cleanHandle((currentUser.email || "").split("@")[0]),
    role: "citizen",
    orgCategory: "Youth Group",
    orgDetails: "",
    verified: false
  };

  $("authAccountInfo").textContent = `Signed in as ${currentUser.email}`;
  $("profName").value = prof.displayName || "";
  $("profHandle").value = prof.handle || "";
  $("profRole").value = prof.role || "citizen";
  $("orgCategory").value = prof.orgCategory || "Youth Group";
  $("orgDetails").value = prof.orgDetails || "";
  $("orgVerifyStatus").textContent = prof.verified
    ? "Verification status: Verified"
    : (prof.pendingReview ? "Verification status: Submitted for manual review" : "Verification status: Unverified (manual review required after submitting)");

  const isLockedWorker = prof.role === "worker" && prof.verified;
  $("profHandle").disabled = isLockedWorker;
  $("profRole").disabled = isLockedWorker;

  toggleRoleSections();
  renderWorkerRows($("profHandle").value);
  $("profileDialog").showModal();
}

function toggleRoleSections() {
  const role = $("profRole").value;
  $("orgRoleBox").classList.toggle("hidden", role !== "organization");
  $("workerRoleBox").classList.toggle("hidden", role !== "worker");
  $("orgSuffixDisplay").textContent = cleanHandle($("profHandle").value) || "org";
}

$("profRole").addEventListener("change", toggleRoleSections);
$("profHandle").addEventListener("input", () => {
  $("orgSuffixDisplay").textContent = cleanHandle($("profHandle").value) || "org";
});

$("addWorkerBtn").addEventListener("click", () => {
  const orgH = cleanHandle($("profHandle").value);
  if (!orgH) return toast("Enter and save your organisation @handle first.");
  const box = $("workerListBox");
  const formRow = document.createElement("div");
  formRow.className = "worker-card";
  formRow.innerHTML = `
    <input type="text" class="wk-in-name" placeholder="Worker name (e.g. Santhosh)" required>
    <div class="subhandle-preview">@<input type="text" class="wk-in-prefix" placeholder="santhosh" required><span>.${esc(orgH)}</span></div>
    <input type="email" class="wk-in-email" placeholder="Worker Google email" required>
    <input type="password" class="wk-in-pass" placeholder="Worker password" required>
    <button type="button" class="btn primary wk-save-btn">Add worker</button>
  `;
  formRow.querySelector(".wk-save-btn").addEventListener("click", async () => {
    const wName = formRow.querySelector(".wk-in-name").value.trim();
    const wPrefix = cleanHandle(formRow.querySelector(".wk-in-prefix").value);
    const wEmail = formRow.querySelector(".wk-in-email").value.trim().toLowerCase();
    const wPass = formRow.querySelector(".wk-in-pass").value;
    if (!wName || !wPrefix || !wEmail || !wPass) return toast("Fill worker name, sub-handle, email, and password.");

    const fullSubHandle = `${wPrefix}.${orgH}`;
    if (supabaseClient) {
      // Ensure org profile is persisted in Supabase before calling upsert_org_worker
      await supabaseClient.from("profiles").upsert({
        user_id: currentUser.id,
        email: currentUser.email,
        display_name: $("profName").value.trim() || orgH,
        handle: orgH,
        account_role: "organization",
        org_category: $("orgCategory").value,
        org_details: $("orgDetails").value.trim()
      });

      const { data, error } = await supabaseClient.rpc("upsert_org_worker", {
        p_worker_id: null,
        p_worker_name: wName,
        p_worker_code: null,
        p_sub_prefix: wPrefix,
        p_worker_email: wEmail,
        p_plain_password: wPass
      });
      if (error) return toast(error.message);
      await fetchOrgWorkersFromSupabase();
      toast(`Added worker @${data.full_handle || fullSubHandle}`);
    }
    renderWorkerRows(orgH);
  });
  box.appendChild(formRow);
});

$("submitOrgVerifyBtn").addEventListener("click", async () => {
  if (!currentUser) return;
  const proofFile = $("orgProofFile").files[0];
  const orgName = $("profName").value.trim();
  const h = cleanHandle($("profHandle").value);
  if (!orgName || !h) return toast("Enter organisation name and @handle.");
  if (!proofFile) return toast("Upload at least one proof document.");

  try {
    let docUrl = proofFile.name;
    if (supabaseClient) {
      const path = `verifications/${currentUser.id}/${Date.now()}-${proofFile.name}`;
      const { error } = await supabaseClient.storage.from(PHOTO_BUCKET).upload(path, proofFile, { upsert: false });
      if (error) throw error;
      docUrl = path;

      const { error: profErr } = await supabaseClient.from("profiles").upsert({
        user_id: currentUser.id,
        email: currentUser.email,
        display_name: orgName,
        handle: h,
        account_role: "organization",
        org_category: $("orgCategory").value,
        org_details: $("orgDetails").value.trim(),
        proof_doc_path: docUrl,
        pending_review: true,
        updated_at: new Date().toISOString()
      });
      if (profErr) throw profErr;
    }

    await loadSitesFromSupabase();
    $("orgVerifyStatus").textContent = "Verification status: Submitted for manual review";
    toast("Verification request submitted.");
  } catch (err) { toast(err.message); }
});

$("verifyWorkerBtn").addEventListener("click", async () => {
  if (!currentUser) return;
  const fullSub = cleanHandle($("wkFullHandle").value);
  const wEmail = $("wkEmail").value.trim().toLowerCase();
  const wPass = $("wkPassword").value;
  if (!fullSub || !wEmail || !wPass) return toast("Enter sub-handle, email, and password.");

  if (supabaseClient) {
    const { data, error } = await supabaseClient.rpc("verify_and_link_worker", {
      p_full_sub_handle: fullSub,
      p_plain_password: wPass,
      p_entered_email: wEmail
    });
    if (error || !data?.verified) return toast(error?.message || data?.error || "Worker verification failed.");
    await loadSitesFromSupabase();
  }

  $("profHandle").value = fullSub;
  $("profHandle").disabled = true;
  $("profRole").disabled = true;
  toast(`Verified worker @${fullSub}`);
});

$("profileForm").addEventListener("submit", async e => {
  e.preventDefault();
  if (!currentUser) return;
  const existing = profilesMap[currentUser.id] || {};
  const isLockedWorker = existing.role === "worker" && existing.verified;
  const newHandle = isLockedWorker ? existing.handle : cleanHandle($("profHandle").value);
  const newRole = isLockedWorker ? "worker" : $("profRole").value;
  const newName = $("profName").value.trim();
  if (!newName || !newHandle) return toast("Name and @handle are required.");

  try {
    if (supabaseClient) {
      const { error } = await supabaseClient.from("profiles").upsert({
        user_id: currentUser.id,
        email: currentUser.email,
        display_name: newName,
        handle: newHandle,
        account_role: newRole,
        org_category: newRole === "organization" ? $("orgCategory").value : null,
        org_details: newRole === "organization" ? $("orgDetails").value.trim() : null,
        updated_at: new Date().toISOString()
      });
      if (error) {
        if (error.code === "23505") return toast("That @handle is already taken. Choose another.");
        throw error;
      }

      // Backfill handle on this user's existing pins & updates so searches match everywhere
      await Promise.all([
        supabaseClient.from("sites").update({ submitted_by_name: newName, submitted_by_handle: newHandle }).eq("submitted_by", currentUser.id),
        supabaseClient.from("site_updates").update({ submitted_by_name: newName, submitted_by_handle: newHandle }).eq("submitted_by", currentUser.id)
      ]);

      await loadSitesFromSupabase();
    }

    $("profileDialog").close();
    toast(`Profile & @${newHandle} saved across all devices.`);
  } catch (err) {
    toast(err.message || "Could not save profile.");
  }
});

/* --- Event Wiring & Auth --- */
$("handleSearchBtn").onclick = runHandleSearch;
$("handleSearchInput").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); runHandleSearch(); } });
$("clearHandleBtn").onclick = clearHandleSearch;

$("placeBtn").onclick = start;
$("addPinTop").onclick = () => { $("createPanel").scrollIntoView({ behavior: "smooth" }); start(); };
$("cancelPin").onclick = cancelPin;
$("cancelUpdate").onclick = closeUpdate;
$("cancelCleanup").onclick = closeCleanup;
$("filter").onchange = render;
$("profileBtn").onclick = openProfileModal;

$("locateBtn").onclick = () => {
  if (!navigator.geolocation) return toast("Geolocation unavailable");
  navigator.geolocation.getCurrentPosition(p => {
    const ll = [p.coords.latitude, p.coords.longitude];
    map.setView(ll, 16);
    L.circleMarker(ll, { radius: 7, color: "#1767b1", fillColor: "#4da3ff", fillOpacity: .9 }).addTo(map).bindPopup("Your device location").openPopup();
  }, () => toast("Location permission unavailable"), { enableHighAccuracy: true, timeout: 10000 });
};

$("loginBtn").onclick = async () => {
  if (!supabaseClient) { $("loginDialog").showModal(); return; }
  if (currentUser) {
    const { error } = await supabaseClient.auth.signOut();
    if (error) toast(error.message);
    else {
      currentUser = null;
      updateAuthUI(null);
      toast("Signed out.");
    }
    return;
  }
  const { error } = await supabaseClient.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: location.origin + location.pathname }
  });
  if (error) toast(error.message);
};

$("howBtn").onclick = () => $("howDialog").showModal();
document.querySelectorAll("[data-close]").forEach(b => b.onclick = () => $(b.dataset.close).close());
$("year").textContent = new Date().getFullYear();

async function updateAuthUI(session) {
  currentUser = session?.user || null;
  if (currentUser) {
    $("loginBtn").textContent = "Sign out";
    $("loginBtn").title = `Signed in as ${currentUser.email || "user"}`;
    $("profileBtn").classList.remove("hidden");
    await loadCurrentUserProfile();
    renderContributionsTable();
  } else {
    $("loginBtn").textContent = "Sign in with Google";
    $("loginBtn").title = "Sign in with Google";
    $("profileBtn").classList.add("hidden");
    renderContributionsTable();
  }
}

function configureSupabase() {
  const cfg = window.CLEANMAP_SUPABASE || {};
  if (cfg.url && cfg.anonKey && window.supabase) {
    supabaseClient = window.supabase.createClient(cfg.url, cfg.anonKey);
    supabaseClient.auth.getSession().then(({ data }) => updateAuthUI(data.session));
    supabaseClient.auth.onAuthStateChange((_event, session) => updateAuthUI(session));
  } else {
    $("loginBtn").title = "Supabase configuration required. Demo mode.";
  }
}

init();
})();
