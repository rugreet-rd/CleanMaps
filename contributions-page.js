/* CleanMap Contributions Page: Strictly login-gated row selection, 4-row card & JSON/CSV/PDF export */
(() => {
"use strict";
const { $, esc, toast, pinShareUrl } = window.CM;
const MAX_CARD_ROWS = 4;

function collectUserRows() {
  const u = window.CM.currentUser;
  if (!u) return [];

  const allowedIds = new Set([u.id]);
  Object.entries(window.CM.profilesMap).forEach(([uidKey, p]) => {
    if (p.parentOrgId === u.id) allowedIds.add(uidKey);
  });

  const rows = [];
  window.CM.sites.forEach(s => {
    if (s.byId && allowedIds.has(s.byId)) {
      const h = window.CM.profilesMap[s.byId]?.handle || s.byHandle;
      rows.push({
        locationName: s.name, lat: s.lat.toFixed(6), lng: s.lng.toFixed(6),
        pinLink: pinShareUrl(s.id), imageLink: s.photo || "", thumb: s.photo || "",
        handle: h ? `@${h}` : s.by, stage: "Initial Pin", time: s.created
      });
    }
    (s.history || []).forEach(hItem => {
      if (hItem.byId && allowedIds.has(hItem.byId)) {
        const h = window.CM.profilesMap[hItem.byId]?.handle || hItem.byHandle;
        rows.push({
          locationName: s.name, lat: s.lat.toFixed(6), lng: s.lng.toFixed(6),
          pinLink: pinShareUrl(s.id), imageLink: hItem.photo || hItem.stages?.after || "",
          thumb: hItem.photo || hItem.stages?.after || "",
          handle: h ? `@${h}` : hItem.by,
          stage: hItem.type === "cleanup" ? "Before/Mid/After" : (hItem.condition === "cleaned" ? "Cleaned" : "Not cleaned"),
          time: hItem.time
        });
      }
    });
  });
  return rows;
}

function renderRows() {
  const box = $("contributionsTableContainer");
  const actions = $("contribActionsWrap");
  if (!window.CM.currentUser) {
    $("contribCountPill").textContent = "Sign in required";
    actions.classList.add("hidden");
    box.innerHTML = `<p class="hint">Please sign in with Google to view your private contributions.</p>`;
    return;
  }

  actions.classList.remove("hidden");
  const rows = collectUserRows();
  $("contribCountPill").textContent = `${rows.length} items`;
  if (!rows.length) {
    box.innerHTML = `<p class="hint">No contributions found for your account.</p>`;
    return;
  }

  box.innerHTML = `
    <table class="contrib-table">
      <thead><tr><th>Select</th><th>Photo</th><th>Location</th><th>Coordinates</th><th>Handle</th><th>Links</th></tr></thead>
      <tbody>
        ${rows.map((r, idx) => `
          <tr>
            <td><input type="checkbox" class="contrib-check" data-idx="${idx}"></td>
            <td>${r.thumb ? `<img class="contrib-thumb" src="${esc(r.thumb)}" alt="Thumb">` : "—"}</td>
            <td><b>${esc(r.locationName)}</b><br><span class="hint">${esc(r.stage)} · ${esc(r.time)}</span></td>
            <td>${esc(r.lat)}, ${esc(r.lng)}</td>
            <td>${esc(r.handle)}</td>
            <td><a href="${esc(r.pinLink)}" target="_blank" rel="noopener">Pin</a>${r.imageLink ? ` · <a href="${esc(r.imageLink)}" target="_blank" rel="noopener">Image</a>` : ""}</td>
          </tr>
        `).join("")}
      </tbody>
    </table>
  `;

  document.querySelectorAll(".contrib-check").forEach(cb => {
    cb.addEventListener("change", () => {
      if (document.querySelectorAll(".contrib-check:checked").length > MAX_CARD_ROWS) {
        cb.checked = false;
        toast(`Select at most ${MAX_CARD_ROWS} rows for a social media card.`);
      }
    });
  });
}

function pickedRows() {
  if (!window.CM.currentUser) return [];
  const all = collectUserRows();
  return Array.from(document.querySelectorAll(".contrib-check:checked")).map(el => all[Number(el.dataset.idx)]).filter(Boolean);
}

function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

document.addEventListener("DOMContentLoaded", () => {
  if (!$("contributionsTableContainer")) return;

  window.CM.on("auth:changed", async () => {
    if (window.CM.currentUser) await window.CM.loadAllData();
    renderRows();
  });
  window.CM.on("data:loaded", renderRows);

  $("makeCardBtn").onclick = async () => {
    const picked = pickedRows();
    if (!picked.length) return toast("Check 1 to 4 rows first.");
    if (picked.length > MAX_CARD_ROWS) return toast(`Max ${MAX_CARD_ROWS} rows allowed.`);

    const canvas = $("shareCardCanvas");
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#f4faf6"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#16784b"; ctx.fillRect(0, 0, canvas.width, 130);
    ctx.fillStyle = "#ffffff"; ctx.font = "bold 42px system-ui, sans-serif";
    ctx.fillText("CleanMap — Proof of Work", 44, 72);
    ctx.font = "22px system-ui, sans-serif";
    ctx.fillText("Clean Streets. Clean Feed.", 44, 108);

    let y = 175;
    for (const item of picked) {
      ctx.fillStyle = "#ffffff"; ctx.fillRect(44, y, canvas.width - 88, 190);
      ctx.strokeStyle = "#d5e8dc"; ctx.lineWidth = 2; ctx.strokeRect(44, y, canvas.width - 88, 190);
      if (item.thumb) {
        try {
          const img = await new Promise((res, rej) => {
            const im = new Image(); im.crossOrigin = "anonymous";
            im.onload = () => res(im); im.onerror = rej; im.src = item.thumb;
          });
          ctx.drawImage(img, 62, y + 18, 190, 154);
        } catch (e) {}
      }
      ctx.fillStyle = "#18251f"; ctx.font = "bold 26px system-ui, sans-serif";
      ctx.fillText(item.locationName.slice(0, 34), 274, y + 54);
      ctx.fillStyle = "#53645a"; ctx.font = "20px system-ui, sans-serif";
      ctx.fillText(`${item.handle} · ${item.stage}`, 274, y + 92);
      ctx.fillText(`${item.lat}, ${item.lng}`, 274, y + 126);
      ctx.fillStyle = "#16784b"; ctx.font = "18px system-ui, sans-serif";
      ctx.fillText(item.pinLink.slice(0, 48), 274, y + 160);
      y += 210;
    }

    $("cardOutputWrap").classList.remove("hidden");
    $("downloadCardLink").href = canvas.toDataURL("image/png");
    toast("Card created.");
  };

  $("exportJsonBtn").onclick = () => {
    const picked = pickedRows();
    if (!picked.length) return toast("Check at least one row.");
    downloadFile("cleanmap-contributions.json", JSON.stringify(picked, null, 2), "application/json");
  };

  $("exportCsvBtn").onclick = () => {
    const picked = pickedRows();
    if (!picked.length) return toast("Check at least one row.");
    const headers = ["locationName", "lat", "lng", "pinLink", "imageLink", "handle", "stage", "time"];
    const lines = [headers.join(","), ...picked.map(r => headers.map(h => `"${String(r[h] ?? "").replace(/"/g, '""')}"`).join(","))];
    downloadFile("cleanmap-contributions.csv", lines.join("\n"), "text/csv;charset=utf-8;");
  };

  $("exportPdfBtn").onclick = () => {
    const picked = pickedRows();
    if (!picked.length) return toast("Check at least one row.");
    const win = window.open("", "_blank");
    if (!win) return toast("Allow pop-ups to print/save PDF.");
    win.document.write(`
      <html><head><title>CleanMap Proof of Work</title>
      <style>body{font-family:system-ui,sans-serif;padding:24px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #ccc;padding:8px;font-size:12px;text-align:left}</style></head>
      <body><h2>CleanMap Proof of Work</h2>
      <table><thead><tr><th>Location</th><th>Coordinates</th><th>Handle</th><th>Stage</th><th>Pin Link</th><th>Image Link</th></tr></thead>
      <tbody>${picked.map(r => `<tr><td>${esc(r.locationName)}</td><td>${esc(r.lat)}, ${esc(r.lng)}</td><td>${esc(r.handle)}</td><td>${esc(r.stage)}</td><td>${esc(r.pinLink)}</td><td>${esc(r.imageLink)}</td></tr>`).join("")}</tbody></table>
      <script>window.print();<\/script></body></html>
    `);
    win.document.close();
  };

  renderRows();
});
})();
