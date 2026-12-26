/* js/schedule.js
 * CleanMaps Cleanup Schedule / Pre-Booking Controller
 * - Only `organization` and `government` accounts can book/block schedules.
 * - After booking, the Schedule button transforms into a locked Schedule Card
 *   showing date/time, org name/@handle, and message with clickable links.
 * - Uses Supabase table `cleanup_events` when available, with a safe local
 *   fallback so UI testing works immediately.
 */
(() => {
  "use strict";

  const CM = window.CleanMap || {};
  const sb = () => CM.supabase || window.supabaseClient || null;
  const toast = msg => (typeof CM.toast === "function" ? CM.toast(msg) : alert(msg));

  const els = {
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

  // Safely escapes text and turns any http(s):// or www. links into clickable <a> tags
  function linkifyMessage(text) {
    if (!text) return "";
    const escaped = escapeHtml(text);
    const urlRegex = /\b((?:https?:\/\/|www\.)[^\s<]+)/gi;
    return escaped.replace(urlRegex, raw => {
      const href = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
      return `<a href="${href}" target="_blank" rel="noopener noreferrer" style="color:#0369a1;text-decoration:underline;font-weight:600;">${raw}</a>`;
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

  function getCurrentProfile() {
    return CM.currentProfile || CM.profile || window.currentProfile || null;
  }

  function canManageSchedules(profile) {
    if (!profile) return false;
    const role = String(profile.role || "").toLowerCase();
    return role === "organization" || role === "government";
  }

  function isOwnerOfSchedule(schedule, profile) {
    if (!schedule || !profile) return false;
    if (schedule.org_user_id && profile.id) {
      return schedule.org_user_id === profile.id;
    }
    return schedule.org_handle && profile.handle && schedule.org_handle === profile.handle;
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

  // ---------- Pin Sheet UI (Transform Button -> Locked Schedule Card) ----------
  function renderPinScheduleState(site) {
    activeSite = site || null;
    if (!els.scheduledBanner || !els.scheduleCleanupBtn) return;

    // Always collapse the input form when switching pins
    if (els.scheduleWrap) els.scheduleWrap.classList.add("hidden");

    const siteId = site ? String(site.id || site.site_id || "") : "";
    const existing = siteId ? allSchedules.get(siteId) : null;
    const profile = getCurrentProfile();

    if (existing) {
      // TRANSFORM: Hide the Schedule button and display the locked Schedule Card
      if (els.pinActionBar) els.pinActionBar.classList.add("hidden");
      els.scheduledBanner.classList.remove("hidden");

      const badgeLabel =
        existing.source_type === "govt_schedule" ? "Govt. Scheduled" : "Cleanup Scheduled";
      const orgLabel = existing.org_name
        ? `${escapeHtml(existing.org_name)} (@${escapeHtml(existing.org_handle || "org")})`
        : `@${escapeHtml(existing.org_handle || "org")}`;
      const volHtml = existing.volunteer_capacity
        ? ` · <span>👥 ${escapeHtml(existing.volunteer_capacity)} volunteers</span>`
        : "";
      const notesHtml = existing.notes
        ? `<div style="margin-top:4px;font-weight:400;color:#78350f;">${linkifyMessage(existing.notes)}</div>`
        : "";

      els.scheduledBannerText.innerHTML =
        `<div>📅 <strong>${badgeLabel}:</strong> ${formatScheduleTime(existing.scheduled_at)}</div>` +
        `<div style="margin-top:2px;font-size:12px;">By <strong>${orgLabel}</strong>${volHtml}</div>` +
        notesHtml;

      // Only the booking org/govt can cancel their own schedule
      if (els.cancelScheduleBtn) {
        if (isOwnerOfSchedule(existing, profile)) {
          els.cancelScheduleBtn.classList.remove("hidden");
        } else {
          els.cancelScheduleBtn.classList.add("hidden");
        }
      }
    } else {
      // No active schedule: hide card, show Schedule button (blocked for non-orgs on click)
      els.scheduledBanner.classList.add("hidden");
      if (els.cancelScheduleBtn) els.cancelScheduleBtn.classList.add("hidden");
      if (els.pinActionBar) els.pinActionBar.classList.remove("hidden");

      if (canManageSchedules(profile)) {
        els.scheduleCleanupBtn.textContent = "📅 Schedule Cleanup";
        els.scheduleCleanupBtn.disabled = false;
      } else {
        els.scheduleCleanupBtn.textContent = "📅 Schedule (Orgs & Govt only)";
        els.scheduleCleanupBtn.disabled = false;
      }
    }
  }

  // Expose hook so site-updates.js / map-core.js can call it when opening any pin
  window.CleanMap = window.CleanMap || {};
  window.CleanMap.renderPinSchedule = renderPinScheduleState;
  window.CleanMap.getSiteSchedule = siteId => allSchedules.get(String(siteId)) || null;
  window.CleanMap.refreshSchedules = fetchSchedulesFromServer;

  // ---------- Event Listeners: Inside Pin Sheet ----------
  if (els.scheduleCleanupBtn) {
    els.scheduleCleanupBtn.addEventListener("click", () => {
      if (!activeSite) {
        toast("Open a pin first to schedule a cleanup.");
        return;
      }
      const profile = getCurrentProfile();
      if (!canManageSchedules(profile)) {
        toast("Only verified Organisations and Government Bodies can schedule cleanups.");
        return;
      }
      const siteId = String(activeSite.id || activeSite.site_id || "");
      if (allSchedules.has(siteId)) {
        toast("This site is already scheduled by another organisation.");
        renderPinScheduleState(activeSite);
        return;
      }

      // Pre-select schedule type based on role
      if (els.scheduleType) {
        els.scheduleType.value =
          profile.role === "government" ? "govt_schedule" : "org_drive";
      }

      // Set default min datetime to current local time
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
      if (!activeSite) return;

      const profile = getCurrentProfile();
      if (!canManageSchedules(profile)) {
        toast("Only Organisations and Government Bodies can schedule cleanups.");
        return;
      }

      const siteId = String(activeSite.id || activeSite.site_id || "");
      if (allSchedules.has(siteId)) {
        toast("Schedule blocked: this site was already claimed.");
        renderPinScheduleState(activeSite);
        return;
      }

      const dtVal = els.scheduleDateTime?.value;
      if (!dtVal) {
        toast("Please choose a cleanup date and time.");
        return;
      }

      const payload = {
        site_id: siteId,
        site_name: activeSite.name || activeSite.title || "Cleanup Site",
        site_lat: activeSite.lat ?? activeSite.latitude ?? null,
        site_lng: activeSite.lng ?? activeSite.longitude ?? null,
        org_user_id: profile.id || null,
        org_name: profile.display_name || profile.name || profile.handle || "Organisation",
        org_handle: profile.handle || "org",
        source_type: els.scheduleType?.value || "org_drive",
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
      renderPinScheduleState(activeSite);
      renderUpcomingList();
      if (typeof CM.refreshMapMarkers === "function") CM.refreshMapMarkers();
      if (els.saveScheduleBtn) els.saveScheduleBtn.disabled = false;
      toast("Cleanup scheduled! Pin is now locked for your team.");
    });
  }

  if (els.cancelScheduleBtn) {
    els.cancelScheduleBtn.addEventListener("click", async () => {
      if (!activeSite) return;
      const siteId = String(activeSite.id || activeSite.site_id || "");
      const existing = allSchedules.get(siteId);
      const profile = getCurrentProfile();

      if (!existing || !isOwnerOfSchedule(existing, profile)) {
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
      renderPinScheduleState(activeSite);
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
        const hay = `${s.site_name || ""} ${s.org_name || ""} ${s.org_handle || ""} ${s.notes || ""}`.toLowerCase();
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
          s.source_type === "govt_schedule" ? "Govt. Schedule" : "Youth / NGO Drive";
        return `
          <div class="info-card" style="margin-bottom:8px;">
            <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;">
              <strong>${escapeHtml(s.site_name || "Cleanup Site")}</strong>
              <span class="sub-pill active" style="font-size:11px;">${typeLabel}</span>
            </div>
            <div style="font-size:12px;color:#92400e;font-weight:600;margin:4px 0;">
              📅 ${formatScheduleTime(s.scheduled_at)}${dist ? ` · ${dist}` : ""}
            </div>
            <div style="font-size:12px;">
              By <strong>${escapeHtml(s.org_name || "")}</strong> (@${escapeHtml(s.org_handle || "org")})
              ${s.volunteer_capacity ? ` · 👥 ${escapeHtml(s.volunteer_capacity)}` : ""}
            </div>
            ${s.notes ? `<div style="font-size:12px;margin-top:4px;">${linkifyMessage(s.notes)}</div>` : ""}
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
        const sheet = document.getElementById("upcomingSheet");
        if (sheet) sheet.classList.remove("hidden");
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

  // Initial load
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", fetchSchedulesFromServer);
  } else {
    fetchSchedulesFromServer();
  }
})();
