(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, STATE, toast } = CM;

  async function callSubApi(path, payload) {
    const { data } = await STATE.supabaseClient.auth.getSession();
    const token = data?.session?.access_token;
    if (!token) {
      CM.openSheet("profileSheet");
      throw new Error("Sign in under Your Profile first.");
    }

    const res = await fetch(`/api/subscription/${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify(payload)
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || "Subscription request failed.");
    return json;
  }

  function refreshSupporterStatus() {
    const el = $("subAccountStatus");
    if (!el || !STATE.currentUser) return;
    const prof = STATE.profilesMap?.[STATE.currentUser.id];
    const active = Boolean(prof?.hasSupporterBadge || prof?.has_supporter_badge);
    el.textContent = active
      ? "Support Badge status: Active ✓"
      : "Support Badge status: Not active";
  }

  document.querySelectorAll(".support-pay-btn").forEach(btn => {
    btn.addEventListener("click", async () => {
      const planId = btn.dataset.planId;
      btn.disabled = true;
      const originalText = btn.textContent;
      btn.textContent = "Starting…";

      try {
        const order = await callSubApi("create-order", { planId });
        toast(`Order ready: ${order.label} (${order.orderId}). Connect gateway checkout to complete.`);
        // Once Razorpay/Cashfree is live, open checkout modal with `order`
        // and on success POST { orderId, paymentId, signature, planId } to verify.
      } catch (err) {
        toast(err.message || "Could not start support plan.");
      } finally {
        btn.disabled = false;
        btn.textContent = originalText;
      }
    });
  });

  CM.refreshSupporterStatus = refreshSupporterStatus;
})();
