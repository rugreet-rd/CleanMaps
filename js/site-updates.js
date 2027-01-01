(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, STATE, toast } = CM;

  async function submitConditionUpdate({ siteId, condition, photoDataUrl, coords }) {
    if (!STATE.supabaseClient || !STATE.currentUser) {
      throw new Error("Sign in under Your Profile first.");
    }
    if (!coords || typeof coords.lat !== "number" || typeof coords.lng !== "number") {
      throw new Error("GPS location is required to update pin status.");
    }

    // 1. Upload watermarked image directly to Supabase Storage
    const photoPath = await CM.uploadPhotoToSupabase(photoDataUrl, STATE.currentUser.id);

    // 2. Commit condition update via guarded RPC (checks verified + 50m GPS)
    const { data, error } = await STATE.supabaseClient.rpc("submit_site_condition_update", {
      p_site_id: siteId,
      p_condition: condition,
      p_photo_path: photoPath,
      p_lat: coords.lat,
      p_lng: coords.lng
    });

    if (error) throw error;

    toast(`Status updated to ${data.condition} (${data.distanceMeters}m from pin).`);
    if (typeof CM.loadSitesFromSupabase === "function") {
      await CM.loadSitesFromSupabase();
    }
    return data;
  }

  CM.submitConditionUpdate = submitConditionUpdate;
})();
