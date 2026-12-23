(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, CONFIG, STATE, esc, cleanHandle, saveJson, toast } = CM;

  const GOV_CATEGORIES = new Set([
    "Municipal Corporation",
    "Municipality",
    "Nagar Panchayat",
    "Grama Panchayat"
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

  function syncCategoryOptions(role) {
    const sel = $("orgCategory");
    if (!sel) return;

    const individual = normalizeRole(role) === "individual";

    let individualOption = sel.querySelector(
      'option[value="Individual"]'
    );

    if (individual) {
      if (!individualOption) {
        individualOption = document.createElement("option");
        individualOption.value = "Individual";
        individualOption.textContent = "Individual";
        sel.prepend(individualOption);
      }

      // Individual accounts can select only Individual.
      Array.from(sel.options).forEach(option => {
        option.hidden = option.value !== "Individual";
        option.disabled = option.value !== "Individual";
      });

      sel.value = "Individual";
      sel.disabled = true;
      return;
    }

    // Remove Individual completely for non-individual accounts.
    if (individualOption) {
      individualOption.remove();
    }

    Array.from(sel.options).forEach(option => {
      option.hidden = false;
      option.disabled = false;
    });

    sel.disabled = false;

    const validCategories = [
      "Youth Group",
      "Organisation / NGO"
    ];

    if (!validCategories.includes(sel.value)) {
      sel.value = "Youth Group";
    }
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

  async function isContributorVerifiedInDb(profileData) {
    try {
      if (!STATE.supabaseClient) return false;
      const userId = profileData?.user_id || STATE.currentUser?.id;
      if (!userId) return false;

      const { data, error } = await STATE.supabaseClient
        .from("verified_contributors")
        .select("user_id")
        .eq("user_id", userId)
        .maybeSingle();

      if (error) {
        console.error("Verification check failed:", error);
        return false;
      }

      return Boolean(data);
    } catch (error) {
      console.error("Verification check failed:", error);
      return false;
    }
  }

  async function loadCurrentUserProfile() {
    if (!STATE.supabaseClient || !STATE.currentUser) return;

    const userId = STATE.currentUser.id;

    const { data, error } = await STATE.supabaseClient
      .from("profiles")
      .select("*")
      .eq("user_id", userId)
      .maybeSingle();

    if (error) {
      console.warn("Profile loading failed:", error.message);
      return;
    }

    if (!data) return;

    const role = normalizeRole(data.account_role);

    // Check the verification table every time the profile loads.
    const verifiedFromTable =
      await isContributorVerifiedInDb(data);

    const isVerified = role === "individual"
      ? true
      : Boolean(data.verified) || verifiedFromTable;

    // Use the category stored in profiles as the primary source.
    let category = data.org_category || "";

    if (!category) {
      if (role === "government") {
        category = "Municipal Corporation";
      } else if (role === "organization") {
        category = "Organisation / NGO";
      } else if (role === "individual") {
        category = "Individual";
      }
    }

    // Do not overwrite a saved category with Youth Group.
    STATE.profilesMap[userId] = {
      displayName: data.display_name || "",
      handle: cleanHandle(data.handle),
      role,
      orgCategory: category,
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

      pendingReview: isVerified
        ? false
        : Boolean(data.pending_review),

      verified: isVerified,

      parentOrgId: data.parent_org_id || null
    };

    saveJson(CONFIG.PROFILES_KEY, STATE.profilesMap);

    return STATE.profilesMap[userId];
  }

  let verificationChannel = null;

  function startVerificationListener() {
    if (!STATE.supabaseClient || !STATE.currentUser) return;

    // Avoid creating duplicate listeners.
    if (verificationChannel) return;

    verificationChannel = STATE.supabaseClient
      .channel("cleanmaps-verification-updates")
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "verified_contributors"
        },
        async () => {
          if (!STATE.currentUser) return;

          const updatedProfile = await loadCurrentUserProfile();
          if (!updatedProfile) return;

          toggleRoleSections();

          const status = $("orgVerifyStatus");
          if (status) {
            status.textContent = updatedProfile.verified
              ? "Verification status: Verified"
              : updatedProfile.pendingReview
                ? "Verification status: Pending (Document submitted)"
                : "Verification status: Pending";
          }

          if (updatedProfile.verified) {
            toast("Your CleanMaps profile has been verified.");
          }
        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "profiles",
          filter: `user_id=eq.${STATE.currentUser.id}`
        },
        async () => {
          if (!STATE.currentUser) return;

          const updatedProfile = await loadCurrentUserProfile();
          if (!updatedProfile) return;

          toggleRoleSections();

          const status = $("orgVerifyStatus");
          if (status) {
            status.textContent = updatedProfile.verified
              ? "Verification status: Verified"
              : updatedProfile.pendingReview
                ? "Verification status: Pending (Document submitted)"
                : "Verification status: Pending";
          }
        }
      )
      .subscribe(status => {
        if (status === "CHANNEL_ERROR") {
          console.warn(
            "CleanMaps verification listener encountered an error."
          );
        }
      });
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
      <input type="password" class="wk-in-pass" placeholder="Worker password" />
      <div class="sheet-actions">
        <button type="button" class="btn light wk-cancel-btn">Cancel</button>
        <button type="button" class="btn primary wk-save-btn">Save Worker</button>
      </div>
    `;

    row.querySelector(".wk-cancel-btn")?.addEventListener("click", () => row.remove());

    row.querySelector(".wk-save-btn")?.addEventListener("click", async () => {
      const wName = row.querySelector(".wk-in-name").value.trim();
      const wPrefix = cleanHandle(row.querySelector(".wk-in-prefix").value);
      const wEmail = row.querySelector(".wk-in-email").value.trim().toLowerCase();
      const wPass = row.querySelector(".wk-in-pass").value;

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
        await fetchOrgWorkers();
        toast(`Added @${data?.full_handle || `${wPrefix}.${orgHandle}`}`);
      } else {
        STATE.orgWorkersList.push({
          id: `WK-${Date.now()}`,
          orgUserId: STATE.currentUser.id,
          orgHandle,
          workerName: wName,
          subPrefix: wPrefix,
          fullSubHandle: `${wPrefix}.${orgHandle}`,
          workerEmail: wEmail,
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
    const role = normalizeRole(
      $("profRole")?.value || "individual"
    );

    syncCategoryOptions(role);
    const isIndividual = isIndividualRole(role);
    const isOrg = role === "organization";
    const isGov = role === "government";
    const isWorker = role === "worker";
    const isEntity = isOrg || isGov;

    // Show category dropdown for individual & org; lock to "Individual" when individual is chosen
    $("orgRoleBox")?.classList.toggle("hidden", !(isIndividual || isOrg));
    const orgCatSel = $("orgCategory");
    if (orgCatSel) {
      if (isIndividual) {
        orgCatSel.value = "Individual";
        orgCatSel.disabled = true;
      } else if (isOrg) {
        orgCatSel.disabled = false;
        if (orgCatSel.value === "Individual") {
          orgCatSel.value = "Youth Group";
        }
      }
    }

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

  let profileSessionPromise = null;

  async function ensureProfileSession() {
    if (STATE.currentUser) return STATE.currentUser;
    if (!STATE.supabaseClient?.auth) return null;

    if (!profileSessionPromise) {
      profileSessionPromise = STATE.supabaseClient.auth.getSession()
        .then(({ data, error }) => {
          if (error) throw error;

          const restoredUser = data?.session?.user || null;

          if (!STATE.currentUser && restoredUser) {
            STATE.currentUser = restoredUser;
          }

          return STATE.currentUser || restoredUser;
        })
        .catch(error => {
          console.warn("Profile session restoration failed:", error);
          return STATE.currentUser || null;
        })
        .finally(() => {
          profileSessionPromise = null;
        });
    }

    return profileSessionPromise;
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
    await ensureProfileSession();

    const formEl = $("profileForm");
    const loginBtn = $("loginBtn");
    const infoEl = $("authAccountInfo");

    if (!STATE.currentUser) {
      formEl?.classList.add("hidden");

      if (loginBtn) {
        loginBtn.textContent = "Sign in with Google";
      }

      if (infoEl) {
        infoEl.textContent =
          "Sign in with Google to publish pins, post cleanup updates, and claim your @handle.";
      }

      return;
    }

    // Make the profile form visible before loading its values.
    formEl?.classList.remove("hidden");

    if (loginBtn) loginBtn.textContent = "Sign out";

    if (infoEl) {
      infoEl.textContent =
        `Signed in as ${STATE.currentUser.email || "Google user"}`;
    }

    const profileUserId = STATE.currentUser.id;

    await loadCurrentUserProfile();

    if (!STATE.currentUser ||
        STATE.currentUser.id !== profileUserId) return;
    startVerificationListener();
    await fetchOrgWorkers();

    if (!STATE.currentUser ||
        STATE.currentUser.id !== profileUserId) return;

    const prof = STATE.profilesMap[STATE.currentUser.id] || {
      displayName: STATE.currentUser.user_metadata?.full_name || "",
      handle: cleanHandle((STATE.currentUser.email || "").split("@")[0]),
      role: "individual",
      orgCategory: "Individual",
      orgDetails: "",
      contactPhone: "",
      contactEmail: STATE.currentUser.email || "",
      socialLinks: {},
      verified: false
    };

    syncCategoryOptions(prof.role);

    const role = normalizeRole(prof.role);
    if ($("profName")) $("profName").value = prof.displayName || "";
    if ($("profHandle")) $("profHandle").value = prof.handle || "";
    if ($("profRole")) $("profRole").value = role;

    if (role === "government" && $("govCategory")) {
      $("govCategory").value = GOV_CATEGORIES.has(prof.orgCategory) ? prof.orgCategory : "Municipal Corporation";
    } else if (role === "individual" && $("orgCategory")) {
      $("orgCategory").value = "Individual";
    } else if ($("orgCategory")) {
      $("orgCategory").value = ORG_CATEGORIES.has(prof.orgCategory) ? prof.orgCategory : "Youth Group";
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

    const category = newRole === "government"
      ? ($("govCategory")?.value || "Municipal Corporation")
      : newRole === "organization"
        ? ($("orgCategory")?.value || "Youth Group")
        : newRole === "individual"
          ? "Individual"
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
