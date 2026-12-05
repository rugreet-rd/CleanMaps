/* CleanMap Handle Search: Search @handle across devices, show stats & highlight pins */
(() => {
"use strict";
const { $, esc, cleanHandle, toast } = window.CM;

async function runSearch() {
  const q = cleanHandle($("handleSearchInput")?.value);
  if (!q) return toast("Enter a @handle to search.");

  if (window.CM.supabase) await window.CM.loadAllData();

  const userIds = new Set();
  const pinIds = new Set();

  Object.entries(window.CM.profilesMap).forEach(([uidKey, p]) => {
    const h = cleanHandle(p.handle);
    if (h === q || h.endsWith("." + q)) userIds.add(uidKey);
  });

  let pinsTouched = 0, updatesCount = 0, cleanupsCount = 0;
  const matchedPins = [];

  window.CM.sites.forEach(s => {
    const pinHandle = cleanHandle(window.CM.profilesMap[s.byId]?.handle || s.byHandle);
    const pinMatch = (s.byId && userIds.has(s.byId)) || pinHandle === q || pinHandle.endsWith("." + q);
    const matchingUpdates = (s.history || []).filter(h => {
      const uh = cleanHandle(window.CM.profilesMap[h.byId]?.handle || h.byHandle);
      return (h.byId && userIds.has(h.byId)) || uh === q || uh.endsWith("." + q);
    });
    updatesCount += matchingUpdates.length;
    cleanupsCount += matchingUpdates.filter(h => h.type === "cleanup" || h.condition === "cleaned").length;
    if (pinMatch || matchingUpdates.length > 0) {
      pinIds.add(s.id);
      pinsTouched += 1;
      matchedPins.push(s);
    }
  });

  window.CM.searchState = { activeHandle: q, userIds, pinIds };
  $("clearHandleBtn").classList.remove("hidden");
  const banner = $("handleResultBanner");
  banner.classList.remove("hidden");
  banner.innerHTML = `
    <div><b>Handle Results: @${esc(q)}</b> <span class="hint">(Click a pin or map marker to view highlighted rows)</span></div>
    <div class="handle-stats">
      <div class="mini-stat"><strong>${pinsTouched}</strong><span>Pins contributed</span></div>
      <div class="mini-stat"><strong>${updatesCount}</strong><span>Site updates</span></div>
      <div class="mini-stat"><strong>${cleanupsCount}</strong><span>Cleanups logged</span></div>
    </div>
    <div class="pin-chip-list">
      ${matchedPins.length
        ? matchedPins.map(p => `<button type="button" class="pin-chip" onclick="window.CM.focusPin('${esc(p.id)}')">📍 ${esc(p.name)} (${p.status === "cleaned" ? "Cleaned" : "Not cleaned"})</button>`).join("")
        : `<span class="hint">No pins matched @${esc(q)} yet.</span>`
      }
    </div>
  `;

  window.CM.renderMap?.();
  if (window.CM.selectedPinId && pinIds.has(window.CM.selectedPinId)) {
    window.CM.selectPin?.(window.CM.selectedPinId);
  }
}

function clearSearch() {
  window.CM.searchState = { activeHandle: null, userIds: new Set(), pinIds: new Set() };
  $("handleSearchInput").value = "";
  $("clearHandleBtn").classList.add("hidden");
  $("handleResultBanner").classList.add("hidden");
  window.CM.renderMap?.();
  if (window.CM.selectedPinId) window.CM.selectPin?.(window.CM.selectedPinId);
}

document.addEventListener("DOMContentLoaded", () => {
  if (!$("handleSearchBtn")) return;
  $("handleSearchBtn").onclick = runSearch;
  $("handleSearchInput").addEventListener("keydown", e => {
    if (e.key === "Enter") { e.preventDefault(); runSearch(); }
  });
  $("clearHandleBtn").onclick = clearSearch;
});
})();
