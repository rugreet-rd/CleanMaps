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
            ? "Before / Mid / After cleanup logged"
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
          <button type="button" class="btn outline" id="openCleanupFormBtn">🧹 Before / Mid / After</button>
          <button type="button" class="btn light" id="shareSitePinBtn">🔗 Share</button>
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
        $("updateWrap")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      };

      $("openCleanupFormBtn").onclick = () => {
        activeCleanupSiteId = site.id;
        activeUpdateSiteId = null;
        $("updateWrap")?.classList.add("hidden");
        $("cleanupForm")?.reset();
        if ($("cleanupPreview")) $("cleanupPreview").innerHTML = "";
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

  $("cancelCleanupBtn")?.addEventListener("click", () => {
    activeCleanupSiteId = null;
    $("cleanupWrap")?.classList.add("hidden");
  });

  $("updatePhoto")?.addEventListener("change", async () => {
    const file = $("updatePhoto").files[0];
    if ($("updatePreview")) $("updatePreview").innerHTML = "";
    if (!file) return;
    try {
      const url = await CM.imageData(file, 1200, 0.68);
      $("updatePreview").innerHTML = `<img src="${url}" alt="Status update preview" />`;
    } catch (err) {
      toast(err.message);
    }
  });

  $("updateForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    if (!activeUpdateSiteId) return;
    const site = STATE.sites.find(s => s.id === activeUpdateSiteId);
    if (!site) return;

    const file = $("updatePhoto").files[0];
    if (!file) return toast("Please capture or select a photo.");

    try {
      const condition = $("updateCondition").value;
      const compressed = await CM.imageData(file, 1200, 0.68);
      const actor = activeActorMeta();
      const nowTs = Date.now();

      if (STATE.supabaseClient) {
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
      toast(err.message || "Could not publish status update.");
    }
  });

  $("cleanupForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    if (!activeCleanupSiteId) return;
    const site = STATE.sites.find(s => s.id === activeCleanupSiteId);
    if (!site) return;

    const bFile = $("beforePhoto").files[0];
    const mFile = $("midPhoto").files[0];
    const aFile = $("afterPhoto").files[0];
    if (!bFile || !mFile || !aFile) {
      return toast("Before, Mid, and After photos are all required.");
    }

    try {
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
          return toast("Sign in under Your Profile to publish cleanup records.");
        }
        const [bUrl, mUrl, aUrl] = await Promise.all([
          CM.uploadPhotoToSupabase(bImg, STATE.currentUser.id),
          CM.uploadPhotoToSupabase(mImg, STATE.currentUser.id),
          CM.uploadPhotoToSupabase(aImg, STATE.currentUser.id)
        ]);

        const { error: clErr } = await STATE.supabaseClient.from("site_updates").insert({
          site_id: site.id,
          update_kind: "cleanup",
          stage: "after",
          condition: "cleaned",
          photo_path: aUrl,
          stages: { before: bUrl, mid: mUrl, after: aUrl },
          actor_label: $("cleanupActor")?.value || "",
          submitted_by: STATE.currentUser.id,
          submitted_by_name: actor.name,
          submitted_by_handle: actor.handle
        });
        if (clErr) throw clErr;

        await STATE.supabaseClient.from("sites").update({ status: "cleaned" }).eq("id", site.id);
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
          stages: { before: bImg, mid: mImg, after: aImg },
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
        if (typeof CM.renderContributionsTable === "function") CM.renderContributionsTable();
        CM.openSiteDetail(site.id);
        toast("Cleanup record saved.");
      }
    } catch (err) {
      toast(err.message || "Could not save cleanup record.");
    }
  });
})();
