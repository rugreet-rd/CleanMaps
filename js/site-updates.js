(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, CONFIG, STATE, esc, uid, timeStr, cleanHandle, pinShareUrl, saveJson, toast } = CM;

  let activeUpdateSiteId = null;
  let localGpsChecks = {};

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

  function canCurrentActorUpload() {
    if (!STATE.supabaseClient) return true;
    if (!STATE.currentUser) return false;
    if (typeof CM.canUserContribute === "function") {
      return Boolean(CM.canUserContribute(STATE.currentUser.id));
    }
    return true;
  }

  // Verified badge label only (never shown for Individual accounts).
  function contributorCategory(userId) {
    if (typeof CM.getProfileBadgeLabel === "function") {
      return CM.getProfileBadgeLabel(userId) || "";
    }
    const profile = userId ? STATE.profilesMap[userId] : null;
    if (!profile) return "";
    const role = profile.role === "citizen" ? "individual" : profile.role;
    if (!role || role === "individual") return "";
    if (role === "worker") {
      const parent = profile.parentOrgId ? STATE.profilesMap[profile.parentOrgId] : null;
      if (!parent || !parent.verified) return "";
      return parent.orgCategory || "";
    }
    if (!profile.verified) return "";
    return profile.orgCategory || "";
  }

  function contributorCategoryMarkup(userId) {
    const badge = contributorCategory(userId);
    if (!badge) return "";
    return `<span class="contributor-category">✓ ${esc(badge)}</span>`;
  }

  function socialLinksMarkup(userId) {
    if (typeof CM.socialLinksMarkup === "function") {
      return CM.socialLinksMarkup(userId) || "";
    }
    return "";
  }

  function syncUpdateConditionOptions(site) {
    const select = $("updateCondition");
    if (!select) return;

    const isDustbin = site?.category === "dustbin";
    let overflowOpt = select.querySelector('option[value="overflowing"]');

    if (isDustbin) {
      if (!overflowOpt) {
        overflowOpt = document.createElement("option");
        overflowOpt.value = "overflowing";
        overflowOpt.textContent = "Overflowing (Public dustbin)";
        select.appendChild(overflowOpt);
      }
    } else if (overflowOpt) {
      if (select.value === "overflowing") select.value = "reported";
      overflowOpt.remove();
    }
  }

  function conditionLabel(condition) {
    if (condition === "cleaned") return "Cleaned";
    if (condition === "overflowing") return "Overflowing";
    return "Not Cleaned";
  }

  function eventTimestamp(item) {
    if (item?.created && Number.isFinite(Number(item.created))) return Number(item.created);
    if (item?.time) {
      const parsed = Date.parse(item.time);
      if (Number.isFinite(parsed)) return parsed;
    }
    return 0;
  }

  // State 0 ("reported"): initial pin creation.
  // cleanedCount increments only on transition: reported -> cleaned (status update or completed After photo).
  // repollutedCount increments only on transition: cleaned -> reported or overflowing.
  CM.siteCycleCounts = function siteCycleCounts(site) {
    let state = "reported";
    let cleanedCount = 0;
    let repollutedCount = 0;

    const events = (site?.history || [])
      .slice()
      .sort((a, b) => eventTimestamp(a) - eventTimestamp(b));

    events.forEach(h => {
      let nextState = null;

      if (h.type === "cleanup") {
        const hasAfterPhoto = Boolean(h.stageItems?.after?.photo || h.stages?.after);
        if (hasAfterPhoto || h.condition === "cleaned") {
          nextState = "cleaned";
        }
      } else {
        nextState = h.condition === "cleaned" ? "cleaned" : "reported";
      }

      if (!nextState) return;

      if (state === "reported" && nextState === "cleaned") {
        cleanedCount += 1;
        state = "cleaned";
      } else if (state === "cleaned" && nextState === "reported") {
        repollutedCount += 1;
        state = "reported";
      }
    });

    return { cleanedCount, repollutedCount };
  };

  function renderHistoryMarkup(site) {
    const sorted = (site.history || [])
      .slice()
      .sort((a, b) => (b.created || 0) - (a.created || 0));

    if (!sorted.length) {
      return `<p class="sheet-hint">No status or cleanup updates logged yet.</p>`;
    }

    const stages = CM.CLEANUP_STAGES || [];
    return sorted.map(h => {
      if (h.type === "cleanup") {
        const stageCount = stages.filter(stage => Boolean(h.stageItems?.[stage.key] || h.stages?.[stage.key])).length;
        const heading = stageCount === 3 ? "Cleanup activity completed" : `Cleanup activity · ${stageCount}/3 stages`;
        return `<div class="history-item">
          <strong style="font-size:13px">${heading}</strong>
          ${CM.renderCleanupTimeline(h)}
        </div>`;
      }

      const statusText = `Status update: ${conditionLabel(h.condition)}`;
      const mediaHtml = h.photo
        ? `<img class="history-photo" src="${esc(h.photo)}" alt="Site update photo" />`
        : "";
      const badge = contributorCategoryMarkup(h.byId);
      const links = socialLinksMarkup(h.byId);
      return `<div class="history-item">
        <strong style="font-size:13px">${esc(h.title || "Site condition update")}</strong>
        <p class="sheet-hint" style="margin:3px 0">${esc(statusText)} · ${CM.authorMarkup(h.byId, h.by, h.byHandle)}${badge ? ` · ${badge}` : ""} · ${esc(h.time || "")}</p>
        ${mediaHtml}
        ${links}
      </div>`;
    }).join("");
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
    if ($("detailTitle")) $("detailTitle").textContent = site.name;

    const { cleanedCount, repollutedCount } = CM.siteCycleCounts(site);

    const body = $("siteDetailsBody");
    if (body) {
      body.innerHTML = `
        <div style="margin-bottom:8px;display:flex;flex-wrap:wrap;align-items:center;gap:6px">
          ${CM.daysStatusBadge(site)}
          <span class="sheet-hint">· Cleaned: <b>${cleanedCount}</b> ${cleanedCount === 1 ? "time" : "times"}</span>
          <span class="sheet-hint">· Repolluted: <b>${repollutedCount}</b> ${repollutedCount === 1 ? "time" : "times"}</span>
          <span class="sheet-hint">· ${esc(CM.LABELS[site.category] || site.category)}</span>
        </div>
        ${site.photo ? `<img class="history-photo" src="${esc(site.photo)}" alt="Initial site photo" />` : ""}
        ${socialLinksMarkup(site.byId)}
        <div style="margin-top:8px;font-size:13px">
          ${site.landmark ? `<p style="margin:4px 0"><b>Landmark:</b> ${esc(site.landmark)}</p>` : ""}
          ${site.area ? `<p style="margin:4px 0"><b>Area / PIN:</b> ${esc(site.area)}</p>` : ""}
          ${site.address ? `<p style="margin:4px 0"><b>Address:</b> ${esc(site.address)}</p>` : ""}
          <p style="margin:4px 0"><b>Coordinates:</b> ${Number(site.lat).toFixed(6)}, ${Number(site.lng).toFixed(6)}</p>
          <p style="margin:4px 0"><b>Reported by:</b> ${CM.authorMarkup(site.byId, site.by, site.byHandle)} · ${esc(site.created)}</p>
        </div>
        <div class="detail-actions">
          <button type="button" class="btn primary" id="openUpdateFormBtn">＋ Update Status</button>
          <button type="button" class="btn outline" id="openCleanupFormBtn">🧹 Before / Mid / After</button>
          <button type="button" class="btn light" id="shareSitePinBtn">🔗 Share</button>
        </div>
        <h3 style="font-size:14px;margin:10px 0 6px">Site Timeline</h3>
        ${renderHistoryMarkup(site)}
      `;

      $("openUpdateFormBtn").onclick = () => {
        if (STATE.supabaseClient && !STATE.currentUser) {
          CM.openSheet("profileSheet");
          return toast("Sign in under Your Profile to post updates.");
        }
        if (!canCurrentActorUpload()) {
          CM.openSheet("profileSheet");
          return toast("Verification pending: verified status is required to update site status.");
        }
        activeUpdateSiteId = site.id;
        localGpsChecks = {};
        if ($("updatePhoto")) { $("updatePhoto").value = ""; $("updatePhoto").disabled = true; }
        if ($("updateCameraLabel")) $("updateCameraLabel").classList.add("hidden");
        if ($("updateCheckGpsBtn")) {
          $("updateCheckGpsBtn").disabled = false;
          $("updateCheckGpsBtn").textContent = "Check GPS and unlock camera";
          $("updateCheckGpsBtn").classList.remove("success");
        }
        CM.resetCleanupState();
        $("cleanupWrap")?.classList.add("hidden");
        $("updateForm")?.reset();
        syncUpdateConditionOptions(site);
        if ($("updatePreview")) $("updatePreview").innerHTML = "";
        $("updateWrap")?.classList.remove("hidden");
        $("updateWrap")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      };

      $("openCleanupFormBtn").onclick = () => CM.openCleanupWorkflow(site);

      $("shareSitePinBtn").onclick = async () => {
        const url = pinShareUrl(site.id);
        if (navigator.share) {
          try { await navigator.share({ title: site.name, url }); return; } catch (_) {}
        }
        try {
          await navigator.clipboard.writeText(url);
          toast("Pin link copied to clipboard.");
        } catch (_) { prompt("Copy pin link:", url); }
      };
    }

    $("updateWrap")?.classList.add("hidden");
    $("cleanupWrap")?.classList.add("hidden");
    if (!silent) CM.openSheet("siteDetailSheet");
  };

  $("cancelUpdateBtn")?.addEventListener("click", () => {
    activeUpdateSiteId = null;
    localGpsChecks = {};
    $("updateWrap")?.classList.add("hidden");
  });

  $("updateCheckGpsBtn")?.addEventListener("click", async () => {
    const site = STATE.sites.find(item => item.id === activeUpdateSiteId);
    if (!site) return toast("Open a site pin before checking GPS.");
    const button = $("updateCheckGpsBtn");
    const input = $("updatePhoto");
    button.disabled = true;
    button.textContent = "Checking your location…";
    try {
      const gps = await CM.getFreshCleanupGps(site);
      localGpsChecks.update = gps;
      if (input) input.disabled = false;
      $("updateCameraLabel")?.classList.remove("hidden");
      button.textContent = `GPS verified · ${Math.round(gps.distance)} m from pin`;
      button.classList.add("success");
    } catch (err) {
      button.disabled = false;
      button.textContent = "Check GPS and unlock camera";
      toast(err.message);
    }
  });

  $("updatePhoto")?.addEventListener("change", async () => {
    const file = $("updatePhoto").files[0];
    if ($("updatePreview")) $("updatePreview").innerHTML = "";
    if (!file) return;
    try {
      const raw = await CM.imageData(file, 1200, 0.72);
      const url = await CM.watermarkPhoto(raw, Date.now());
      $("updatePreview").innerHTML = `<img src="${url}" alt="Status update preview" />`;
    } catch (err) { toast(err.message); }
  });

  $("updateForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    if (!activeUpdateSiteId) return;
    const site = STATE.sites.find(s => s.id === activeUpdateSiteId);
    if (!site) return;

    if (STATE.supabaseClient && !STATE.currentUser) {
      CM.openSheet("profileSheet");
      return toast("Sign in under Your Profile to post updates.");
    }
    if (!canCurrentActorUpload()) {
      CM.openSheet("profileSheet");
      return toast("Verification pending: verified status is required to post updates.");
    }

    const file = $("updatePhoto").files[0];
    if (!localGpsChecks.update) return toast("First tap Check GPS and unlock camera at the site.");
    if (!file) return toast("Please capture a photo.");

    try {
      const gps = await CM.getFreshCleanupGps(site);
      let condition = $("updateCondition").value;
      if (condition === "overflowing" && site.category !== "dustbin") {
        condition = "reported";
      }
      const nowTs = Date.now();
      const rawCompressed = await CM.imageData(file, 1200, 0.72);
      const watermarked = await CM.watermarkPhoto(rawCompressed, nowTs);
      const actor = activeActorMeta();

      if (STATE.supabaseClient) {
        const photoUrl = await CM.uploadPhotoToSupabase(watermarked, STATE.currentUser.id);
        const { error: updErr } = await STATE.supabaseClient.rpc("submit_site_condition_update", {
          p_site_id: site.id,
          p_condition: condition,
          p_photo_path: photoUrl,
          p_device_lat: gps.lat,
          p_device_lng: gps.lng,
          p_device_accuracy_m: gps.accuracy
        });
        if (updErr) throw updErr;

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
          photo: watermarked,
          by: actor.name,
          byHandle: actor.handle,
          byId: actor.id,
          time: timeStr(nowTs),
          created: nowTs
        });
        site.status = condition === "cleaned" ? "cleaned" : "reported";
        saveJson(CONFIG.SITES_KEY, STATE.sites);

        $("updateWrap")?.classList.add("hidden");
        CM.renderMapPins();
        if (typeof CM.renderContributionsTable === "function") CM.renderContributionsTable();
        CM.openSiteDetail(site.id);
        toast("Site status update saved.");
      }
    } catch (err) {
      toast(err.message || "Could not publish status update.");
    }
  });
})();
