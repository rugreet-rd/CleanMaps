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

  function syncProfileAuthUI() {
    const user = STATE.currentUser;
    const loginBtn = $("loginBtn");
    const info = $("authAccountInfo");
    const form = $("profileForm");

    if (!user) {
      if (loginBtn) loginBtn.textContent = "Sign in with Google";
      if (info) {
        info.textContent = "Sign in with Google to create pins, log cleanup updates, and claim your @handle.";
      }
      form?.classList.add("hidden");
      return;
    }

    // Signed in: show form & populate fields from profilesMap
    if (loginBtn) loginBtn.textContent = "Sign out";
    if (info) info.textContent = `Signed in as ${user.email || "Google user"}`;
    form?.classList.remove("hidden");

    const prof = STATE.profilesMap?.[user.id] || {};
    if ($("profName")) {
      $("profName").value = prof.displayName || user.user_metadata?.full_name || "";
    }
    if ($("profHandle")) {
      $("profHandle").value = cleanHandle(prof.handle || "");
    }
    if ($("profRole")) {
      const role = prof.role === "citizen" ? "individual" : (prof.role || "individual");
      $("profRole").value = role;
    }
    if ($("orgCategory") && prof.orgCategory) {
      $("orgCategory").value = prof.orgCategory;
    }
    if ($("govCategory") && prof.orgCategory) {
      $("govCategory").value = prof.orgCategory;
    }
    if ($("contactPhone")) $("contactPhone").value = prof.contactPhone || "";
    if ($("contactEmail")) $("contactEmail").value = prof.contactEmail || "";
    if ($("orgDetails")) $("orgDetails").value = prof.orgDetails || "";

    syncRoleBoxes();
  }

  $("profRole")?.addEventListener("change", syncRoleBoxes);

  // Save profile via guarded Supabase RPC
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
      syncProfileAuthUI();
    } catch (err) {
      toast(err.message || "Could not save profile.");
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = "Save Profile";
      }
    }
  });

  // Sync on initial load and whenever Supabase auth state changes
  document.addEventListener("DOMContentLoaded", () => {
    syncProfileAuthUI();
    if (STATE.supabaseClient?.auth?.onAuthStateChange) {
      STATE.supabaseClient.auth.onAuthStateChange((_event, session) => {
        STATE.currentUser = session?.user || null;
        syncProfileAuthUI();
      });
    }
  });

  CM.syncRoleBoxes = syncRoleBoxes;
  CM.syncProfileAuthUI = syncProfileAuthUI;
})();
