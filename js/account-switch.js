(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, STATE, toast } = CM;

  const NOTICE_ID = "accountSwitchNotice";

  function normalizeRole(role) {
    if (!role || role === "citizen") return "individual";
    return role;
  }

  function getCurrentProfile() {
    if (!STATE.currentUser) return null;
    return STATE.profilesMap[STATE.currentUser.id] || null;
  }

  function getSelectedCategory(role) {
    if (role === "government") return $("govCategory")?.value || "";
    if (role === "organization") return $("orgCategory")?.value || "";
    if (role === "individual") return "Individual";
    return "";
  }

  function ensureNoticeEl() {
    let el = $(NOTICE_ID);
    if (el) return el;
    const anchor = $("profRole")?.closest("label") || $("profRole") || $("profileForm");
    if (!anchor || !anchor.parentNode) return null;
    el = document.createElement("div");
    el.id = NOTICE_ID;
    el.className = "sheet-hint hidden";
    el.style.marginTop = "6px";
    el.style.padding = "8px 10px";
    el.style.borderRadius = "8px";
    el.style.background = "#fff7ed";
    el.style.border = "1px solid #fed7aa";
    el.style.color = "#9a3412";
    el.style.fontSize = "12px";
    anchor.insertAdjacentElement("afterend", el);
    return el;
  }

  function showNotice(msg, tone = "warn") {
    const el = ensureNoticeEl();
    if (!el) return;
    if (!msg) {
      el.classList.add("hidden");
      el.textContent = "";
      return;
    }
    el.textContent = msg;
    if (tone === "lock") {
      el.style.background = "#fef2f2";
      el.style.borderColor = "#fecaca";
      el.style.color = "#991b1b";
    } else {
      el.style.background = "#fff7ed";
      el.style.borderColor = "#fed7aa";
      el.style.color = "#9a3412";
    }
    el.classList.remove("hidden");
  }

  /**
   * Evaluates whether switching from `existing` profile to `(targetRole, targetCategory)` is allowed.
   * Returns: { allowed: boolean, requiresReverify: boolean, reason: string }
   */
  CM.evaluateAccountSwitch = function evaluateAccountSwitch(existing, targetRole, targetCategory) {
    if (!existing) {
      return { allowed: true, requiresReverify: targetRole !== "individual", reason: "" };
    }

    const fromRole = normalizeRole(existing.role);
    const toRole = normalizeRole(targetRole);
    const fromCat = String(existing.orgCategory || "").trim();
    const toCat = String(targetCategory || "").trim();
    const isVerified = Boolean(existing.verified);

    // Workers remain governed exclusively by profile-orgs.js
    if (fromRole === "worker") {
      return { allowed: true, requiresReverify: false, reason: "" };
    }

    // Before verification: allow free edits so users can fix mis-selected roles/categories
    if (!isVerified && fromRole !== "individual") {
      return { allowed: true, requiresReverify: toRole !== "individual", reason: "" };
    }

    // Verified Government Body: permanently locked (role AND category)
    if (fromRole === "government" && isVerified) {
      const roleChanged = toRole !== "government";
      const catChanged = toCat !== fromCat;
      if (roleChanged || catChanged) {
        return {
          allowed: false,
          requiresReverify: false,
          reason:
            "Verified Government Body accounts are permanently locked. You cannot switch account role or government category."
        };
      }
      return { allowed: true, requiresReverify: false, reason: "" };
    }

    // Verified Organisation (Youth Group / Organisation / NGO)
    if (fromRole === "organization" && isVerified) {
      if (toRole === "government") {
        return {
          allowed: false,
          requiresReverify: false,
          reason:
            "Organisation accounts cannot be upgraded to Government Body. Create a new dedicated government account instead."
        };
      }
      if (toRole === "organization" && fromCat !== toCat) {
        return {
          allowed: true,
          requiresReverify: true,
          reason:
            `Switching from ${fromCat || "Organisation"} to ${toCat} keeps your past data, but requires fresh verification.`
        };
      }
      if (toRole === "individual") {
        return {
          allowed: true,
          requiresReverify: false,
          reason:
            "Switching to Individual preserves past pins. Starting a new organisation or youth group requires a separate email."
        };
      }
      return { allowed: true, requiresReverify: false, reason: "" };
    }

    // Individual -> Organisation or Government Body
    if (fromRole === "individual" && toRole !== "individual") {
      return {
        allowed: true,
        requiresReverify: true,
        reason:
          "Upgrading from Individual requires verification before you can publish pins or updates."
      };
    }

    return { allowed: true, requiresReverify: false, reason: "" };
  };

  function applyFieldLocks() {
    const prof = getCurrentProfile();
    const roleSel = $("profRole");
    const govCatSel = $("govCategory");
    if (!prof || !roleSel) {
      showNotice("");
      return;
    }

    const fromRole = normalizeRole(prof.role);
    const isVerified = Boolean(prof.verified);

    // Verified Government Body: disable role & govCategory selects in UI
    if (fromRole === "government" && isVerified) {
      roleSel.disabled = true;
      if (govCatSel) govCatSel.disabled = true;
      showNotice(
        "Verified Government Body account: role and category are permanently locked.",
        "lock"
      );
      return;
    }

    // For verified Organisation: hide/disable "government" option in #profRole
    const govOpt = roleSel.querySelector('option[value="government"]');
    if (govOpt) {
      const blockGov = fromRole === "organization" && isVerified;
      govOpt.disabled = blockGov;
      govOpt.hidden = blockGov;
    }

    // Only unlock govCategory if user is NOT a verified government body
    if (govCatSel && !(fromRole === "government" && isVerified)) {
      govCatSel.disabled = false;
    }

    // Update live notice based on current selection
    const targetRole = normalizeRole(roleSel.value);
    const targetCat = getSelectedCategory(targetRole);
    const check = CM.evaluateAccountSwitch(prof, targetRole, targetCat);
    showNotice(check.reason, check.allowed ? "warn" : "lock");
  }

  function handleLiveChange() {
    const prof = getCurrentProfile();
    const roleSel = $("profRole");
    if (!prof || !roleSel) return;

    const targetRole = normalizeRole(roleSel.value);
    const targetCat = getSelectedCategory(targetRole);
    const check = CM.evaluateAccountSwitch(prof, targetRole, targetCat);

    if (!check.allowed) {
      // Revert invalid selection immediately
      roleSel.value = normalizeRole(prof.role);
      if (normalizeRole(prof.role) === "government" && $("govCategory") && prof.orgCategory) {
        $("govCategory").value = prof.orgCategory;
      }
      roleSel.dispatchEvent(new Event("change", { bubbles: false }));
      showNotice(check.reason, "lock");
      toast(check.reason);
      return;
    }

    showNotice(check.reason, "warn");
  }

  // Capture-phase submit guard: blocks disallowed switches & resets verified state on re-verify
  document.addEventListener(
    "submit",
    async e => {
      if (e.target?.id !== "profileForm") return;
      const prof = getCurrentProfile();
      if (!prof) return;

      const targetRole = normalizeRole($("profRole")?.value || prof.role);
      const targetCat = getSelectedCategory(targetRole);
      const check = CM.evaluateAccountSwitch(prof, targetRole, targetCat);

      if (!check.allowed) {
        e.preventDefault();
        e.stopImmediatePropagation();
        toast(check.reason);
        showNotice(check.reason, "lock");
        applyFieldLocks();
        return;
      }

      if (check.requiresReverify) {
        // Ensure profile-orgs.js sees verified=false and pendingReview=true when building its upsert payload
        prof.verified = false;
        prof.pendingReview = true;
        STATE.profilesMap[STATE.currentUser.id] = prof;
      }
    },
    true
  );

  // Live selection guards
  document.addEventListener("change", e => {
    const id = e.target?.id;
    if (id === "profRole" || id === "orgCategory" || id === "govCategory") {
      handleLiveChange();
    }
  });

  // Wrap CM.prepareProfileSheet so locks apply every time the sheet opens
  if (typeof CM.prepareProfileSheet === "function") {
    const origPrepare = CM.prepareProfileSheet;
    CM.prepareProfileSheet = async function (...args) {
      const result = await origPrepare.apply(this, args);
      applyFieldLocks();
      return result;
    };
  }
})();
