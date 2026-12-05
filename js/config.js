async function applyAuth(session) {
  CM.currentUser = session?.user || null;
  const btn = $("loginBtn");
  const contribLink = $("navContributions");
  if (CM.currentUser) {
    if (btn) {
      btn.textContent = "Sign out";
      btn.title = `Signed in as ${CM.currentUser.email || "user"}`;
    }
    if (contribLink) contribLink.classList.remove("hidden");
  } else {
    if (btn) {
      btn.textContent = "Sign in with Google";
      btn.title = "Sign in with Google";
    }
    if (contribLink) contribLink.classList.add("hidden");
  }
  CM.emit("auth:changed", CM.currentUser);
}

function bindLoginButton() {
  const loginBtn = $("loginBtn");
  if (!loginBtn || loginBtn.dataset.bound === "1") return;
  loginBtn.dataset.bound = "1";
  loginBtn.onclick = async () => {
    if (!CM.supabase) { $("loginDialog")?.showModal(); return; }
    if (CM.currentUser) {
      const { error } = await CM.supabase.auth.signOut();
      if (error) toast(error.message);
      else { await applyAuth(null); toast("Signed out."); }
      return;
    }
    const { error } = await CM.supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: location.origin + location.pathname }
    });
    if (error) toast(error.message);
  };
}

// Initialize Supabase immediately (before DOMContentLoaded) so subpages get the session right away
const cfg = window.CLEANMAP_SUPABASE || {};
if (cfg.url && cfg.anonKey && window.supabase) {
  CM.supabase = window.supabase.createClient(cfg.url, cfg.anonKey, {
    auth: {
      storage: window.localStorage,
      storageKey: "cleanmap-sb-auth",
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true
    }
  });

  // Restore existing session first
  CM.supabase.auth.getSession().then(({ data }) => {
    applyAuth(data?.session || null);
  });

  // Only clear UI on explicit SIGNED_OUT; ignore transient null sessions during tab-focus token checks
  CM.supabase.auth.onAuthStateChange((event, session) => {
    if (event === "SIGNED_OUT") {
      applyAuth(null);
    } else if (session?.user) {
      // Avoid redundant re-renders if the same user is already active
      const prevId = CM.currentUser?.id;
      applyAuth(session);
      if (prevId !== session.user.id && location.hash.includes("access_token")) {
        history.replaceState(null, "", location.pathname + location.search);
      }
    }
  });
}

document.addEventListener("DOMContentLoaded", () => {
  if ($("year")) $("year").textContent = new Date().getFullYear();
  document.querySelectorAll("[data-close]").forEach(b => {
    b.onclick = () => $(b.dataset.close)?.close();
  });
  bindLoginButton();
  // Re-sync header button if session already resolved before DOMContentLoaded
  if (CM.currentUser) {
    const btn = $("loginBtn");
    const contribLink = $("navContributions");
    if (btn) btn.textContent = "Sign out";
    if (contribLink) contribLink.classList.remove("hidden");
  }
});

window.CM = CM;
