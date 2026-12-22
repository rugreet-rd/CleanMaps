(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, CONFIG, STATE, cleanHandle, toast } = CM;

  const CLEANMAPS_URL = "https://cleanmaps.rugreet.in";
  const TAGLINE = "See your nearby illegal dumping sites, dustbins cleaned or not.";
  const SUBTITLE = "A free public plastic and sanitation reporting platform.";

  function drawQrOnCanvas(ctx, url, x, y, size) {
    if (!window.qrcode || !url) return;
    try {
      const qr = window.qrcode(0, "M");
      qr.addData(url);
      qr.make();
      const count = qr.getModuleCount();
      const pad = 6;
      const cell = (size - pad * 2) / count;

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(x, y, size, size);
      ctx.strokeStyle = "#d0e5d7";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x, y, size, size);

      ctx.fillStyle = "#111827";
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
    } catch (_) {}
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(x, y, w, h, r);
    } else {
      ctx.rect(x, y, w, h);
    }
  }

  CM.drawImpactCard = async function drawImpactCard() {
    if (!STATE.currentUser) return;
    const picked = (CM.getSelectedContributionRows?.() || []).slice(0, CONFIG.MAX_CARD_ROWS || 4);
    if (!picked.length) return;

    const canvas = $("shareCardCanvas");
    if (!canvas) return;

    const isStory = $("cmCardFormat")?.value === "story";
    canvas.width = 1080;
    canvas.height = isStory ? 1920 : 1080;
    const ctx = canvas.getContext("2d");

    // Modern gradient background
    const bg = ctx.createLinearGradient(0, 0, 0, canvas.height);
    bg.addColorStop(0, "#eef7f1");
    bg.addColorStop(1, "#ffffff");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Header banner
    const headerH = isStory ? 280 : 206;
    const grad = ctx.createLinearGradient(0, 0, canvas.width, headerH);
    grad.addColorStop(0, "#0f5132");
    grad.addColorStop(1, "#188038");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, headerH);

    const prof = STATE.profilesMap[STATE.currentUser.id] || {};
    const defaultHeader = prof.handle ? `@${cleanHandle(prof.handle)}` : (prof.displayName || "CleanMaps Contributor");
    const orgLabel = $("cmOrgTitleInput")?.value.trim() || defaultHeader;

    ctx.fillStyle = "#ffffff";
    ctx.font = "800 44px system-ui, -apple-system, sans-serif";
    ctx.fillText("CleanMaps · Proof of Work", 48, isStory ? 84 : 62);

    ctx.fillStyle = "#d1fae5";
    ctx.font = "600 24px system-ui, -apple-system, sans-serif";
    ctx.fillText(`${orgLabel} · cleanmaps.rugreet.in`, 48, isStory ? 126 : 98);

    ctx.fillStyle = "#ffffff";
    ctx.font = "600 21px system-ui, -apple-system, sans-serif";
    ctx.fillText(TAGLINE, 48, isStory ? 172 : 136);

    ctx.fillStyle = "#bbf7d0";
    ctx.font = "500 18px system-ui, -apple-system, sans-serif";
    ctx.fillText(SUBTITLE, 48, isStory ? 206 : 165);

    // Website QR in header right
    const siteQrSize = isStory ? 132 : 114;
    drawQrOnCanvas(ctx, CLEANMAPS_URL, canvas.width - 48 - siteQrSize, isStory ? 66 : 44, siteQrSize);
    ctx.fillStyle = "#ffffff";
    ctx.font = "700 14px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Visit Portal", canvas.width - 48 - siteQrSize / 2, (isStory ? 66 : 44) + siteQrSize + 18);
    ctx.textAlign = "left";

    const startY = headerH + 26;
    const footerH = 74;
    const usableH = canvas.height - startY - footerH - 22;
    const gap = isStory ? 22 : 14;
    const rowH = Math.floor((usableH - gap * (picked.length - 1)) / picked.length);

    for (let i = 0; i < picked.length; i++) {
      const item = picked[i];
      const y = startY + i * (rowH + gap);

      ctx.fillStyle = "#ffffff";
      drawRoundedRect(ctx, 44, y, canvas.width - 88, rowH, 18);
      ctx.fill();
      ctx.strokeStyle = "#cde5d5";
      ctx.lineWidth = 2;
      ctx.stroke();

      const imgW = Math.min(220, Math.round(rowH * 1.15));
      const imgH = rowH - 24;
      if (item.thumb) {
        try {
          const img = await new Promise((resolve, reject) => {
            const im = new Image();
            im.crossOrigin = "anonymous";
            im.onload = () => resolve(im);
            im.onerror = reject;
            im.src = item.thumb;
          });
          ctx.save();
          drawRoundedRect(ctx, 58, y + 12, imgW, imgH, 12);
          ctx.clip();
          ctx.drawImage(img, 58, y + 12, imgW, imgH);
          ctx.restore();
        } catch (_) {}
      }

      const qrSize = Math.min(132, rowH - 36);
      const qrX = canvas.width - 44 - qrSize - 18;
      const qrY = y + Math.round((rowH - qrSize) / 2) - 8;
      drawQrOnCanvas(ctx, item.pinLink || CLEANMAPS_URL, qrX, qrY, qrSize);

      ctx.fillStyle = "#13652c";
      ctx.font = "700 13px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Scan pin", qrX + qrSize / 2, qrY + qrSize + 16);
      ctx.textAlign = "left";

      const textX = 58 + imgW + 22;
      const maxTextWidth = Math.max(120, qrX - textX - 18);

      ctx.fillStyle = "#111827";
      ctx.font = "700 24px system-ui, sans-serif";
      ctx.fillText(item.locationName || "Site", textX, y + 42, maxTextWidth);

      ctx.fillStyle = item.condition === "cleaned" ? "#188038" : "#d93025";
      ctx.font = "700 18px system-ui, sans-serif";
      ctx.fillText(`${item.stage || "Update"} · ${item.handle || ""}`, textX, y + 74, maxTextWidth);

      ctx.fillStyle = "#4b5563";
      ctx.font = "500 17px system-ui, sans-serif";
      ctx.fillText(`${item.siteCondition || ""} · GPS ${item.lat}, ${item.lng}`, textX, y + 106, maxTextWidth);
    }

    // Footer bar
    ctx.fillStyle = "#0f5132";
    ctx.fillRect(0, canvas.height - footerH, canvas.width, footerH);
    ctx.fillStyle = "#ffffff";
    ctx.font = "700 19px system-ui, sans-serif";
    ctx.fillText("CleanMaps · cleanmaps.rugreet.in", 48, canvas.height - 40);
    ctx.fillStyle = "#d1fae5";
    ctx.font = "500 15px system-ui, sans-serif";
    ctx.fillText(`${TAGLINE}  |  ${SUBTITLE}`, 48, canvas.height - 15);

    if ($("downloadCardLink")) {
      $("downloadCardLink").href = canvas.toDataURL("image/png");
    }
  };

  async function handleMakeCardClick(e) {
    e?.preventDefault();
    if (!STATE.currentUser) return toast("Sign in under Your Profile first.");
    const picked = CM.getSelectedContributionRows?.() || [];
    const maxRows = CONFIG?.MAX_CARD_ROWS || 4;
    if (!picked.length) return toast("Check 1 to 4 rows first.");
    if (picked.length > maxRows) {
      return toast(`Select up to ${maxRows} rows.`);
    }
    $("cardOutputWrap")?.classList.remove("hidden");
    await CM.drawImpactCard();
    $("cardOutputWrap")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    toast("Impact card ready.");
  }

  document.addEventListener("click", e => {
    if (e.target.closest("#makeCardBtn")) {
      handleMakeCardClick(e);
    }
  });

  $("cmCardFormat")?.addEventListener("change", CM.drawImpactCard);
  $("cmOrgTitleInput")?.addEventListener("input", CM.drawImpactCard);

  $("shareCardNativeBtn")?.addEventListener("click", () => {
    const canvas = $("shareCardCanvas");
    if (!canvas) return;
    canvas.toBlob(async blob => {
      if (!blob) return;
      const file = new File([blob], "cleanmap-impact-card.png", { type: "image/png" });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({
            title: "CleanMaps Proof of Work",
            text: `${TAGLINE} ${CLEANMAPS_URL}`,
            files: [file]
          });
        } catch (_) {}
      } else {
        $("downloadCardLink")?.click();
      }
    }, "image/png");
  });
})();
