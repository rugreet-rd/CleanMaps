(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, CONFIG, STATE, cleanHandle, toast } = CM;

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
      ctx.strokeStyle = "#dadce0";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x, y, size, size);

      ctx.fillStyle = "#202124";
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

  CM.drawImpactCard = async function drawImpactCard() {
    if (!STATE.currentUser) return;
    const picked = CM.getSelectedContributionRows().slice(0, CONFIG.MAX_CARD_ROWS);
    if (!picked.length) return;

    const canvas = $("shareCardCanvas");
    if (!canvas) return;

    const isStory = $("cmCardFormat")?.value === "story";
    canvas.width = 1080;
    canvas.height = isStory ? 1920 : 1080;
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#f4faf6";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const headerH = isStory ? 250 : 176;
    ctx.fillStyle = "#188038";
    ctx.fillRect(0, 0, canvas.width, headerH);

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 42px system-ui, -apple-system, sans-serif";
    ctx.fillText("CleanMap · Proof of Work", 48, isStory ? 92 : 64);

    const prof = STATE.profilesMap[STATE.currentUser.id] || {};
    const defaultHeader = prof.handle ? `@${cleanHandle(prof.handle)}` : (prof.displayName || "CleanMap Contributor");
    const orgLabel = $("cmOrgTitleInput")?.value.trim() || defaultHeader;

    ctx.fillStyle = "#e6f4ea";
    ctx.font = "600 24px system-ui, -apple-system, sans-serif";
    ctx.fillText(orgLabel, 48, isStory ? 140 : 104);

    ctx.fillStyle = "#13652c";
    ctx.fillRect(0, headerH - 44, canvas.width, 44);
    ctx.fillStyle = "#ffffff";
    ctx.font = "600 18px system-ui, sans-serif";
    ctx.fillText("Scan any QR code to open the live pin on CleanMaps", 48, headerH - 15);

    const startY = headerH + 24;
    const rowH = isStory ? 340 : 184;
    const gap = isStory ? 24 : 16;

    for (let i = 0; i < picked.length; i++) {
      const item = picked[i];
      const y = startY + i * (rowH + gap);

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(44, y, canvas.width - 88, rowH);
      ctx.strokeStyle = "#ceead6";
      ctx.lineWidth = 2;
      ctx.strokeRect(44, y, canvas.width - 88, rowH);

      const imgW = isStory ? 240 : 180;
      const imgH = rowH - 28;
      if (item.thumb) {
        try {
          const img = await new Promise((resolve, reject) => {
            const im = new Image();
            im.crossOrigin = "anonymous";
            im.onload = () => resolve(im);
            im.onerror = reject;
            im.src = item.thumb;
          });
          ctx.drawImage(img, 58, y + 14, imgW, imgH);
        } catch (_) {}
      }

      const qrSize = isStory ? 180 : 124;
      const qrX = canvas.width - 44 - qrSize - 18;
      const qrY = y + (isStory ? 52 : 14);
      drawQrOnCanvas(ctx, item.pinLink, qrX, qrY, qrSize);

      ctx.fillStyle = "#13652c";
      ctx.font = `bold ${isStory ? 17 : 13}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.fillText("Scan to view", qrX + qrSize / 2, qrY + qrSize + (isStory ? 24 : 18));
      ctx.textAlign = "left";

      const textX = 58 + imgW + 22;
      const maxTextWidth = qrX - textX - 16;

      ctx.fillStyle = "#202124";
      ctx.font = `bold ${isStory ? 30 : 24}px system-ui, sans-serif`;
      ctx.fillText(item.locationName, textX, y + (isStory ? 66 : 48), maxTextWidth);

      ctx.fillStyle = item.condition === "cleaned" ? "#188038" : "#d93025";
      ctx.font = `bold ${isStory ? 22 : 18}px system-ui, sans-serif`;
      ctx.fillText(`${item.stage} · ${item.handle}`, textX, y + (isStory ? 112 : 84), maxTextWidth);

      ctx.fillStyle = "#5f6368";
      ctx.font = `${isStory ? 20 : 17}px system-ui, sans-serif`;
      ctx.fillText(`GPS: ${item.lat}, ${item.lng}`, textX, y + (isStory ? 156 : 118), maxTextWidth);
    }

    ctx.fillStyle = "#13652c";
    ctx.fillRect(0, canvas.height - 56, canvas.width, 56);
    ctx.fillStyle = "#ffffff";
    ctx.font = "600 18px system-ui, sans-serif";
    ctx.fillText("Clean Streets. Clean Feed. · cleanmaps.rugreet.in", 48, canvas.height - 21);

    if ($("downloadCardLink")) {
      $("downloadCardLink").href = canvas.toDataURL("image/png");
    }
  };

  $("makeCardBtn")?.addEventListener("click", async () => {
    if (!STATE.currentUser) return toast("Sign in under Your Profile first.");
    const picked = CM.getSelectedContributionRows();
    if (!picked.length) return toast("Check 1 to 4 rows first.");
    if (picked.length > CONFIG.MAX_CARD_ROWS) {
      return toast(`Select up to ${CONFIG.MAX_CARD_ROWS} rows.`);
    }
    $("cardOutputWrap")?.classList.remove("hidden");
    await CM.drawImpactCard();
    toast("Impact card ready.");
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
            title: "CleanMap Proof of Work",
            text: "Scan the QR codes on the card to view verified pins on CleanMaps.",
            files: [file]
          });
        } catch (_) {}
      } else {
        $("downloadCardLink")?.click();
      }
    }, "image/png");
  });
})();
