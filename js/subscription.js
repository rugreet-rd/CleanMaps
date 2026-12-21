(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, STATE, toast } = CM;

  // =========================================================================
  // PAYMENT_GATEWAY_HOOK: Replace these placeholder URLs / checkout triggers
  // with your live Razorpay Payment Links, Stripe Checkout, or backend order API.
  // Support plans ONLY grant the "Support Badge" (no special/extra features).
  // =========================================================================
  const SUPPORT_PLANS = {
    support_200: {
      id: "support_200",
      amount: 200,
      label: "Support Badge (₹200)",
      // paymentLink: "https://rzp.io/l/YOUR_200_LINK",
      paymentLink: ""
    },
    support_500: {
      id: "support_500",
      amount: 500,
      label: "Support Badge (₹500)",
      // paymentLink: "https://rzp.io/l/YOUR_500_LINK",
      paymentLink: ""
    },
    support_1000: {
      id: "support_1000",
      amount: 1000,
      label: "Support Badge (₹1000)",
      // paymentLink: "https://rzp.io/l/YOUR_1000_LINK",
      paymentLink: ""
    }
  };

  function syncSupportStatusUI() {
    const statusEl = $("subAccountStatus");
    if (!statusEl) return;

    if (!STATE.currentUser) {
      statusEl.textContent = "Support Badge status: Sign in under Profile to link your badge.";
      return;
    }

    const prof = STATE.profilesMap[STATE.currentUser.id] || {};
    const hasBadge = Boolean(prof.hasSupporterBadge || prof.hasPaidSubscription);
    statusEl.textContent = hasBadge
      ? "Support Badge status: Active (Maintenance supporter · No extra features)"
      : "Support Badge status: Not active (All app features remain free during trial)";
  }

  /**
   * PAYMENT_GATEWAY_HOOK:
   * 1. If using hosted payment links (e.g., Razorpay Payment Pages), redirect or
   *    open plan.paymentLink with ?client_reference_id=<userId> or prefill email.
   * 2. If using Razorpay/Stripe JS SDK, create an order on your backend/Edge
   *    Function first, open the modal, and let a verified webhook set
   *    `has_supporter_badge = true` in `public.profiles` (do NOT trust client-side
   *    success callbacks in production).
   */
  async function startSupportCheckout(plan) {
    if (!plan) return;

    if (STATE.supabaseClient && !STATE.currentUser) {
      CM.openSheet("profileSheet");
      toast("Sign in under Profile first so your Support Badge links to your account.");
      return;
    }

    if (plan.paymentLink) {
      const url = new URL(plan.paymentLink);
      if (STATE.currentUser?.id) {
        url.searchParams.set("client_reference_id", STATE.currentUser.id);
      }
      if (STATE.currentUser?.email) {
        url.searchParams.set("prefill_email", STATE.currentUser.email);
      }
      window.open(url.toString(), "_blank", "noopener,noreferrer");
      toast(`Opening ${plan.label} checkout…`);
      return;
    }

    // Local / pre-gateway fallback for testing before payment gateway keys are wired
    if (STATE.currentUser) {
      const prof = STATE.profilesMap[STATE.currentUser.id] || {};
      prof.hasSupporterBadge = true;
      STATE.profilesMap[STATE.currentUser.id] = prof;
      CM.saveJson?.(CM.CONFIG.PROFILES_KEY, STATE.profilesMap);
    }

    syncSupportStatusUI();
    if (typeof CM.prepareProfileSheet === "function" && STATE.currentUser) {
      await CM.prepareProfileSheet();
    }
    toast(`Payment gateway not connected yet. Add ${plan.id} link in js/subscription.js (Support Badge only).`);
  }

  document.querySelectorAll(".support-pay-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const planId = btn.dataset.planId;
      startSupportCheckout(SUPPORT_PLANS[planId]);
    });
  });

  document.querySelector('.nav-tab[data-open-sheet="subscriptionSheet"]')?.addEventListener("click", () => {
    syncSupportStatusUI();
  });

  CM.syncSupportStatusUI = syncSupportStatusUI;
  syncSupportStatusUI();
})();
