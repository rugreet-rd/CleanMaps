(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, CONFIG, STATE, uid, timeStr, cleanHandle, saveJson, toast } = CM;

  const MAX_PIN_DISTANCE = 50; // metres
  const MAX_GPS_ACCURACY = 50; // metres
  const GOV_ONLY_PIN_CATEGORIES = new Set(["dumping", "dustbin"]);

  function watermarkPinPhoto(dataUrl, timestamp = Date.now()) {
    if (typeof CM.watermarkPhoto === "function") {
      return CM.watermarkPhoto(dataUrl, timestamp);
    }
    return new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(dataUrl);

        ctx.drawImage(img, 0, 0, w, h);

        const pad = Math.max(12, Math.round(w * 0.025));
        const fontSize = Math.max(16, Math.round(w * 0.032));
        const subFontSize = Math.max(12, Math.round(fontSize * 0.72));
        const dateText = timeStr(timestamp);
        const brandText = "CleanMaps";

        ctx.textAlign = "right";
        ctx.textBaseline = "bottom";

        ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;
        const brandWidth = ctx.measureText(brandText).width;
        ctx.font = `500 ${subFontSize}px system-ui, -apple-system, sans-serif`;
        const dateWidth = ctx.measureText(dateText).width;

        const boxW = Math.max(brandWidth, dateWidth) + pad * 1.4;
        const boxH = fontSize + subFontSize + pad * 0.9;
        const boxX = w - boxW - pad * 0.6;
        const boxY = h - boxH - pad * 0.6;

        ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
        if (ctx.roundRect) {
          ctx.beginPath();
          ctx.roundRect(boxX, boxY, boxW, boxH, 8);
          ctx.fill();
        } else {
          ctx.fillRect(boxX, boxY, boxW, boxH);
        }

        const textX = w - pad * 1.3;
        ctx.fillStyle = "#ffffff";
        ctx.font = `700 ${fontSize}px system-ui, -apple-system, sans-serif`;
        ctx.fillText(brandText, textX, h - pad - subFontSize - 2);

        ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
        ctx.font = `500 ${subFontSize}px system-ui, -apple-system, sans-serif`;
        ctx.fillText(dateText, textX, h - pad);

        resolve(canvas.toDataURL("image/jpeg", 0.78));
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  }

  function normalizeRole(role) {
    if (role === "citizen" || !role) return "individual";
    return role;
  }

  function isVerifiedGovernmentActor(userId = STATE.currentUser?.id) {
    if (typeof CM.isGovernmentProfile === "function") {
      return Boolean(CM.isGovernmentProfile(userId));
    }
    if (!userId) return false;
    const prof = STATE.profilesMap[userId];
    if (!prof) return false;
    const role = normalizeRole(prof.role);
    if (role === "government") return Boolean(prof.verified);
    if (role === "worker" && prof.parentOrgId) {
      const parent = STATE.profilesMap[prof.parentOrgId];
      return Boolean(parent && normalizeRole(parent.role) === "government" && parent.verified);
    }
    return false;
  }

  function canActorCreatePins(userId = STATE.currentUser?.id) {
    if (typeof CM.canUserContribute === "function") {
      return Boolean(CM.canUserContribute(userId));
    }
    if (!userId) return false;
    const prof = STATE.profilesMap[userId];
    if (!prof) return false;
    const role = normalizeRole(prof.role);
    if (role === "individual") return true;
    if (role === "worker") {
      const parent = prof.parentOrgId ? STATE.profilesMap[prof.parentOrgId] : null;
      return Boolean(parent && parent.verified);
    }
    return Boolean(prof.verified);
  }

  CM.syncCategoryPermissions = function syncCategoryPermissions() {
    const select = $("pinCategory");
    if (!select) return;

    if (!select._allOptions) {
      select._allOptions = Array.from(select.options).map(opt => ({
        value: opt.value,
        label: opt.dataset.baseLabel || opt.textContent
      }));
    }

    const canUseGovCategories = STATE.currentUser
      ? isVerifiedGovernmentActor(STATE.currentUser.id)
      : false;

    const prevValue = select.value;
    const allowed = select._allOptions.filter(
      item => canUseGovCategories || !GOV_ONLY_PIN_CATEGORIES.has(item.value)
    );

    select.innerHTML = allowed
      .map(item => `<option value="${CM.esc(item.value)}">${CM.esc(item.label)}</option>`)
      .join("");

    if (allowed.some(item => item.value === prevValue)) {
      select.value = prevValue;
    }
  };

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
      $("coordsText").textContent = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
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
      const village =
        data.address?.village ||
        data.address?.suburb ||
        data.address?.town ||
        "";

      if ($("pinArea") && !$("pinArea").value.trim() && (village || postcode)) {
        $("pinArea").value = [village, postcode].filter(Boolean).join(" - ");
      }
    } catch (_) {
      if ($("pinAddress")) {
        $("pinAddress").value = "Offline / address lookup unavailable";
      }
    }
  }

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
      const pt = map.project([point.lat, point.lng], targetZoom);
      const offsetPt = L.point(pt.x, pt.y + window.innerHeight * 0.18);
      const adjustedCenter = map.unproject(offsetPt, targetZoom);
      map.setView(adjustedCenter, targetZoom, { animate: true });
    }

    reverseGeocodeDraft();
    return true;
  };

  CM.openCreatePinAtPoint = async function openCreatePinAtPoint(
    latlng,
    opts = { panForHalfSheet: true }
  ) {
    if (STATE.supabaseClient && !STATE.currentUser) {
      CM.openSheet("profileSheet");
      return toast("Sign in under Your Profile to publish pins.");
    }

    if (STATE.supabaseClient && STATE.currentUser && !canActorCreatePins(STATE.currentUser.id)) {
      CM.openSheet("profileSheet");
      return toast("Verification pending: verified status is required to create pins.");
    }

    try {
      toast("Checking your GPS location…");

      const gps = await getFreshGps();

      const selectedPoint = latlng
        ? { lat: Number(latlng.lat), lng: Number(latlng.lng) }
        : { lat: gps.lat, lng: gps.lng };

      const distance = distanceInMetres(
        gps.lat,
        gps.lng,
        selectedPoint.lat,
        selectedPoint.lng
      );

      if (distance > MAX_PIN_DISTANCE) {
        toast("You can't create a pin outside the 50m range of your location.");
        return;
      }

      STATE.pinCreationGps = gps;
      STATE.placingPin = true;

      CM.syncCategoryPermissions();
      CM.openSheet("createPinSheet", 50);
      CM.setDraftPoint(selectedPoint, opts);
    } catch (err) {
      toast(err.message || "Could not verify your GPS location.");
    }
  };

  CM.cancelDraftPin = function cancelDraftPin(skipSheetClose = false) {
    STATE.placingPin = false;
    STATE.draftPoint = null;
    STATE.pinCreationGps = null;

    const map = CM.getMap();
    if (STATE.draftMarker && map) {
      map.removeLayer(STATE.draftMarker);
      STATE.draftMarker = null;
    }

    $("pinForm")?.reset();
    CM.syncCategoryPermissions();

    if ($("pinPhotoPreview")) $("pinPhotoPreview").innerHTML = "";
    if ($("coordsText")) $("coordsText").textContent = "Use GPS or double-click within 50m";

    if (!skipSheetClose) {
      CM.closeSheet("createPinSheet");
    }
  };

  function lockCurrentGpsForPin() {
    CM.openCreatePinAtPoint(null, { panForHalfSheet: true });
  }

  function activeActorMeta() {
    if (STATE.currentUser) {
      const prof = STATE.profilesMap[STATE.currentUser.id] || {};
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

  $("addPinFab")?.addEventListener("click", lockCurrentGpsForPin);
  $("useCurrentGpsBtn")?.addEventListener("click", lockCurrentGpsForPin);
  $("cancelPinBtn")?.addEventListener("click", () => CM.cancelDraftPin(false));

  CM.syncCategoryPermissions();

  $("sitePhoto")?.addEventListener("change", async () => {
    const file = $("sitePhoto").files[0];
    if ($("pinPhotoPreview")) $("pinPhotoPreview").innerHTML = "";
    if (!file) return;

    try {
      const rawUrl = await CM.imageData(file, 1400, 0.72);
      const watermarkedUrl = await watermarkPinPhoto(rawUrl, Date.now());
      $("pinPhotoPreview").innerHTML = `<img src="${watermarkedUrl}" alt="Site preview" />`;
    } catch (err) {
      toast(err.message);
    }
  });

  $("pinForm")?.addEventListener("submit", async e => {
    e.preventDefault();

    if (!STATE.draftPoint) {
      return toast("Select a pin location within 50m of your GPS.");
    }

    if (STATE.supabaseClient) {
      if (!STATE.currentUser) {
        CM.openSheet("profileSheet");
        return toast("Sign in under Your Profile to publish pins.");
      }
      if (!canActorCreatePins(STATE.currentUser.id)) {
        CM.openSheet("profileSheet");
        return toast("Verification pending: verified status is required to publish pins.");
      }
    }

    const category = $("pinCategory").value;
    if (GOV_ONLY_PIN_CATEGORIES.has(category)) {
      if (!STATE.currentUser || !isVerifiedGovernmentActor(STATE.currentUser.id)) {
        return toast("Only verified Government Body accounts and their workers can create Dumping ground or Public dustbin pins.");
      }
    }

    const file = $("sitePhoto").files[0];
    if (!file) {
      return toast("Please capture or attach a site photograph.");
    }

    try {
      const currentGps = await getFreshGps();
      const currentDistance = distanceInMetres(
        currentGps.lat,
        currentGps.lng,
        STATE.draftPoint.lat,
        STATE.draftPoint.lng
      );

      if (currentDistance > MAX_PIN_DISTANCE) {
        return toast("You can't create a pin outside the 50m range of your location.");
      }

      const nowTs = Date.now();
      const rawCompressed = await CM.imageData(file, 1400, 0.72);
      const watermarked = await watermarkPinPhoto(rawCompressed, nowTs);
      const name = $("pinName").value.trim();
      const initialStatus = $("pinInitialStatus")?.value || "reported";
      const area = $("pinArea").value.trim();
      const landmark = $("pinLandmark").value.trim();
      const address = $("pinAddress").value.trim();
      const actor = activeActorMeta();
      const { lat, lng } = STATE.draftPoint;

      if (STATE.supabaseClient) {
        const pinId = uid();
        const photoUrl = await CM.uploadPhotoToSupabase(watermarked, STATE.currentUser.id);

        const { data, error: rpcErr } = await STATE.supabaseClient.rpc("create_site_pin_guarded", {
          p_pin_id: pinId,
          p_name: name,
          p_category: category,
          p_landmark: landmark,
          p_area: area,
          p_address: address,
          p_lat: lat,
          p_lng: lng,
          p_device_lat: currentGps.lat,
          p_device_lng: currentGps.lng,
          p_photo_path: photoUrl,
          p_initial_status: initialStatus
        });
        if (rpcErr) throw rpcErr;

        const savedPinId = data?.pinId || pinId;
        CM.cancelDraftPin(false);
        await CM.loadSitesFromSupabase();
        CM.panToCoords(lat, lng, 16);

        if (typeof CM.openSiteDetail === "function") CM.openSiteDetail(savedPinId);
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
          photo: watermarked,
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
