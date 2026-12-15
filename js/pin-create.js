
(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, CONFIG, STATE, uid, timeStr, cleanHandle, saveJson, toast } = CM;

  const MAX_PIN_DISTANCE = 50; // metres
  const MAX_GPS_ACCURACY = 50; // metres

  // Calculate distance between two GPS coordinates in metres.
  function distanceInMetres(lat1, lng1, lat2, lng2) {
    const R = 6371000;
    const toRad = value => value * Math.PI / 180;

    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);

    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) ** 2;

    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  // Always request a fresh GPS reading.
  function getFreshGps() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error("GPS is not supported on this device."));
        return;
      }

      navigator.geolocation.getCurrentPosition(
        position => {
          const gps = {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
            accuracy: position.coords.accuracy
          };

          if (gps.accuracy > MAX_GPS_ACCURACY) {
            reject(
              new Error(
                `GPS accuracy is too low (±${Math.round(gps.accuracy)}m). ` +
                "Please wait for a better GPS signal and try again."
              )
            );
            return;
          }

          resolve(gps);
        },
        error => {
          if (error.code === 1) {
            reject(new Error("Location permission denied. Please enable GPS access."));
          } else {
            reject(new Error("Unable to get your GPS location. Please try again."));
          }
        },
        {
          enableHighAccuracy: true,
          timeout: 15000,
          maximumAge: 0
        }
      );
    });
  }

  // Check whether a selected point is within 50 metres of the GPS anchor.
  function isWithinPinRadius(point, gps) {
    if (!point || !gps) return false;

    const distance = distanceInMetres(
      gps.lat,
      gps.lng,
      point.lat,
      point.lng
    );

    return distance <= MAX_PIN_DISTANCE;
  }

  async function reverseGeocodeDraft() {
    if (!STATE.draftPoint) return;

    const { lat, lng } = STATE.draftPoint;

    if ($("coordsText")) {
      $("coordsText").textContent =
        `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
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
        $("pinAddress").value =
          data.display_name || "Address unavailable";
      }

      const postcode = data.address?.postcode || "";
      const village =
        data.address?.village ||
        data.address?.suburb ||
        data.address?.town ||
        "";

      if (
        $("pinArea") &&
        !$("pinArea").value.trim() &&
        (village || postcode)
      ) {
        $("pinArea").value =
          [village, postcode].filter(Boolean).join(" - ");
      }
    } catch (_) {
      if ($("pinAddress")) {
        $("pinAddress").value =
          "Offline / address lookup unavailable";
      }
    }
  }

  // Set the draft pin only if it is inside the 50m GPS radius.
  CM.setDraftPoint = function setDraftPoint(
    latlng,
    { panForHalfSheet = false } = {}
  ) {
    const map = CM.getMap();
    if (!map) return false;

    const point = {
      lat: Number(latlng.lat),
      lng: Number(latlng.lng)
    };

    if (!isWithinPinRadius(point, STATE.pinCreationGps)) {
      toast("You can't create a pin outside the 50m range of your location.");
      return false;
    }

    STATE.draftPoint = point;

    // The marker is deliberately not draggable.
    if (!STATE.draftMarker) {
      STATE.draftMarker = L.marker(
        [point.lat, point.lng],
        { draggable: false }
      ).addTo(map);
    } else {
      STATE.draftMarker.setLatLng([point.lat, point.lng]);
    }

    if (panForHalfSheet) {
      const targetZoom = Math.max(map.getZoom(), 16);
      const pt = map.project(
        [point.lat, point.lng],
        targetZoom
      );

      const offsetPt = L.point(
        pt.x,
        pt.y + window.innerHeight * 0.18
      );

      const adjustedCenter = map.unproject(
        offsetPt,
        targetZoom
      );

      map.setView(adjustedCenter, targetZoom, {
        animate: true
      });
    }

    reverseGeocodeDraft();
    return true;
  };

  // Open pin creation only after checking the user's GPS location.
  CM.openCreatePinAtPoint = async function openCreatePinAtPoint(
    latlng,
    opts = { panForHalfSheet: true }
  ) {
    try {
      toast("Checking your GPS location…");

      const gps = await getFreshGps();

      // If the user double-clicked the map, use that selected point.
      // If the user pressed + GPS, use the current GPS point.
      const selectedPoint = latlng
        ? {
            lat: Number(latlng.lat),
            lng: Number(latlng.lng)
          }
        : {
            lat: gps.lat,
            lng: gps.lng
          };

      const distance = distanceInMetres(
        gps.lat,
        gps.lng,
        selectedPoint.lat,
        selectedPoint.lng
      );

      if (distance > MAX_PIN_DISTANCE) {
        toast(
          "You can't create a pin outside the 50m range of your location."
        );
        return;
      }

      // Save the GPS location as the reference for this pin creation.
      STATE.pinCreationGps = gps;
      STATE.placingPin = true;

      CM.openSheet("createPinSheet", 50);

      CM.setDraftPoint(selectedPoint, opts);

    } catch (err) {
      toast(err.message || "Could not verify your GPS location.");
    }
  };

  CM.cancelDraftPin = function cancelDraftPin(
    skipSheetClose = false
  ) {
    STATE.placingPin = false;
    STATE.draftPoint = null;
    STATE.pinCreationGps = null;

    const map = CM.getMap();

    if (STATE.draftMarker && map) {
      map.removeLayer(STATE.draftMarker);
      STATE.draftMarker = null;
    }

    $("pinForm")?.reset();

    if ($("pinPhotoPreview")) {
      $("pinPhotoPreview").innerHTML = "";
    }

    if ($("coordsText")) {
      $("coordsText").textContent = "Use GPS or double-click within 50m";
    }

    if (!skipSheetClose) {
      CM.closeSheet("createPinSheet");
    }
  };

  // Both GPS buttons use the same verified GPS process.
  function lockCurrentGpsForPin() {
    CM.openCreatePinAtPoint(
      null,
      { panForHalfSheet: true }
    );
  }

  function activeActorMeta() {
    if (STATE.currentUser) {
      const prof =
        STATE.profilesMap[STATE.currentUser.id] || {};

      const name =
        prof.displayName ||
        STATE.currentUser.user_metadata?.full_name ||
        STATE.currentUser.email?.split("@")[0] ||
        "Contributor";

      return {
        id: STATE.currentUser.id,
        name,
        handle: cleanHandle(prof.handle)
      };
    }

    return {
      id: null,
      name: "Community contributor",
      handle: ""
    };
  }

  // Buttons.
  $("addPinFab")?.addEventListener(
    "click",
    lockCurrentGpsForPin
  );

  $("useCurrentGpsBtn")?.addEventListener(
    "click",
    lockCurrentGpsForPin
  );

  $("cancelPinBtn")?.addEventListener(
    "click",
    () => CM.cancelDraftPin(false)
  );

  // Existing photograph preview.
  $("sitePhoto")?.addEventListener("change", async () => {
    const file = $("sitePhoto").files[0];

    if ($("pinPhotoPreview")) {
      $("pinPhotoPreview").innerHTML = "";
    }

    if (!file) return;

    try {
      const previewUrl = await CM.imageData(file);

      $("pinPhotoPreview").innerHTML =
        `<img src="${previewUrl}" alt="Site preview" />`;

    } catch (err) {
      toast(err.message);
    }
  });

  // Submit new pin.
  $("pinForm")?.addEventListener("submit", async e => {
    e.preventDefault();

    if (!STATE.draftPoint) {
      return toast("Select a pin location within 50m of your GPS.");
    }

    const file = $("sitePhoto").files[0];

    if (!file) {
      return toast("Please capture or attach a site photograph.");
    }

    try {
      // IMPORTANT: Check GPS again at the moment of submission.
      const currentGps = await getFreshGps();

      const currentDistance = distanceInMetres(
        currentGps.lat,
        currentGps.lng,
        STATE.draftPoint.lat,
        STATE.draftPoint.lng
      );

      if (currentDistance > MAX_PIN_DISTANCE) {
        return toast(
          "You can't create a pin outside the 50m range of your location."
        );
      }

      const compressed = await CM.imageData(file);

      const name = $("pinName").value.trim();
      const category = $("pinCategory").value;
      const initialStatus =
        $("pinInitialStatus")?.value || "reported";
      const area = $("pinArea").value.trim();
      const landmark = $("pinLandmark").value.trim();
      const address = $("pinAddress").value.trim();

      const actor = activeActorMeta();
      const nowTs = Date.now();

      const { lat, lng } = STATE.draftPoint;

      if (STATE.supabaseClient) {
        if (!STATE.currentUser) {
          CM.openSheet("profileSheet");
          return toast("Sign in under Your Profile to publish pins.");
        }

        const pinId = uid();

        const photoUrl = await CM.uploadPhotoToSupabase(
          compressed,
          STATE.currentUser.id
        );

        const { error: insErr } =
          await STATE.supabaseClient.from("sites").insert({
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

        const { error: updateErr } =
          await STATE.supabaseClient.from("site_updates").insert({
            site_id: pinId,
            update_kind: "condition",
            condition: initialStatus,
            photo_path: photoUrl,
            submitted_by: STATE.currentUser.id,
            submitted_by_name: actor.name,
            submitted_by_handle: actor.handle
          });

        if (updateErr) throw updateErr;

        CM.cancelDraftPin(false);

        await CM.loadSitesFromSupabase();

        CM.panToCoords(lat, lng, 16);

        if (typeof CM.openSiteDetail === "function") {
          CM.openSiteDetail(pinId);
        }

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

        if (typeof CM.renderContributionsTable === "function") {
          CM.renderContributionsTable();
        }

        CM.panToCoords(lat, lng, 16);

        if (typeof CM.openSiteDetail === "function") {
          CM.openSiteDetail(newSite.id);
        }

        toast("Pin saved locally.");
      }

    } catch (err) {
      toast(err.message || "Could not save location pin.");
    }
  });

})();
