/* CleanMap Standalone Social Impact Card Builder (Zero modifications to app.js) */
(() => {
  "use strict";

  const LOCAL_KEY = "cleanmap_v1_1_sites";
  const MAX_ROWS = 4;

  // 1. Inject self-contained styles for the floating button & card studio modal
  const style = document.createElement("style");
  style.textContent = `
    #cmCardLauncher {
      position: fixed; right: 18px; bottom: 18px; z-index: 1500;
      background: #16784b; color: #fff; border: 0; border-radius: 999px;
      padding: 12px 18px; font: 700 13px/1 system-ui, sans-serif;
      box-shadow: 0 8px 24px rgba(16, 93, 58, 0.35); cursor: pointer;
    }
    #cmCardLauncher:hover { background: #105d3a; }
    #cmCardStudio {
      width: min(760px, calc(100% - 24px)); border: 0; border-radius: 14px;
      padding: 22px; box-shadow: 0 20px 60px rgba(0,0,0,0.28);
    }
    #cmCardStudio::backdrop { background: rgba(16, 32, 23, 0.65); }
    .cm-studio-grid { display: grid; grid-template-columns: 1.1fr 0.9fr; gap: 18px; margin-top: 12px; }
    .cm-row-list { max-height: 360px; overflow-y: auto; border: 1px solid #e2e9e4; border-radius: 10px; }
    .cm-row-item {
      display: flex; align-items: center; gap: 10px; padding: 9px 10px;
      border-bottom: 1px solid #eef3ef; font-size: 12px;
    }
    .cm-row-item:last-child { border-bottom: 0; }
    .cm-row-thumb { width: 48px; height: 38px; object-fit: cover; border-radius: 6px; flex-shrink: 0; }
    .cm-preview-box {
      background: #f6f8f6; border: 1px solid #e2e9e4; border-radius: 10px;
      padding: 12px; text-align: center;
    }
    .cm-preview-box canvas {
      width: 100%; max-width: 300px; border-radius: 8px;
      box-shadow: 0 4px 16px rgba(0,0,0,0.12);
    }
    .cm-studio-controls { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
    .cm-studio-controls select, .cm-studio-controls input {
      border: 1px solid #d8e1db; border-radius: 7px; padding: 7px 10px; font-size: 12px;
    }
    @media (max-width: 720px) { .cm-studio-grid { grid-template-columns: 1fr; } }
  `;
  document.head.appendChild(style);

  // 2. Inject launcher button & dialog markup
  const launcher = document.createElement("button");
  launcher.id = "cmCardLauncher";
  launcher.type = "button";
  launcher.textContent = "🪪 Impact Card Studio";
  document.body.appendChild(launcher);

  const dialog = document.createElement("dialog");
  dialog.id = "cmCardStudio";
  dialog.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center">
      <div>
        <span style="font-size:11px;font-weight:800;color:#16784b;letter-spacing:1px">PROOF-OF-WORK EXPORT</span>
        <h2 style="margin:2px 0 0;font-size:20px">Social Media Impact Card</h2>
      </div>
      <button type="button" id="cmCloseStudio" style="border:0;background:none;font-size:24px;cursor:pointer;color:#68756e">×</button>
    </div>
    <p id="cmStudioSub" style="font-size:13px;color:#68756e;margin:6px 0 12px">
      Select up to <b>4 rows</b> from your contributions to generate a shareable card.
    </p>
    <div class="cm-studio-controls">
      <input type="text" id="cmOrgTitleInput" placeholder="Header / @handle (e.g. @arakuyouth)" maxlength="40">
      <select id="cmCardFormat">
        <option value="square">Square Post (1080 × 1080)</option>
        <option value="story">Vertical Story (1080 × 1920)</option>
      </select>
      <button type="button" id="cmRenderCardBtn" class="btn primary">Generate Card</button>
    </div>
    <div class="cm-studio-grid">
      <div class="cm-row-list" id="cmStudioRows"></div>
      <div class="cm-preview-box">
        <canvas id="cmImpactCanvas" width="1080" height="1080"></canvas>
        <div style="display:flex;gap:8px;justify-content:center;margin-top:10px;flex-wrap:wrap">
          <a id="cmDownloadPng" class="btn primary" download="cleanmap-impact-card.png">Download PNG</a>
          <button type="button" id="cmShareNative" class="btn outline">Share</button>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(dialog);

  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));

  let availableRows = [];
  let standaloneSupabase = null;

  function getClient() {
    if (standaloneSupabase) return standaloneSupabase;
    const cfg = window.CLEANMAP_SUPABASE || {};
    if (cfg.url && cfg.anonKey && window.supabase) {
      standaloneSupabase = window.supabase.createClient(cfg.url, cfg.anonKey);
    }
    return standaloneSupabase;
  }

  // 3. Fetch logged-in user's contributions from Supabase (with local fallback)
  async function loadUserContributions() {
    const sb = getClient();
    const rows = [];
    let currentUser = null;

    if (sb) {
      const { data } = await sb.auth.getUser();
      currentUser = data?.user || null;
    }

    if (sb && currentUser) {
      const defaultLabel = currentUser.user_metadata?.full_name || currentUser.email?.split("@")[0] || "CleanMap Contributor";
      if (!$("cmOrgTitleInput").value) $("cmOrgTitleInput").value = defaultLabel;

      const [{ data: mySites }, { data: myUpdates }] = await Promise.all([
        sb.from("sites").select("*").eq("submitted_by", currentUser.id).order("created_at", { ascending: false }),
        sb.from("site_updates").select("*, sites(name, lat, lng)").eq("submitted_by", currentUser.id).order("created_at", { ascending: false })
      ]);

      (mySites || []).forEach(s => {
        rows.push({
          title: s.name,
          stage: "New Pin Reported",
          coords: `${Number(s.lat).toFixed(5)}, ${Number(s.lng).toFixed(5)}`,
          photo: s.initial_photo_path || "",
          date: new Date(s.created_at).toLocaleDateString(),
          pinUrl: `${location.origin}${location.pathname}?pin=${encodeURIComponent(s.id)}`
        });
      });

      (myUpdates || []).forEach(u => {
        rows.push({
          title: u.sites?.name || "Site Update",
          stage: u.condition === "cleaned" ? "Cleaned ✓" : "Status Update",
          coords: u.sites ? `${Number(u.sites.lat).toFixed(5)}, ${Number(u.sites.lng).toFixed(5)}` : "",
          photo: u.photo_path || "",
          date: new Date(u.created_at).toLocaleDateString(),
          pinUrl: `${location.origin}${location.pathname}?pin=${encodeURIComponent(u.site_id)}`
        });
      });
    } else {
      // Fallback to localStorage demo records if not signed in
      let localSites = [];
      try { localSites = JSON.parse(localStorage.getItem(LOCAL_KEY) || "[]"); } catch (e) {}
      localSites.forEach(s => {
        rows.push({
          title: s.name,
          stage: s.status === "cleaned" ? "Cleaned ✓" : "Reported Pin",
          coords: `${Number(s.lat).toFixed(5)}, ${Number(s.lng).toFixed(5)}`,
          photo: s.photo || "",
          date: s.created || "",
          pinUrl: `${location.origin}${location.pathname}`
        });
      });
    }

    availableRows = rows;
    renderRowPicker();
  }

  function renderRowPicker() {
    const box = $("cmStudioRows");
    if (!availableRows.length) {
      box.innerHTML = `<p style="padding:16px;font-size:13px;color:#68756e">No contributions found yet. Sign in and add a pin or photo update first.</p>`;
      return;
    }
    box.innerHTML = availableRows.map((r, i) => `
      <label class="cm-row-item">
        <input type="checkbox" class="cm-pick-row" data-idx="${i}" ${i < 3 ? "checked" : ""}>
        ${r.photo ? `<img class="cm-row-thumb" src="${esc(r.photo)}" alt="">` : ""}
        <div style="min-width:0;flex:1">
          <div style="font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(r.title)}</div>
          <div style="color:#68756e">${esc(r.stage)} · ${esc(r.date)}</div>
        </div>
      </label>
    `).join("");

    box.querySelectorAll(".cm-pick-row").forEach(cb => {
      cb.addEventListener("change", () => {
        if (box.querySelectorAll(".cm-pick-row:checked").length > MAX_ROWS) {
          cb.checked = false;
          alert(`Select at most ${MAX_ROWS} rows so the card stays sharp and readable.`);
        } else {
          drawImpactCard();
        }
      });
    });

    drawImpactCard();
  }

  // 4. High-resolution Canvas Card Renderer
  async function drawImpactCard() {
    const isStory = $("cmCardFormat").value === "story";
    const canvas = $("cmImpactCanvas");
    canvas.width = 1080;
    canvas.height = isStory ? 1920 : 1080;
    const ctx = canvas.getContext("2d");

    const checkedIdxs = Array.from(document.querySelectorAll(".cm-pick-row:checked")).map(el => Number(el.dataset.idx));
    const picked = checkedIdxs.map(i => availableRows[i]).filter(Boolean);

    // Background
    ctx.fillStyle = "#f4faf6";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Top Brand Header
    const headerH = isStory ? 240 : 165;
    ctx.fillStyle = "#16784b";
    ctx.fillRect(0, 0, canvas.width, headerH);

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 46px system-ui, -apple-system, sans-serif";
    ctx.fillText("CleanMap · Proof of Work", 52, isStory ? 105 : 74);

    const orgLabel = $("cmOrgTitleInput").value.trim() || "Community Environmental Action";
    ctx.fillStyle = "#d5f2e3";
    ctx.font = "600 26px system-ui, -apple-system, sans-serif";
    ctx.fillText(orgLabel, 52, isStory ? 158 : 120);

    // Render up to 4 proof rows
    const startY = headerH + 36;
    const rowH = isStory ? 350 : 192;
    const gap = isStory ? 28 : 18;

    for (let i = 0; i < picked.length; i++) {
      const item = picked[i];
      const y = startY + i * (rowH + gap);

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(48, y, canvas.width - 96, rowH);
      ctx.strokeStyle = "#cfe3d7";
      ctx.lineWidth = 2;
      ctx.strokeRect(48, y, canvas.width - 96, rowH);

      const imgW = isStory ? 290 : 210;
      const imgH = rowH - 32;
      if (item.photo) {
        try {
          const img = await new Promise((res, rej) => {
            const im = new Image();
            im.crossOrigin = "anonymous";
            im.onload = () => res(im);
            im.onerror = rej;
            im.src = item.photo;
          });
          ctx.drawImage(img, 64, y + 16, imgW, imgH);
        } catch (e) {}
      }

      const textX = 64 + imgW + 26;
      ctx.fillStyle = "#18251f";
      ctx.font = `bold ${isStory ? 32 : 26}px system-ui, sans-serif`;
      ctx.fillText(item.title.slice(0, 32), textX, y + (isStory ? 68 : 52));

      ctx.fillStyle = item.stage.includes("Cleaned") ? "#16784b" : "#b83b34";
      ctx.font = `bold ${isStory ? 24 : 20}px system-ui, sans-serif`;
      ctx.fillText(`${item.stage}  ·  ${item.date}`, textX, y + (isStory ? 118 : 90));

      ctx.fillStyle = "#53645a";
      ctx.font = `${isStory ? 22 : 18}px system-ui, sans-serif`;
      ctx.fillText(`GPS: ${item.coords}`, textX, y + (isStory ? 166 : 126));
      ctx.fillText("Verify live pin: cleanmaps.rugreet.in", textX, y + (isStory ? 210 : 158));
    }

    // Footer Strip
    ctx.fillStyle = "#105d3a";
    ctx.fillRect(0, canvas.height - 64, canvas.width, 64);
    ctx.fillStyle = "#ffffff";
    ctx.font = "600 20px system-ui, sans-serif";
    ctx.fillText("Clean Streets. Clean Feed.  |  cleanmaps.rugreet.in", 52, canvas.height - 25);

    $("cmDownloadPng").href = canvas.toDataURL("image/png");
  }

  launcher.onclick = async () => {
    dialog.showModal();
    await loadUserContributions();
  };
  $("cmCloseStudio").onclick = () => dialog.close();
  $("cmRenderCardBtn").onclick = drawImpactCard;
  $("cmCardFormat").onchange = drawImpactCard;
  $("cmOrgTitleInput").oninput = drawImpactCard;

  $("cmShareNative").onclick = async () => {
    const canvas = $("cmImpactCanvas");
    canvas.toBlob(async blob => {
      if (!blob) return;
      const file = new File([blob], "cleanmap-impact-card.png", { type: "image/png" });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: "CleanMap Proof of Work",
          text: "Verified street cleanup record on CleanMap (cleanmaps.rugreet.in)",
          files: [file]
        });
      } else {
        $("cmDownloadPng").click();
      }
    }, "image/png");
  };
})();
