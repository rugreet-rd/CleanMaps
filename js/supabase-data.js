(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, CONFIG, STATE, cleanHandle, timeStr, saveJson, toast } = CM;

  CM.configureSupabase = function configureSupabase() {
    const cfg = CONFIG.SUPABASE || {};
    if (cfg.url && cfg.anonKey && window.supabase) {
      STATE.supabaseClient = window.supabase.createClient(cfg.url, cfg.anonKey);
      STATE.supabaseClient.auth.getSession().then(({ data }) => {
        CM.handleAuthStateChange(data?.session || null);
      });
      STATE.supabaseClient.auth.onAuthStateChange((_event, session) => {
        CM.handleAuthStateChange(session || null);
      });
    }
  };

  CM.imageData = function imageData(file, max = 1400, quality = 0.72) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type.startsWith("image/")) {
        return reject(new Error("Please choose a valid image file."));
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Could not read image file."));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("Invalid image format."));
        img.onload = () => {
          const scale = Math.min(1, max / Math.max(img.width, img.height));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL("image/jpeg", quality));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  };

  CM.dataUrlToBlob = function dataUrlToBlob(dataUrl) {
    const [header, base64] = dataUrl.split(",");
    const mime = (header.match(/data:(.*?);base64/) || [])[1] || "image/jpeg";
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  };

  CM.uploadPhotoToSupabase = async function uploadPhotoToSupabase(dataUrl, userId) {
    if (!STATE.supabaseClient || !userId) return dataUrl;
    const blob = CM.dataUrlToBlob(dataUrl);
    const path = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`;
    const { error } = await STATE.supabaseClient.storage
      .from(CONFIG.PHOTO_BUCKET)
      .upload(path, blob, { contentType: "image/jpeg", upsert: false });
    if (error) throw error;
    return STATE.supabaseClient.storage
      .from(CONFIG.PHOTO_BUCKET)
      .getPublicUrl(path).data.publicUrl;
  };

  CM.loadSitesFromSupabase = async function loadSitesFromSupabase() {
    if (!STATE.supabaseClient) return;

const [
  { data: siteRows, error: siteErr },
  { data: updateRows, error: updErr },
  { data: profRows, error: profErr },
  { data: verRows, error: verErr }
] = await Promise.all([
  STATE.supabaseClient.from("sites").select("*").order("created_at", { ascending: true }),
  STATE.supabaseClient.from("site_updates").select("*").order("created_at", { ascending: true }),
  STATE.supabaseClient.from("public_profiles_directory_v2").select("*"),
  STATE.supabaseClient.from("verified_contributors").select("*")
]);

if (siteErr || updErr) {
  toast("Could not load latest pins from server.");
  return;
}

if (profErr) {
  console.error("Public profiles loading error:", profErr);
  toast("Could not load account directory. Please refresh.");
  return;
}

if (verErr) {
  console.error("Verified contributors loading error:", verErr);
}

    STATE.verifiedMap = {};
    (verRows || []).forEach(v => {
      STATE.verifiedMap[v.user_id] = v;
    });

const freshProfiles = {};

(profRows || []).forEach(p => {
  freshProfiles[p.user_id] = {
    displayName: p.display_name || "",
    handle: cleanHandle(p.handle),

    role: p.account_role || "individual",
    orgCategory: p.org_category || "",
    orgDetails: p.org_details || "",

    verified: Boolean(p.verified),
    hasSupporterBadge: Boolean(p.has_supporter_badge),
    hasPaidSubscription: Boolean(p.has_paid_subscription),

    parentOrgId: p.parent_org_id || null,

    // Moderation information is not exposed through the public view.
    pendingReview: false
  };
});

STATE.profilesMap = freshProfiles;
saveJson(CONFIG.PROFILES_KEY, STATE.profilesMap);

    const historyBySite = {};
    const cleanupGroups = {};

    (updateRows || []).forEach(u => {
      const ts = new Date(u.created_at).getTime();
      const liveProf = u.submitted_by ? STATE.profilesMap[u.submitted_by] : null;
      const contributor = {
        by: liveProf?.displayName || u.submitted_by_name || "Community contributor",
        byHandle: liveProf?.handle || u.submitted_by_handle || "",
        byId: u.submitted_by || null,
        time: timeStr(ts),
        created: ts
      };

      // New staged cleanup workflow: three separate rows are grouped by session ID.
      if ((u.update_kind === "cleanup" || u.stage) && u.cleanup_session_id && u.stage) {
        const key = `${u.site_id}:${u.cleanup_session_id}`;
        if (!cleanupGroups[key]) {
          cleanupGroups[key] = {
            id: u.cleanup_session_id,
            sessionId: u.cleanup_session_id,
            type: "cleanup",
            title: "Cleanup activity",
            condition: "reported",
            stageItems: {},
            created: ts,
            time: contributor.time
          };
        }
        const group = cleanupGroups[key];
        group.stageItems[u.stage] = {
          photo: u.photo_path,
          ...contributor
        };
        group.created = Math.max(group.created || 0, ts);
        if (u.stage === "after") group.condition = "cleaned";
        return;
      }

      historyBySite[u.site_id] = historyBySite[u.site_id] || [];
      if (u.update_kind === "cleanup" || u.stage) {
        // Backward compatibility for cleanup records saved before staged submissions.
        historyBySite[u.site_id].push({
          id: u.id,
          sessionId: u.cleanup_session_id || null,
          type: "cleanup",
          title: "Before / Mid / After cleanup",
          condition: u.condition || (u.stage === "after" ? "cleaned" : "reported"),
          photo: u.photo_path,
          stages: u.stages || null,
          stageItems: u.stage && u.photo_path ? { [u.stage]: { photo: u.photo_path, ...contributor } } : {},
          ...contributor
        });
      } else {
        // Ordinary condition updates remain individual timeline entries.
        historyBySite[u.site_id].push({
          id: u.id,
          type: "condition",
          title: "Site condition update",
          condition: u.condition || "reported",
          photo: u.photo_path,
          ...contributor
        });
      }
    });

    Object.values(cleanupGroups).forEach(group => {
      const siteId = (updateRows || []).find(row => row.cleanup_session_id === group.sessionId)?.site_id;
      if (!siteId) return;
      historyBySite[siteId] = historyBySite[siteId] || [];
      historyBySite[siteId].push(group);
    });

    STATE.sites = (siteRows || []).map(row => {
      const ts = new Date(row.created_at).getTime();
      const liveProf = row.submitted_by ? STATE.profilesMap[row.submitted_by] : null;
      return {
        id: row.id,
        name: row.name,
        category: row.category,
        landmark: row.landmark || "",
        area: row.area || "",
        address: row.address || "",
        lat: Number(row.lat),
        lng: Number(row.lng),
        photo: row.initial_photo_path || "",
        by: liveProf?.displayName || row.submitted_by_name || "Community contributor",
        byHandle: liveProf?.handle || row.submitted_by_handle || "",
        byId: row.submitted_by || null,
        created: timeStr(ts),
        createdTs: ts,
        status: row.status || "reported",
        history: historyBySite[row.id] || []
      };
    });

    saveJson(CONFIG.SITES_KEY, STATE.sites);

    if (typeof CM.renderMapPins === "function") CM.renderMapPins();
    if (typeof CM.renderContributionsTable === "function") CM.renderContributionsTable();
    if (STATE.selectedSiteId && typeof CM.openSiteDetail === "function") {
      CM.openSiteDetail(STATE.selectedSiteId, { silent: true });
    }
  };

  CM.handleAuthStateChange = async function handleAuthStateChange(session) {
    STATE.currentUser = session?.user || null;
    if (typeof CM.syncProfileAuthUI === "function") {
      await CM.syncProfileAuthUI();
    }
    if (typeof CM.renderContributionsTable === "function") {
      CM.renderContributionsTable();
    }
  };

  // Wire login button inside Profile sheet
  const loginBtn = $("loginBtn");
  if (loginBtn) {
    loginBtn.addEventListener("click", async () => {
      if (!STATE.supabaseClient) {
        toast("Supabase client not configured.");
        return;
      }
      if (STATE.currentUser) {
        const { error } = await STATE.supabaseClient.auth.signOut();
        if (error) return toast(error.message);
        STATE.currentUser = null;
        await CM.handleAuthStateChange(null);
        toast("Signed out.");
        return;
      }
      const { error } = await STATE.supabaseClient.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: location.origin + location.pathname }
      });
      if (error) toast(error.message);
    });
  }
})();
