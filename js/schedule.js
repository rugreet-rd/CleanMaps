/* js/schedule.js
 * CleanMaps Cleanup Schedule / Pre-Booking Controller
 * Broad site-resolution fix + "days left" countdown +
 * scheduled-day "Complete" button & next-day auto-completion +
 * guarded Supabase RPCs for create and status updates.
 */
(() => {
  "use strict";

  const CM = window.CleanMap || {};
  const STATE = CM.STATE || (window.CleanMap && window.CleanMap.STATE) || {};
  const sb = () => STATE.supabaseClient || CM.supabase || window.supabaseClient || null;
  const toast = msg => (typeof CM.toast === "function" ? CM.toast(msg) : alert(msg));

  const SCHEDULED_COLOR = "#f59e0b";

  const GOV_CATEGORIES = new Set([
    "Municipal Corporation",
    "Municipality",
    "Nagar Panchayat",
    "Grama Panchayat",
    "Other Govt. Department"
  ]);

  const ORG_CATEGORIES = new Set([
    "Youth Group",
    "Organisation / NGO"
  ]);

  const els = {
    siteDetailSheet: document.getElementById("siteDetailSheet"),
    siteDetailsBody: document.getElementById("siteDetailsBody"),
    detailTitle: document.getElementById("detailTitle"),
    scheduledBanner: document.getElementById("scheduledBanner"),
    scheduledBannerText: document.getElementById("scheduledBannerText"),
    cancelScheduleBtn: document.getElementById("cancelScheduleBtn"),
    pinActionBar: document.getElementById("pinActionBar"),
    scheduleCleanupBtn: document.getElementById("scheduleCleanupBtn"),
    scheduleWrap: document.getElementById("scheduleWrap"),
    scheduleForm: document.getElementById("scheduleForm"),
    scheduleDateTime: document.getElementById("scheduleDateTime"),
    scheduleType: document.getElementById("scheduleType"),
    scheduleVolunteers: document.getElementById("scheduleVolunteers"),
    scheduleNotes: document.getElementById("scheduleNotes"),
    closeScheduleFormBtn: document.getElementById("closeScheduleFormBtn"),
    saveScheduleBtn: document.getElementById("saveScheduleBtn"),
    scheduledCount: document.getElementById("scheduledCount"),
    upcomingBtn: document.getElementById("upcomingBtn"),
    upcomingFilterInput: document.getElementById("upcomingFilterInput"),
    upcomingGpsBtn: document.getElementById("upcomingGpsBtn"),
    upcomingListContainer: document.getElementById("upcomingListContainer")
  };

  let activeSiteId = null;
  let activeSiteMeta = null;
  let allSchedules = new Map();       // site_id -> active 'scheduled' event
  let completedSchedules = [];        // array of 'completed' events
  let userGps = null;

  const LOCAL_KEY = "cleanmap_schedules_v1";
  const LOCAL_COMPLETED_KEY = "cleanmap_schedules_completed_v1";

  function siteIdOf(site) {
    if (!site) return "";
    if (typeof site === "string" || typeof site === "number") return String(site).trim();
    const raw = site.id ?? site.site_id ?? site.uuid ?? site.siteId ?? "";
    return String(raw).trim();
  }

  function findSiteInStateById(id) {
    const target = String(id || "").trim();
    if (!target) return null;
    const pools = [STATE.sites, CM.sites, window.sites];
    for (const pool of pools) {
      if (Array.isArray(pool)) {
        const hit = pool.find(s => siteIdOf(s) === target);
        if (hit) return hit;
      } else if (pool && typeof pool === "object") {
        if (pool[target]) return pool[target];
      }
    }
    return null;
  }

  function findSiteInStateByTitle(title) {
    const t = String(title || "").trim().toLowerCase();
    if (!t || t === "site details") return null;
    const pools = [STATE.sites, CM.sites, window.sites];
    for (const pool of pools) {
      if (!Array.isArray(pool)) continue;
      const hit = pool.find(s => String(s?.name || s?.title || "").trim().toLowerCase() === t);
      if (hit) return hit;
    }
    return null;
  }

  function resolveActiveSite() {
    const objCandidates = [
      CM.activeSite, CM.selectedSite, CM.currentSite,
      STATE.activeSite, STATE.selectedSite, STATE.currentSite,
      window.activeSite, window.selectedSite, window.currentSite
    ];
    for (const c of objCandidates) {
      const id = siteIdOf(c);
      if (id) {
        activeSiteId = id;
        activeSiteMeta = typeof c === "object" ? c : (findSiteInStateById(id) || { id });
        return { id, site: activeSiteMeta };
      }
    }

    const idCandidates = [
      CM.activeSiteId, CM.selectedSiteId, CM.currentSiteId,
      STATE.activeSiteId, STATE.selectedSiteId, STATE.currentSiteId, STATE.editingSiteId,
      window.activeSiteId, window.selectedSiteId
    ];
    for (const rawId of idCandidates) {
      const id = String(rawId || "").trim();
      if (id) {
        activeSiteId = id;
        activeSiteMeta = findSiteInStateById(id) || { id };
        return { id, site: activeSiteMeta };
      }
    }

    if (els.siteDetailSheet) {
      const attrNode =
        els.siteDetailSheet.querySelector("[data-site-id], [data-siteid], [data-id]") ||
        els.siteDetailSheet;
      const domId = (
        els.siteDetailSheet.dataset.siteId ||
        attrNode?.dataset?.siteId ||
        attrNode?.dataset?.siteid ||
        attrNode?.getAttribute?.("data-site-id") ||
        attrNode?.getAttribute?.("data-id") ||
        ""
      ).trim();
      if (domId) {
        activeSiteId = domId;
        activeSiteMeta = findSiteInStateById(domId) || { id: domId };
        return { id: domId, site: activeSiteMeta };
      }
    }

    const isSheetVisible =
      els.siteDetailSheet &&
      !els.siteDetailSheet.classList.contains("hidden") &&
      getComputedStyle(els.siteDetailSheet).display !== "none";

    if (isSheetVisible) {
      const byTitle = findSiteInStateByTitle(els.detailTitle?.textContent);
      if (byTitle) {
        const id = siteIdOf(byTitle);
        activeSiteId = id;
        activeSiteMeta = byTitle;
        return { id, site: byTitle };
      }
      if (activeSiteId) {
        return { id: activeSiteId, site: activeSiteMeta || { id: activeSiteId } };
      }
    }

    return null;
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function linkifyMessage(text) {
    if (!text) return "";
    const escaped = escapeHtml(text);
    return escaped.replace(/\b((?:https?:\/\/|www\.)[^\s<]+)/gi, raw => {
      const href = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
      return `<a href="${href}" target="_blank" rel="noopener noreferrer" class="schedule-link">${raw}</a>`;
    });
  }

  function formatScheduleTime(isoStr) {
    if (!isoStr) return "—";
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return isoStr;
    return d.toLocaleString("en-IN", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit"
    });
  }

  function getScheduleDiffDays(isoStr) {
    if (!isoStr) return null;
    const target = new Date(isoStr);
    if (isNaN(target.getTime())) return null;

    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const targetStart = new Date(target.getFullYear(), target.getMonth(), target.getDate());
    return Math.round((targetStart - todayStart) / 86400000);
  }

  function getDaysLeftLabel(isoStr) {
    const diffDays = getScheduleDiffDays(isoStr);
    if (diffDays === null) return "";
    if (diffDays === 0) return "Today";
    if (diffDays === 1) return "1 day left";
    if (diffDays > 1) return `${diffDays} days left`;
    if (diffDays === -1) return "1 day ago";
    return `${Math.abs(diffDays)} days ago`;
  }

  function isScheduleDueToday(schedule) {
    return getScheduleDiffDays(schedule?.scheduled_at) === 0;
  }

  function isSchedulePastDate(schedule) {
    const diff = getScheduleDiffDays(schedule?.scheduled_at);
    return diff !== null && diff < 0;
  }

  function normalizeRole(role) {
    if (role === "citizen" || !role) return "individual";
    return String(role).toLowerCase();
  }

  function getEffectiveScheduleProfile() {
    const userId = STATE?.currentUser?.id;
    const prof = userId && STATE?.profilesMap ? STATE.profilesMap[userId] : null;
    if (!userId || !prof) return null;

    const role = normalizeRole(prof.role);
    if (role === "worker" && prof.parentOrgId && STATE.profilesMap[prof.parentOrgId]) {
      return {
        userId,
        actingProfile: prof,
        ownerProfile: STATE.profilesMap[prof.parentOrgId],
        ownerUserId: prof.parentOrgId
      };
    }
    return { userId, actingProfile: prof, ownerProfile: prof, ownerUserId: userId };
  }

  function isAllowedCategory(profile) {
    if (!profile) return false;
    const role = normalizeRole(profile.role);
    const cat = String(profile.orgCategory || "").trim();
    if (role === "organization") return ORG_CATEGORIES.has(cat);
    if (role === "government") return GOV_CATEGORIES.has(cat);
    return false;
  }

  function canManageSchedules() {
    const ctx = getEffectiveScheduleProfile();
    if (!ctx?.ownerProfile?.verified) return false;
    return isAllowedCategory(ctx.ownerProfile);
  }

  function isGovernmentUser() {
    if (typeof CM.isGovernmentProfile === "function") {
      return CM.isGovernmentProfile(STATE?.currentUser?.id);
    }
    const ctx = getEffectiveScheduleProfile();
    return Boolean(ctx && normalizeRole(ctx.ownerProfile?.role) === "government");
  }

  function isOwnerOfSchedule(schedule) {
    if (!schedule) return false;
    const ctx = getEffectiveScheduleProfile();
    if (!ctx) return false;
    if (schedule.org_user_id && ctx.ownerUserId) {
      return String(schedule.org_user_id) === String(ctx.ownerUserId);
    }
    return Boolean(
      schedule.org_handle &&
      ctx.ownerProfile?.handle &&
      schedule.org_handle === ctx.ownerProfile.handle
    );
  }

  function haversineKm(lat1, lng1, lat2, lng2) {
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLng = ((lng2 - lng1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos((lat1 * Math.PI) / 180) *
        Math.cos((lat2 * Math.PI) / 180) *
        Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  }

  function applyScheduledMarkerColors() {
    const markersObj = CM.markers || CM.siteMarkers || STATE?.markersById || null;
    const updateOne = (id, marker) => {
      if (!marker) return;
      const isScheduled = allSchedules.has(String(id));
      if (typeof marker.setStyle === "function") {
        const baseColor = marker.options?.baseColor || marker.options?.color || "#dc2626";
        if (!marker.options.baseColor) marker.options.baseColor = baseColor;
        marker.setStyle({
          color: isScheduled ? SCHEDULED_COLOR : marker.options.baseColor,
          fillColor: isScheduled ? SCHEDULED_COLOR : marker.options.baseColor
        });
      }
      const el = typeof marker.getElement === "function" ? marker.getElement() : null;
      if (el) el.classList.toggle("pin-scheduled", isScheduled);
    };

    if (markersObj instanceof Map) markersObj.forEach((m, id) => updateOne(id, m));
    else if (markersObj && typeof markersObj === "object") {
      Object.entries(markersObj).forEach(([id, m]) => updateOne(id, m));
    }
  }

  function saveLocalSchedules() {
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify(Array.from(allSchedules.values())));
      localStorage.setItem(LOCAL_COMPLETED_KEY, JSON.stringify(completedSchedules));
    } catch (_) {}
  }

  function addCompletedLocal(row) {
    if (!row) return;
    const completedRow = { ...row, status: "completed" };
    const key = completedRow.id || `${completedRow.site_id}_${completedRow.scheduled_at}`;
    completedSchedules = completedSchedules.filter(
      c => (c.id || `${c.site_id}_${c.scheduled_at}`) !== key
    );
    completedSchedules.unshift(completedRow);
  }

  function autoCompleteExpiredInMemory() {
    const expired = [];
    allSchedules.forEach((row, siteId) => {
      if (isSchedulePastDate(row)) {
        expired.push({ siteId, row });
      }
    });
    expired.forEach(({ siteId, row }) => {
      allSchedules.delete(siteId);
      addCompletedLocal(row);
    });
    return expired;
  }

  function loadLocalSchedules() {
    try {
      const raw = localStorage.getItem(LOCAL_KEY);
      if (raw) {
        const arr = JSON.parse(raw);
        allSchedules.clear();
        arr.forEach(s => {
          if (s && s.site_id && s.status === "scheduled") {
            allSchedules.set(String(s.site_id).trim(), s);
          }
        });
      }
      const rawDone = localStorage.getItem(LOCAL_COMPLETED_KEY);
      if (rawDone) {
        const arrDone = JSON.parse(rawDone);
        if (Array.isArray(arrDone)) completedSchedules = arrDone;
      }
      const expired = autoCompleteExpiredInMemory();
      if (expired.length) saveLocalSchedules();
    } catch (_) {}
  }

  async function setScheduleStatusOnServer(eventId, action) {
    const client = sb();
    if (!client || !eventId) return { ok: false, data: null };
    const { data, error } = await client.rpc("set_cleanup_event_status_guarded", {
      p_event_id: eventId,
      p_action: action
    });
    if (error) throw error;
    return { ok: true, data };
  }

  async function fetchSchedulesFromServer() {
    const client = sb();
    if (!client) {
      loadLocalSchedules();
      updateScheduledCount();
      applyScheduledMarkerColors();
      return;
    }
    try {
      const { data, error } = await client
        .from("cleanup_events")
        .select("*")
        .in("status", ["scheduled", "completed"])
        .order("scheduled_at", { ascending: true });
      if (error) throw error;

      allSchedules.clear();
      completedSchedules = [];
      const toAutoComplete = [];

      (data || []).forEach(row => {
        if (!row?.site_id) return;
        if (row.status === "completed") {
          completedSchedules.push(row);
        } else if (row.status === "scheduled") {
          if (isSchedulePastDate(row)) {
            completedSchedules.push({ ...row, status: "completed" });
            toAutoComplete.push(row);
          } else {
            allSchedules.set(String(row.site_id).trim(), row);
          }
        }
      });

      completedSchedules.sort((a, b) => new Date(b.scheduled_at) - new Date(a.scheduled_at));
      saveLocalSchedules();

      if (toAutoComplete.length && STATE?.currentUser) {
        await Promise.all(
          toAutoComplete.map(row =>
            setScheduleStatusOnServer(row.id, "complete").catch(err => {
              console.warn("schedule.js: auto-complete RPC skipped", err?.message || err);
            })
          )
        );
      }
    } catch (err) {
      console.warn("schedule.js: Supabase fetch fallback to local cache", err?.message || err);
      loadLocalSchedules();
    }
    updateScheduledCount();
    applyScheduledMarkerColors();
  }

  function updateScheduledCount() {
    if (els.scheduledCount) els.scheduledCount.textContent = String(allSchedules.size);
  }

  function renderPinScheduleState(site) {
    const sid = siteIdOf(site);
    if (sid) {
      activeSiteId = sid;
      activeSiteMeta = typeof site === "object" ? site : (findSiteInStateById(sid) || { id: sid });
      if (els.siteDetailSheet) els.siteDetailSheet.dataset.siteId = sid;
    }

    const resolved = sid ? { id: sid, site: activeSiteMeta } : resolveActiveSite();
    const targetId = resolved?.id || "";

    if (!els.scheduledBanner || !els.scheduleCleanupBtn) return;
    if (els.scheduleWrap) els.scheduleWrap.classList.add("hidden");

    const existing = targetId ? allSchedules.get(targetId) : null;

    if (existing && String(existing.site_id).trim() === targetId && !isSchedulePastDate(existing)) {
      if (els.pinActionBar) els.pinActionBar.classList.add("hidden");
      els.scheduledBanner.classList.remove("hidden");

      const badgeLabel = existing.source_type === "govt_schedule" ? "Govt. Scheduled" : "Cleanup Scheduled";
      const daysLeft = getDaysLeftLabel(existing.scheduled_at);
      const daysLeftHtml = daysLeft ? ` <span class="schedule-days-left">(${escapeHtml(daysLeft)})</span>` : "";
      const orgLabel = existing.org_name
        ? `${escapeHtml(existing.org_name)} (@${escapeHtml(existing.org_handle || "org")})`
        : `@${escapeHtml(existing.org_handle || "org")}`;
      const catLabel = existing.org_category ? ` · ${escapeHtml(existing.org_category)}` : "";
      const volHtml = existing.volunteer_capacity ? ` · <span>👥 ${escapeHtml(existing.volunteer_capacity)} volunteers</span>` : "";
      const notesHtml = existing.notes ? `<div class="schedule-card-notes">${linkifyMessage(existing.notes)}</div>` : "";

      els.scheduledBannerText.innerHTML =
        `<div class="schedule-card-title">📅 <strong>${badgeLabel}:</strong> ${formatScheduleTime(existing.scheduled_at)}${daysLeftHtml}</div>` +
        `<div class="schedule-card-org">By <strong>${orgLabel}</strong>${catLabel}${volHtml}</div>` +
        notesHtml;

      if (els.cancelScheduleBtn) {
        const isOwner = isOwnerOfSchedule(existing);
        const dueToday = isScheduleDueToday(existing);
        els.cancelScheduleBtn.classList.toggle("hidden", !isOwner);
        if (isOwner) {
          els.cancelScheduleBtn.dataset.mode = dueToday ? "complete" : "cancel";
          els.cancelScheduleBtn.textContent = dueToday ? "✓ Mark Completed" : "Cancel";
        }
      }
    } else {
      els.scheduledBanner.classList.add("hidden");
      if (els.cancelScheduleBtn) {
        els.cancelScheduleBtn.classList.add("hidden");
        els.cancelScheduleBtn.dataset.mode = "cancel";
        els.cancelScheduleBtn.textContent = "Cancel";
      }
      if (els.pinActionBar) els.pinActionBar.classList.remove("hidden");
      els.scheduleCleanupBtn.textContent = canManageSchedules()
        ? "📅 Schedule Cleanup"
        : "📅 Schedule (Verified Orgs & Govt only)";
      els.scheduleCleanupBtn.disabled = false;
    }
  }

  window.CleanMap = window.CleanMap || {};
  window.CleanMap.renderPinSchedule = renderPinScheduleState;
  window.CleanMap.getSiteSchedule = siteId => allSchedules.get(String(siteId || "").trim()) || null;
  window.CleanMap.getPinColor = (siteId, fallbackColor) =>
    allSchedules.has(String(siteId || "").trim()) ? SCHEDULED_COLOR : fallbackColor;
  window.CleanMap.refreshSchedules = fetchSchedulesFromServer;
  window.CleanMap.canManageSchedules = canManageSchedules;

  ["openSiteDetail", "showSiteDetail", "openPinDetail", "selectSite"].forEach(fnName => {
    const orig = CM[fnName];
    if (typeof orig === "function") {
      CM[fnName] = function (...args) {
        const res = orig.apply(this, args);
        const id = siteIdOf(args[0]);
        if (id) renderPinScheduleState(args[0]);
        return res;
      };
    }
  });

  if (els.siteDetailSheet && window.MutationObserver) {
    const observer = new MutationObserver(() => {
      if (!els.siteDetailSheet.classList.contains("hidden")) {
        const resolved = resolveActiveSite();
        if (resolved) renderPinScheduleState(resolved.site);
      } else {
        activeSiteId = null;
        activeSiteMeta = null;
      }
    });
    observer.observe(els.siteDetailSheet, { attributes: true, attributeFilter: ["class"] });
  }

  if (els.scheduleCleanupBtn) {
    els.scheduleCleanupBtn.addEventListener("click", () => {
      const resolved = resolveActiveSite();
      if (!resolved?.id) {
        toast("Open a pin first to schedule a cleanup.");
        return;
      }
      if (!canManageSchedules()) {
        toast("Only verified Youth Groups, Organisation / NGO, and Government Body accounts can schedule cleanups.");
        return;
      }
      if (allSchedules.has(resolved.id)) {
        toast("This site is already scheduled by another organisation.");
        renderPinScheduleState(resolved.site);
        return;
      }
      if (els.scheduleType) {
        els.scheduleType.value = isGovernmentUser() ? "govt_schedule" : "org_drive";
      }
      if (els.scheduleDateTime) {
        const now = new Date();
        now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
        els.scheduleDateTime.min = now.toISOString().slice(0, 16);
      }
      els.scheduleWrap.classList.toggle("hidden");
    });
  }

  if (els.closeScheduleFormBtn) {
    els.closeScheduleFormBtn.addEventListener("click", () => els.scheduleWrap.classList.add("hidden"));
  }

  if (els.scheduleForm) {
    els.scheduleForm.addEventListener("submit", async e => {
      e.preventDefault();
      const resolved = resolveActiveSite();
      if (!resolved?.id) {
        toast("Open a pin first to save a schedule.");
        return;
      }
      const ctx = getEffectiveScheduleProfile();
      if (!ctx || !canManageSchedules()) {
        toast("Only verified Youth Groups, Organisation / NGO, and Government Body accounts can schedule cleanups.");
        return;
      }
      if (allSchedules.has(resolved.id)) {
        toast("Schedule blocked: this site was already claimed.");
        renderPinScheduleState(resolved.site);
        return;
      }
      const dtVal = els.scheduleDateTime?.value;
      if (!dtVal) {
        toast("Please choose a cleanup date and time.");
        return;
      }

      const site = resolved.site || {};
      const owner = ctx.ownerProfile;
      const siteName = site.name || site.title || els.detailTitle?.textContent?.trim() || "Cleanup Site";
      const siteLat = site.lat ?? site.latitude ?? null;
      const siteLng = site.lng ?? site.longitude ?? null;
      const sourceType = els.scheduleType?.value || (isGovernmentUser() ? "govt_schedule" : "org_drive");
      const scheduledAtIso = new Date(dtVal).toISOString();
      const volunteerCapacity = els.scheduleVolunteers?.value ? Number(els.scheduleVolunteers.value) : null;
      const notes = (els.scheduleNotes?.value || "").trim();

      const fallbackPayload = {
        site_id: resolved.id,
        site_name: siteName,
        site_lat: siteLat,
        site_lng: siteLng,
        org_user_id: ctx.ownerUserId,
        org_name: owner.displayName || owner.handle || "Organisation",
        org_handle: owner.handle || "org",
        org_category: owner.orgCategory || "",
        source_type: sourceType,
        scheduled_at: scheduledAtIso,
        volunteer_capacity: volunteerCapacity,
        notes,
        status: "scheduled"
      };

      if (els.saveScheduleBtn) els.saveScheduleBtn.disabled = true;

      const client = sb();
      let savedRecord = fallbackPayload;
      if (client) {
        try {
          const { data, error } = await client.rpc("create_cleanup_event_guarded", {
            p_site_id: resolved.id,
            p_site_name: siteName,
            p_site_lat: siteLat,
            p_site_lng: siteLng,
            p_source_type: sourceType,
            p_scheduled_at: scheduledAtIso,
            p_volunteer_capacity: volunteerCapacity,
            p_notes: notes
          });
          if (error) throw error;
          savedRecord = data && typeof data === "object" ? data : fallbackPayload;
        } catch (err) {
          if (err?.code === "23505" || /already has an active scheduled cleanup/i.test(err?.message || "")) {
            toast("This site is already scheduled.");
            await fetchSchedulesFromServer();
            renderPinScheduleState(site);
            if (els.saveScheduleBtn) els.saveScheduleBtn.disabled = false;
            return;
          }
          console.warn("schedule.js: RPC create failed, saving locally", err?.message || err);
        }
      }

      allSchedules.set(resolved.id, savedRecord);
      saveLocalSchedules();
      updateScheduledCount();
      applyScheduledMarkerColors();
      els.scheduleForm.reset();
      els.scheduleWrap.classList.add("hidden");
      renderPinScheduleState(site);
      renderUpcomingList();
      if (els.saveScheduleBtn) els.saveScheduleBtn.disabled = false;
      toast("Cleanup scheduled! Pin is now amber and locked for your team.");
    });
  }

  if (els.cancelScheduleBtn) {
    els.cancelScheduleBtn.addEventListener("click", async () => {
      const resolved = resolveActiveSite();
      if (!resolved?.id) return;
      const existing = allSchedules.get(resolved.id);
      if (!existing || !isOwnerOfSchedule(existing)) {
        toast("Only the scheduling organisation can update this slot.");
        return;
      }

      const isCompleteAction =
        els.cancelScheduleBtn.dataset.mode === "complete" || isScheduleDueToday(existing);
      const action = isCompleteAction ? "complete" : "cancel";

      if (existing.id) {
        try {
          await setScheduleStatusOnServer(existing.id, action);
        } catch (err) {
          console.warn("schedule.js: status RPC fallback", err?.message || err);
        }
      }

      allSchedules.delete(resolved.id);
      if (isCompleteAction) {
        addCompletedLocal(existing);
      }
      saveLocalSchedules();
      updateScheduledCount();
      applyScheduledMarkerColors();
      renderPinScheduleState(resolved.site);
      renderUpcomingList();
      toast(
        isCompleteAction
          ? "Cleanup marked completed and moved to Completed Schedules."
          : "Schedule cancelled. Site is open again."
      );
    });
  }

  function renderScheduleCard(s, isCompleted = false) {
    const dist =
      !isCompleted && userGps && s.site_lat != null && s.site_lng != null
        ? `${haversineKm(userGps.lat, userGps.lng, s.site_lat, s.site_lng).toFixed(1)} km away`
        : "";
    const statusLabel = isCompleted ? "Completed" : getDaysLeftLabel(s.scheduled_at);
    const typeLabel = s.org_category || (s.source_type === "govt_schedule" ? "Govt. Schedule" : "Youth / NGO Drive");
    return `
      <div class="upcoming-card${isCompleted ? " is-completed" : ""}">
        <div class="upcoming-card-head">
          <strong>${escapeHtml(s.site_name || "Cleanup Site")}</strong>
          <span class="upcoming-badge">${escapeHtml(typeLabel)}</span>
        </div>
        <div class="upcoming-time">📅 ${formatScheduleTime(s.scheduled_at)}${statusLabel ? ` · <span class="schedule-days-left">${escapeHtml(statusLabel)}</span>` : ""}${dist ? ` · ${dist}` : ""}</div>
        <div class="upcoming-org">
          By <strong>${escapeHtml(s.org_name || "")}</strong> (@${escapeHtml(s.org_handle || "org")})
          ${s.volunteer_capacity ? ` · 👥 ${escapeHtml(s.volunteer_capacity)}` : ""}
        </div>
        ${s.notes ? `<div class="schedule-card-notes">${linkifyMessage(s.notes)}</div>` : ""}
      </div>
    `;
  }

  function renderUpcomingList() {
    if (!els.upcomingListContainer) return;
    const query = (els.upcomingFilterInput?.value || "").trim().toLowerCase();

    const matchesQuery = s =>
      !query ||
      `${s.site_name || ""} ${s.org_name || ""} ${s.org_handle || ""} ${s.org_category || ""} ${s.notes || ""}`
        .toLowerCase()
        .includes(query);

    let items = Array.from(allSchedules.values())
      .filter(s => s.status === "scheduled" && !isSchedulePastDate(s))
      .filter(matchesQuery);

    const completed = completedSchedules.filter(matchesQuery);

    if (userGps) {
      items.sort((a, b) => {
        const da = a.site_lat != null && a.site_lng != null ? haversineKm(userGps.lat, userGps.lng, a.site_lat, a.site_lng) : 99999;
        const db = b.site_lat != null && b.site_lng != null ? haversineKm(userGps.lat, userGps.lng, b.site_lat, b.site_lng) : 99999;
        return da - db;
      });
    } else {
      items.sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at));
    }

    if (!items.length && !completed.length) {
      els.upcomingListContainer.innerHTML = `<p class="sheet-hint">No upcoming cleanups scheduled yet.</p>`;
      return;
    }

    const upcomingHtml = items.length
      ? items.map(s => renderScheduleCard(s, false)).join("")
      : `<p class="sheet-hint">No upcoming cleanups scheduled right now.</p>`;

    const completedHtml = completed.length
      ? `<h4 class="upcoming-section-title" style="margin:14px 0 6px;font-size:13px;opacity:0.8;">Completed Schedules (${completed.length})</h4>` +
        completed.map(s => renderScheduleCard(s, true)).join("")
      : "";

    els.upcomingListContainer.innerHTML = upcomingHtml + completedHtml;
  }

  if (els.upcomingBtn) {
    els.upcomingBtn.addEventListener("click", () => {
      if (typeof CM.openSheet === "function") CM.openSheet("upcomingSheet");
      else document.getElementById("upcomingSheet")?.classList.remove("hidden");
      renderUpcomingList();
    });
  }
  if (els.upcomingFilterInput) els.upcomingFilterInput.addEventListener("input", renderUpcomingList);
  if (els.upcomingGpsBtn) {
    els.upcomingGpsBtn.addEventListener("click", () => {
      if (!navigator.geolocation) return toast("GPS is not supported on this device.");
      els.upcomingGpsBtn.textContent = "◎ Locating…";
      navigator.geolocation.getCurrentPosition(
        pos => {
          userGps = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          els.upcomingGpsBtn.textContent = "◎ Sorted Near Me";
          renderUpcomingList();
        },
        () => {
          els.upcomingGpsBtn.textContent = "◎ Near Me (GPS)";
          toast("Allow location access to sort upcoming cleanups near you.");
        },
        { enableHighAccuracy: true, timeout: 8000 }
      );
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", fetchSchedulesFromServer);
  } else {
    fetchSchedulesFromServer();
  }
})();
