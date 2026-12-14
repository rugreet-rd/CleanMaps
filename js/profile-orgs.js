(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, CONFIG, STATE, esc, cleanHandle, saveJson, toast } = CM;

  async function loadCurrentUserProfile() {
    if (!STATE.supabaseClient || !STATE.currentUser) return;
    const { data } = await STATE.supabaseClient
      .from("profiles")
      .select("*")
      .eq("user_id", STATE.currentUser.id)
      .maybeSingle();

    if (data) {
      STATE.profilesMap[STATE.currentUser.id] = {
        displayName: data.display_name || "",
        handle: cleanHandle(data.handle),
        role: data.account_role || "citizen",
        orgCategory: data.org_category || "Youth Group",
        orgDetails: data.org_details || "",
        pendingReview: Boolean(data.pending_review),
        verified: Boolean(data.verified),
        parentOrgId: data.parent_org_id || null
      };
      saveJson(CONFIG.PROFILES_KEY, STATE.profilesMap);
    }
  }

  async function fetchOrgWorkers() {
    if (!STATE.supabaseClient || !STATE.currentUser) return;
    const { data } = await STATE.supabaseClient
      .from("organization_workers")
      .select("*")
      .eq("org_user_id", STATE.currentUser.id)
      .order("created_at", { ascending: true });

    if (data) {
      STATE.orgWorkersList = data.map(w => ({
        id: w.id,
        orgUserId: w.org_user_id,
        orgHandle: w.org_handle,
        workerName: w.worker_name,
        subPrefix: w.sub_prefix,
        fullSubHandle: w.full_sub_handle,
        workerEmail: w.worker_email,
        linkedUserId: w.linked_user_id
      }));
      saveJson(CONFIG.ORG_WORKERS_KEY, STATE.orgWorkersList);
    }
  }

  function renderWorkerRows(orgHandle) {
    const suffix = cleanHandle(orgHandle) || "org";
    if ($("orgSuffixDisplay")) $("orgSuffixDisplay").textContent = suffix;
    const box = $("workerListBox");
    if (!box) return;
    box.innerHTML = "";

    const workers = STATE.orgWorkersList.filter(w => cleanHandle(w.orgHandle) === suffix);
    workers.forEach(w => {
      const item = document.createElement("div");
      item.className = "worker-card";
      item.innerHTML = `
        <div><b>@${esc(w.subPrefix)}.${esc(suffix)}</b> · ${esc(w.workerName)} (${esc(w.workerEmail)})</div>
        <div class="sheet-hint" style="margin:0">Status: ${w.linkedUserId ? "Verified & linked" : "Pending worker login"}</div>
      `;
      box.appendChild(item);
    });
  }

  function toggleRoleSections() {
    const role = $("profRole")?.value || "citizen";
    $("orgRoleBox")?.classList.toggle("hidden", role !== "organization");
    $("workerRoleBox")?.classList.toggle("hidden", role !== "worker");
    if ($("orgSuffixDisplay")) {
      $("orgSuffixDisplay").textContent = cleanHandle($("profHandle")?.value) || "org";
    }
  }

  CM.syncProfileAuthUI = async function syncProfileAuthUI() {
    const loginBtn = $("loginBtn");
    const infoEl = $("authAccountInfo");
    const formEl = $("profileForm");

    if (STATE.currentUser) {
      if (loginBtn) loginBtn.textContent = "Sign out";
      if (infoEl) infoEl.textContent = `Signed in as ${STATE.currentUser.email || "Google user"}`;
      formEl?.classList.remove("hidden");
      await loadCurrentUserProfile();
      await CM.prepareProfileSheet();
    } else {
      if (loginBtn) loginBtn.textContent = "Sign in with Google";
      if (infoEl) infoEl.textContent = "Sign in with Google to publish pins, post cleanup updates, and claim your @handle.";
      formEl?.classList.add("hidden");
    }
  };
      CM.prepareProfileSheet = async function prepareProfileSheet() {
    if (typeof CM.ensureRestoredSession === "function") {
      await CM.ensureRestoredSession();
    }
    const loginBtn = $("loginBtn");
    const infoEl = $("authAccountInfo");
    const formEl = $("profileForm");

    if (!STATE.currentUser) {
      if (loginBtn) loginBtn.textContent = "Sign in with Google";
      if (infoEl) infoEl.textContent = "Sign in with Google to publish pins, post cleanup updates, and claim your @handle.";
      formEl?.classList.add("hidden");
      return;
    };

    if (loginBtn) loginBtn.textContent = "Sign out";
    if (infoEl) infoEl.textContent = `Signed in as ${STATE.currentUser.email || "Google user"}`;
    formEl?.classList.remove("hidden");

    await loadCurrentUserProfile();
    await fetchOrgWorkers();


    if ($("profName")) $("profName").value = prof.displayName || "";
    if ($("profHandle")) $("profHandle").value = prof.handle || "";
    if ($("profRole")) $("profRole").value = prof.role || "citizen";
    if ($("orgCategory")) $("orgCategory").value = prof.orgCategory || "Youth Group";
    if ($("orgDetails")) $("orgDetails").value = prof.orgDetails || "";
    if ($("orgVerifyStatus")) {
      $("orgVerifyStatus").textContent = prof.verified
        ? "Verification status: Verified"
        : prof.pendingReview
          ? "Verification status: Submitted for review"
          : "Verification status: Unverified";
    }

    const isLockedWorker = prof.role === "worker" && prof.verified;
    if ($("profHandle")) $("profHandle").disabled = isLockedWorker;
    if ($("profRole")) $("profRole").disabled = isLockedWorker;

    toggleRoleSections();
    renderWorkerRows($("profHandle")?.value);
  };

  $("profRole")?.addEventListener("change", toggleRoleSections);
  $("profHandle")?.addEventListener("input", () => {
    if ($("orgSuffixDisplay")) {
      $("orgSuffixDisplay").textContent = cleanHandle($("profHandle").value) || "org";
    }
  });

  $("addWorkerBtn")?.addEventListener("click", () => {
    if (!STATE.currentUser) return;
    const orgHandle = cleanHandle($("profHandle")?.value);
    if (!orgHandle) return toast("Enter your organisation @handle first.");

    const box = $("workerListBox");
    if (!box) return;

    const row = document.createElement("div");
    row.className = "worker-card";
    row.innerHTML = `
      <input type="text" class="wk-in-name" placeholder="Worker name (e.g. Santhosh)" />
      <div class="subhandle-preview">@<input type="text" class="wk-in-prefix" placeholder="santhosh" /><span>.${esc(orgHandle)}</span></div>
      <input type="email" class="wk-in-email" placeholder="Worker Google email" />
      <input type="password" class="wk-in-pass" placeholder="Worker password" />
      <button type="button" class="btn primary wk-save-btn">Save Worker</button>
    `;

    row.querySelector(".wk-save-btn").addEventListener("click", async () => {
      const wName = row.querySelector(".wk-in-name").value.trim();
      const wPrefix = cleanHandle(row.querySelector(".wk-in-prefix").value);
      const wEmail = row.querySelector(".wk-in-email").value.trim().toLowerCase();
      const wPass = row.querySelector(".wk-in-pass").value;
      if (!wName || !wPrefix || !wEmail || !wPass) {
        return toast("Fill worker name, sub-handle, email, and password.");
      }

      if (STATE.supabaseClient) {
        await STATE.supabaseClient.from("profiles").upsert({
          user_id: STATE.currentUser.id,
          email: STATE.currentUser.email,
          display_name: $("profName")?.value.trim() || orgHandle,
          handle: orgHandle,
          account_role: "organization",
          org_category: $("orgCategory")?.value || "Youth Group",
          org_details: $("orgDetails")?.value.trim() || ""
        });

        const { data, error } = await STATE.supabaseClient.rpc("upsert_org_worker", {
          p_worker_id: null,
          p_worker_name: wName,
          p_worker_code: null,
          p_sub_prefix: wPrefix,
          p_worker_email: wEmail,
          p_plain_password: wPass
        });
        if (error) return toast(error.message);
        await fetchOrgWorkers();
        toast(`Added @${data?.full_handle || `${wPrefix}.${orgHandle}`}`);
      }
      renderWorkerRows(orgHandle);
    });

    box.appendChild(row);
  });

  $("submitOrgVerifyBtn")?.addEventListener("click", async () => {
    if (!STATE.currentUser) return;
    const orgName = $("profName")?.value.trim();
    const handle = cleanHandle($("profHandle")?.value);
    const proofFile = $("orgProofFile")?.files[0];
    if (!orgName || !handle) return toast("Enter organisation name and @handle.");
    if (!proofFile) return toast("Attach a proof document first.");

    try {
      if (STATE.supabaseClient) {
        const path = `verifications/${STATE.currentUser.id}/${Date.now()}-${proofFile.name}`;
        const { error: upErr } = await STATE.supabaseClient.storage
          .from(CONFIG.PHOTO_BUCKET)
          .upload(path, proofFile, { upsert: false });
        if (upErr) throw upErr;

        const { error: profErr } = await STATE.supabaseClient.from("profiles").upsert({
          user_id: STATE.currentUser.id,
          email: STATE.currentUser.email,
          display_name: orgName,
          handle,
          account_role: "organization",
          org_category: $("orgCategory")?.value || "Youth Group",
          org_details: $("orgDetails")?.value.trim() || "",
          proof_doc_path: path,
          pending_review: true,
          updated_at: new Date().toISOString()
        });
        if (profErr) throw profErr;
      }

      await CM.loadSitesFromSupabase();
      if ($("orgVerifyStatus")) {
        $("orgVerifyStatus").textContent = "Verification status: Submitted for review";
      }
      toast("Verification request submitted.");
    } catch (err) {
      toast(err.message || "Could not submit verification.");
    }
  });

  $("verifyWorkerBtn")?.addEventListener("click", async () => {
    if (!STATE.currentUser) return;
    const fullSub = cleanHandle($("wkFullHandle")?.value);
    const wEmail = $("wkEmail")?.value.trim().toLowerCase();
    const wPass = $("wkPassword")?.value;
    if (!fullSub || !wEmail || !wPass) {
      return toast("Enter sub-handle, email, and password.");
    }

    if (STATE.supabaseClient) {
      const { data, error } = await STATE.supabaseClient.rpc("verify_and_link_worker", {
        p_full_sub_handle: fullSub,
        p_plain_password: wPass,
        p_entered_email: wEmail
      });
      if (error || !data?.verified) {
        return toast(error?.message || data?.error || "Worker verification failed.");
      }
      await CM.loadSitesFromSupabase();
    }

    if ($("profHandle")) {
      $("profHandle").value = fullSub;
      $("profHandle").disabled = true;
    }
    if ($("profRole")) $("profRole").disabled = true;
    toast(`Verified worker @${fullSub}`);
  });

  $("profileForm")?.addEventListener("submit", async e => {
    e.preventDefault();
    if (!STATE.currentUser) return;

    const existing = STATE.profilesMap[STATE.currentUser.id] || {};
    const isLockedWorker = existing.role === "worker" && existing.verified;
    const newHandle = isLockedWorker ? existing.handle : cleanHandle($("profHandle")?.value);
    const newRole = isLockedWorker ? "worker" : ($("profRole")?.value || "citizen");
    const newName = $("profName")?.value.trim();

    if (!newName || !newHandle) {
      return toast("Display name and @handle are required.");
    }

    try {
      if (STATE.supabaseClient) {
        const { error } = await STATE.supabaseClient.from("profiles").upsert({
          user_id: STATE.currentUser.id,
          email: STATE.currentUser.email,
          display_name: newName,
          handle: newHandle,
          account_role: newRole,
          org_category: newRole === "organization" ? ($("orgCategory")?.value || "Youth Group") : null,
          org_details: newRole === "organization" ? ($("orgDetails")?.value.trim() || null) : null,
          updated_at: new Date().toISOString()
        });

        if (error) {
          if (error.code === "23505") {
            return toast("That @handle is already taken. Try another.");
          }
          throw error;
        }

        await Promise.all([
          STATE.supabaseClient
            .from("sites")
            .update({ submitted_by_name: newName, submitted_by_handle: newHandle })
            .eq("submitted_by", STATE.currentUser.id),
          STATE.supabaseClient
            .from("site_updates")
            .update({ submitted_by_name: newName, submitted_by_handle: newHandle })
            .eq("submitted_by", STATE.currentUser.id)
        ]);

        await CM.loadSitesFromSupabase();
      }

      CM.closeSheet("profileSheet");
      toast(`Saved @${newHandle}`);
    } catch (err) {
      toast(err.message || "Could not save profile.");
    }
  });
})();
