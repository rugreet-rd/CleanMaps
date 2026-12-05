/* CleanMap Pin Actions: Create pins, status-only updates & Before/Mid/After cleanups */
(() => {
"use strict";
const { $, uid, toast, timeStr, cleanHandle, imageData, uploadPhotoToSupabase, saveJson, SITES_KEY } = window.CM;

let placing = false, draftMarker = null, draftPoint = null, updateId = null, cleanupId = null;

function activeActorMeta() {
  const u = window.CM.currentUser;
  if (u) {
    const prof = window.CM.profilesMap[u.id] || {};
    const name = prof.displayName || u.user_metadata?.full_name || u.email?.split("@")[0] || "Contributor";
    return { id: u.id, name, handle: cleanHandle(prof.handle) };
  }
  return { id: null, name: "Community contributor", handle: "" };
}

function setPoint(ll) {
  const map = window.CM.map;
  if (!map) return;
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

function startPlacing() {
  placing = true;
  $("pinForm").classList.remove("hidden");
  $("placeHint").textContent = "Click the map to place the pin. Drag the marker to adjust before saving.";
  toast("Click the map to choose a location.");
}

function cancelPin() {
  placing = false;
  draftPoint = null;
  if (draftMarker && window.CM.map) { window.CM.map.removeLayer(draftMarker); draftMarker = null; }
  $("pinForm").reset();
  $("preview").innerHTML = "";
  $("pinForm").classList.add("hidden");
  $("coords").textContent = "Not selected";
  $("address").value = "";
  $("placeHint").textContent = "After selecting this option, click the map to place the pin. You can move it before saving.";
}

function openUpdate(id) {
  updateId = id;
  cleanupId = null;
  $("cleanupWrap").classList.add("hidden");
  const s = window.CM.sites.find(x => x.id === id);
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
  updateId = null;
  $("updateWrap").classList.add("hidden");
  const s = window.CM.sites.find(x => x.id === id);
  $("cleanupTitle").textContent = "Before / Mid / After cleanup: " + s.name;
  $("cleanupForm").reset();
  $("cleanupWrap").classList.remove("hidden");
  $("cleanupWrap").scrollIntoView({ behavior: "smooth", block: "center" });
}
function closeCleanup() {
  cleanupId = null;
  $("cleanupForm").reset();
  $("cleanupWrap").classList.add("hidden");
}

document.addEventListener("DOMContentLoaded", () => {
  if (!$("pinForm")) return;

  window.CM.map?.on("click", e => { if (placing) setPoint(e.latlng); });
  window.CM.on("pin:selected", s => {
    $("updateSite").onclick = () => openUpdate(s.id);
    $("recordCleanup").onclick = () => openCleanup(s.id);
  });

  $("placeBtn").onclick = startPlacing;
  $("addPinTop").onclick = () => { $("createPanel").scrollIntoView({ behavior: "smooth" }); startPlacing(); };
  $("cancelPin").onclick = cancelPin;
  $("cancelUpdate").onclick = closeUpdate;
  $("cancelCleanup").onclick = closeCleanup;

  $("sitePhoto").addEventListener("change", async () => {
    const f = $("sitePhoto").files[0];
    $("preview").innerHTML = "";
    if (f) try { $("preview").innerHTML = `<img src="${await imageData(f)}" alt="Preview">`; } catch (e) { toast(e.message); }
  });

  $("updatePhoto").addEventListener("change", async () => {
    const f = $("updatePhoto").files[0];
    $("updatePreview").innerHTML = "";
    if (f) try { $("updatePreview").innerHTML = `<img src="${await imageData(f, 1200, .68)}" alt="Preview">`; } catch (e) { toast(e.message); }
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

      if (window.CM.supabase) {
        if (!window.CM.currentUser) return toast("Sign in with Google to publish shared pins.");
        const pinId = uid();
        const photoUrl = await uploadPhotoToSupabase(compressed, window.CM.currentUser.id);
        const { error: insErr } = await window.CM.supabase.from("sites").insert({
          id: pinId, name, category, landmark, area, address,
          lat: draftPoint.lat, lng: draftPoint.lng,
          initial_photo_path: photoUrl, status: "reported",
          submitted_by: window.CM.currentUser.id, submitted_by_name: actor.name, submitted_by_handle: actor.handle
        });
        if (insErr) throw insErr;
        await window.CM.supabase.from("site_updates").insert({
          site_id: pinId, update_kind: "condition", condition: "reported", photo_path: photoUrl,
          submitted_by: window.CM.currentUser.id, submitted_by_name: actor.name, submitted_by_handle: actor.handle
        });
        cancelPin();
        await window.CM.loadAllData();
        window.CM.focusPin(pinId);
        toast("Pin published.");
      } else {
        const s = {
          id: uid(), name, category, landmark, area, address,
          lat: draftPoint.lat, lng: draftPoint.lng, photo: compressed,
          by: actor.name, byHandle: actor.handle, byId: actor.id,
          created: timeStr(nowTs), createdTs: nowTs, status: "reported", history: []
        };
        window.CM.sites.push(s);
        saveJson(SITES_KEY, window.CM.sites);
        cancelPin();
        window.CM.renderMap();
        window.CM.focusPin(s.id);
        toast("Pin saved.");
      }
    } catch (err) { toast(err.message || "Could not save pin."); }
  });

  $("updateForm").addEventListener("submit", async e => {
    e.preventDefault();
    if (!updateId) return;
    const file = $("updatePhoto").files[0];
    if (!file) return toast("Choose a photograph.");
    const s = window.CM.sites.find(x => x.id === updateId);
    if (!s) return;

    try {
      const condition = $("updateCondition").value;
      const compressed = await imageData(file, 1200, .68);
      const actor = activeActorMeta();
      const nowTs = Date.now();

      if (window.CM.supabase) {
        if (!window.CM.currentUser) return toast("Sign in with Google to post updates.");
        const photoUrl = await uploadPhotoToSupabase(compressed, window.CM.currentUser.id);
        const { error: updErr } = await window.CM.supabase.from("site_updates").insert({
          site_id: s.id, update_kind: "condition", condition, photo_path: photoUrl,
          submitted_by: window.CM.currentUser.id, submitted_by_name: actor.name, submitted_by_handle: actor.handle
        });
        if (updErr) throw updErr;
        await window.CM.supabase.from("sites").update({ status: condition }).eq("id", s.id);
        const id = s.id;
        closeUpdate();
        await window.CM.loadAllData();
        window.CM.selectPin(id);
        toast("Site status update published.");
      } else {
        s.history = s.history || [];
        s.history.push({
          id: uid("UP-"), type: "condition", title: "Site condition update",
          condition, photo: compressed, by: actor.name, byHandle: actor.handle, byId: actor.id,
          time: timeStr(nowTs), created: nowTs
        });
        s.status = condition;
        saveJson(SITES_KEY, window.CM.sites);
        const id = s.id;
        closeUpdate();
        window.CM.renderMap();
        window.CM.selectPin(id);
        toast("Site status update saved.");
      }
    } catch (err) { toast(err.message || "Could not save update."); }
  });

  $("cleanupForm").addEventListener("submit", async e => {
    e.preventDefault();
    if (!cleanupId) return;
    const bFile = $("beforePhoto").files[0], mFile = $("midPhoto").files[0], aFile = $("afterPhoto").files[0];
    if (!bFile || !mFile || !aFile) return toast("Before, Mid, and After photos are all required.");
    const s = window.CM.sites.find(x => x.id === cleanupId);
    if (!s) return;

    try {
      const [bImg, mImg, aImg] = await Promise.all([
        imageData(bFile, 1200, .68), imageData(mFile, 1200, .68), imageData(aFile, 1200, .68)
      ]);
      const actor = activeActorMeta();
      const nowTs = Date.now();

      if (window.CM.supabase) {
        if (!window.CM.currentUser) return toast("Sign in with Google to log cleanup.");
        const [bUrl, mUrl, aUrl] = await Promise.all([
          uploadPhotoToSupabase(bImg, window.CM.currentUser.id),
          uploadPhotoToSupabase(mImg, window.CM.currentUser.id),
          uploadPhotoToSupabase(aImg, window.CM.currentUser.id)
        ]);
        await window.CM.supabase.from("site_updates").insert({
          site_id: s.id, update_kind: "cleanup", stage: "after", condition: "cleaned", photo_path: aUrl,
          stages: { before: bUrl, mid: mUrl, after: aUrl },
          actor_label: $("actor")?.value || "",
          submitted_by: window.CM.currentUser.id, submitted_by_name: actor.name, submitted_by_handle: actor.handle
        });
        await window.CM.supabase.from("sites").update({ status: "cleaned" }).eq("id", s.id);
        const id = s.id;
        closeCleanup();
        await window.CM.loadAllData();
        window.CM.selectPin(id);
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
        saveJson(SITES_KEY, window.CM.sites);
        const id = s.id;
        closeCleanup();
        window.CM.renderMap();
        window.CM.selectPin(id);
        toast("Cleanup record saved.");
      }
    } catch (err) { toast(err.message || "Could not save cleanup."); }
  });
});
})();
