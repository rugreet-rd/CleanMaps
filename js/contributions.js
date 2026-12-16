(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, CONFIG, STATE, esc, cleanHandle, pinShareUrl, toast } = CM;

  let activeExportFormat = "card"; // "card" | "pdf" | "csv" | "json"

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

  CM.getSelectedContributionRows = function getSelectedContributionRows() {
    if (!STATE.currentUser) return [];
    const allRows = CM.collectUserContributionRows();
    const indices = Array.from(document.querySelectorAll(".contrib-check:checked")).map(el =>
      Number(el.dataset.idx)
    );
    return indices.map(i => allRows[i]).filter(Boolean);
  };

  function runJsonExport() {
    if (!STATE.currentUser) return toast("Sign in under Your Profile first.");
    const picked = CM.getSelectedContributionRows();
    if (!picked.length) return toast("Select at least one row to download.");
    triggerDownload("cleanmap-contributions.json", JSON.stringify(picked, null, 2), "application/json");
    toast(`Downloaded JSON (${picked.length} row${picked.length > 1 ? "s" : ""}).`);
  }

  function runCsvExport() {
    if (!STATE.currentUser) return toast("Sign in under Your Profile first.");
    const picked = CM.getSelectedContributionRows();
    if (!picked.length) return toast("Select at least one row to download.");
    const headers = ["locationName", "lat", "lng", "pinLink", "imageLink", "handle", "stage", "time"];
    const lines = [
      headers.join(","),
      ...picked.map(r =>
        headers.map(h => `"${String(r[h] ?? "").replace(/"/g, '""')}"`).join(",")
      )
    ];
    // UTF-8 BOM (\uFEFF) ensures clean opening in Microsoft Excel
    triggerDownload("cleanmap-contributions.csv", "\uFEFF" + lines.join("\n"), "text/csv;charset=utf-8;");
    toast(`Downloaded Excel/CSV (${picked.length} row${picked.length > 1 ? "s" : ""}).`);
  }

  function runPdfExport() {
    if (!STATE.currentUser) return toast("Sign in under Your Profile first.");
    const picked = CM.getSelectedContributionRows();
    if (!picked.length) return toast("Select at least one row to download.");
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
          <h2>CleanMap Proof of Work (${picked.length} Records)</h2>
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
  }

  async function runCardExport() {
    if (!STATE.currentUser) return toast("Sign in under Your Profile first.");
    const picked = CM.getSelectedContributionRows();
    if (!picked.length) return toast("Select at least one row first.");
    if (picked.length > CONFIG.MAX_CARD_ROWS) {
      toast(`Using first ${CONFIG.MAX_CARD_ROWS} selected rows for the Social Card.`);
    }
    $("cardOutputWrap")?.classList.remove("hidden");
    if (typeof CM.drawImpactCard === "function") {
      await CM.drawImpactCard();
    }
  }

  function syncExportControlsUI() {
    const modeButtons = [
      { id: "makeCardBtn", format: "card", label: "Generate Social Card" },
      { id: "exportPdfBtn", format: "pdf", label: "Download PDF" },
      { id: "exportCsvBtn", format: "csv", label: "Download Excel / CSV" },
      { id: "exportJsonBtn", format: "json", label: "Download JSON" }
    ];

    const selectedCount = CM.getSelectedContributionRows().length;

    modeButtons.forEach(({ id, format }) => {
      const btn = $(id);
      if (!btn) return;
      const isSelected = activeExportFormat === format;
      btn.disabled = false;
      btn.style.pointerEvents = "auto";
      btn.style.opacity = "1";
      btn.classList.toggle("primary", isSelected);
      btn.classList.toggle("light", !isSelected);
      btn.classList.toggle("outline", false);
      btn.setAttribute("aria-pressed", String(isSelected));
    });

    const dlBtn = $("downloadSelectedExportBtn");
    if (dlBtn) {
      const activeMeta = modeButtons.find(m => m.format === activeExportFormat) || modeButtons[0];
      dlBtn.textContent = `${activeMeta.label} (${selectedCount} selected)`;
      dlBtn.disabled = selectedCount === 0;
    }

    const hintEl = $("exportSelectionHint");
    if (hintEl) {
      hintEl.textContent =
        activeExportFormat === "card"
          ? `Social Card uses up to ${CONFIG.MAX_CARD_ROWS} checked rows (${selectedCount} currently checked).`
          : `All ${selectedCount} checked row${selectedCount === 1 ? "" : "s"} will be included in your ${activeExportFormat.toUpperCase()} download.`;
    }
  }

  function ensureUnifiedExportBar() {
    const anchorBtn = $("makeCardBtn") || $("exportPdfBtn") || $("exportCsvBtn") || $("exportJsonBtn");
    if (!anchorBtn || $("downloadSelectedExportBtn")) return;

    const parent = anchorBtn.parentElement;
    if (!parent) return;

    const bar = document.createElement("div");
    bar.id = "unifiedExportActionWrap";
    bar.style.cssText = "margin-top:10px;display:flex;flex-direction:column;gap:6px;width:100%";
    bar.innerHTML = `
      <div id="exportSelectionHint" class="sheet-hint" style="margin:0"></div>
      <button type="button" id="downloadSelectedExportBtn" class="btn primary" style="width:100%">
        Download Selected
      </button>
    `;
    parent.insertAdjacentElement("afterend", bar);

    $("downloadSelectedExportBtn").addEventListener("click", async () => {
      if (activeExportFormat === "card") await runCardExport();
      else if (activeExportFormat === "pdf") runPdfExport();
      else if (activeExportFormat === "csv") runCsvExport();
      else if (activeExportFormat === "json") runJsonExport();
    });
  }

  function bindModeSelector(btnId, format) {
    const oldBtn = $(btnId);
    if (!oldBtn) return;
    // Clone to remove any stale listeners attached by other modules (e.g., impact-cards.js)
    const freshBtn = oldBtn.cloneNode(true);
    oldBtn.parentNode.replaceChild(freshBtn, oldBtn);

    freshBtn.addEventListener("click", () => {
      activeExportFormat = format;
      if (format !== "card") {
        $("cardOutputWrap")?.classList.add("hidden");
      }
      syncExportControlsUI();
    });
  }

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
            <th><input type="checkbox" id="contribSelectAll" title="Select all rows" ${rows.length <= 3 ? "checked" : ""} /></th>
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

    const selectAllCb = $("contribSelectAll");
    const rowChecks = Array.from(container.querySelectorAll(".contrib-check"));

    const onSelectionChanged = () => {
      if (selectAllCb) {
        selectAllCb.checked = rowChecks.length > 0 && rowChecks.every(c => c.checked);
      }
      syncExportControlsUI();
      if (
        activeExportFormat === "card" &&
        typeof CM.drawImpactCard === "function" &&
        !$("cardOutputWrap")?.classList.contains("hidden")
      ) {
        CM.drawImpactCard();
      }
    };

    if (selectAllCb) {
      selectAllCb.addEventListener("change", () => {
        rowChecks.forEach(cb => {
          cb.checked = selectAllCb.checked;
        });
        onSelectionChanged();
      });
    }

    rowChecks.forEach(cb => {
      cb.addEventListener("change", onSelectionChanged);
    });

    ensureUnifiedExportBar();
    syncExportControlsUI();
  };

  // Wire all format buttons as selectable highlight tabs + unified download button
  bindModeSelector("makeCardBtn", "card");
  bindModeSelector("exportPdfBtn", "pdf");
  bindModeSelector("exportCsvBtn", "csv");
  bindModeSelector("exportJsonBtn", "json");
  ensureUnifiedExportBar();
  syncExportControlsUI();
})();
