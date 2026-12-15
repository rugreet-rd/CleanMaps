
(() => {
  "use strict";

  const CM = window.CleanMap;
  const {
    $, CONFIG, LABELS, STATE, esc, uid, timeStr,
    cleanHandle, pinShareUrl, saveJson, toast
  } = CM;

  const MAX_DISTANCE_METRES = 50;
  const MAX_GPS_ACCURACY_METRES = 50;

  let activeUpdateSiteId = null;
  let activeCleanupSiteId = null;

  // Tracks the next permitted cleanup photo.
  let cleanupStep = 0;
  let openingCamera = false;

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

  // Calculate distance between two GPS coordinates.
  function distanceMetres(lat1, lng1, lat2, lng2) {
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

  // Obtain a fresh GPS position and verify the distance from the pin.
  function checkPinLocation(site) {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error("GPS location is not available on this device."));
        return;
      }

      navigator.geolocation.getCurrentPosition(
        position => {
          const gps = position.coords;

          if (
            !Number.isFinite(gps.accuracy) ||
            gps.accuracy > MAX_GPS_ACCURACY_METRES
          ) {
            reject(
              new Error(
                "GPS accuracy is too low. Please enable precise location and try again."
              )
            );
            return;
          }

          const distance = distanceMetres(
            Number(site.lat),
            Number(site.lng),
            gps.latitude,
            gps.longitude
          );

          if (distance > MAX_DISTANCE_METRES) {
            reject(
              new Error(
                "You must be around the pin location to upload the image."
              )
            );
            return;
          }

          resolve({ distance, accuracy: gps.accuracy });
        },
        error => {
          let message = "Unable to verify your GPS location.";

          if (error.code === 1) {
            message = "Please allow location permission to upload photos.";
          } else if (error.code === 2) {
            message = "Your GPS location is unavailable. Please try again.";
          } else if (error.code === 3) {
            message = "GPS request timed out. Please try again.";
          }

          reject(new Error(message));
        },
        {
          enableHighAccuracy: true,
          timeout: 15000,
          maximumAge: 0
        }
      );
    });
  }

  function getSite(siteId) {
    return STATE.sites.find(s => s.id === siteId);
  }

  // Configure photo inputs to request the device camera.
  function configureCameraInput(id) {
    const input = $(id);
    if (!input) return;

    input.accept = "image/*";
    input.setAttribute("capture", "environment");
  }

  function setCleanupStep(step) {
    cleanupStep = step;

    const before = $("beforePhoto");
    const mid = $("midPhoto");
    const after = $("afterPhoto");

    if (before) before.disabled = step !== 0;
    if (mid) mid.disabled = step !== 1;
    if (after) after.disabled = step !== 2;
  }

  function resetCleanupSequence() {
    cleanupStep = 0;

    ["beforePhoto", "midPhoto", "afterPhoto"].forEach(id => {
      const input = $(id);
      if (input) {
        input.value = "";
        input.disabled = id !== "beforePhoto";
      }
    });

    if ($("cleanupPreview")) {
      $("cleanupPreview").innerHTML = "";
    }
  }

  // Check GPS before allowing the camera to open.
  // The input is clicked programmatically after the GPS check.
  async function openCameraAfterLocationCheck(input, siteId) {
    if (!input || openingCamera) return;

    const site = getSite(siteId);
    if (!site) {
      toast("Site information could not be found.");
      return;
    }

    openingCamera = true;

    try {
      await checkPinLocation(site);

      // Open the camera only after location verification.
      input.dataset.locationVerified = "true";
      input.click();
    } catch (err) {
      toast(err.message);
    } finally {
      openingCamera = false;
    }
  }

  function renderHistoryMarkup(site) {
    const sorted = (site.history || [])
      .slice()
      .sort((a, b) => (b.created || 0) - (a.created || 0));

    if (!sorted.length) {
      return `<p class="sheet-hint">No status or cleanup updates logged yet.</p>`;
    }

    return sorted.map(h => {
      const statusText =
        h.type === "cleanup"
          ? "Before / Mid / After cleanup logged"
          : h.condition === "cleaned"
            ? "Status update: Cleaned"
            : "Status update: Not cleaned";

      const mediaHtml = h.stages
        ? `<div class="history-images">
            <figure style="margin:0">
              <img src="${esc(h.stages.before)}" alt="Before" />
              <figcaption style="font-size:10px;color:#5f6368">Before</figcaption>
            </figure>
            <figure style="margin:0">
              <img src="${esc(h.stages.mid)}" alt="Mid" />
              <figcaption style="font-size:10px;color:#5f6368">Mid</figcaption>
            </figure>
            <figure style="margin:0">
              <img src="${esc(h.stages.after)}" alt="After" />
              <figcaption style="font-size:10px;color:#5f6368">After</figcaption>
            </figure>
          </div>`
        : h.photo
          ? `<img class="history-photo" src="${esc(h.photo)}" alt="Site update photo" />`
          : "";

      return `
        <div class="history-item">
          <strong style="font-size:13px">${esc(h.title)}</strong>
          <p class="sheet-hint" style="margin:3px 0">
            ${esc(statusText)} ·
            ${CM.authorMarkup(h.byId, h.by, h.byHandle)} ·
            ${esc(h.time)}
          </p>
          ${mediaHtml}
        </div>
      `;
    }).join("");
  }

  CM.openSiteDetail = function openSiteDetail(siteId, { silent = false } = {}) {
    const site = getSite(siteId);
    if (!site) return;

    STATE.selectedSiteId = site.id;

    const badge = $("detailStatusBadge");

    if (badge) {
      const isCleaned = site.status === "cleaned";
      badge.textContent = isCleaned ? "Cleaned" : "Not Cleaned";
      badge.className = `status-pill ${isCleaned ? "green" : "red"}`;
    }

    if ($("detailTitle")) {
      $("detailTitle").textContent = site.name;
    }

    const body = $("siteDetailsBody");

    if (body) {
      body.innerHTML = `
        <div style="margin-bottom:8px">
          ${CM.daysStatusBadge(site)} ·
          <span class="sheet-hint">
            ${esc(LABELS[site.category] || site.category)}
          </span>
        </div>

        ${site.photo
          ? `<img class="history-photo" src="${esc(site.photo)}" alt="Initial site photo" />`
          : ""}

        <div style="margin-top:8px;font-size:13px">
          ${site.landmark
            ? `<p style="margin:4px 0"><b>Landmark:</b> ${esc(site.landmark)}</p>`
            : ""}
          ${site.area
            ? `<p style="margin:4px 0"><b>Area / PIN:</b> ${esc(site.area)}</p>`
            : ""}
          ${site.address
            ? `<p style="margin:4px 0"><b>Address:</b> ${esc(site.address)}</p>`
            : ""}
          <p style="margin:4px 0">
            <b>Coordinates:</b>
            ${Number(site.lat).toFixed(6)}, ${Number(site.lng).toFixed(6)}
          </p>
          <p style="margin:4px 0">
            <b>Reported by:</b>
            ${CM.authorMarkup(site.byId, site.by, site.byHandle)} ·
            ${esc(site.created)}
          </p>
        </div>

        <div class="detail-actions">
          <button type="button" class="btn primary" id="openUpdateFormBtn">
            ＋ Update Status
          </button>
          <button type="button" class="btn outline" id="openCleanupFormBtn">
            🧹 Before / Mid / After
          </button>
          <button type="button" class="btn light" id="shareSitePinBtn">
            🔗 Share
          </button>
        </div>

        <h3 style="font-size:14px;margin:10px 0 6px">Site Timeline</h3>
        ${renderHistoryMarkup(site)}
      `;

      $("openUpdateFormBtn").onclick = () => {
        activeUpdateSiteId = site.id;
        activeCleanupSiteId = null;

        $("cleanupWrap")?.classList.add("hidden");
        $("updateForm")?.reset();

        if ($("updatePreview")) $("updatePreview").innerHTML = "";

        $("updateWrap")?.classList.remove("hidden");
        $("updateWrap")?.scrollIntoView({
          behavior: "smooth",
          block: "nearest"
        });
      };

      $("openCleanupFormBtn").onclick = () => {
        activeCleanupSiteId = site.id;
        activeUpdateSiteId = null;

        $("updateWrap")?.classList.add("hidden");
        $("cleanupForm")?.reset();

        resetCleanupSequence();

        $("cleanupWrap")?.classList.remove("hidden");
        $("cleanupWrap")?.scrollIntoView({
          behavior: "smooth",
          block: "nearest"
        });
      };

      $("shareSitePinBtn").onclick = async () => {
        const url = pinShareUrl(site.id);

        if (navigator.share) {
          try {
            await navigator.share({ title: site.name, url });
            return;
          } catch (_) {}
        }

        try {
          await navigator.clipboard.writeText(url);
          toast("Pin link copied to clipboard.");
        } catch (_) {
          prompt("Copy pin link:", url);
        }
      };
    }

    $("updateWrap")?.classList.add("hidden");
    $("cleanupWrap")?.classList.add("hidden");

    if (!silent) {
      CM.openSheet("siteDetailSheet");
    }
  };

  $("cancelUpdateBtn")?.addEventListener("click", () => {
    activeUpdateSiteId = null;
    $("updateWrap")?.classList.add("hidden");
  });

  $("cancelCleanupBtn")?.addEventListener("click", () => {
    activeCleanupSiteId = null;
    resetCleanupSequence();
    $("cleanupWrap")?.classList.add("hidden");
  });

  // Set up camera inputs.
  [
    "updatePhoto",
    "beforePhoto",
    "midPhoto",
    "afterPhoto"
  ].forEach(configureCameraInput);

  // Update Status: verify GPS before opening camera.
  const updatePhotoInput = $("updatePhoto");

  updatePhotoInput?.addEventListener("click", async event => {
    if (updatePhotoInput.dataset.locationVerified === "true") {
      updatePhotoInput.dataset.locationVerified = "false";
      return;
    }

    event.preventDefault();

    if (!activeUpdateSiteId) return;

    await openCameraAfterLocationCheck(
      updatePhotoInput,
      activeUpdateSiteId
    );
  });

  updatePhotoInput?.addEventListener("change", async () => {
    const file = updatePhotoInput.files[0];

    if ($("updatePreview")) {
      $("updatePreview").innerHTML = "";
    }

    if (!file) return;

    try {
      const url = await CM.imageData(file, 1200, 0.68);
      $("updatePreview").innerHTML =
        `<img src="${url}" alt="Status update preview" />`;
    } catch (err) {
      toast(err.message);
      updatePhotoInput.value = "";
    }
  });

  // Sequential cleanup camera controls.
  const cleanupInputs = [
    { id: "beforePhoto", step: 0 },
    { id: "midPhoto", step: 1 },
    { id: "afterPhoto", step: 2 }
  ];

  cleanupInputs.forEach(({ id, step }) => {
    const input = $(id);
    if (!input) return;

    input.addEventListener("click", async event => {
      // Only the current step can be opened.
      if (step !== cleanupStep || input.disabled) {
        event.preventDefault();
        return;
      }

      if (input.dataset.locationVerified === "true") {
        input.dataset.locationVerified = "false";
        return;
      }

      event.preventDefault();

      if (!activeCleanupSiteId) return;

      await openCameraAfterLocationCheck(
        input,
        activeCleanupSiteId
      );
    });

    input.addEventListener("change", () => {
      const file = input.files[0];
      if (!file) return;

      if (step !== cleanupStep) {
        input.value = "";
        return;
      }

      // Only activate the next field after a photo is selected.
      setCleanupStep(step + 1);

      toast(
        step === 0
          ? "Before photo captured. You can now take the Mid photo."
          : step === 1
            ? "Mid photo captured. You can now take the After photo."
            : "All three cleanup photos are ready."
      );

      renderCleanupPreviews();
    });
  });

  async function renderCleanupPreviews() {
    const preview = $("cleanupPreview");
    if (!preview) return;

    preview.innerHTML = "";

    const fields = [
      { id: "beforePhoto", label: "Before" },
      { id: "midPhoto", label: "Mid" },
      { id: "afterPhoto", label: "After" }
    ];

    for (const field of fields) {
      const input = $(field.id);
      const file = input?.files?.[0];

      if (!file) continue;

      try {
        const url = await CM.imageData(file, 1200, 0.68);

        preview.insertAdjacentHTML(
          "beforeend",
          `<div style="display:inline-block;margin:5px">
             <img src="${url}" alt="${field.label}"
               style="width:90px;height:90px;object-fit:cover;border-radius:8px" />
             <div style="font-size:11px;text-align:center">${field.label}</div>
           </div>`
        );
      } catch (err) {
        toast(err.message);
      }
    }
  }

  // Publish an ordinary status update.
  $("updateForm")?.addEventListener("submit", async e => {
    e.preventDefault();

    if (!activeUpdateSiteId) return;

    const site = getSite(activeUpdateSiteId);
    if (!site) return;

    const file = $("updatePhoto").files[0];
    if (!file) return toast("Please capture a photo.");

    try {
      // Verify GPS again at submission time.
      await checkPinLocation(site);

      const condition = $("updateCondition").value;
      const compressed = await CM.imageData(file, 1200, 0.68);
      const actor = activeActorMeta();
      const nowTs = Date.now();

      if (STATE.supabaseClient) {
        if (!STATE.currentUser) {
          CM.openSheet("profileSheet");
          return toast("Sign in under Your Profile to post updates.");
        }

        const photoUrl = await CM.uploadPhotoToSupabase(
          compressed,
          STATE.currentUser.id
        );

        const { error: updErr } =
          await STATE.supabaseClient.from("site_updates").insert({
            site_id: site.id,
            update_kind: "condition",
            condition,
            photo_path: photoUrl,
            submitted_by: STATE.currentUser.id,
            submitted_by_name: actor.name,
            submitted_by_handle: actor.handle
          });

        if (updErr) throw updErr;

        const { error: siteErr } =
          await STATE.supabaseClient.from("sites")
            .update({ status: condition })
            .eq("id", site.id);

        if (siteErr) throw siteErr;

        const siteId = site.id;

        $("updateWrap")?.classList.add("hidden");

        await CM.loadSitesFromSupabase();
        CM.openSiteDetail(siteId);

        toast("Site status update published.");
      } else {
        site.history = site.history || [];

        site.history.push({
          id: uid("UP-"),
          type: "condition",
          title: "Site condition update",
          condition,
          photo: compressed,
          by: actor.name,
          byHandle: actor.handle,
          byId: actor.id,
          time: timeStr(nowTs),
          created: nowTs
        });

        site.status = condition;

        saveJson(CONFIG.SITES_KEY, STATE.sites);

        $("updateWrap")?.classList.add("hidden");

        CM.renderMapPins();

        if (typeof CM.renderContributionsTable === "function") {
          CM.renderContributionsTable();
        }

        CM.openSiteDetail(site.id);
        toast("Site status update saved.");
      }
    } catch (err) {
      toast(err.message || "Could not publish status update.");
    }
  });

  // Publish the sequential Before / Mid / After cleanup record.
  $("cleanupForm")?.addEventListener("submit", async e => {
    e.preventDefault();

    if (!activeCleanupSiteId) return;

    const site = getSite(activeCleanupSiteId);
    if (!site) return;

    const bFile = $("beforePhoto").files[0];
    const mFile = $("midPhoto").files[0];
    const aFile = $("afterPhoto").files[0];

    if (!bFile || !mFile || !aFile || cleanupStep !== 3) {
      return toast(
        "Complete the Before, Mid, and After photo sequence first."
      );
    }

    try {
      // Final location check before publishing the record.
      await checkPinLocation(site);

      const [bImg, mImg, aImg] = await Promise.all([
        CM.imageData(bFile, 1200, 0.68),
        CM.imageData(mFile, 1200, 0.68),
        CM.imageData(aFile, 1200, 0.68)
      ]);

      const actor = activeActorMeta();
      const nowTs = Date.now();

      if (STATE.supabaseClient) {
        if (!STATE.currentUser) {
          CM.openSheet("profileSheet");
          return toast(
            "Sign in under Your Profile to publish cleanup records."
          );
        }

        const [bUrl, mUrl, aUrl] = await Promise.all([
          CM.uploadPhotoToSupabase(bImg, STATE.currentUser.id),
          CM.uploadPhotoToSupabase(mImg, STATE.currentUser.id),
          CM.uploadPhotoToSupabase(aImg, STATE.currentUser.id)
        ]);

        const { error: clErr } =
          await STATE.supabaseClient.from("site_updates").insert({
            site_id: site.id,
            update_kind: "cleanup",
            stage: "after",
            condition: "cleaned",
            photo_path: aUrl,
            stages: {
              before: bUrl,
              mid: mUrl,
              after: aUrl
            },
            actor_label: $("cleanupActor")?.value || "",
            submitted_by: STATE.currentUser.id,
            submitted_by_name: actor.name,
            submitted_by_handle: actor.handle
          });

        if (clErr) throw clErr;

        const { error: siteErr } =
          await STATE.supabaseClient.from("sites")
            .update({ status: "cleaned" })
            .eq("id", site.id);

        if (siteErr) throw siteErr;

        const siteId = site.id;

        $("cleanupWrap")?.classList.add("hidden");

        await CM.loadSitesFromSupabase();
        CM.openSiteDetail(siteId);

        toast("Before / Mid / After cleanup published.");
      } else {
        site.history = site.history || [];

        site.history.push({
          id: uid("CL-"),
          type: "cleanup",
          title: "Before / Mid / After cleanup",
          condition: "cleaned",
          photo: aImg,
          stages: {
            before: bImg,
            mid: mImg,
            after: aImg
          },
          by: actor.name,
          byHandle: actor.handle,
          byId: actor.id,
          time: timeStr(nowTs),
          created: nowTs
        });

        site.status = "cleaned";

        saveJson(CONFIG.SITES_KEY, STATE.sites);

        $("cleanupWrap")?.classList.add("hidden");

        CM.renderMapPins();

        if (typeof CM.renderContributionsTable === "function") {
          CM.renderContributionsTable();
        }

        CM.openSiteDetail(site.id);
        toast("Cleanup record saved.");
      }
    } catch (err) {
      toast(err.message || "Could not save cleanup record.");
    }
  });
})();
