/* js/schedule.js
 * CleanMaps Cleanup Schedule / Pre-Booking Controller
 * Aligned with js/profile-orgs.js (STATE.currentUser, STATE.profilesMap,
 * ORG_CATEGORIES, GOV_CATEGORIES, verified status, and worker parentOrgId).
 */
(() => {
  "use strict";

  const CM = window.CleanMap || {};
  const { STATE } = CM;
  const sb = () => (STATE && STATE.supabaseClient) || CM.supabase || window.supabaseClient || null;
  const toast = msg => (typeof CM.toast === "function" ? CM.toast(msg) : alert(msg));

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

  let activeSite = null;
  let allSchedules = new Map(); // site_id -> active schedule object
  let userGps = null;

  // ---------- Helpers ----------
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
    const urlRegex = /\b((?:https?:\/\/|www\.)[^\s<]+)/gi;
    return escaped.replace(urlRegex, raw => {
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

  function normalizeRole(role) {
    if (role === "citizen" || !role) return "individual";
    return String(role).toLowerCase();
  }

  // Returns the current user's profile from STATE.profilesMap
  function getCurrentProfile() {
    const userId = STATE?.currentUser?.id;
    if (!userId || !STATE?.profilesMap) return null;
    return STATE.profilesMap[userId] || null;
  }

  // Resolves the governing org/govt profile (follows parentOrgId for worker sub-handles)
  function getEffectiveScheduleProfile() {
    const userId = STATE?.currentUser?.id;
    const prof = getCurrentProfile();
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

    return {
      userId,
      actingProfile: prof,
      ownerProfile: prof,
      ownerUserId: userId
    };
  }

  function isAllowedCategory(profile) {
    if (!profile) return false;
    const role = normalizeRole(profile.role);
    const cat = String(profile.orgCategory || "").trim();

    if (role === "organization") {
      return ORG_CATEGORIES.has(cat);
    }
    if (role === "government") {
      return GOV_CATEGORIES.has(cat);
    }
    return false;
  }

  // Only verified Youth Groups, Organisation / NGO, and Government Bodies can schedule
  function canManageSchedules() {
    const ctx = getEffectiveScheduleProfile();
    if (!ctx) return false;
    const owner = ctx.ownerProfile;
    if (!owner || !owner.verified) return false;
    return isAllowedCategory(owner);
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
      return schedule.org_user_id === ctx.ownerUserId;
    }
    return Boolean(
      schedule.org_handle &&
      ctx.ownerProfile?.handle &&
      schedule.org_handle === ctx.ownerProfile.handle
    );
  }

  function resolveActiveSite() {
    if (activeSite && (activeSite.id || activeSite.site_id)) return activeSite;

    const candidate =
      CM.activeSite ||
      CM.selectedSite ||
      CM.currentSite ||
      window.selectedSite ||
      window.activeSite ||
      (STATE && (STATE.selectedSite || STATE.activeSite)) ||
      null;

    if (candidate) {
      activeSite = candidate;
      return activeSite;
    }

    const sheetOpen =
      els.siteDetailSheet && !els.siteDetailSheet.classList.contains("hidden");
    const domId = els.siteDetailSheet?.dataset?.siteId;
    const domTitle = (els.detailTitle?.textContent || "").trim();

    if (sheetOpen && (domId || (domTitle && domTitle !== "Site Details"))) {
      activeSite = {
        id: domId || `pin-${domTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
        name: domTitle || "Cleanup Site",
        lat: null,
        lng: null
      };
      return activeSite;
    }

    return null;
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

  // ---------- Storage (Supabase + Local Cache Fallback) ----------
  const LOCAL_KEY = "cleanmap_schedules_v1";

  function loadLocalSchedules() {
    try {
      const raw = localStorage.getItem(LOCAL_KEY);
      if (!raw) return;
      const arr = JSON.parse(raw);
      allSchedules.clear();
      arr.forEach(s => {
        if (s && s.site_id && s.status === "scheduled") {
          allSchedules.set(String(s.site_id), s);
        }
      });
    } catch (_) {}
  }

  function saveLocalSchedules() {
    try {
      localStorage.setItem(LOCAL_KEY, JSON.stringify(Array.from(allSchedules.values())));
    } catch (_) {}
  }

  async function fetchSchedulesFromServer() {
    const client = sb();
    if (!client) {
      loadLocalSchedules();
      updateScheduledCount();
      return;
    }
    try {
      const { data, error } = await client
        .from("cleanup_events")
        .select("*")
        .eq("status", "scheduled")
        .order("scheduled_at", { ascending: true });
      if (error) throw error;
      allSchedules.clear();
      (data || []).forEach(row => {
        allSchedules.set(String(row.site_id), row);
      });
      saveLocalSchedules();
    } catch (err) {
      console.warn("schedule.js: using local cache fallback", err?.message || err);
      loadLocalSchedules();
    }
    updateScheduledCount();
  }

  function updateScheduledCount() {
    if (els.scheduledCount) {
      els.scheduledCount.textContent = String(allSchedules.size);
    }
  }

  // ---------- Pin Sheet UI ----------
  function renderPinScheduleState(site) {
    activeSite = site || resolveActiveSite();
    if (!els.scheduledBanner || !els.scheduleCleanupBtn) return;

    if (els.scheduleWrap) els.scheduleWrap.classList.add("hidden");

    const siteId = activeSite ? String(activeSite.id || activeSite.site_id || "") : "";
    const existing = siteId ? allSchedules.get(siteId) : null;

    if (existing) {
      if (els.pinActionBar) els.pinActionBar.classList.add("hidden");
      els.scheduledBanner.classList.remove("hidden");

      const badgeLabel =
        existing.source_type === "govt_schedule" ? "Govt. Scheduled" : "Cleanup Scheduled";
      const orgLabel = existing.org_name
        ? `${escapeHtml(existing.org_name)} (@${escapeHtml(existing.org_handle || "org")})`
        : `@${escapeHtml(existing.org_handle || "org")}`;
      const catLabel = existing.org_category ? ` · ${escapeHtml(existing.org_category)}` : "";
      const volHtml = existing.volunteer_capacity
        ? ` · <span>👥 ${escapeHtml(existing.volunteer_capacity)} volunteers</span>`
        : "";
      const notesHtml = existing.notes
        ? `<div class="schedule-card-notes">${linkifyMessage(existing.notes)}</div>`
        : "";

      els.scheduledBannerText.innerHTML =
        `<div class="schedule-card-title">📅 <strong>${badgeLabel}:</strong> ${formatScheduleTime(existing.scheduled_at)}</div>` +
        `<div class="schedule-card-org">By <strong>${orgLabel}</strong>${catLabel}${volHtml}</div>` +
        notesHtml;

      if (els.cancelScheduleBtn) {
        els.cancelScheduleBtn.classList.toggle("hidden", !isOwnerOfSchedule(existing));
      }
    } else {
      els.scheduledBanner.classList.add("hidden");
      if (els.cancelScheduleBtn) els.cancelScheduleBtn.classList.add("hidden");
      if (els.pinActionBar) els.pinActionBar.classList.remove("hidden");

      els.scheduleCleanupBtn.textContent = canManageSchedules()
        ? "📅 Schedule Cleanup"
        : "📅 Schedule (Verified Orgs & Govt only)";
      els.scheduleCleanupBtn.disabled = false;
    }
  }

  window.CleanMap = window.CleanMap || {};
  window.CleanMap.renderPinSchedule = renderPinScheduleState;
  window.CleanMap.getSiteSchedule = siteId => allSchedules.get(String(siteId)) || null;
  window.CleanMap.refreshSchedules = fetchSchedulesFromServer;
  window.CleanMap.canManageSchedules = canManageSchedules;

  // Auto-sync whenever #siteDetailSheet becomes visible
  if (els.siteDetailSheet && window.MutationObserver) {
    const observer = new MutationObserver(() => {
      if (!els.siteDetailSheet.classList.contains("hidden")) {
        const current = resolveActiveSite();
        if (current) renderPinScheduleState(current);
      }
    });
    observer.observe(els.siteDetailSheet, { attributes: true, attributeFilter: ["class"] });
  }

  // ---------- Event Listeners ----------
  if (els.scheduleCleanupBtn) {
    els.scheduleCleanupBtn.addEventListener("click", () => {
      const site = resolveActiveSite();
      if (!site) {
        toast("Open a pin first to schedule a cleanup.");
        return;
      }

      if (!canManageSchedules()) {
        toast(
          "Only verified Youth Groups, Organisation / NGO, and Government Body accounts can schedule cleanups."
        );
        return;
      }

      const siteId = String(site.id || site.site_id || "");
      if (allSchedules.has(siteId)) {
        toast("This site is already scheduled by another organisation.");
        renderPinScheduleState(site);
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
    els.closeScheduleFormBtn.addEventListener("click", () => {
      els.scheduleWrap.classList.add("hidden");
    });
  }

  if (els.scheduleForm) {
    els.scheduleForm.addEventListener("submit", async e => {
      e.preventDefault();
      const site = resolveActiveSite();
      if (!site) {
        toast("Open a pin first to save a schedule.");
        return;
      }

      const ctx = getEffectiveScheduleProfile();
      if (!ctx || !canManageSchedules()) {
        toast(
          "Only verified Youth Groups, Organisation / NGO, and Government Body accounts can schedule cleanups."
        );
        return;
      }

      const siteId = String(site.id || site.site_id || "");
      if (allSchedules.has(siteId)) {
        toast("Schedule blocked: this site was already claimed.");
        renderPinScheduleState(site);
        return;
      }

      const dtVal = els.scheduleDateTime?.value;
      if (!dtVal) {
        toast("Please choose a cleanup date and time.");
        return;
      }

      const owner = ctx.ownerProfile;
      const payload = {
        site_id: siteId,
        site_name: site.name || site.title || "Cleanup Site",
        site_lat: site.lat ?? site.latitude ?? null,
        site_lng: site.lng ?? site.longitude ?? null,
        org_user_id: ctx.ownerUserId,
        org_name: owner.displayName || owner.handle || "Organisation",
        org_handle: owner.handle || "org",
        org_category: owner.orgCategory || "",
        source_type: els.scheduleType?.value || (isGovernmentUser() ? "govt_schedule" : "org_drive"),
        scheduled_at: new Date(dtVal).toISOString(),
        volunteer_capacity: els.scheduleVolunteers?.value
          ? Number(els.scheduleVolunteers.value)
          : null,
        notes: (els.scheduleNotes?.value || "").trim(),
        status: "scheduled"
      };

      if (els.saveScheduleBtn) els.saveScheduleBtn.disabled = true;

      const client = sb();
      if (client) {
        try {
          const { data, error } = await client
            .from("cleanup_events")
            .insert([payload])
            .select()
            .single();
          if (error) throw error;
          allSchedules.set(siteId, data || payload);
        } catch (err) {
          console.warn("schedule.js: Supabase insert failed, saving locally", err?.message || err);
          allSchedules.set(siteId, payload);
        }
      } else {
        allSchedules.set(siteId, payload);
      }

      saveLocalSchedules();
      updateScheduledCount();
      els.scheduleForm.reset();
      els.scheduleWrap.classList.add("hidden");
      renderPinScheduleState(site);
      renderUpcomingList();
      if (typeof CM.refreshMapMarkers === "function") CM.refreshMapMarkers();
      if (els.saveScheduleBtn) els.saveScheduleBtn.disabled = false;
      toast("Cleanup scheduled! Pin is now locked for your team.");
    });
  }

  if (els.cancelScheduleBtn) {
    els.cancelScheduleBtn.addEventListener("click", async () => {
      const site = resolveActiveSite();
      if (!site) return;
      const siteId = String(site.id || site.site_id || "");
      const existing = allSchedules.get(siteId);

      if (!existing || !isOwnerOfSchedule(existing)) {
        toast("Only the scheduling organisation can cancel this slot.");
        return;
      }

      const client = sb();
      if (client && existing.id) {
        try {
          await client
            .from("cleanup_events")
            .update({ status: "cancelled" })
            .eq("id", existing.id);
        } catch (err) {
          console.warn("schedule.js: cancel fallback", err?.message || err);
        }
      }

      allSchedules.delete(siteId);
      saveLocalSchedules();
      updateScheduledCount();
      renderPinScheduleState(site);
      renderUpcomingList();
      if (typeof CM.refreshMapMarkers === "function") CM.refreshMapMarkers();
      toast("Schedule cancelled. Site is open again.");
    });
  }

  // ---------- Upcoming Cleanups Sheet ----------
  function renderUpcomingList() {
    if (!els.upcomingListContainer) return;
    const query = (els.upcomingFilterInput?.value || "").trim().toLowerCase();
    let items = Array.from(allSchedules.values()).filter(s => s.status === "scheduled");

    if (query) {
      items = items.filter(s => {
        const hay = `${s.site_name || ""} ${s.org_name || ""} ${s.org_handle || ""} ${s.org_category || ""} ${s.notes || ""}`.toLowerCase();
        return hay.includes(query);
      });
    }

    if (userGps) {
      items.sort((a, b) => {
        const da =
          a.site_lat != null && a.site_lng != null
            ? haversineKm(userGps.lat, userGps.lng, a.site_lat, a.site_lng)
            : 99999;
        const db =
          b.site_lat != null && b.site_lng != null
            ? haversineKm(userGps.lat, userGps.lng, b.site_lat, b.site_lng)
            : 99999;
        return da - db;
      });
    } else {
      items.sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at));
    }

    if (!items.length) {
      els.upcomingListContainer.innerHTML =
        `<p class="sheet-hint">No upcoming cleanups scheduled yet.</p>`;
      return;
    }

    els.upcomingListContainer.innerHTML = items
      .map(s => {
        const dist =
          userGps && s.site_lat != null && s.site_lng != null
            ? `${haversineKm(userGps.lat, userGps.lng, s.site_lat, s.site_lng).toFixed(1)} km away`
            : "";
        const typeLabel =
          s.source_type === "govt_schedule"
            ? (s.org_category || "Govt. Schedule")
            : (s.org_category || "Youth / NGO Drive");
        return `
          <div class="upcoming-card">
            <div class="upcoming-card-head">
              <strong>${escapeHtml(s.site_name || "Cleanup Site")}</strong>
              <span class="upcoming-badge">${escapeHtml(typeLabel)}</span>
            </div>
            <div class="upcoming-time">
              📅 ${formatScheduleTime(s.scheduled_at)}${dist ? ` · ${dist}` : ""}
            </div>
            <div class="upcoming-org">
              By <strong>${escapeHtml(s.org_name || "")}</strong> (@${escapeHtml(s.org_handle || "org")})
              ${s.volunteer_capacity ? ` · 👥 ${escapeHtml(s.volunteer_capacity)}` : ""}
            </div>
            ${s.notes ? `<div class="schedule-card-notes">${linkifyMessage(s.notes)}</div>` : ""}
          </div>
        `;
      })
      .join("");
  }

  if (els.upcomingBtn) {
    els.upcomingBtn.addEventListener("click", () => {
      if (typeof CM.openSheet === "function") {
        CM.openSheet("upcomingSheet");
      } else {
        document.getElementById("upcomingSheet")?.classList.remove("hidden");
      }
      renderUpcomingList();
    });
  }

  if (els.upcomingFilterInput) {
    els.upcomingFilterInput.addEventListener("input", renderUpcomingList);
  }

  if (els.upcomingGpsBtn) {
    els.upcomingGpsBtn.addEventListener("click", () => {
      if (!navigator.geolocation) {
        toast("GPS is not supported on this device.");
        return;
      }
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
