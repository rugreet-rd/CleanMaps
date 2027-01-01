(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, STATE, toast, cleanHandle } = CM;

  function syncRoleBoxes() {
    const role = $("profRole")?.value || "individual";
    $("orgRoleBox")?.classList.toggle("hidden", role !== "organization");
    $("govRoleBox")?.classList.toggle("hidden", role !== "government");
    $("workerRoleBox")?.classList.toggle("hidden", role !== "worker");
    $("entityDetailsBox")?.classList.toggle("hidden", role === "individual" || role === "worker");
  }

  $("profRole")?.addEventListener("change", syncRoleBoxes);

  $("profileForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    if (!STATE.supabaseClient || !STATE.currentUser) {
      return toast("Sign in under Your Profile first.");
    }

    const saveBtn = $("saveProfileBtn");
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving…";
    }

    try {
      const role = $("profRole")?.value || "individual";
      const { data, error } = await STATE.supabaseClient.rpc("save_profile_guarded", {
        p_display_name: ($("profName")?.value || "").trim(),
        p_handle: cleanHandle($("profHandle")?.value || ""),
        p_role: role,
        p_org_category: role === "organization" ? ($("orgCategory")?.value || null) : null,
        p_gov_category: role === "government" ? ($("govCategory")?.value || null) : null,
        p_contact_phone: ($("contactPhone")?.value || "").trim() || null,
        p_contact_email: ($("contactEmail")?.value || "").trim() || null,
        p_org_details: ($("orgDetails")?.value || "").trim() || null
      });

      if (error) throw error;

      toast(`Profile saved (@${data.handle}).`);
      if (typeof CM.loadProfilesFromSupabase === "function") {
        await CM.loadProfilesFromSupabase();
      }
    } catch (err) {
      toast(err.message || "Could not save profile.");
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = "Save Profile";
      }
    }
  });

  CM.syncRoleBoxes = syncRoleBoxes;
})();
