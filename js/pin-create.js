(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, CONFIG, STATE, uid, timeStr, cleanHandle, saveJson, toast } = CM;

  async function reverseGeocodeDraft() {
    if (!STATE.draftPoint) return;
    const { lat, lng } = STATE.draftPoint;
    if ($("coordsText")) {
      $("coordsText").textContent = `${lat.toFixed(6)}, ${lng.toFixed(6)} (within 50m GPS)`;
    }
    if ($("pinAddress")) {
      $("pinAddress").value = "Looking up address…";
    }
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}`,
        { headers: { "Accept-Language": "en" } }
      );
      if (!res.ok) throw new Error();
      const data = await res.json();
      if ($("pinAddress")) {
        $("pinAddress").value = data.display_name || "Address unavailable";
      }
      const postcode = data.address?.postcode || "";
      const village = data.address?.village || data.address?.suburb || data.address?.town || "";
      if ($("pinArea") && !$("pinArea").value.trim() && (village || postcode)) {
        $("pinArea").value = [village, postcode].filter(Boolean).join(" - ");
      }
    } catch (_) {
      if ($("pinAddress")) {
        $("pinAddress").value = "Offline / address lookup unavailable";
      }
    }
  }

  CM.setDraftPoint = async function setDraftPoint(latlng, { panForHalfSheet = false } = {}) {
    const map = CM.getMap();
    if (!map) return;

    const targetLat = Number(latlng.lat);
    const targetLng = Number(latlng.lng);

    // Enforce 50m radius from user's live GPS before placing draft marker
    try {
      await CM.verifyWithinRadius(targetLat, targetLng, CONFIG.MAX_GPS_RADIUS_METERS);
    } catch (err) {
      toast(err.message);
      if (STATE.draftMarker && STATE.draftPoint) {
        STATE.draftMarker.setLatLng([STATE.draftPoint.lat, STATE.draftPoint.lng]);
      }
      return;
    }

    STATE.draftPoint = { lat: targetLat, lng: targetLng };

    if (!STATE.draftMarker) {
      STATE.draftMarker = L.marker([STATE.draftPoint.lat, STATE.draftPoint.lng], {
        draggable: true
      }).addTo(map);
      STATE.draftMarker.on("dragend", () => {
        const pos = STATE.draftMarker.getLatLng();
        CM.setDraftPoint(pos, { panForHalfSheet: false });
      });
    } else {
      STATE.draftMarker.setLatLng([STATE.draftPoint.lat, STATE.draftPoint.lng]);
    }

    if (panForHalfSheet) {
      const targetZoom = Math.max(map.getZoom(), 17);
      const pt = map.project([STATE.draftPoint.lat, STATE.draftPoint.lng], targetZoom);
      const offsetPt = L.point(pt.x, pt.y + window.innerHeight * 0.18);
      const adjustedCenter = map.unproject(offsetPt, targetZoom);
      map.setView(adjustedCenter, targetZoom, { animate: true });
    }

    reverseGeocodeDraft();
  };

  CM.openCreatePinAtPoint = async function openCreatePinAtPoint(latlng, opts = { panForHalfSheet: true }) {
    if (latlng) {
      try {
        await CM.verifyWithinRadius(latlng.lat, latlng.lng, CONFIG.MAX_GPS_RADIUS_METERS);
      } catch (err) {
        toast(err.message);
        return;
      }
    }
    STATE.placingPin = true;
    CM.openSheet("createPinSheet", 50);
    if (latlng) {
      await CM.setDraftPoint(latlng, opts);
    }
  };

  CM.cancelDraftPin = function cancelDraftPin(skipSheetClose = false) {
    STATE.placingPin = false;
    STATE.draftPoint = null;
    const map = CM.getMap();
    if (STATE.draftMarker && map) {
      map.removeLayer(STATE.draftMarker);
      STATE.draftMarker = null;
    }
    $("pinForm")?.reset();
    if ($("pinPhotoPreview")) $("pinPhotoPreview").innerHTML = "";
    if ($("coordsText")) $("coordsText").textContent = "Tap map (within 50m) or use + GPS";
    if (!skipSheetClose) {
      CM.closeSheet("createPinSheet");
    }
  };

  function lockCurrentGpsForPin() {
    if (!navigator.geolocation) {
      return toast("GPS is required to create a pin.");
    }
    toast("Locking current GPS coordinates…");
    navigator.geolocation.getCurrentPosition(
      pos => {
        CM.openCreatePinAtPoint(
          { lat: pos.coords.latitude, lng: pos.coords.longitude },
          { panForHalfSheet: true }
        );
      },
      () => toast("Could not get GPS fix. Enable location permission and try again."),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );
  }

  function activeActorMeta() {
    if (STATE.currentUser) {
      const prof = STATE.profilesMap[STATE.currentUser.id] || {};
      const name =
        prof.displayName ||
        STATE.currentUser.user_metadata?.full_name ||
        STATE.currentUser.email?.split("@")[0] ||
        "Contributor";
      return { id: STATE.currentUser.id, name, handle: cleanHandle(prof.handle) };
    }
    return { id: null, name: "Community contributor", handle: "" };
  }

  $("addPinFab")?.addEventListener("click", lockCurrentGpsForPin);
  $("useCurrentGpsBtn")?.addEventListener("click", lockCurrentGpsForPin);
  $("cancelPinBtn")?.addEventListener("click", () => CM.cancelDraftPin(false));

  // Enforce 50m proximity immediately when selecting/capturing site photo
  $("sitePhoto")?.addEventListener("change", async () => {
    const file = $("sitePhoto").files[0];
    if ($("pinPhotoPreview")) $("pinPhotoPreview").innerHTML = "";
    if (!file) return;

    if (!STATE.draftPoint) {
      $("sitePhoto").value = "";
      return toast("Select pin coordinates within 50m of your GPS first.");
    }

    try {
      await CM.verifyWithinRadius(STATE.draftPoint.lat, STATE.draftPoint.lng, CONFIG.MAX_GPS_RADIUS_METERS);
      const previewUrl = await CM.imageData(file);
      $("pinPhotoPreview").innerHTML = `<img src="${previewUrl}" alt="Site preview" />`;
    } catch (err) {
      $("sitePhoto").value = "";
      toast(err.message);
    }
  });

  $("pinForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    if (!STATE.draftPoint) {
      return toast("Select pin coordinates within 50m of your GPS first.");
    }
    const file = $("sitePhoto").files[0];
    if (!file) {
      return toast("Capture a live site photo using your camera.");
    }

    try {
      // Re-verify 50m GPS proximity right before upload
      await CM.verifyWithinRadius(STATE.draftPoint.lat, STATE.draftPoint.lng, CONFIG.MAX_GPS_RADIUS_METERS);

      const compressed = await CM.imageData(file);
      const name = $("pinName").value.trim();
      const category = $("pinCategory").value;
      const initialStatus = $("pinInitialStatus")?.value || "reported";
      const area = $("pinArea").value.trim();
      const landmark = $("pinLandmark").value.trim();
      const address = $("pinAddress").value.trim();
      const actor = activeActorMeta();
      const nowTs = Date.now();
      const { lat, lng } = STATE.draftPoint;

      if (STATE.supabaseClient) {
        await CM.ensureRestoredSession();
        if (!STATE.currentUser) {
          CM.openSheet("profileSheet");
          return toast("Sign in under Your Profile to publish pins.");
        }
        const pinId = uid();
        const photoUrl = await CM.uploadPhotoToSupabase(compressed, STATE.currentUser.id);

        const { error: insErr } = await STATE.supabaseClient.from("sites").insert({
          id: pinId,
          name,
          category,
          landmark,
          area,
          address,
          lat,
          lng,
          initial_photo_path: photoUrl,
          status: initialStatus,
          submitted_by: STATE.currentUser.id,
          submitted_by_name: actor.name,
          submitted_by_handle: actor.handle
        });
        if (insErr) throw insErr;

        await STATE.supabaseClient.from("site_updates").insert({
          site_id: pinId,
          update_kind: "condition",
          condition: initialStatus,
          photo_path: photoUrl,
          submitted_by: STATE.currentUser.id,
          submitted_by_name: actor.name,
          submitted_by_handle: actor.handle
        });

        CM.cancelDraftPin(false);
        await CM.loadSitesFromSupabase();
        CM.panToCoords(lat, lng, 16);
        if (typeof CM.openSiteDetail === "function") CM.openSiteDetail(pinId);
        toast("Location pin published.");
      } else {
        const newSite = {
          id: uid(),
          name,
          category,
          landmark,
          area,
          address,
          lat,
          lng,
          photo: compressed,
          by: actor.name,
          byHandle: actor.handle,
          byId: actor.id,
          created: timeStr(nowTs),
          createdTs: nowTs,
          status: initialStatus,
          history: []
        };
        STATE.sites.push(newSite);
        saveJson(CONFIG.SITES_KEY, STATE.sites);
        CM.cancelDraftPin(false);
        CM.renderMapPins();
        if (typeof CM.renderContributionsTable === "function") CM.renderContributionsTable();
        CM.panToCoords(lat, lng, 16);
        if (typeof CM.openSiteDetail === "function") CM.openSiteDetail(newSite.id);
        toast("Pin saved locally.");
      }
    } catch (err) {
      toast(err.message || "Could not save location pin.");
    }
  });
})();
