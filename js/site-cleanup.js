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
