(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, STATE, toast, cleanHandle } = CM;

  function currentRoleValue(prof) {
    const raw = prof?.role || "individual";
    return raw === "citizen" ? "individual" : raw;
  }

  function syncRoleBoxes() {
    const role = $("profRole")?.value || "individual";
    $("orgRoleBox")?.classList.toggle("hidden", role !== "organization");
    $("govRoleBox")?.classList.toggle("hidden", role !== "government");
    $("workerRoleBox")?.classList.toggle("hidden", role !== "worker");
    $("entityDetailsBox")?.classList.toggle("hidden", role === "individual" || role === "worker");
  }

  function updateRoleChangeWarning() {
    const banner = $("profVerificationBanner");
    const badgeText = $("profVerifyBadgeText");
    const hint = $("profVerifyHint");
    if (!banner || !badgeText || !hint || !STATE.currentUser) return;

    const prof = STATE.profilesMap?.[STATE.currentUser.id] || {};
    const currentRole = currentRoleValue(prof);
    const selectedRole = $("profRole")?.value || "individual";

    if (selectedRole !== currentRole && selectedRole !== "individual") {
      banner.classList.remove("hidden");
      badgeText.textContent = "Re-verification Required";
      hint.textContent = `Changing from ${currentRole} to ${selectedRole} resets verification until an admin reviews it.`;
    } else if (selectedRole !== "individual" && !prof.verified) {
      banner.classList.remove("hidden");
      badgeText.textContent = "Verification Pending";
      hint.textContent = "Your request is queued for administrator review.";
    } else {
      banner.classList.add("hidden");
    }
  }

  async function syncProfileAuthUI() {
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
      $("profVerificationBanner")?.classList.add("hidden");
      return;
    }

    if (loginBtn) loginBtn.textContent = "Sign out";
    if (info) info.textContent = `Signed in as ${user.email || "Google user"}`;
    form?.classList.remove("hidden");

    const prof = STATE.profilesMap?.[user.id] || {};
    const role = currentRoleValue(prof);

    if ($("profName")) {
      $("profName").value = prof.displayName || user.user_metadata?.full_name || "";
    }
    if ($("profHandle")) {
      $("profHandle").value = cleanHandle(prof.handle || "");
    }
    if ($("profRole")) {
      $("profRole").value = role;
    }
    if ($("orgCategory") && prof.orgCategory) {
      $("orgCategory").value = prof.orgCategory;
    }
    if ($("govCategory") && prof.orgCategory) {
      $("govCategory").value = prof.orgCategory;
    }
    if ($("orgDetails")) {
      $("orgDetails").value = prof.orgDetails || "";
    }

    syncRoleBoxes();
    updateRoleChangeWarning();
  }

  $("profRole")?.addEventListener("change", () => {
    syncRoleBoxes();
    updateRoleChangeWarning();
  });

  $("profileForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    if (!STATE.supabaseClient || !STATE.currentUser) {
      return toast("Sign in under Your Profile first.");
    }

    const prof = STATE.profilesMap?.[STATE.currentUser.id] || {};
    const currentRole = currentRoleValue(prof);
    const role = $("profRole")?.value || "individual";

    if (role !== currentRole && role !== "individual") {
      const ok = window.confirm(
        `Changing your account type from "${currentRole}" to "${role}" will require re-verification by an administrator. Continue?`
      );
      if (!ok) return;
    }

    const saveBtn = $("saveProfileBtn");
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = "Saving…";
    }

    try {
      const { data, error } = await STATE.supabaseClient.rpc("save_profile_guarded", {
        p_display_name: ($("profName")?.value || "").trim(),
        p_handle: cleanHandle($("profHandle")?.value || ""),
        p_role: role,
        p_org_category: role === "organization" ? ($("orgCategory")?.value || null) : null,
        p_gov_category: role === "government" ? ($("govCategory")?.value || null) : null,
        p_org_details: ($("orgDetails")?.value || "").trim() || null
      });

      if (error) throw error;

      toast(
        data?.pendingVerification
          ? `Profile saved (@${data.handle}). Sent for admin re-verification.`
          : `Profile saved (@${data.handle}).`
      );

      if (typeof CM.loadSitesFromSupabase === "function") {
        await CM.loadSitesFromSupabase();
      }
      await syncProfileAuthUI();
    } catch (err) {
      toast(err.message || "Could not save profile.");
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = "Save Profile";
      }
    }
  });

  // Optional worker sub-handle verification button (if present in Your Profile sheet)
  $("verifyWorkerBtn")?.addEventListener("click", async () => {
    if (!STATE.supabaseClient || !STATE.currentUser) {
      return toast("Sign in under Your Profile first.");
    }
    const subHandle = cleanHandle($("workerSubHandle")?.value || "");
    const passcode = $("workerPasscode")?.value || "";
    if (!subHandle || !passcode) {
      return toast("Enter your @name.org sub-handle and passcode.");
    }

    try {
      const { error } = await STATE.supabaseClient.rpc("verify_worker_subhandle", {
        p_sub_handle: subHandle,
        p_passcode: passcode
      });
      if (error) throw error;
      toast(`Linked to organization (@${subHandle}).`);
      if (typeof CM.loadSitesFromSupabase === "function") {
        await CM.loadSitesFromSupabase();
      }
      await syncProfileAuthUI();
    } catch (err) {
      toast(err.message || "Could not verify worker sub-handle.");
    }
  });

  document.addEventListener("DOMContentLoaded", () => {
    syncProfileAuthUI();
  });

  CM.syncRoleBoxes = syncRoleBoxes;
  CM.syncProfileAuthUI = syncProfileAuthUI;
  CM.updateRoleChangeWarning = updateRoleChangeWarning;
})();
