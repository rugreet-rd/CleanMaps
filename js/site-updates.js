(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, CONFIG, LABELS, STATE, esc, uid, timeStr, cleanHandle, pinShareUrl, saveJson, toast } = CM;

  let activeUpdateSiteId = null;
  let activeCleanupSiteId = null;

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

  function getMaxMeters() {
    const val = Number(CONFIG?.MAX_GPS_RADIUS_METERS);
    return Number.isFinite(val) && val > 0 ? val : 50;
  }

  function getDevicePositionOnce() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        return reject(new Error("GPS is unavailable on this device."));
      }
      navigator.geolocation.getCurrentPosition(
        pos => resolve(pos.coords),
        err => {
          if (err && err.code === 1) {
            reject(new Error("Location permission denied. Enable GPS to check range."));
          } else {
            reject(new Error("Could not get your GPS location. Try again."));
          }
        },
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
      );
    });
  }

  async function checkPinProximity(site, { mode = "click" } = {}) {
    const maxMeters = getMaxMeters();
    const outOfRangeMsg =
      mode === "upload"
        ? "You're out of range from the pin location."
        : "Pin is out of range from your location.";

    if (typeof CM.verifyWithinRadius === "function") {
      try {
        return await CM.verifyWithinRadius(site.lat, site.lng, maxMeters);
      } catch (err) {
        if (err && /permission|unavailable|signal/i.test(err.message || "")) {
          throw err;
        }
        const detail = err && err.message ? ` (${err.message})` : "";
        throw new Error(`${outOfRangeMsg}${detail}`);
      }
    }

    const coords = await getDevicePositionOnce();
    if (typeof CM.distanceMeters === "function") {
      const dist = CM.distanceMeters(coords.latitude, coords.longitude, site.lat, site.lng);
      if (dist > maxMeters) {
        throw new Error(`${outOfRangeMsg} (${Math.round(dist)}m away; max ${maxMeters}m).`);
      }
      return { distance: Math.round(dist) };
    }

    return { distance: 0 };
  }

  function getCleanupStageProgress(site) {
    const cleanupEvents = (site.history || [])
      .filter(h => h.type === "cleanup" || h.stage)
      .slice()
      .sort((a, b) => (a.created || 0) - (b.created || 0));

    let currentCycle = { before: null, mid: null, after: null };

    cleanupEvents.forEach(ev => {
      if (ev.stages && ev.stages.before && ev.stages.mid && ev.stages.after) {
        currentCycle = {
          before: ev.stages.before,
          mid: ev.stages.mid,
          after: ev.stages.after
        };
      } else if (ev.stage === "before") {
        currentCycle = { before: ev.photo, mid: null, after: null };
      } else if (ev.stage === "mid" && currentCycle.before) {
        currentCycle.mid = ev.photo;
      } else if (ev.stage === "after" && currentCycle.before && currentCycle.mid) {
        currentCycle.after = ev.photo;
      }
    });

    if (currentCycle.before && currentCycle.mid && currentCycle.after) {
      return { before: null, mid: null, after: null, nextStage: "before" };
    }
    if (!currentCycle.before) {
      return { ...currentCycle, nextStage: "before" };
    }
    if (!currentCycle.mid) {
      return { ...currentCycle, nextStage: "mid" };
    }
    return { ...currentCycle, nextStage: "after" };
  }

  function renderSequentialCleanupUI(site) {
    const wrap = $("cleanupWrap");
    if (!wrap) return;

    const progress = getCleanupStageProgress(site);
    const next = progress.nextStage;

    wrap.innerHTML = `
      <h3>Before / Mid / After Cleanup</h3>
      <p class="sheet-hint">
        Stages unlock sequentially on site (within ${getMaxMeters()}m GPS) using direct camera capture:
        <b>1. Before</b> → <b>2. Mid</b> → <b>3. After</b>.
      </p>

      <div class="stage-grid" style="margin-bottom:10px">
        <div class="info-card" style="padding:8px;margin:0;text-align:center">
          <strong style="font-size:12px">1. Before</strong>
          ${
            progress.before
              ? `<img src="${esc(progress.before)}" alt="Before" style="width:100%;height:70px;object-fit:cover;border-radius:6px;margin-top:4px" /><div style="font-size:11px;color:#188038;font-weight:700">✓ Uploaded</div>`
              : `<div style="font-size:11px;color:#d93025;margin-top:6px">${next === "before" ? "Ready now" : "Pending"}</div>`
          }
        </div>
        <div class="info-card" style="padding:8px;margin:0;text-align:center">
          <strong style="font-size:12px">2. Mid</strong>
          ${
            progress.mid
              ? `<img src="${esc(progress.mid)}" alt="Mid" style="width:100%;height:70px;object-fit:cover;border-radius:6px;margin-top:4px" /><div style="font-size:11px;color:#188038;font-weight:700">✓ Uploaded</div>`
              : `<div style="font-size:11px;color:${next === "mid" ? "#d93025" : "#5f6368"};margin-top:6px">${next === "mid" ? "Ready now" : "Locked until Before"}</div>`
          }
        </div>
        <div class="info-card" style="padding:8px;margin:0;text-align:center">
          <strong style="font-size:12px">3. After</strong>
          ${
            progress.after
              ? `<img src="${esc(progress.after)}" alt="After" style="width:100%;height:70px;object-fit:cover;border-radius:6px;margin-top:4px" /><div style="font-size:11px;color:#188038;font-weight:700">✓ Uploaded</div>`
              : `<div style="font-size:11px;color:${next === "after" ? "#d93025" : "#5f6368"};margin-top:6px">${next === "after" ? "Ready now" : "Locked until Mid"}</div>`
          }
        </div>
      </div>

      <form id="stageUploadForm" class="sheet-form">
        <label>Carried out by
          <select id="cleanupActor">
            <option value="Public / community">Public / community</option>
            <option value="Verified organisation / youth / govt">Verified organisation / youth / govt</option>
          </select>
        </label>

        <label class="camera-upload-box">
          <span>📷 Capture <b>${next.toUpperCase()}</b> Photo via Camera (within ${getMaxMeters()}m) <i>*</i></span>
          <input id="activeStageCameraInput" type="file" accept="image/*" capture="environment" required />
        </label>
        <div id="activeStagePreview" class="photo-preview"></div>

        <div class="sheet-actions">
          <button type="button" id="cancelCleanupBtn" class="btn light">Close</button>
          <button type="submit" class="btn primary">Upload ${next.toUpperCase()} Photo</button>
        </div>
      </form>
    `;

    $("cancelCleanupBtn").onclick = () => {
      activeCleanupSiteId = null;
      wrap.classList.add("hidden");
    };

    const camInput = $("activeStageCameraInput");
    camInput.addEventListener("change", async () => {
      const file = camInput.files[0];
      $("activeStagePreview").innerHTML = "";
      if (!file) return;
      try {
        await checkPinProximity(site, { mode: "upload" });
        const preview = await CM.imageData(file, 1200, 0.68);
        $("activeStagePreview").innerHTML = `<img src="${preview}" alt="${next} preview" />`;
      } catch (err) {
        camInput.value = "";
        toast(err.message);
      }
    });

    $("stageUploadForm").addEventListener("submit", async e => {
      e.preventDefault();
      const file = camInput.files[0];
      if (!file) return toast(`Capture the ${next.toUpperCase()} photo using your camera.`);

      try {
        await checkPinProximity(site, { mode: "upload" });
        const compressed = await CM.imageData(file, 1200, 0.68);
        const actor = activeActorMeta();
        const nowTs = Date.now();
        const isFinalAfter = next === "after";
        const newCondition = isFinalAfter ? "cleaned" : "reported";

        if (STATE.supabaseClient) {
          if (typeof CM.ensureRestoredSession === "function") {
            await CM.ensureRestoredSession();
          }
          if (!STATE.currentUser) {
            CM.openSheet("profileSheet");
            return toast("Sign in under Your Profile to upload cleanup stages.");
          }

          const photoUrl = await CM.uploadPhotoToSupabase(compressed, STATE.currentUser.id);
          const stageMap = isFinalAfter
            ? { before: progress.before, mid: progress.mid, after: photoUrl }
            : null;

          const { error: insErr } = await STATE.supabaseClient.from("site_updates").insert({
            site_id: site.id,
            update_kind: "cleanup",
            stage: next,
            condition: newCondition,
            photo_path: photoUrl,
            stages: stageMap,
            actor_label: $("cleanupActor")?.value || "",
            submitted_by: STATE.currentUser.id,
            submitted_by_name: actor.name,
            submitted_by_handle: actor.handle
          });
          if (insErr) throw insErr;

          if (isFinalAfter) {
            await STATE.supabaseClient.from("sites").update({ status: "cleaned" }).eq("id", site.id);
          }

          const siteId = site.id;
          await CM.loadSitesFromSupabase();
          CM.openSiteDetail(siteId);
          if (!isFinalAfter) {
            $("openCleanupFormBtn")?.click();
          }
          toast(`${next.toUpperCase()} photo uploaded! ${isFinalAfter ? "Site marked Cleaned." : "Next stage unlocked."}`);
        } else {
          site.history = site.history || [];
          site.history.push({
            id: uid("CL-"),
            type: "cleanup",
            stage: next,
            title:
              next === "before"
                ? "Cleanup Stage 1: Before"
                : next === "mid"
                  ? "Cleanup Stage 2: Mid-Progress"
                  : "Cleanup Stage 3: After (Cleaned)",
            condition: newCondition,
            photo: compressed,
            stages: isFinalAfter ? { before: progress.before, mid: progress.mid, after: compressed } : null,
            by: actor.name,
            byHandle: actor.handle,
            byId: actor.id,
            time: timeStr(nowTs),
            created: nowTs
          });
          if (isFinalAfter) site.status = "cleaned";
          saveJson(CONFIG.SITES_KEY, STATE.sites);
          CM.renderMapPins();
          if (typeof CM.renderContributionsTable === "function") CM.renderContributionsTable();
          CM.openSiteDetail(site.id);
          if (!isFinalAfter) {
            $("openCleanupFormBtn")?.click();
          }
          toast(`${next.toUpperCase()} photo saved!`);
        }
      } catch (err) {
        toast(err.message || "You're out of range from the pin location.");
      }
    });
  }

  function renderHistoryMarkup(site) {
    const sorted = (site.history || [])
      .slice()
      .sort((a, b) => (b.created || 0) - (a.created || 0));

    if (!sorted.length) {
      return `<p class="sheet-hint">No status or cleanup updates logged yet.</p>`;
    }

    return sorted
      .map(h => {
        const statusText =
          h.type === "cleanup"
            ? h.stage === "before"
              ? "Stage 1: Before cleanup"
              : h.stage === "mid"
                ? "Stage 2: Mid cleanup (After pending)"
                : "Stage 3: After cleanup (Cleaned)"
            : h.condition === "cleaned"
              ? "Status update: Cleaned"
              : "Status update: Not cleaned";

        const mediaHtml = h.stages
          ? `<div class="history-images">
              <figure style="margin:0"><img src="${esc(h.stages.before)}" alt="Before" /><figcaption style="font-size:10px;color:#5f6368">Before</figcaption></figure>
              <figure style="margin:0"><img src="${esc(h.stages.mid)}" alt="Mid" /><figcaption style="font-size:10px;color:#5f6368">Mid</figcaption></figure>
              <figure style="margin:0"><img src="${esc(h.stages.after)}" alt="After" /><figcaption style="font-size:10px;color:#5f6368">After</figcaption></figure>
            </div>`
          : h.photo
            ? `<img class="history-photo" src="${esc(h.photo)}" alt="Site update photo" />`
            : "";

        return `
          <div class="history-item">
            <strong style="font-size:13px">${esc(h.title)}</strong>
            <p class="sheet-hint" style="margin:3px 0">${esc(statusText)} · ${CM.authorMarkup(h.byId, h.by, h.byHandle)} · ${esc(h.time)}</p>
            ${mediaHtml}
          </div>
        `;
      })
      .join("");
  }

  CM.openSiteDetail = function openSiteDetail(siteId, { silent = false } = {}) {
    const site = STATE.sites.find(s => s.id === siteId);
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

    const progress = getCleanupStageProgress(site);
    const stageBtnLabel =
      progress.nextStage === "before"
        ? "🧹 Start Cleanup (Before)"
        : progress.nextStage === "mid"
          ? "🧹 Continue Cleanup (Mid)"
          : "🧹 Finish Cleanup (After)";

    const body = $("siteDetailsBody");
    if (body) {
      body.innerHTML = `
        <div style="margin-bottom:8px">${CM.daysStatusBadge(site)} · <span class="sheet-hint">${esc(LABELS[site.category] || site.category)}</span></div>
        ${site.photo ? `<img class="history-photo" src="${esc(site.photo)}" alt="Initial site photo" />` : ""}
        <div style="margin-top:8px;font-size:13px">
          ${site.landmark ? `<p style="margin:4px 0"><b>Landmark:</b> ${esc(site.landmark)}</p>` : ""}
          ${site.area ? `<p style="margin:4px 0"><b>Area / PIN:</b> ${esc(site.area)}</p>` : ""}
          ${site.address ? `<p style="margin:4px 0"><b>Address:</b> ${esc(site.address)}</p>` : ""}
          <p style="margin:4px 0"><b>Coordinates:</b> ${site.lat.toFixed(6)}, ${site.lng.toFixed(6)}</p>
          <p style="margin:4px 0"><b>Reported by:</b> ${CM.authorMarkup(site.byId, site.by, site.byHandle)} · ${esc(site.created)}</p>
        </div>
        <div class="detail-actions">
          <button type="button" class="btn primary" id="openUpdateFormBtn">＋ Update Status</button>
          <button type="button" class="btn outline" id="openCleanupFormBtn">${stageBtnLabel}</button>
          <button type="button" class="btn light" id="shareSitePinBtn">🔗 Share</button>
        </div>
        <h3 style="font-size:14px;margin:10px 0 6px">Site Timeline</h3>
        ${renderHistoryMarkup(site)}
      `;

      $("openUpdateFormBtn").onclick = async () => {
        try {
          await checkPinProximity(site, { mode: "click" });
        } catch (err) {
          return toast(err.message);
        }
        activeUpdateSiteId = site.id;
        activeCleanupSiteId = null;
        $("cleanupWrap")?.classList.add("hidden");
        $("updateForm")?.reset();
        if ($("updatePreview")) $("updatePreview").innerHTML = "";
        $("updateWrap")?.classList.remove("hidden");
        $("updateWrap")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      };

      $("openCleanupFormBtn").onclick = async () => {
        try {
          await checkPinProximity(site, { mode: "click" });
        } catch (err) {
          return toast(err.message);
        }
        activeCleanupSiteId = site.id;
        activeUpdateSiteId = null;
        $("updateWrap")?.classList.add("hidden");
        renderSequentialCleanupUI(site);
        $("cleanupWrap")?.classList.remove("hidden");
        $("cleanupWrap")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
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

  $("updatePhoto")?.addEventListener("change", async () => {
    const file = $("updatePhoto").files[0];
    if ($("updatePreview")) $("updatePreview").innerHTML = "";
    if (!file || !activeUpdateSiteId) return;

    const site = STATE.sites.find(s => s.id === activeUpdateSiteId);
    if (!site) return;

    try {
      await checkPinProximity(site, { mode: "upload" });
      const url = await CM.imageData(file, 1200, 0.68);
      $("updatePreview").innerHTML = `<img src="${url}" alt="Status update preview" />`;
    } catch (err) {
      $("updatePhoto").value = "";
      toast(err.message);
    }
  });

  $("updateForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    if (!activeUpdateSiteId) return;
    const site = STATE.sites.find(s => s.id === activeUpdateSiteId);
    if (!site) return;

    const file = $("updatePhoto").files[0];
    if (!file) return toast("Capture a live photo using your camera.");

    try {
      await checkPinProximity(site, { mode: "upload" });

      const condition = $("updateCondition").value;
      const compressed = await CM.imageData(file, 1200, 0.68);
      const actor = activeActorMeta();
      const nowTs = Date.now();

      if (STATE.supabaseClient) {
        if (typeof CM.ensureRestoredSession === "function") {
          await CM.ensureRestoredSession();
        }
        if (!STATE.currentUser) {
          CM.openSheet("profileSheet");
          return toast("Sign in under Your Profile to post updates.");
        }
        const photoUrl = await CM.uploadPhotoToSupabase(compressed, STATE.currentUser.id);
        const { error: updErr } = await STATE.supabaseClient.from("site_updates").insert({
          site_id: site.id,
          update_kind: "condition",
          condition,
          photo_path: photoUrl,
          submitted_by: STATE.currentUser.id,
          submitted_by_name: actor.name,
          submitted_by_handle: actor.handle
        });
        if (updErr) throw updErr;

        await STATE.supabaseClient.from("sites").update({ status: condition }).eq("id", site.id);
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
        if (typeof CM.renderContributionsTable === "function") CM.renderContributionsTable();
        CM.openSiteDetail(site.id);
        toast("Site status update saved.");
      }
    } catch (err) {
      toast(err.message || "You're out of range from the pin location.");
    }
  });
})();
