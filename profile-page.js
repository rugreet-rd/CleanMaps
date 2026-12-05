/* CleanMap Profile Page: Cross-device @handle sync, Org verification & Worker sub-handles */
(() => {
"use strict";
const { $, esc, cleanHandle, toast, loadJson, saveJson, uid, ORG_WORKERS_KEY, PROFILES_KEY } = window.CM;

let orgWorkersList = loadJson(ORG_WORKERS_KEY, []);

function toggleRoleSections() {
  const role = $("profRole").value;
  $("orgRoleBox").classList.toggle("hidden", role !== "organization");
  $("workerRoleBox").classList.toggle("hidden", role !== "worker");
  $("orgSuffixDisplay").textContent = cleanHandle($("profHandle").value) || "org";
}

function renderWorkerRows(orgHandle) {
  const suffix = cleanHandle(orgHandle) || "org";
  $("orgSuffixDisplay").textContent = suffix;
  const box = $("workerListBox");
  box.innerHTML = "";
  orgWorkersList.filter(w => cleanHandle(w.orgHandle) === suffix).forEach(w => {
    const card = document.createElement("div");
    card.className = "worker-card";
    card.innerHTML = `
      <div><b>@${esc(w.subPrefix)}.${esc(suffix)}</b> · ${esc(w.workerName)} · ${esc(w.workerEmail)}</div>
      <div class="hint">${w.linkedUserId ? "Verified & linked" : "Awaiting worker verification"}</div>
    `;
    box.appendChild(card);
  });
}

async function fetchWorkers() {
  if (!window.CM.supabase || !window.CM.currentUser) return;
  const { data } = await window.CM.supabase
    .from("organization_workers")
    .select("*")
    .eq("org_user_id", window.CM.currentUser.id)
    .order("created_at", { ascending: true });
  if (data) {
    orgWorkersList = data.map(w => ({
      id: w.id, orgUserId: w.org_user_id, orgHandle: w.org_handle,
      workerName: w.worker_name, subPrefix: w.sub_prefix,
      fullSubHandle: w.full_sub_handle, workerEmail: w.worker_email, linkedUserId: w.linked_user_id
    }));
    saveJson(ORG_WORKERS_KEY, orgWorkersList);
  }
}

async function hydrateProfileForm() {
  const u = window.CM.currentUser;
  if (!u) {
    $("profileForm").classList.add("hidden");
    $("profileAuthHint").textContent = "Sign in with Google first to manage your profile and @handle.";
    return;
  }

  await window.CM.loadAllData();
  await fetchWorkers();

  const prof = window.CM.profilesMap[u.id] || {
    displayName: u.user_metadata?.full_name || "",
    handle: cleanHandle((u.email || "").split("@")[0]),
    role: "citizen",
    orgCategory: "Youth Group",
    orgDetails: "",
    verified: false
  };

  $("profileAuthHint").textContent = `Signed in as ${u.email}`;
  $("profileForm").classList.remove("hidden");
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

document.addEventListener("DOMContentLoaded", () => {
  if (!$("profileForm")) return;
  window.CM.on("auth:changed", hydrateProfileForm);

  $("profRole").onchange = toggleRoleSections;
  $("profHandle").oninput = () => { $("orgSuffixDisplay").textContent = cleanHandle($("profHandle").value) || "org"; };

  $("addWorkerBtn").onclick = () => {
    const orgH = cleanHandle($("profHandle").value);
    if (!orgH) return toast("Enter your organisation @handle first.");
    const row = document.createElement("div");
    row.className = "worker-card";
    row.innerHTML = `
      <input type="text" class="wk-in-name" placeholder="Worker name (e.g. Santhosh)" required>
      <div class="subhandle-preview">@<input type="text" class="wk-in-prefix" placeholder="santhosh" required><span>.${esc(orgH)}</span></div>
      <input type="email" class="wk-in-email" placeholder="Worker Google email" required>
      <input type="password" class="wk-in-pass" placeholder="Worker password" required>
      <button type="button" class="btn primary wk-save-btn">Save worker</button>
    `;
    row.querySelector(".wk-save-btn").onclick = async () => {
      const wName = row.querySelector(".wk-in-name").value.trim();
      const wPrefix = cleanHandle(row.querySelector(".wk-in-prefix").value);
      const wEmail = row.querySelector(".wk-in-email").value.trim().toLowerCase();
      const wPass = row.querySelector(".wk-in-pass").value;
      if (!wName || !wPrefix || !wEmail || !wPass) return toast("Fill worker name, sub-handle, email, and password.");

      if (window.CM.supabase) {
        await window.CM.supabase.from("profiles").upsert({
          user_id: window.CM.currentUser.id,
          email: window.CM.currentUser.email,
          display_name: $("profName").value.trim() || orgH,
          handle: orgH,
          account_role: "organization",
          org_category: $("orgCategory").value,
          org_details: $("orgDetails").value.trim()
        });
        const { data, error } = await window.CM.supabase.rpc("upsert_org_worker", {
          p_worker_id: null, p_worker_name: wName, p_worker_code: null,
          p_sub_prefix: wPrefix, p_worker_email: wEmail, p_plain_password: wPass
        });
        if (error) return toast(error.message);
        await fetchWorkers();
        toast(`Saved @${data.full_handle || `${wPrefix}.${orgH}`}`);
      } else {
        orgWorkersList.push({
          id: uid("WK-"), orgUserId: window.CM.currentUser.id, orgHandle: orgH,
          workerName: wName, subPrefix: wPrefix, fullSubHandle: `${wPrefix}.${orgH}`,
          workerEmail: wEmail, workerPassword: wPass, linkedUserId: null
        });
        saveJson(ORG_WORKERS_KEY, orgWorkersList);
      }
      renderWorkerRows(orgH);
    };
    $("workerListBox").appendChild(row);
  };

  $("submitOrgVerifyBtn").onclick = async () => {
    const u = window.CM.currentUser;
    if (!u) return;
    const proofFile = $("orgProofFile").files[0];
    const orgName = $("profName").value.trim();
    const h = cleanHandle($("profHandle").value);
    if (!orgName || !h) return toast("Enter organisation name and @handle.");
    if (!proofFile) return toast("Upload at least one proof document.");

    try {
      const path = `verifications/${u.id}/${Date.now()}-${proofFile.name}`;
      if (window.CM.supabase) {
        const { error } = await window.CM.supabase.storage.from(window.CM.PHOTO_BUCKET).upload(path, proofFile, { upsert: false });
        if (error) throw error;
        const { error: pErr } = await window.CM.supabase.from("profiles").upsert({
          user_id: u.id, email: u.email, display_name: orgName, handle: h,
          account_role: "organization", org_category: $("orgCategory").value,
          org_details: $("orgDetails").value.trim(), proof_doc_path: path, pending_review: true
        });
        if (pErr) throw pErr;
      }
      $("orgVerifyStatus").textContent = "Status: Submitted for manual review";
      toast("Verification request submitted.");
    } catch (err) { toast(err.message); }
  };

  $("verifyWorkerBtn").onclick = async () => {
    const u = window.CM.currentUser;
    if (!u) return;
    const fullSub = cleanHandle($("wkFullHandle").value);
    const wEmail = $("wkEmail").value.trim().toLowerCase();
    const wPass = $("wkPassword").value;
    if (!fullSub || !wEmail || !wPass) return toast("Enter sub-handle, email, and password.");

    if (window.CM.supabase) {
      const { data, error } = await window.CM.supabase.rpc("verify_and_link_worker", {
        p_full_sub_handle: fullSub, p_plain_password: wPass, p_entered_email: wEmail
      });
      if (error || !data?.verified) return toast(error?.message || data?.error || "Verification failed.");
      await hydrateProfileForm();
      toast(`Verified worker @${fullSub}`);
    }
  };

  $("profileForm").addEventListener("submit", async e => {
    e.preventDefault();
    const u = window.CM.currentUser;
    if (!u) return;
    const existing = window.CM.profilesMap[u.id] || {};
    const locked = existing.role === "worker" && existing.verified;
    const newHandle = locked ? existing.handle : cleanHandle($("profHandle").value);
    const newRole = locked ? "worker" : $("profRole").value;
    const newName = $("profName").value.trim();
    if (!newName || !newHandle) return toast("Name and @handle are required.");

    try {
      if (window.CM.supabase) {
        const { error } = await window.CM.supabase.from("profiles").upsert({
          user_id: u.id, email: u.email, display_name: newName, handle: newHandle,
          account_role: newRole,
          org_category: newRole === "organization" ? $("orgCategory").value : null,
          org_details: newRole === "organization" ? $("orgDetails").value.trim() : null,
          updated_at: new Date().toISOString()
        });
        if (error) return toast(error.code === "23505" ? "That @handle is already taken." : error.message);

        await Promise.all([
          window.CM.supabase.from("sites").update({ submitted_by_name: newName, submitted_by_handle: newHandle }).eq("submitted_by", u.id),
          window.CM.supabase.from("site_updates").update({ submitted_by_name: newName, submitted_by_handle: newHandle }).eq("submitted_by", u.id)
        ]);
        await window.CM.loadAllData();
      }
      window.CM.profilesMap[u.id] = { ...existing, displayName: newName, handle: newHandle, role: newRole };
      saveJson(PROFILES_KEY, window.CM.profilesMap);
      toast(`Saved @${newHandle} across devices.`);
    } catch (err) { toast(err.message || "Could not save profile."); }
  });
});
})();
