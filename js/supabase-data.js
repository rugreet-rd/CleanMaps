(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, CONFIG, STATE, cleanHandle, timeStr, saveJson, toast } = CM;

  CM.configureSupabase = function configureSupabase() {
    const cfg = CONFIG.SUPABASE || {};
    if (cfg.url && cfg.anonKey && window.supabase) {
      STATE.supabaseClient = window.supabase.createClient(cfg.url, cfg.anonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          storage: window.localStorage
        }
      });

      STATE.supabaseClient.auth.getSession().then(({ data }) => {
        CM.handleAuthStateChange(data?.session || null);
      });

      STATE.supabaseClient.auth.onAuthStateChange((_event, session) => {
        CM.handleAuthStateChange(session || null);
      });
    }
  };

  CM.ensureRestoredSession = async function ensureRestoredSession() {
    if (!STATE.supabaseClient) return null;
    if (STATE.currentUser) return STATE.currentUser;
    const { data } = await STATE.supabaseClient.auth.getSession();
    if (data?.session?.user) {
      STATE.currentUser = data.session.user;
      await CM.handleAuthStateChange(data.session);
    }
    return STATE.currentUser;
  };

  CM.imageData = function imageData(file, max = 1400, quality = 0.72) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type.startsWith("image/")) {
        return reject(new Error("Please capture a valid camera image."));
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
      { data: profRows },
      { data: verRows }
    ] = await Promise.all([
      STATE.supabaseClient.from("sites").select("*").order("created_at", { ascending: true }),
      STATE.supabaseClient.from("site_updates").select("*").order("created_at", { ascending: true }),
      STATE.supabaseClient.from("profiles").select("*"),
      STATE.supabaseClient.from("verified_contributors").select("*")
    ]);

    if (siteErr || updErr) {
      toast("Could not load latest pins from server.");
      return;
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
        role: p.account_role || "citizen",
        orgCategory: p.org_category || "Youth Group",
        orgDetails: p.org_details || "",
        pendingReview: Boolean(p.pending_review),
        verified: Boolean(p.verified),
        parentOrgId: p.parent_org_id || null
      };
    });
    STATE.profilesMap = freshProfiles;
    saveJson(CONFIG.PROFILES_KEY, STATE.profilesMap);

    const historyBySite = {};
    (updateRows || []).forEach(u => {
      const ts = new Date(u.created_at).getTime();
      const liveProf = u.submitted_by ? STATE.profilesMap[u.submitted_by] : null;
      historyBySite[u.site_id] = historyBySite[u.site_id] || [];
      historyBySite[u.site_id].push({
        id: u.id,
        type: (u.update_kind === "cleanup" || u.stage) ? "cleanup" : "condition",
        stage: u.stage || null,
        title:
          u.update_kind === "cleanup" || u.stage
            ? u.stage === "before"
              ? "Cleanup Stage 1: Before"
              : u.stage === "mid"
                ? "Cleanup Stage 2: Mid-Progress"
                : "Cleanup Stage 3: After (Cleaned)"
            : "Site condition update",
        condition: u.condition || (u.stage === "after" ? "cleaned" : "reported"),
        photo: u.photo_path,
        stages: u.stages || null,
        by: liveProf?.displayName || u.submitted_by_name || "Community contributor",
        byHandle: liveProf?.handle || u.submitted_by_handle || "",
        byId: u.submitted_by || null,
        time: timeStr(ts),
        created: ts
      });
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

  $("loginBtn")?.addEventListener("click", async () => {
    if (!STATE.supabaseClient) {
      return toast("Supabase client not configured.");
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
})();
