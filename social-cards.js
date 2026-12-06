/* CleanMap Standalone Social Impact Card Builder with Per-Row Pin QR Codes */
(() => {
  "use strict";

  const LOCAL_KEY = "cleanmap_v1_1_sites";
  const MAX_ROWS = 4;
  const QR_LIB_URL = "https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js";

  // 1. Ensure lightweight QR generator library is available
  function ensureQrLib() {
    if (window.qrcode) return Promise.resolve(window.qrcode);
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[src="${QR_LIB_URL}"]`);
      if (existing) {
        existing.addEventListener("load", () => resolve(window.qrcode));
        return;
      }
      const s = document.createElement("script");
      s.src = QR_LIB_URL;
      s.onload = () => resolve(window.qrcode);
      s.onerror = () => reject(new Error("QR library failed to load"));
      document.head.appendChild(s);
    });
  }

  // Draw crisp vector-style QR code directly onto the canvas (no CORS issues)
  function drawQrOnCanvas(ctx, url, x, y, size) {
    if (!window.qrcode) return;
    try {
      const qr = window.qrcode(0, "M");
      qr.addData(url);
      qr.make();
      const count = qr.getModuleCount();
      const pad = 6;
      const cell = (size - pad * 2) / count;

      // White quiet-zone background for reliable camera scanning
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(x, y, size, size);
      ctx.strokeStyle = "#d8e1db";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x, y, size, size);

      ctx.fillStyle = "#18251f";
      for (let r = 0; r < count; r++) {
        for (let c = 0; c < count; c++) {
          if (qr.isDark(r, c)) {
            ctx.fillRect(
              Math.round(x + pad + c * cell),
              Math.round(y + pad + r * cell),
              Math.ceil(cell),
              Math.ceil(cell)
            );
          }
        }
      }
    } catch (e) {
      console.warn("QR render skipped:", e);
    }
  }

  // 2. Inject self-contained styles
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
      width: min(780px, calc(100% - 24px)); border: 0; border-radius: 14px;
      padding: 22px; box-shadow: 0 20px 60px rgba(0,0,0,0.28);
    }
    #cmCardStudio::backdrop { background: rgba(16, 32, 23, 0.65); }
    .cm-studio-grid { display: grid; grid-template-columns: 1.05fr 0.95fr; gap: 18px; margin-top: 12px; }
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
      width: 100%; max-width: 320px; border-radius: 8px;
      box-shadow: 0 4px 16px rgba(0,0,0,0.12);
    }
    .cm-studio-controls { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
    .cm-studio-controls select, .cm-studio-controls input {
      border: 1px solid #d8e1db; border-radius: 7px; padding: 7px 10px; font-size: 12px;
    }
    @media (max-width: 720px) { .cm-studio-grid { grid-template-columns: 1fr; } }
  `;
  document.head.appendChild(style);

  // 3. Inject launcher button & studio modal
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
    <p style="font-size:13px;color:#68756e;margin:6px 0 12px">
      Select up to <b>4 rows</b>. Each row automatically includes a scannable QR code linking straight to that pin on CleanMap.
    </p>
    <div class="cm-studio-controls">
      <input type="text" id="cmOrgTitleInput" placeholder="Header / @handle (e.g. @arakuyouth)" maxlength="40">
      <select id="cmCardFormat">
        <option value="square">Square Post (1080 × 1080)</option>
        <option value="story">Vertical Story (1080 × 1920)</option>
      </select>
      <button type="button" id="cmRenderCardBtn" class="btn primary">Refresh Card</button>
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

  function buildPinUrl(pinId) {
    return `${location.origin}${location.pathname}?pin=${encodeURIComponent(pinId)}`;
  }

  // 4. Load user contributions from Supabase (or localStorage fallback)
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
          pinUrl: buildPinUrl(s.id)
        });
      });

      (myUpdates || []).forEach(u => {
        rows.push({
          title: u.sites?.name || "Site Update",
          stage: u.condition === "cleaned" ? "Cleaned ✓" : "Status Update",
          coords: u.sites ? `${Number(u.sites.lat).toFixed(5)}, ${Number(u.sites.lng).toFixed(5)}` : "",
          photo: u.photo_path || "",
          date: new Date(u.created_at).toLocaleDateString(),
          pinUrl: buildPinUrl(u.site_id)
        });
      });
    } else {
      let localSites = [];
      try { localSites = JSON.parse(localStorage.getItem(LOCAL_KEY) || "[]"); } catch (e) {}
      localSites.forEach(s => {
        rows.push({
          title: s.name,
          stage: s.status === "cleaned" ? "Cleaned ✓" : "Reported Pin",
          coords: `${Number(s.lat).toFixed(5)}, ${Number(s.lng).toFixed(5)}`,
          photo: s.photo || "",
          date: s.created || "",
          pinUrl: buildPinUrl(s.id)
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
          alert(`Select at most ${MAX_ROWS} rows so QR codes and photos stay large enough to scan.`);
        } else {
          drawImpactCard();
        }
      });
    });

    drawImpactCard();
  }

  // 5. Render Canvas Card with Row Photo (Left), Details (Center), and QR Code (Right)
  async function drawImpactCard() {
    await ensureQrLib().catch(() => {});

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

    // Top Brand Header + Scan Instruction Banner
    const headerH = isStory ? 260 : 182;
    ctx.fillStyle = "#16784b";
    ctx.fillRect(0, 0, canvas.width, headerH);

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 44px system-ui, -apple-system, sans-serif";
    ctx.fillText("CleanMap · Proof of Work", 48, isStory ? 96 : 66);

    const orgLabel = $("cmOrgTitleInput").value.trim() || "Community Environmental Action";
    ctx.fillStyle = "#d5f2e3";
    ctx.font = "600 24px system-ui, -apple-system, sans-serif";
    ctx.fillText(orgLabel, 48, isStory ? 144 : 106);

    // Clear instruction explaining how to open the non-clickable social image links
    ctx.fillStyle = "#105d3a";
    ctx.fillRect(0, headerH - 46, canvas.width, 46);
    ctx.fillStyle = "#ffffff";
    ctx.font = "600 19px system-ui, -apple-system, sans-serif";
    ctx.fillText("📷 Scan any QR code on the right to view the live pin & photos on CleanMaps", 48, headerH - 16);

    // Rows
    const startY = headerH + 26;
    const rowH = isStory ? 345 : 186;
    const gap = isStory ? 26 : 16;

    for (let i = 0; i < picked.length; i++) {
      const item = picked[i];
      const y = startY + i * (rowH + gap);

      // Row Card Container
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(44, y, canvas.width - 88, rowH);
      ctx.strokeStyle = "#cfe3d7";
      ctx.lineWidth = 2;
      ctx.strokeRect(44, y, canvas.width - 88, rowH);

      // Left: Site Photo Thumbnail
      const imgW = isStory ? 260 : 186;
      const imgH = rowH - 28;
      if (item.photo) {
        try {
          const img = await new Promise((res, rej) => {
            const im = new Image();
            im.crossOrigin = "anonymous";
            im.onload = () => res(im);
            im.onerror = rej;
            im.src = item.photo;
          });
          ctx.drawImage(img, 58, y + 14, imgW, imgH);
        } catch (e) {}
      }

      // Right: Scannable QR Code + "Scan to view" caption
      const qrSize = isStory ? 185 : 126;
      const qrX = canvas.width - 44 - qrSize - 18;
      const qrY = y + (isStory ? 54 : 14);
      drawQrOnCanvas(ctx, item.pinUrl, qrX, qrY, qrSize);

      ctx.fillStyle = "#105d3a";
      ctx.font = `bold ${isStory ? 17 : 13}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.fillText("Scan to view", qrX + qrSize / 2, qrY + qrSize + (isStory ? 24 : 18));
      ctx.textAlign = "left";

      // Center: Location Name, Status, Coordinates
      const textX = 58 + imgW + 22;
      const maxTextWidth = qrX - textX - 16;
      const titleText = item.title.length > 26 ? item.title.slice(0, 25) + "…" : item.title;

      ctx.fillStyle = "#18251f";
      ctx.font = `bold ${isStory ? 30 : 24}px system-ui, sans-serif`;
      ctx.fillText(titleText, textX, y + (isStory ? 68 : 48), maxTextWidth);

      ctx.fillStyle = item.stage.includes("Cleaned") ? "#16784b" : "#b83b34";
      ctx.font = `bold ${isStory ? 23 : 19}px system-ui, sans-serif`;
      ctx.fillText(`${item.stage} · ${item.date}`, textX, y + (isStory ? 116 : 84), maxTextWidth);

      ctx.fillStyle = "#53645a";
      ctx.font = `${isStory ? 21 : 17}px system-ui, sans-serif`;
      ctx.fillText(`GPS: ${item.coords}`, textX, y + (isStory ? 162 : 118), maxTextWidth);

      ctx.fillStyle = "#68756e";
      ctx.font = `${isStory ? 18 : 15}px system-ui, sans-serif`;
      ctx.fillText("Verified record on cleanmaps.rugreet.in", textX, y + (isStory ? 204 : 150), maxTextWidth);
    }

    // Bottom Footer Strip
    ctx.fillStyle = "#105d3a";
    ctx.fillRect(0, canvas.height - 60, canvas.width, 60);
    ctx.fillStyle = "#ffffff";
    ctx.font = "600 19px system-ui, sans-serif";
    ctx.fillText("Clean Streets. Clean Feed.  |  Scan QR codes to verify on cleanmaps.rugreet.in", 48, canvas.height - 23);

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
          text: "Scan the QR codes on the card to view verified cleanup pins on CleanMaps (cleanmaps.rugreet.in)",
          files: [file]
        });
      } else {
        $("cmDownloadPng").click();
      }
    }, "image/png");
  };
})();
