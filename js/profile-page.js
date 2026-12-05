let hydratedForUserId = null;

async function hydrateProfileForm(force = false) {
  let u = window.CM.currentUser;

  // Backup check directly from Supabase storage if config.js is still resolving
  if (!u && window.CM.supabase) {
    const { data } = await window.CM.supabase.auth.getSession();
    u = data?.session?.user || null;
    if (u) window.CM.currentUser = u;
  }

  if (!u) {
    hydratedForUserId = null;
    $("profileForm")?.classList.add("hidden");
    if ($("profileAuthHint")) {
      $("profileAuthHint").textContent = "Sign in with Google first to manage your profile and @handle.";
    }
    return;
  }

  // Always ensure the form is visible when signed in
  $("profileAuthHint").textContent = `Signed in as ${u.email}`;
  $("profileForm").classList.remove("hidden");

  // Do not overwrite user's unsaved typing on tab-focus token refreshes
  if (hydratedForUserId === u.id && !force) return;
  hydratedForUserId = u.id;

  try {
    await window.CM.loadAllData();
    await fetchWorkers();
  } catch (err) {
    console.warn("Profile sync warning:", err);
  }

  const prof = window.CM.profilesMap[u.id] || {
    displayName: u.user_metadata?.full_name || "",
    handle: cleanHandle((u.email || "").split("@")[0]),
    role: "citizen",
    orgCategory: "Youth Group",
    orgDetails: "",
    verified: false
  };

  $("profName").value = prof.displayName || "";
  $("profHandle").value = prof.handle || "";
  $("profRole").value = prof.role || "citizen";
  $("orgCategory").value = prof.orgCategory || "Youth Group";
  $("orgDetails").value = prof.orgDetails || "";
  $("orgVerifyStatus").textContent = prof.verified
    ? "Status: Verified"
    : (prof.pendingReview ? "Status: Submitted for manual review" : "Status: Unverified");

  const locked = prof.role === "worker" && prof.verified;
  $("profHandle").disabled = locked;
  $("profRole").disabled = locked;

  toggleRoleSections();
  renderWorkerRows($("profHandle").value);
}
