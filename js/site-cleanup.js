(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, CONFIG, STATE, esc, uid, timeStr, cleanHandle, saveJson, toast } = CM;

  let activeCleanupSiteId = null;
  let activeCleanupSessionId = null;
  let localGpsChecks = {};
  let extraDetailsOpen = false;
  let draftMetaBySession = {};

  const STAGES = [
    { key: "before", label: "Before", description: "Photograph the site before cleanup begins." },
    { key: "mid", label: "Mid-progress", description: "Photograph the site while cleanup is in progress." },
    { key: "after", label: "After", description: "Photograph the site after cleanup is complete." }
  ];
  const MAX_DISTANCE_M = 50;
  const MAX_ACCURACY_M = 50;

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

  function normalizeMeta(entry, sessionId) {
    const existing = entry?.meta || {};
    const draft = draftMetaBySession[sessionId] || {};
    const startedByUserId =
      existing.startedByUserId ||
      entry?.stageItems?.before?.byId ||
      draft.startedByUserId ||
      STATE.currentUser?.id ||
      null;

    const members = Array.isArray(existing.members)
      ? existing.members
      : Array.isArray(draft.members)
        ? draft.members
        : [];

    return {
      title: existing.title ?? draft.title ?? entry?.title ?? "",
      slogan: existing.slogan ?? draft.slogan ?? "",
      participantCount: existing.participantCount ?? draft.participantCount ?? "",
      startedByUserId,
      updatedAt: existing.updatedAt || draft.updatedAt || null,
      members: members.map(m => ({
        name: String(m?.name || "").trim(),
        handle: cleanHandle(m?.handle || ""),
        linkedUserId: m?.linkedUserId || null,
        position: String(m?.position || "").trim()
      }))
    };
  }

  function canEditSessionMeta(meta) {
    if (!STATE.supabaseClient) return true;
    const uidNow = STATE.currentUser?.id;
    if (!uidNow) return false;
    return Boolean(meta.startedByUserId && meta.startedByUserId === uidNow);
  }

  function lookupHandleMatch(rawValue) {
    const cleaned = cleanHandle(rawValue);
    if (!cleaned) return null;
    const entries = Object.entries(STATE.profilesMap || {});
    for (const [userId, prof] of entries) {
      if (cleanHandle(prof?.handle) === cleaned) {
        return {
          userId,
          handle: cleaned,
          displayName: prof?.displayName || cleaned
        };
      }
    }
    return null;
  }

  function searchHandleSuggestions(query) {
    const q = cleanHandle(query);
    if (!q) return [];
    const out = [];
    for (const [userId, prof] of Object.entries(STATE.profilesMap || {})) {
      const h = cleanHandle(prof?.handle);
      const name = String(prof?.displayName || "");
      if (h.includes(q) || name.toLowerCase().includes(q.toLowerCase())) {
        out.push({ userId, handle: h, displayName: name || h });
      }
      if (out.length >= 6) break;
    }
    return out;
  }

  function renderMemberRowHtml(member, idx, canEdit) {
    const handleVal = member.handle ? `@${member.handle}` : "";
    const displayVal = member.handle ? handleVal : member.name;
    return `
      <div class="cleanup-member-row" data-member-idx="${idx}">
        <div class="cleanup-member-inputs">
          <div class="cleanup-handle-wrap">
            <input
              type="text"
              class="cleanup-member-name"
              value="${esc(displayVal)}"
              placeholder="@handle or member name"
              list="cleanupHandleDatalist"
              ${canEdit ? "" : "disabled"}
            />
          </div>
          <input
            type="text"
            class="cleanup-member-position"
            value="${esc(member.position || "")}"
            placeholder="Position (e.g. Sector Lead)"
            ${canEdit ? "" : "disabled"}
          />
          ${canEdit ? `<button type="button" class="btn light cleanup-remove-member" title="Remove member" aria-label="Remove member">✕</button>` : ""}
        </div>
      </div>
    `;
  }

  function renderSessionMetaCard(site, entry) {
    const meta = normalizeMeta(entry, activeCleanupSessionId);
    const canEdit = canEditSessionMeta(meta);
    const members = meta.members || [];
    const handleOptions = Object.values(STATE.profilesMap || {})
      .map(p => cleanHandle(p?.handle))
      .filter(Boolean)
      .slice(0, 60)
      .map(h => `<option value="@${esc(h)}"></option>`)
      .join("");

    return `
      <div class="cleanup-meta-box" id="cleanupMetaBox">
        <datalist id="cleanupHandleDatalist">${handleOptions}</datalist>

        <label class="cleanup-meta-title-label">
          <span>Drive / Cleanup Title</span>
          <input
            type="text"
            id="cleanupSessionTitle"
            maxlength="90"
            value="${esc(meta.title)}"
            placeholder="e.g. Beach Clean 546"
            ${canEdit ? "" : "disabled"}
          />
        </label>

        ${!canEdit && meta.startedByUserId ? `<p class="sheet-hint cleanup-owner-note">Only the contributor who started the Before photo can edit the title and extra details.</p>` : ""}

        <button
          type="button"
          class="btn light cleanup-extra-toggle"
          id="toggleCleanupExtraBtn"
          aria-expanded="${extraDetailsOpen ? "true" : "false"}"
        >
          ${extraDetailsOpen ? "▾ Hide extra details" : "▸ Extra details (slogan, participants, team)"}
          <span class="cleanup-roster-count">· ${members.length} ${members.length === 1 ? "member" : "members"}</span>
        </button>

        <div id="cleanupExtraDrawer" class="cleanup-extra-drawer ${extraDetailsOpen ? "" : "hidden"}">
          <div class="form-row-2">
            <label>Slogan / drive note
              <input
                type="text"
                id="cleanupSessionSlogan"
                maxlength="140"
                value="${esc(meta.slogan)}"
                placeholder="e.g. Zero plastic on RK Beach"
                ${canEdit ? "" : "disabled"}
              />
            </label>
            <label>Participants count
              <input
                type="number"
                id="cleanupParticipantCount"
                min="0"
                max="10000"
                value="${esc(meta.participantCount)}"
                placeholder="e.g. 42"
                ${canEdit ? "" : "disabled"}
              />
            </label>
          </div>

          <div class="cleanup-members-section">
            <div class="cleanup-members-head">
              <strong>Team members &amp; positions</strong>
              ${canEdit ? `<button type="button" class="btn outline cleanup-add-member" id="addCleanupMemberBtn">+ Add member</button>` : ""}
            </div>
            <div id="cleanupMemberRows">
              ${members.map((m, i) => renderMemberRowHtml(m, i, canEdit)).join("")}
            </div>
          </div>
        </div>

        ${canEdit ? `
          <div class="sheet-actions" style="margin-top:8px">
            <button type="button" class="btn outline cleanup-save-meta" id="saveCleanupMetaBtn">Save title &amp; details</button>
          </div>
        ` : ""}
      </div>
    `;
  }

  function collectMetaFromDom(site, entry) {
    const base = normalizeMeta(entry, activeCleanupSessionId);
    const title = ($("cleanupSessionTitle")?.value || "").trim();
    const slogan = ($("cleanupSessionSlogan")?.value || "").trim();
    const rawCount = ($("cleanupParticipantCount")?.value || "").trim();
    const participantCount = rawCount === "" ? "" : Math.max(0, Number(rawCount) || 0);

    const rows = Array.from(document.querySelectorAll("#cleanupMemberRows .cleanup-member-row"));
    const members = rows
      .map(row => {
        const rawInput = (row.querySelector(".cleanup-member-name")?.value || "").trim();
        const position = (row.querySelector(".cleanup-member-position")?.value || "").trim();
        if (!rawInput && !position) return null;

        const isHandleSyntax = rawInput.startsWith("@");
        const matched = lookupHandleMatch(rawInput);
        if (matched) {
          return {
            name: matched.displayName,
            handle: matched.handle,
            linkedUserId: matched.userId,
            position
          };
        }
        if (isHandleSyntax) {
          const handle = cleanHandle(rawInput);
          return {
            name: handle || rawInput,
            handle,
            linkedUserId: null,
            position
          };
        }
        return {
          name: rawInput,
          handle: "",
          linkedUserId: null,
          position
        };
      })
      .filter(Boolean);

    return {
      title,
      slogan,
      participantCount,
      startedByUserId: base.startedByUserId || STATE.currentUser?.id || site?.byId || null,
      updatedAt: Date.now(),
      members
    };
  }

  async function persistSessionMeta(site, entry, meta) {
    if (!canEditSessionMeta(meta)) {
      throw new Error("Only the contributor who started this cleanup session can edit its details.");
    }

    draftMetaBySession[activeCleanupSessionId] = meta;

    if (entry) {
      entry.meta = meta;
      if (meta.title) entry.title = meta.title;
    }

    if (STATE.supabaseClient) {
      // Optional RPC if configured in Supabase; falls back gracefully if not yet migrated.
      try {
        const { error } = await STATE.supabaseClient.rpc("update_cleanup_session_meta", {
          p_session_id: activeCleanupSessionId,
          p_meta: meta
        });
        if (error && !/does not exist|schema cache/i.test(error.message || "")) {
          throw error;
        }
      } catch (err) {
        if (!/does not exist|schema cache/i.test(err?.message || "")) {
          throw err;
        }
      }
    } else {
      saveJson(CONFIG.SITES_KEY, STATE.sites);
    }
  }

  function renderMetaSummaryInTimeline(h) {
    const meta = h?.meta;
    if (!meta) return "";
    const parts = [];
    if (meta.slogan) parts.push(`<div class="cleanup-meta-slogan">“${esc(meta.slogan)}”</div>`);
    if (meta.participantCount !== "" && meta.participantCount != null) {
      parts.push(`<div class="cleanup-meta-count">Participants: <b>${esc(meta.participantCount)}</b></div>`);
    }
    if (Array.isArray(meta.members) && meta.members.length) {
      const chips = meta.members.map(m => {
        const handlePart = m.handle
          ? `<button type="button" class="cleanup-handle-chip" data-handle="${esc(m.handle)}">@${esc(m.handle)}</button>`
          : `<span>${esc(m.name)}</span>`;
        const posPart = m.position ? `<span class="cleanup-member-role">· ${esc(m.position)}</span>` : "";
        return `<span class="cleanup-member-pill">${handlePart}${posPart}</span>`;
      }).join("");
      parts.push(`<div class="cleanup-meta-members">${chips}</div>`);
    }
    return parts.length ? `<div class="cleanup-meta-summary">${parts.join("")}</div>` : "";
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
    return `${renderMetaSummaryInTimeline(h)}
      <div class="history-images cleanup-history-images">${photos}</div>
      <div class="cleanup-timeline-meta">${metadata}</div>
      <p class="sheet-hint cleanup-progress-label">${completed ? "All three cleanup stages submitted." : `${count} of 3 stages submitted · awaiting the next photo.`}</p>`;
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

  function wireMetaControls(site) {
    const entry = currentSessionHistory(site);
    const meta = normalizeMeta(entry, activeCleanupSessionId);
    const canEdit = canEditSessionMeta(meta);

    $("toggleCleanupExtraBtn")?.addEventListener("click", () => {
      extraDetailsOpen = !extraDetailsOpen;
      const drawer = $("cleanupExtraDrawer");
      const btn = $("toggleCleanupExtraBtn");
      drawer?.classList.toggle("hidden", !extraDetailsOpen);
      if (btn) {
        btn.setAttribute("aria-expanded", extraDetailsOpen ? "true" : "false");
        const count = document.querySelectorAll("#cleanupMemberRows .cleanup-member-row").length;
        btn.innerHTML = `${extraDetailsOpen ? "▾ Hide extra details" : "▸ Extra details (slogan, participants, team)"} <span class="cleanup-roster-count">· ${count} ${count === 1 ? "member" : "members"}</span>`;
      }
    });

    $("addCleanupMemberBtn")?.addEventListener("click", () => {
      if (!canEdit) return;
      const box = $("cleanupMemberRows");
      if (!box) return;
      const idx = box.querySelectorAll(".cleanup-member-row").length;
      box.insertAdjacentHTML("beforeend", renderMemberRowHtml({ name: "", handle: "", position: "" }, idx, true));
      const btn = $("toggleCleanupExtraBtn");
      if (btn) {
        const count = idx + 1;
        btn.innerHTML = `${extraDetailsOpen ? "▾ Hide extra details" : "▸ Extra details (slogan, participants, team)"} <span class="cleanup-roster-count">· ${count} ${count === 1 ? "member" : "members"}</span>`;
      }
    });

    $("cleanupMemberRows")?.addEventListener("click", e => {
      const removeBtn = e.target.closest(".cleanup-remove-member");
      if (!removeBtn || !canEdit) return;
      removeBtn.closest(".cleanup-member-row")?.remove();
    });

    $("saveCleanupMetaBtn")?.addEventListener("click", async () => {
      try {
        const collected = collectMetaFromDom(site, entry);
        await persistSessionMeta(site, entry, collected);
        toast("Cleanup title and details saved.");
      } catch (err) {
        toast(err.message || "Could not save details.");
      }
    });
  }

  function renderCleanupForm(site) {
    const wrap = $("cleanupWrap");
    if (!wrap) return;
    const entry = currentSessionHistory(site);
    const items = getStageItems(site);
    const nextStage = STAGES.find(stage => !items[stage.key]);
    const isSignedIn = !STATE.supabaseClient || Boolean(STATE.currentUser);
    const isVerified = canCurrentActorUpload();

    wrap.innerHTML = `
      <div class="cleanup-form-inner">
        <h3>Cleanup progress photos</h3>
        ${renderSessionMetaCard(site, entry)}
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

    wireMetaControls(site);

    $("cancelCleanupBtn")?.addEventListener("click", () => {
      CM.resetCleanupState();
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

      const existingEntry = currentSessionHistory(site);
      const collectedMeta = collectMetaFromDom(site, existingEntry);
      if (stageKey === "before" && !collectedMeta.startedByUserId) {
        collectedMeta.startedByUserId = actor.id;
      }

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
        await persistSessionMeta(site, existingEntry, collectedMeta);
      } else {
        site.history = site.history || [];
        let entry = existingEntry;
        if (!entry) {
          entry = {
            id: uid("CL-"),
            sessionId: activeCleanupSessionId,
            type: "cleanup",
            title: collectedMeta.title || "Cleanup activity",
            condition: "reported",
            meta: collectedMeta,
            stageItems: {},
            created: nowTs,
            time: timeStr(nowTs)
          };
          site.history.push(entry);
        } else {
          entry.meta = collectedMeta;
          if (collectedMeta.title) entry.title = collectedMeta.title;
        }
        entry.stageItems = entry.stageItems || {};
        entry.stageItems[stageKey] = {
          photo: photoUrl,
          by: actor.name,
          byHandle: actor.handle,
          byId: actor.id,
          time: timeStr(nowTs),
          created: nowTs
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
      const refreshedEntry = (refreshedSite.history || []).find(
        item => item.type === "cleanup" && item.sessionId === activeCleanupSessionId
      );
      if (refreshedEntry && draftMetaBySession[activeCleanupSessionId]) {
        refreshedEntry.meta = {
          ...draftMetaBySession[activeCleanupSessionId],
          ...(refreshedEntry.meta || {})
        };
      }

      if (stageKey === "after") {
        toast("After photo saved. Cleanup stages completed.");
      } else {
        toast(`${stageKey === "before" ? "Before" : "Mid-progress"} photo saved. The next stage is now available.`);
      }
      CM.openSiteDetail(refreshedSite.id);
      if (stageKey === "after") {
        CM.resetCleanupState();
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

  // Clickable @handle chips inside timeline roster
  document.addEventListener("click", e => {
    const chip = e.target.closest(".cleanup-handle-chip");
    if (!chip) return;
    const handle = cleanHandle(chip.dataset.handle);
    if (!handle) return;
    const searchInput = $("searchInput");
    if (searchInput) {
      searchInput.value = `@${handle}`;
      searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });

  CM.CLEANUP_STAGES = STAGES;
  CM.watermarkPhoto = watermarkPhoto;
  CM.getFreshCleanupGps = getFreshGps;
  CM.renderCleanupTimeline = renderCleanupTimeline;
  CM.searchCleanupHandles = searchHandleSuggestions;

  CM.resetCleanupState = function resetCleanupState() {
    activeCleanupSiteId = null;
    activeCleanupSessionId = null;
    localGpsChecks = {};
    extraDetailsOpen = false;
  };
CM.submitCleanupStage = async function submitCleanupStage({
  siteId,
  stage,
  photoDataUrl,
  coords,
  cleanupSessionId = null
}) {
  if (!STATE.supabaseClient || !STATE.currentUser) {
    throw new Error("Sign in under Your Profile first.");
  }
  if (!coords || typeof coords.lat !== "number" || typeof coords.lng !== "number") {
    throw new Error("GPS location is required to submit cleanup proof.");
  }

  // 1. Upload watermarked stage photo to Supabase Storage
  const photoPath = await CM.uploadPhotoToSupabase(photoDataUrl, STATE.currentUser.id);

  // 2. Commit cleanup stage via guarded RPC (checks verified + 50m GPS + stage order)
  const { data, error } = await STATE.supabaseClient.rpc("submit_cleanup_stage", {
    p_site_id: siteId,
    p_stage: stage,
    p_photo_path: photoPath,
    p_lat: coords.lat,
    p_lng: coords.lng,
    p_cleanup_session_id: cleanupSessionId
  });

  if (error) throw error;

  toast(
    stage === "after"
      ? "Cleanup completed — pin marked cleaned."
      : `${stage.toUpperCase()} photo logged (${data.distanceMeters}m from pin).`
  );

  if (typeof CM.loadSitesFromSupabase === "function") {
    await CM.loadSitesFromSupabase();
  }
  return data;
};


  CM.openCleanupWorkflow = async function openCleanupWorkflow(site) {
    if (STATE.supabaseClient && !STATE.currentUser) {
      CM.openSheet("profileSheet");
      return toast("Sign in under Your Profile to contribute cleanup photos.");
    }
    if (!canCurrentActorUpload()) {
      CM.openSheet("profileSheet");
      return toast("Verification pending: verified status is required to upload cleanup photos.");
    }
    activeCleanupSiteId = site.id;
    localGpsChecks = {};
    extraDetailsOpen = false;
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
        let beforeUserId = null;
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
          if (row.stage === "before" && row.submitted_by) {
            beforeUserId = row.submitted_by;
          }
        });
        site.history = site.history || [];
        let entry = site.history.find(item => item.type === "cleanup" && item.sessionId === activeCleanupSessionId);
        const draftMeta = draftMetaBySession[activeCleanupSessionId] || null;
        if (!entry) {
          entry = {
            id: activeCleanupSessionId,
            sessionId: activeCleanupSessionId,
            type: "cleanup",
            title: draftMeta?.title || "Cleanup activity",
            meta: draftMeta ? { ...draftMeta, startedByUserId: draftMeta.startedByUserId || beforeUserId } : (beforeUserId ? { startedByUserId: beforeUserId } : undefined),
            stageItems,
            created: Date.now()
          };
          site.history.push(entry);
        } else {
          entry.stageItems = stageItems;
          if (draftMeta) {
            entry.meta = { ...(entry.meta || {}), ...draftMeta };
          } else if (beforeUserId && !entry.meta?.startedByUserId) {
            entry.meta = { ...(entry.meta || {}), startedByUserId: beforeUserId };
          }
        }
      }
      renderCleanupForm(site);
      wrap?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    } catch (err) {
      if (wrap) wrap.innerHTML = `<p class="sheet-hint">Could not load cleanup progress: ${esc(err.message)}</p><button type="button" class="btn light" id="cancelCleanupBtn">Close</button>`;
      $("cancelCleanupBtn")?.addEventListener("click", () => wrap?.classList.add("hidden"));
    }
  };

  void activeCleanupSiteId;
})();
