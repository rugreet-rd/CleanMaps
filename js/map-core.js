/* CleanMap Map Core: Leaflet markers, counters, ?pin= share links & location details */
(() => {
"use strict";
const { $, esc, labels, toast, pinShareUrl, daysStatusBadge, authorMarkup } = window.CM;

let map, markers = {};

function markerIcon(site) {
  const { activeHandle, pinIds } = window.CM.searchState;
  const isDimmed = activeHandle && !pinIds.has(site.id);
  const ring = (activeHandle && pinIds.has(site.id))
    ? "outline:3px solid #0b63ce;outline-offset:2px;"
    : "";
  const opacity = isDimmed ? "opacity:0.35;" : "";
  const html = site.category === "dustbin"
    ? `<span style="font-size:25px;${opacity}">🗑️</span>`
    : `<span style="display:block;width:19px;height:19px;border:3px solid white;border-radius:50%;background:${site.status === "cleaned" ? "#16784b" : "#d4473f"};box-shadow:0 1px 6px #0008;${ring}${opacity}"></span>`;
  return L.divIcon({ className: "", html, iconSize: [28, 32], iconAnchor: [14, 16] });
}

function isRowHighlighted(item) {
  const { activeHandle, userIds } = window.CM.searchState;
  if (!activeHandle) return false;
  const h = window.CM.cleanHandle(window.CM.profilesMap[item.byId]?.handle || item.byHandle);
  return (item.byId && userIds.has(item.byId)) || h === activeHandle || h.endsWith("." + activeHandle);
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

function selectPin(id) {
  const s = window.CM.sites.find(x => x.id === id);
  if (!s) return;
  window.CM.selectedPinId = id;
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

  window.CM.emit("pin:selected", s);
  $("sharePinBtn").onclick = async () => {
    const url = pinShareUrl(s.id);
    try { await navigator.clipboard.writeText(url); toast("Pin link copied: " + url); }
    catch (e) { prompt("Copy pin link:", url); }
  };
}

function renderMap() {
  if (!map) return;
  Object.values(markers).forEach(m => map.removeLayer(m));
  markers = {};
  const f = $("filter").value;

  window.CM.sites.filter(s => f === "all" || s.category === f).forEach(s => {
    const m = L.marker([s.lat, s.lng], { icon: markerIcon(s) }).addTo(map);
    m.bindPopup(`
      <div class="site-popup">
        <h3>${esc(s.name)}</h3>
        <p>${esc(labels[s.category])}</p>
        <p>${s.status === "cleaned" ? "Cleaned" : "Not cleaned"}</p>
        <p>${daysStatusBadge(s)}</p>
        <p style="font-size:11px;color:#53645a">By ${authorMarkup(s.byId, s.by, s.byHandle)}</p>
        <button class="popup-link" onclick="window.CM.selectPin('${esc(s.id)}')">View site →</button>
      </div>
    `);
    m.on("click", () => selectPin(s.id));
    markers[s.id] = m;
  });

  const nonDustbin = window.CM.sites.filter(s => s.category !== "dustbin");
  $("reportedCount").textContent = nonDustbin.length;
  $("cleanedCount").textContent = nonDustbin.filter(s => s.status === "cleaned").length;
  $("uncleanedCount").textContent = nonDustbin.filter(s => s.status !== "cleaned").length;
}

window.CM.selectPin = selectPin;
window.CM.renderMap = renderMap;
window.CM.focusPin = id => {
  const s = window.CM.sites.find(x => x.id === id);
  if (!s || !map) return;
  map.setView([s.lat, s.lng], 16);
  selectPin(id);
  if (markers[id]) markers[id].openPopup();
};

document.addEventListener("DOMContentLoaded", async () => {
  if (!$("map")) return;
  map = L.map("map").setView([17.05, 82.15], 7);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);
  window.CM.map = map;

  $("filter").onchange = renderMap;
  $("locateBtn").onclick = () => {
    if (!navigator.geolocation) return toast("Geolocation unavailable");
    navigator.geolocation.getCurrentPosition(p => {
      const ll = [p.coords.latitude, p.coords.longitude];
      map.setView(ll, 16);
      L.circleMarker(ll, { radius: 7, color: "#1767b1", fillColor: "#4da3ff", fillOpacity: .9 })
        .addTo(map).bindPopup("Your device location").openPopup();
    }, () => toast("Location permission unavailable"), { enableHighAccuracy: true, timeout: 10000 });
  };

  window.CM.on("data:loaded", () => {
    renderMap();
    const pinParam = new URLSearchParams(location.search).get("pin");
    if (pinParam && window.CM.sites.some(s => s.id === pinParam)) {
      window.CM.focusPin(pinParam);
    } else if (window.CM.selectedPinId && window.CM.sites.some(s => s.id === window.CM.selectedPinId)) {
      selectPin(window.CM.selectedPinId);
    }
  });

  renderMap();
  if (window.CM.supabase) await window.CM.loadAllData();
});
})();
