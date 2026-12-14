(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, CONFIG, STATE, esc, cleanHandle, pinShareUrl, toast } = CM;

  function triggerDownload(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  CM.collectUserContributionRows = function collectUserContributionRows() {
    if (!STATE.currentUser) return [];

    const allowedUserIds = new Set([STATE.currentUser.id]);
    Object.entries(STATE.profilesMap).forEach(([uidKey, prof]) => {
      if (prof.parentOrgId === STATE.currentUser.id) {
        allowedUserIds.add(uidKey);
      }
    });

    const rows = [];
    STATE.sites.forEach(site => {
      if (site.byId && allowedUserIds.has(site.byId)) {
        const handleName = STATE.profilesMap[site.byId]?.handle || site.byHandle;
        rows.push({
          id: site.id,
          locationName: site.name,
          lat: Number(site.lat).toFixed(6),
          lng: Number(site.lng).toFixed(6),
          pinLink: pinShareUrl(site.id),
          imageLink: site.photo || "",
          thumb: site.photo || "",
          handle: handleName ? `@${cleanHandle(handleName)}` : site.by,
          stage: "Initial Pin",
          condition: site.status || "reported",
          time: site.created
        });
      }

      (site.history || []).forEach(h => {
        if (h.byId && allowedUserIds.has(h.byId)) {
          const handleName = STATE.profilesMap[h.byId]?.handle || h.byHandle;
          rows.push({
            id: h.id || site.id,
            locationName: site.name,
            lat: Number(site.lat).toFixed(6),
            lng: Number(site.lng).toFixed(6),
            pinLink: pinShareUrl(site.id),
            imageLink: h.photo || h.stages?.after || "",
            thumb: h.photo || h.stages?.after || "",
            handle: handleName ? `@${cleanHandle(handleName)}` : h.by,
            stage:
              h.type === "cleanup"
                ? "Before/Mid/After"
                : h.condition === "cleaned"
                  ? "Cleaned"
                  : "Not cleaned",
            condition: h.condition || (h.type === "cleanup" ? "cleaned" : "reported"),
            time: h.time
          });
        }
      });
    });

    return rows;
  };

  CM.renderContributionsTable = function renderContributionsTable() {
    const container = $("contributionsTableContainer");
    const badge = $("contribCountPill");
    if (!container) return;

    if (!STATE.currentUser) {
      if (badge) badge.textContent = "Sign in";
      container.innerHTML = `<p class="sheet-hint">Sign in under <b>Your Profile</b> to view your contributions and export cards or reports.</p>`;
      return;
    }

    const rows = CM.collectUserContributionRows();
    if (badge) badge.textContent = `${rows.length}`;

    if (!rows.length) {
      container.innerHTML = `<p class="sheet-hint">No pins or updates recorded under your account yet.</p>`;
      return;
    }

    container.innerHTML = `
      <table class="contrib-table">
        <thead>
          <tr>
            <th>Pick</th>
            <th>Photo</th>
            <th>Location</th>
            <th>Handle</th>
            <th>Pin</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (r, idx) => `
            <tr>
              <td><input type="checkbox" class="contrib-check" data-idx="${idx}" ${idx < 3 ? "checked" : ""} /></td>
              <td>${r.thumb ? `<img class="contrib-thumb" src="${esc(r.thumb)}" alt="" />` : "—"}</td>
              <td>
                <b>${esc(r.locationName)}</b><br />
                <span class="sheet-hint">${esc(r.stage)} · ${esc(r.lat)}, ${esc(r.lng)}</span>
              </td>
              <td>${esc(r.handle)}</td>
              <td><a href="${esc(r.pinLink)}" target="_blank" rel="noopener">Open</a></td>
            </tr>
          `
            )
            .join("")}
        </tbody>
      </table>
    `;

    container.querySelectorAll(".contrib-check").forEach(cb => {
      cb.addEventListener("change", () => {
        const checkedCount = container.querySelectorAll(".contrib-check:checked").length;
        if (checkedCount > CONFIG.MAX_CARD_ROWS) {
          cb.checked = false;
          toast(`Select up to ${CONFIG.MAX_CARD_ROWS} rows for a social media card.`);
        } else if (typeof CM.drawImpactCard === "function" && !$("cardOutputWrap")?.classList.contains("hidden")) {
          CM.drawImpactCard();
        }
      });
    });
  };

  CM.getSelectedContributionRows = function getSelectedContributionRows() {
    if (!STATE.currentUser) return [];
    const allRows = CM.collectUserContributionRows();
    const indices = Array.from(document.querySelectorAll(".contrib-check:checked")).map(el =>
      Number(el.dataset.idx)
    );
    return indices.map(i => allRows[i]).filter(Boolean);
  };

  $("exportJsonBtn")?.addEventListener("click", () => {
    if (!STATE.currentUser) return toast("Sign in under Your Profile first.");
    const picked = CM.getSelectedContributionRows();
    if (!picked.length) return toast("Check at least one row to export.");
    triggerDownload("cleanmap-contributions.json", JSON.stringify(picked, null, 2), "application/json");
  });

  $("exportCsvBtn")?.addEventListener("click", () => {
    if (!STATE.currentUser) return toast("Sign in under Your Profile first.");
    const picked = CM.getSelectedContributionRows();
    if (!picked.length) return toast("Check at least one row to export.");
    const headers = ["locationName", "lat", "lng", "pinLink", "imageLink", "handle", "stage", "time"];
    const lines = [
      headers.join(","),
      ...picked.map(r =>
        headers.map(h => `"${String(r[h] ?? "").replace(/"/g, '""')}"`).join(",")
      )
    ];
    triggerDownload("cleanmap-contributions.csv", lines.join("\n"), "text/csv;charset=utf-8;");
  });

  $("exportPdfBtn")?.addEventListener("click", () => {
    if (!STATE.currentUser) return toast("Sign in under Your Profile first.");
    const picked = CM.getSelectedContributionRows();
    if (!picked.length) return toast("Check at least one row to export.");
    const win = window.open("", "_blank");
    if (!win) return toast("Allow pop-ups to print or save as PDF.");
    win.document.write(`
      <html>
        <head>
          <title>CleanMap Proof of Work</title>
          <style>
            body { font-family: system-ui, sans-serif; padding: 24px; }
            table { width: 100%; border-collapse: collapse; }
            th, td { border: 1px solid #ccc; padding: 8px; font-size: 12px; text-align: left; }
          </style>
        </head>
        <body>
          <h2>CleanMap Proof of Work</h2>
          <table>
            <thead>
              <tr><th>Location</th><th>Coordinates</th><th>Handle</th><th>Stage</th><th>Pin Link</th></tr>
            </thead>
            <tbody>
              ${picked
                .map(
                  r => `
                <tr>
                  <td>${esc(r.locationName)}</td>
                  <td>${esc(r.lat)}, ${esc(r.lng)}</td>
                  <td>${esc(r.handle)}</td>
                  <td>${esc(r.stage)}</td>
                  <td>${esc(r.pinLink)}</td>
                </tr>
              `
                )
                .join("")}
            </tbody>
          </table>
          <script>window.print();<\/script>
        </body>
      </html>
    `);
    win.document.close();
  });
})();
