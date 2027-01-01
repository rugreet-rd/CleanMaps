(() => {
  "use strict";

  const CM = window.CleanMap;
  const { STATE, toast } = CM;

  async function callSwitchBackend(targetRole, targetOrgId = null) {
    if (!STATE.supabaseClient || !STATE.currentUser) {
      throw new Error("Sign in required to switch accounts.");
    }

    const { data: sessionData } = await STATE.supabaseClient.auth.getSession();
    const token = sessionData?.session?.access_token;
    if (!token) throw new Error("Session expired. Sign in again.");

    const res = await fetch("/api/account/switch", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`
      },
      body: JSON.stringify({ targetRole, targetOrgId })
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json.error || `HTTP ${res.status}: Switch denied.`);
    }
    return json;
  }

  CM.switchAccountContext = async function switchAccountContext(targetRole, targetOrgId = null) {
    try {
      const result = await callSwitchBackend(targetRole, targetOrgId);
      STATE.activeAccountRole = result.activeRole;
      STATE.activeOrgId = result.activeOrgId;

      if (typeof CM.loadSitesFromSupabase === "function") {
        await CM.loadSitesFromSupabase();
      }
      if (typeof CM.renderMapPins === "function") {
        CM.renderMapPins();
      }
      toast(`Switched to ${result.activeRole} view.`);
      return result;
    } catch (err) {
      toast(err.message || "Could not switch account.");
      return null;
    }
  };
})();
