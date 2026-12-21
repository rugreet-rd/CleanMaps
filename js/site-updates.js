(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, CONFIG, STATE, esc, uid, timeStr, cleanHandle, pinShareUrl, saveJson, toast } = CM;

  let activeUpdateSiteId = null;
  let activeCleanupSiteId = null;
  let activeCleanupSessionId = null;
  let localGpsChecks = {};

  const STAGES = [
    { key: "before", label: "Before", description: "Photograph the site before cleanup begins." },
    { key: "mid", label: "Mid-progress", description: "Photograph the site while cleanup is in progress." },
    { key: "after", label: "After", description: "Photograph the site after cleanup is complete." }
  ];
  const MAX_DISTANCE_M = 50;
  const MAX_ACCURACY_M = 50;

  // Stamps "CleanMaps" and the formatted date & time onto a compressed image data URL.
  function watermarkPhoto(dataUrl, timestamp = Date.now()) {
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

  function haversineMeters(lat1, lon1, lat2, lon2) {
    const rad = value => value * Math.PI / 180;
    const dLat = rad(lat2 - lat1);
    const dLon = rad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 +
      Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function getFreshGps(site) {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error("GPS is not available on this device."));
        return;
      }
      navigator.geolocation.getCurrentPosition(position => {
        const gps = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: position.coords.accuracy
        };
        if (!Number.isFinite(gps.accuracy) || gps.accuracy > MAX_ACCURACY_M) {
          reject(new Error(`GPS accuracy is too low (${Math.round(gps.accuracy || 0)} m). Move to an open area and try again. Accuracy must be ${MAX_ACCURACY_M} m or better.`));
          return;
        }
        const distance = haversineMeters(site.lat, site.lng, gps.lat, gps.lng);
        if (distance > MAX_DISTANCE_M) {
          reject(new Error(`You are approximately ${Math.round(distance)} m from this pin. Cleanup photos can only be submitted within ${MAX_DISTANCE_M} m.`));
          return;
        }
        resolve({ ...gps, distance, checkedAt: Date.now() });
      }, error => {
        const message = error.code === 1
          ? "Location permission was denied. Allow location access and try again."
          : "Could not get your current GPS location. Please try again.";
        reject(new Error(message));
      }, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
    });
  }

  function formatStageMeta(stage) {
    const when = stage.time || (stage.created ? timeStr(stage.created) : "Date unavailable");
    const who = stage.by || "Community contributor";
    const handle = stage.byHandle ? ` (${esc(stage.byHandle)})` : "";
    const badge = contributorCategoryMarkup(stage.byId);
    const links = socialLinksMarkup(stage.byId);
    return `<div class="cleanup-stage-meta"><b>${esc(when)}</b><br>Uploaded by ${esc(who)}${handle}${badge ? `<br>${badge}` : ""}${links}</div>`;
  }

  function renderCleanupTimeline(h) {
    const stageMap = h.stageItems || {};
    const legacy = h.stages || null;
    const photos = STAGES.map(stage => {
      const item = stageMap[stage.key];
      const src = item?.photo || legacy?.[stage.key] || "";
      return `<figure class="cleanup-stage-figure">
        ${src ? `<img src="${esc(src)}" alt="${stage.label} cleanup photo">` : `<div class="cleanup-stage-empty">${stage.label}<br><small>Not submitted</small></div>`}
        <figcaption>${stage.label}</figcaption>
      </figure>`;
    }).join("");

    const metadata = STAGES.map(stage => {
      const item = stageMap[stage.key];
      if (!item && legacy?.[stage.key]) {
        const badge = contributorCategoryMarkup(h.byId);
        const links = socialLinksMarkup(h.byId);
        return `<div class="cleanup-stage-meta"><b>${stage.label}</b><br>${esc(h.time || "Date unavailable")}<br>Uploaded by ${CM.authorMarkup(h.byId, h.by, h.byHandle)}${badge ? `<br>${badge}` : ""}${links}</div>`;
      }
      if (!item) return `<div class="cleanup-stage-meta"><b>${stage.label}</b><br><span class="sheet-hint">Awaiting photo</span></div>`;
      const badge = contributorCategoryMarkup(item.byId);
      const links = socialLinksMarkup(item.byId);
      return `<div class="cleanup-stage-meta"><b>${stage.label}</b><br>${esc(item.time || "Date unavailable")}<br>Uploaded by ${CM.authorMarkup(item.byId, item.by, item.byHandle)}${badge ? `<br>${badge}` : ""}${links}</div>`;
    }).join("");

    const completed = STAGES.every(stage => Boolean(stageMap[stage.key] || legacy?.[stage.key]));
    const count = STAGES.filter(stage => Boolean(stageMap[stage.key] || legacy?.[stage.key])).length;
    return `<div class="history-images cleanup-history-images">${photos}</div>
      <div class="cleanup-timeline-meta">${metadata}</div>
      <p class="sheet-hint cleanup-progress-label">${completed ? "All three cleanup stages submitted." : `${count} of 3 stages submitted · awaiting the next photo.`}</p>`;
  }

  function renderHistoryMarkup(site) {
    const sorted = (site.history || [])
      .slice()
      .sort((a, b) => (b.created || 0) - (a.created || 0));

    if (!sorted.length) {
      return `<p class="sheet-hint">No status or cleanup updates logged yet.</p>`;
    }

    return sorted.map(h => {
      if (h.type === "cleanup") {
        const stageCount = STAGES.filter(stage => Boolean(h.stageItems?.[stage.key] || h.stages?.[stage.key])).length;
        const heading = stageCount === 3 ? "Cleanup activity completed" : `Cleanup activity · ${stageCount}/3 stages`;
        return `<div class="history-item">
          <strong style="font-size:13px">${heading}</strong>
          ${renderCleanupTimeline(h)}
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

  async function getOrCreateCleanupSession(site) {
    if (STATE.supabaseClient) {
      const { data, error } = await STATE.supabaseClient.rpc("get_or_create_cleanup_session", {
        p_site_id: site.id
      });
      if (error) throw error;
      return data;
    }

    const partial = (site.history || [])
      .filter(item => item.type === "cleanup" && item.sessionId && !STAGES.every(stage => item.stageItems?.[stage.key]))
      .sort((a, b) => (b.created || 0) - (a.created || 0))[0];
    return partial?.sessionId || uid("CLSESSION-");
  }

  function currentSessionHistory(site) {
    return (site.history || []).find(item => item.type === "cleanup" && item.sessionId === activeCleanupSessionId) || null;
  }

  function getStageItems(site) {
    const entry = currentSessionHistory(site);
    return entry?.stageItems || {};
  }

  function renderCleanupForm(site) {
    const wrap = $("cleanupWrap");
    if (!wrap) return;
    const items = getStageItems(site);
    const nextStage = STAGES.find(stage => !items[stage.key]);
    const isSignedIn = !STATE.supabaseClient || Boolean(STATE.currentUser);
    const isVerified = canCurrentActorUpload();

    wrap.innerHTML = `
      <div class="cleanup-form-inner">
        <h3>Cleanup progress photos</h3>
        <p class="sheet-hint">Each stage is saved separately. Any verified contributor can submit the next missing stage. Your GPS must be within ${MAX_DISTANCE_M} m of this pin, with accuracy of ${MAX_ACCURACY_M} m or better.</p>
        <div class="cleanup-stage-list">
          ${STAGES.map(stage => {
            const item = items[stage.key];
            if (item) {
              return `<section class="cleanup-stage-card is-saved">
                <div><b>${stage.label}</b><span class="cleanup-stage-state">Saved</span></div>
                <img class="cleanup-stage-preview" src="${esc(item.photo)}" alt="${stage.label} photo">
                ${formatStageMeta(item)}
              </section>`;
            }
            const enabled = Boolean(nextStage && nextStage.key === stage.key && isSignedIn && isVerified);
            return `<section class="cleanup-stage-card ${enabled ? "is-next" : "is-locked"}" data-stage="${stage.key}">
              <div><b>${stage.label}</b><span class="cleanup-stage-state">${enabled ? "Next photo required" : "Waiting for previous stage"}</span></div>
              <p class="sheet-hint">${stage.description}</p>
              ${enabled ? `
                <button type="button" class="btn outline cleanup-check-gps" data-stage="${stage.key}">Check GPS and unlock camera</button>
                <label class="cleanup-camera-label hidden" id="cameraLabel-${stage.key}">Take ${stage.label} photo
                  <input type="file" accept="image/*" capture="environment" id="cleanupFile-${stage.key}" disabled>
                </label>
                <div class="cleanup-preview" id="cleanupPreview-${stage.key}"></div>
                <button type="button" class="btn primary cleanup-save-stage hidden" data-stage="${stage.key}" id="saveStage-${stage.key}" disabled>Save ${stage.label} photo</button>
              ` : `<p class="sheet-hint">${!isVerified && isSignedIn ? "Verification pending: verified status required." : "This stage becomes available after the previous photo has been saved."}</p>`}
            </section>`;
          }).join("")}
        </div>
        ${!isSignedIn ? `<p class="sheet-hint">Sign in under Your Profile to upload a cleanup photo.</p>` : ""}
        <div class="sheet-actions"><button type="button" id="cancelCleanupBtn" class="btn light">Close</button></div>
      </div>`;

    $("cancelCleanupBtn")?.addEventListener("click", () => {
      activeCleanupSiteId = null;
      activeCleanupSessionId = null;
      wrap.classList.add("hidden");
    });

    wrap.querySelectorAll(".cleanup-check-gps").forEach(button => {
      button.addEventListener("click", async () => {
        const stageKey = button.dataset.stage;
        button.disabled = true;
        button.textContent = "Checking your location…";
        try {
          const gps = await getFreshGps(site);
          localGpsChecks[stageKey] = gps;
          const label = $(`cameraLabel-${stageKey}`);
          const input = $(`cleanupFile-${stageKey}`);
          label?.classList.remove("hidden");
          if (input) input.disabled = false;
          button.textContent = `GPS verified · ${Math.round(gps.distance)} m from pin`;
          button.classList.add("success");
        } catch (err) {
          button.disabled = false;
          button.textContent = "Check GPS and unlock camera";
          toast(err.message);
        }
      });
    });

    wrap.querySelectorAll("input[id^='cleanupFile-']").forEach(input => {
      input.addEventListener("change", async () => {
        const stageKey = input.id.replace("cleanupFile-", "");
        const file = input.files?.[0];
        const preview = $(`cleanupPreview-${stageKey}`);
        const saveButton = $(`saveStage-${stageKey}`);
        if (preview) preview.innerHTML = "";
        if (!file) {
          saveButton?.classList.add("hidden");
          return;
        }
        try {
          const raw = await CM.imageData(file, 1200, 0.72);
          const data = await watermarkPhoto(raw, Date.now());
          if (preview) preview.innerHTML = `<img class="cleanup-stage-preview" src="${data}" alt="${stageKey} photo preview">`;
          saveButton?.classList.remove("hidden");
          if (saveButton) saveButton.disabled = false;
        } catch (err) {
          toast(err.message);
        }
      });
    });

    wrap.querySelectorAll(".cleanup-save-stage").forEach(button => {
      button.addEventListener("click", () => submitCleanupStage(site, button.dataset.stage, button));
    });
  }

  async function submitCleanupStage(site, stageKey, button) {
    const input = $(`cleanupFile-${stageKey}`);
    const file = input?.files?.[0];
    if (!file) return toast("Please take a photo for this stage.");
    if (STATE.supabaseClient && !STATE.currentUser) {
      CM.openSheet("profileSheet");
      return toast("Sign in under Your Profile to upload cleanup photos.");
    }
    if (!canCurrentActorUpload()) {
      CM.openSheet("profileSheet");
      return toast("Verification pending: verified status is required to upload cleanup photos.");
    }

    button.disabled = true;
    button.textContent = "Checking GPS…";
    try {
      const gps = await getFreshGps(site);
      const nowTs = Date.now();
      const rawCompressed = await CM.imageData(file, 1200, 0.72);
      const watermarked = await watermarkPhoto(rawCompressed, nowTs);
      const actor = activeActorMeta();
      let photoUrl = watermarked;

      if (STATE.supabaseClient) {
        photoUrl = await CM.uploadPhotoToSupabase(watermarked, STATE.currentUser.id);
        const { error } = await STATE.supabaseClient.rpc("submit_cleanup_stage", {
          p_session_id: activeCleanupSessionId,
          p_stage: stageKey,
          p_photo_path: photoUrl,
          p_actor_label: null,
          p_device_lat: gps.lat,
          p_device_lng: gps.lng,
          p_device_accuracy_m: gps.accuracy
        });
        if (error) throw error;
      } else {
        site.history = site.history || [];
        let entry = currentSessionHistory(site);
        if (!entry) {
          entry = {
            id: uid("CL-"), sessionId: activeCleanupSessionId,
            type: "cleanup", title: "Cleanup activity", condition: "reported",
            stageItems: {}, created: nowTs, time: timeStr(nowTs)
          };
          site.history.push(entry);
        }
        entry.stageItems = entry.stageItems || {};
        entry.stageItems[stageKey] = {
          photo: photoUrl, by: actor.name, byHandle: actor.handle, byId: actor.id,
          time: timeStr(nowTs), created: nowTs
        };
        entry.created = nowTs;
        if (stageKey === "after") {
          entry.condition = "cleaned";
          site.status = "cleaned";
        }
        saveJson(CONFIG.SITES_KEY, STATE.sites);
      }

      localGpsChecks = {};
      if (STATE.supabaseClient) await CM.loadSitesFromSupabase();
      else {
        CM.renderMapPins();
        if (typeof CM.renderContributionsTable === "function") CM.renderContributionsTable();
      }
      const refreshedSite = STATE.sites.find(item => item.id === site.id) || site;
      if (stageKey === "after") {
        toast("After photo saved. Cleanup stages completed.");
      } else {
        toast(`${stageKey === "before" ? "Before" : "Mid-progress"} photo saved. The next stage is now available.`);
      }
      CM.openSiteDetail(refreshedSite.id);
      if (stageKey === "after") {
        activeCleanupSiteId = null;
        activeCleanupSessionId = null;
        return;
      }
      activeCleanupSiteId = refreshedSite.id;
      $("cleanupWrap")?.classList.remove("hidden");
      renderCleanupForm(refreshedSite);
    } catch (err) {
      button.disabled = false;
      button.textContent = `Save ${stageKey === "mid" ? "Mid-progress" : stageKey[0].toUpperCase() + stageKey.slice(1)} photo`;
      toast(err.message || "Could not save this cleanup photo.");
    }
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
        activeCleanupSiteId = null;
        activeCleanupSessionId = null;
        $("cleanupWrap")?.classList.add("hidden");
        $("updateForm")?.reset();
        syncUpdateConditionOptions(site);
        if ($("updatePreview")) $("updatePreview").innerHTML = "";
        $("updateWrap")?.classList.remove("hidden");
        $("updateWrap")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      };

      $("openCleanupFormBtn").onclick = async () => {
        if (STATE.supabaseClient && !STATE.currentUser) {
          CM.openSheet("profileSheet");
          return toast("Sign in under Your Profile to contribute cleanup photos.");
        }
        if (!canCurrentActorUpload()) {
          CM.openSheet("profileSheet");
          return toast("Verification pending: verified status is required to upload cleanup photos.");
        }
        activeCleanupSiteId = site.id;
        activeUpdateSiteId = null;
        localGpsChecks = {};
        $("updateWrap")?.classList.add("hidden");
        const wrap = $("cleanupWrap");
        if (wrap) {
          wrap.classList.remove("hidden");
          wrap.innerHTML = `<p class="sheet-hint">Loading cleanup progress…</p>`;
        }
        try {
          activeCleanupSessionId = await getOrCreateCleanupSession(site);
          if (STATE.supabaseClient) {
            const { data, error } = await STATE.supabaseClient
              .from("site_updates")
              .select("*")
              .eq("cleanup_session_id", activeCleanupSessionId)
              .order("created_at", { ascending: true });
            if (error) throw error;
            const stageItems = {};
            (data || []).forEach(row => {
              const prof = row.submitted_by ? STATE.profilesMap[row.submitted_by] : null;
              stageItems[row.stage] = {
                photo: row.photo_path,
                by: prof?.displayName || row.submitted_by_name || "Community contributor",
                byHandle: prof?.handle || row.submitted_by_handle || "",
                byId: row.submitted_by || null,
                time: timeStr(new Date(row.created_at).getTime()),
                created: new Date(row.created_at).getTime()
              };
            });
            site.history = site.history || [];
            let entry = site.history.find(item => item.type === "cleanup" && item.sessionId === activeCleanupSessionId);
            if (!entry) {
              entry = { id: activeCleanupSessionId, sessionId: activeCleanupSessionId, type: "cleanup", title: "Cleanup activity", stageItems, created: Date.now() };
              site.history.push(entry);
            } else {
              entry.stageItems = stageItems;
            }
          }
          renderCleanupForm(site);
          wrap?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        } catch (err) {
          if (wrap) wrap.innerHTML = `<p class="sheet-hint">Could not load cleanup progress: ${esc(err.message)}</p><button type="button" class="btn light" id="cancelCleanupBtn">Close</button>`;
          $("cancelCleanupBtn")?.addEventListener("click", () => wrap?.classList.add("hidden"));
        }
      };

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
      const gps = await getFreshGps(site);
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
      const url = await watermarkPhoto(raw, Date.now());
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
      const gps = await getFreshGps(site);
      let condition = $("updateCondition").value;
      if (condition === "overflowing" && site.category !== "dustbin") {
        condition = "reported";
      }
      const nowTs = Date.now();
      const rawCompressed = await CM.imageData(file, 1200, 0.72);
      const watermarked = await watermarkPhoto(rawCompressed, nowTs);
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
