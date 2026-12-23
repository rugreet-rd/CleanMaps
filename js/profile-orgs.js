(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, CONFIG, STATE, esc, cleanHandle, saveJson, toast } = CM;

  const GOV_CATEGORIES = new Set([
    "Municipal Corporation",
    "Municipality",
    "Nagar Panchayat",
    "Grama Panchayat",
    "Other Govt. Department"
  ]);

  const ORG_CATEGORIES = new Set([
    "Youth Group",
    "Organisation / NGO"
  ]);

  function normalizeRole(role) {
    if (role === "citizen" || !role) return "individual";
    return role;
  }

  function isIndividualRole(role) {
    return normalizeRole(role) === "individual";
  }

  function sanitizeUrl(raw) {
    const val = String(raw || "").trim();
    if (!val) return "";
    const withProto = /^https?:\/\//i.test(val) ? val : `https://${val}`;
    try {
      const u = new URL(withProto);
      return u.protocol === "https:" || u.protocol === "http:" ? u.href : "";
    } catch (_) {
      return "";
    }
  }

  CM.canUserContribute = function canUserContribute(userId = STATE.currentUser?.id) {
    if (!userId) return false;
    const prof = STATE.profilesMap[userId];
    if (!prof) return false;
    const role = normalizeRole(prof.role);
    if (role === "individual") return true;
    if (role === "worker") {
      const parent = prof.parentOrgId ? STATE.profilesMap[prof.parentOrgId] : null;
      return Boolean(parent && parent.verified);
    }
    return Boolean(prof.verified);
  };

  CM.isGovernmentProfile = function isGovernmentProfile(userId = STATE.currentUser?.id) {
    if (!userId) return false;
    const prof = STATE.profilesMap[userId];
    if (!prof) return false;
    const role = normalizeRole(prof.role);
    if (role === "government") return Boolean(prof.verified);
    if (role === "worker" && prof.parentOrgId) {
      const parent = STATE.profilesMap[prof.parentOrgId];
      return Boolean(parent && normalizeRole(parent.role) === "government" && parent.verified);
    }
    return false;
  };

  CM.getProfileBadgeLabel = function getProfileBadgeLabel(userId) {
    const prof = userId ? STATE.profilesMap[userId] : null;
    if (!prof) return "";
    const role = normalizeRole(prof.role);
    if (role === "individual") return ""; // Never show badge label for individuals
    if (role === "worker") {
      const parent = prof.parentOrgId ? STATE.profilesMap[prof.parentOrgId] : null;
      if (!parent || !parent.verified) return "";
      return parent.orgCategory || (normalizeRole(parent.role) === "government" ? "Government Body" : "Organisation / NGO");
    }
    if (!prof.verified) return "";
    return prof.orgCategory || (role === "government" ? "Government Body" : "Organisation / NGO");
  };

  CM.canShowSocialLinks = function canShowSocialLinks(userId) {
    const prof = userId ? STATE.profilesMap[userId] : null;
    if (!prof) return false;
    const role = normalizeRole(prof.role);
    if (role === "individual") return Boolean(prof.hasSupporterBadge);
    if (role === "worker") {
      const parent = prof.parentOrgId ? STATE.profilesMap[prof.parentOrgId] : null;
      return Boolean(parent && parent.hasPaidSubscription);
    }
    return Boolean(prof.hasPaidSubscription);
  };

  CM.socialLinksMarkup = function socialLinksMarkup(userId) {
    if (!CM.canShowSocialLinks(userId)) return "";
    const prof = STATE.profilesMap[userId];
    const source = normalizeRole(prof?.role) === "worker" && prof?.parentOrgId
      ? STATE.profilesMap[prof.parentOrgId]
      : prof;
    const links = source?.socialLinks || {};
    const items = [
      ["Website", links.website],
      ["Instagram", links.instagram],
      ["Facebook", links.facebook],
      ["X", links.x],
      ["LinkedIn", links.linkedin]
    ]
      .map(([label, raw]) => [label, sanitizeUrl(raw)])
      .filter(([, url]) => Boolean(url));

    if (!items.length) return "";
    return `<div class="social-links-bar">${
      items.map(([label, url]) =>
        `<a class="social-link-chip" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>`
      ).join("")
    }</div>`;
  };

  async function loadCurrentUserProfile() {
    if (!STATE.supabaseClient || !STATE.currentUser) return;
    const { data } = await STATE.supabaseClient
      .from("profiles")
      .select("*")
      .eq("user_id", STATE.currentUser.id)
      .maybeSingle();

    if (data) {
      const role = normalizeRole(data.account_role);
      STATE.profilesMap[STATE.currentUser.id] = {
        displayName: data.display_name || "",
        handle: cleanHandle(data.handle),
        role,
        orgCategory: role === "individual" || role === "worker"
          ? null
          : (data.org_category || (role === "government" ? "Municipal Corporation" : "Youth Group")),
        orgDetails: data.org_details || "",
        contactPhone: data.contact_phone || "",
        contactEmail: data.contact_email || data.email || "",
        hasSupporterBadge: Boolean(data.has_supporter_badge),
        hasPaidSubscription: Boolean(data.has_paid_subscription),
        socialLinks: {
          website: data.website_url || "",
          instagram: data.instagram_url || "",
          facebook: data.facebook_url || "",
          x: data.x_url || "",
          linkedin: data.linkedin_url || ""
        },
        pendingReview: Boolean(data.pending_review),
        verified: role === "individual" ? true : Boolean(data.verified),
        parentOrgId: data.parent_org_id || null
      };
      saveJson(CONFIG.PROFILES_KEY, STATE.profilesMap);
    }
  }

  async function fetchOrgWorkers() {
    if (!STATE.supabaseClient || !STATE.currentUser) return;
    const existingById = new Map((STATE.orgWorkersList || []).map(w => [w.id, w]));
    const { data } = await STATE.supabaseClient
      .from("organization_workers")
      .select("*")
      .eq("org_user_id", STATE.currentUser.id)
      .order("created_at", { ascending: true });

    if (data) {
      STATE.orgWorkersList = data.map(w => {
        const prev = existingById.get(w.id);
        return {
          id: w.id,
          orgUserId: w.org_user_id,
          orgHandle: w.org_handle,
          workerName: w.worker_name,
          subPrefix: w.sub_prefix,
          fullSubHandle: w.full_sub_handle,
          workerEmail: w.worker_email,
          workerPassword: w.plain_password || w.worker_password || prev?.workerPassword || "",
          linkedUserId: w.linked_user_id
        };
      });
      saveJson(CONFIG.ORG_WORKERS_KEY, STATE.orgWorkersList);
    }
  }

  function renderWorkerRows(orgHandle) {
    const suffix = cleanHandle(orgHandle) || "org";
    if ($("orgSuffixDisplay")) $("orgSuffixDisplay").textContent = suffix;
    const box = $("workerListBox");
    if (!box) return;
    box.innerHTML = "";

    const workers = (STATE.orgWorkersList || []).filter(w => cleanHandle(w.orgHandle) === suffix);
    workers.forEach(w => {
      const hasPass = Boolean(w.workerPassword);
      const item = document.createElement("div");
      item.className = "worker-card";
      item.innerHTML = `
        <div><b>@${esc(w.subPrefix)}.${esc(suffix)}</b> · ${esc(w.workerName)} (${esc(w.workerEmail)})</div>
        <div class="sheet-hint" style="margin:0">Status: ${w.linkedUserId ? "Verified & linked" : "Pending worker login"}</div>
        <div class="worker-pass-row" style="display:flex;align-items:center;gap:8px;margin-top:4px;flex-wrap:wrap;">
          <span class="sheet-hint" style="margin:0;">Password: <code class="wk-pass-value">${hasPass ? "••••••••" : "Stored securely (re-save to view)"}</code></span>
          ${hasPass ? `<button type="button" class="btn light wk-toggle-pass-btn" style="padding:4px 10px;font-size:11px;touch-action:manipulation;">👁 Show</button>` : ""}
        </div>
      `;

      const toggleBtn = item.querySelector(".wk-toggle-pass-btn");
      const valEl = item.querySelector(".wk-pass-value");
      if (toggleBtn && valEl) {
        let visible = false;
        toggleBtn.addEventListener("click", () => {
          visible = !visible;
          valEl.textContent = visible ? w.workerPassword : "••••••••";
          toggleBtn.textContent = visible ? "🙈 Hide" : "👁 Show";
        });
      }

      box.appendChild(item);
    });
  }

  function openAddWorkerRow() {
    if (!STATE.currentUser) {
      return toast("Sign in first to add workers.");
    }
    const orgHandle = cleanHandle($("profHandle")?.value);
    if (!orgHandle) {
      return toast("Enter your organisation @handle first.");
    }

    $("entityDetailsBox")?.classList.remove("hidden");
    $("orgWorkersWrap")?.classList.remove("hidden");

    const box = $("workerListBox");
    if (!box) return;

    const row = document.createElement("div");
    row.className = "worker-card";
    row.innerHTML = `
      <input type="text" class="wk-in-name" placeholder="Worker name (e.g. Santhosh)" />
      <div class="subhandle-preview">@<input type="text" class="wk-in-prefix" placeholder="santhosh" /><span>.${esc(orgHandle)}</span></div>
      <input type="email" class="wk-in-email" placeholder="Worker Google email" />
      <div style="display:flex;align-items:center;gap:6px;">
        <input type="password" class="wk-in-pass" placeholder="Worker password" style="flex:1;margin-top:0;" />
        <button type="button" class="btn light wk-new-pass-toggle" style="padding:8px 10px;white-space:nowrap;touch-action:manipulation;">👁 Show</button>
      </div>
      <div class="sheet-actions">
        <button type="button" class="btn light wk-cancel-btn">Cancel</button>
        <button type="button" class="btn primary wk-save-btn">Save Worker</button>
      </div>
    `;

    const passInput = row.querySelector(".wk-in-pass");
    const newToggleBtn = row.querySelector(".wk-new-pass-toggle");
    newToggleBtn?.addEventListener("click", () => {
      const showing = passInput.type === "text";
      passInput.type = showing ? "password" : "text";
      newToggleBtn.textContent = showing ? "👁 Show" : "🙈 Hide";
    });

    row.querySelector(".wk-cancel-btn")?.addEventListener("click", () => row.remove());

    row.querySelector(".wk-save-btn")?.addEventListener("click", async () => {
      const wName = row.querySelector(".wk-in-name").value.trim();
      const wPrefix = cleanHandle(row.querySelector(".wk-in-prefix").value);
      const wEmail = row.querySelector(".wk-in-email").value.trim().toLowerCase();
      const wPass = passInput.value;

      if (!wName || !wPrefix || !wEmail || !wPass) {
        return toast("Fill worker name, sub-handle, email, and password.");
      }

      if (STATE.supabaseClient) {
        const role = normalizeRole($("profRole")?.value || "organization");
        const category = role === "government"
          ? ($("govCategory")?.value || "Municipal Corporation")
          : ($("orgCategory")?.value || "Youth Group");

        await STATE.supabaseClient.from("profiles").upsert({
          user_id: STATE.currentUser.id,
          email: STATE.currentUser.email,
          display_name: $("profName")?.value.trim() || orgHandle,
          handle: orgHandle,
          account_role: role,
          org_category: category,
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

        // Save password locally so the organisation can view it if forgotten
        STATE.orgWorkersList = STATE.orgWorkersList || [];
        const fullSub = cleanHandle(data?.full_handle || `${wPrefix}.${orgHandle}`);
        const existingIdx = STATE.orgWorkersList.findIndex(w => cleanHandle(w.fullSubHandle) === fullSub);
        const record = {
          id: data?.id || `WK-${Date.now()}`,
          orgUserId: STATE.currentUser.id,
          orgHandle,
          workerName: wName,
          subPrefix: wPrefix,
          fullSubHandle: fullSub,
          workerEmail: wEmail,
          workerPassword: wPass,
          linkedUserId: data?.linked_user_id || null
        };
        if (existingIdx >= 0) {
          STATE.orgWorkersList[existingIdx] = record;
        } else {
          STATE.orgWorkersList.push(record);
        }
        saveJson(CONFIG.ORG_WORKERS_KEY, STATE.orgWorkersList);

        await fetchOrgWorkers();
        toast(`Added @${fullSub}`);
      } else {
        STATE.orgWorkersList = STATE.orgWorkersList || [];
        STATE.orgWorkersList.push({
          id: `WK-${Date.now()}`,
          orgUserId: STATE.currentUser.id,
          orgHandle,
          workerName: wName,
          subPrefix: wPrefix,
          fullSubHandle: `${wPrefix}.${orgHandle}`,
          workerEmail: wEmail,
          workerPassword: wPass,
          linkedUserId: null
        });
        saveJson(CONFIG.ORG_WORKERS_KEY, STATE.orgWorkersList);
        toast(`Added @${wPrefix}.${orgHandle}`);
      }

      renderWorkerRows(orgHandle);
    });

    box.prepend(row);
    row.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  // Delegated listener so touch works even if #addWorkerBtn is inside a toggled sheet
  document.addEventListener("click", e => {
    if (e.target.closest("#addWorkerBtn")) {
      e.preventDefault();
      openAddWorkerRow();
    }
  });

  function toggleRoleSections() {
    const role = normalizeRole($("profRole")?.value || "individual");
    const isIndividual = role === "individual";
    const isOrg = role === "organization";
    const isGov = role === "government";
    const isWorker = role === "worker";
    const isEntity = isOrg || isGov;

    // Auto-select Individual in its category dropdown when account type is Individual
    if ($("indCategory") && isIndividual) {
      $("indCategory").value = "Individual";
    }

    $("indRoleBox")?.classList.toggle("hidden", !isIndividual);
    $("orgRoleBox")?.classList.toggle("hidden", !isOrg);
    $("govRoleBox")?.classList.toggle("hidden", !isGov);
    $("entityDetailsBox")?.classList.toggle("hidden", !isEntity);
    $("orgWorkersWrap")?.classList.toggle("hidden", !isEntity);
    $("workerRoleBox")?.classList.toggle("hidden", !isWorker);

    const prof = STATE.currentUser ? STATE.profilesMap[STATE.currentUser.id] : null;
    const showPending = !isIndividual && !isWorker && !prof?.verified;
    $("profVerificationBanner")?.classList.toggle("hidden", !showPending);
    if (showPending) {
      $("profVerifyBadgeText").textContent = "Verification Pending";
      $("profVerifyHint").textContent = "Pin creation & updates stay locked until verified.";
    }

    const badgeLabel = STATE.currentUser ? CM.getProfileBadgeLabel(STATE.currentUser.id) : "";
    const pill = $("profBadgePill");
    if (pill) {
      pill.textContent = badgeLabel ? `✓ ${badgeLabel}` : "";
      pill.classList.toggle("hidden", !badgeLabel);
    }

    const unlockedSocial = isIndividual
      ? Boolean(prof?.hasSupporterBadge)
      : Boolean(prof?.hasPaidSubscription);
    if ($("socialGateHint")) {
      $("socialGateHint").textContent = unlockedSocial
        ? "Unlocked: links appear under your pin updates."
        : isIndividual
          ? "Requires Supporter badge subscription."
          : "Requires paid subscription to show under pin updates.";
    }

    if ($("orgSuffixDisplay")) {
      $("orgSuffixDisplay").textContent = cleanHandle($("profHandle")?.value) || "org";
    }
    if (typeof CM.syncCategoryPermissions === "function") CM.syncCategoryPermissions();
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
    if (!STATE.currentUser) return;
    await loadCurrentUserProfile();
    await fetchOrgWorkers();

    const prof = STATE.profilesMap[STATE.currentUser.id] || {
      displayName: STATE.currentUser.user_metadata?.full_name || "",
      handle: cleanHandle((STATE.currentUser.email || "").split("@")[0]),
      role: "individual",
      orgCategory: null,
      orgDetails: "",
      contactPhone: "",
      contactEmail: STATE.currentUser.email || "",
      socialLinks: {},
      verified: true
    };

    const role = normalizeRole(prof.role);
    if ($("profName")) $("profName").value = prof.displayName || "";
    if ($("profHandle")) $("profHandle").value = prof.handle || "";
    if ($("profRole")) $("profRole").value = role;

    if (role === "government" && $("govCategory")) {
      $("govCategory").value = GOV_CATEGORIES.has(prof.orgCategory) ? prof.orgCategory : "Municipal Corporation";
    } else if (role === "organization" && $("orgCategory")) {
      $("orgCategory").value = ORG_CATEGORIES.has(prof.orgCategory) ? prof.orgCategory : "Youth Group";
    } else if (role === "individual" && $("indCategory")) {
      $("indCategory").value = "Individual";
    }

    if ($("contactPhone")) $("contactPhone").value = prof.contactPhone || "";
    if ($("contactEmail")) $("contactEmail").value = prof.contactEmail || STATE.currentUser.email || "";
    if ($("orgDetails")) $("orgDetails").value = prof.orgDetails || "";

    if ($("orgVerifyStatus")) {
      $("orgVerifyStatus").textContent = prof.verified
        ? "Verification status: Verified"
        : prof.pendingReview
          ? "Verification status: Pending (Document submitted)"
          : "Verification status: Pending";
    }

    const isLockedWorker = role === "worker" && prof.verified;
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

  // Social Media Links Popup
  $("openSocialLinksBtn")?.addEventListener("click", () => {
    if (!STATE.currentUser) return toast("Sign in first.");
    const prof = STATE.profilesMap[STATE.currentUser.id] || {};
    const role = normalizeRole($("profRole")?.value || prof.role);
    const allowed = role === "individual" ? Boolean(prof.hasSupporterBadge) : Boolean(prof.hasPaidSubscription);
    if (!allowed) {
      return toast(
        role === "individual"
          ? "Social links popup unlocks with the Supporter badge subscription."
          : "Social links popup is available on paid organisation/government subscriptions."
      );
    }
    const links = prof.socialLinks || {};
    if ($("socWebsite")) $("socWebsite").value = links.website || "";
    if ($("socInstagram")) $("socInstagram").value = links.instagram || "";
    if ($("socFacebook")) $("socFacebook").value = links.facebook || "";
    if ($("socX")) $("socX").value = links.x || "";
    if ($("socLinkedin")) $("socLinkedin").value = links.linkedin || "";
    $("socialLinksModal")?.classList.remove("hidden");
  });

  $("closeSocialLinksBtn")?.addEventListener("click", () => {
    $("socialLinksModal")?.classList.add("hidden");
  });

  $("saveSocialLinksBtn")?.addEventListener("click", async () => {
    if (!STATE.currentUser) return;
    const links = {
      website: sanitizeUrl($("socWebsite")?.value),
      instagram: sanitizeUrl($("socInstagram")?.value),
      facebook: sanitizeUrl($("socFacebook")?.value),
      x: sanitizeUrl($("socX")?.value),
      linkedin: sanitizeUrl($("socLinkedin")?.value)
    };
    const prof = STATE.profilesMap[STATE.currentUser.id] || {};
    prof.socialLinks = links;
    STATE.profilesMap[STATE.currentUser.id] = prof;
    saveJson(CONFIG.PROFILES_KEY, STATE.profilesMap);

    if (STATE.supabaseClient) {
      const { error } = await STATE.supabaseClient
        .from("profiles")
        .update({
          website_url: links.website || null,
          instagram_url: links.instagram || null,
          facebook_url: links.facebook || null,
          x_url: links.x || null,
          linkedin_url: links.linkedin || null,
          updated_at: new Date().toISOString()
        })
        .eq("user_id", STATE.currentUser.id);
      if (error) return toast(error.message);
    }
    $("socialLinksModal")?.classList.add("hidden");
    toast("Social media links saved.");
  });

  $("submitOrgVerifyBtn")?.addEventListener("click", async () => {
    if (!STATE.currentUser) return;
    const orgName = $("profName")?.value.trim();
    const handle = cleanHandle($("profHandle")?.value);
    const role = normalizeRole($("profRole")?.value);
    const category = role === "government"
      ? ($("govCategory")?.value || "Municipal Corporation")
      : ($("orgCategory")?.value || "Youth Group");
    const phone = $("contactPhone")?.value.trim();
    const email = $("contactEmail")?.value.trim().toLowerCase();
    const proofFile = $("orgProofFile")?.files[0];

    if (!orgName || !handle) return toast("Enter name and @handle.");
    if (!phone || !email) return toast("Enter contact phone number and email.");
    if (!proofFile) return toast("Attach a proof document first.");

    try {
      if (STATE.supabaseClient) {
        const storagePath = `verifications/${STATE.currentUser.id}/${Date.now()}-${proofFile.name}`;
        const { error: upErr } = await STATE.supabaseClient.storage
          .from(CONFIG.PHOTO_BUCKET)
          .upload(storagePath, proofFile, { upsert: false });
        if (upErr) throw upErr;

        const { error: profErr } = await STATE.supabaseClient.from("profiles").upsert({
          user_id: STATE.currentUser.id,
          email: STATE.currentUser.email,
          display_name: orgName,
          handle,
          account_role: role,
          org_category: category,
          org_details: $("orgDetails")?.value.trim() || "",
          contact_phone: phone,
          contact_email: email,
          proof_doc_path: storagePath,
          pending_review: true,
          verified: false,
          updated_at: new Date().toISOString()
        });
        if (profErr) throw profErr;

        const { error: docErr } = await STATE.supabaseClient.from("profile_documents").insert({
          user_id: STATE.currentUser.id,
          account_role: role,
          org_category: category,
          contact_phone: phone,
          contact_email: email,
          file_name: proofFile.name,
          file_path: storagePath,
          mime_type: proofFile.type || "application/octet-stream",
          status: "pending"
        });
        if (docErr) throw docErr;
      }

      await CM.loadSitesFromSupabase();
      if ($("orgVerifyStatus")) {
        $("orgVerifyStatus").textContent = "Verification status: Pending (Document submitted)";
      }
      toast("Document uploaded to profile documents. Awaiting verification.");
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
    const newRole = isLockedWorker ? "worker" : normalizeRole($("profRole")?.value || "individual");
    const newName = $("profName")?.value.trim();

    if (!newName || !newHandle) {
      return toast("Display name and @handle are required.");
    }

    // Keep org_category strictly null for individual & worker accounts
    const category =
      newRole === "government"
        ? ($("govCategory")?.value || "Municipal Corporation")
        : newRole === "organization"
          ? ($("orgCategory")?.value || "Youth Group")
          : null;

    const phone = newRole === "individual" ? null : ($("contactPhone")?.value.trim() || null);
    const email = newRole === "individual" ? null : ($("contactEmail")?.value.trim().toLowerCase() || null);

    try {
      if (STATE.supabaseClient) {
        const { error } = await STATE.supabaseClient.from("profiles").upsert({
          user_id: STATE.currentUser.id,
          email: STATE.currentUser.email,
          display_name: newName,
          handle: newHandle,
          account_role: newRole,
          org_category: category,
          org_details: newRole === "individual" ? null : ($("orgDetails")?.value.trim() || null),
          contact_phone: phone,
          contact_email: email,
          verified: newRole === "individual" ? true : Boolean(existing.verified && existing.role === newRole),
          updated_at: new Date().toISOString()
        });

        if (error) {
          if (error.code === "23505") return toast("That @handle is already taken.");
          throw error;
        }

        await Promise.all([
          STATE.supabaseClient.from("sites").update({ submitted_by_name: newName, submitted_by_handle: newHandle }).eq("submitted_by", STATE.currentUser.id),
          STATE.supabaseClient.from("site_updates").update({ submitted_by_name: newName, submitted_by_handle: newHandle }).eq("submitted_by", STATE.currentUser.id)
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
