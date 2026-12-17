(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, CONFIG, STATE, esc, cleanHandle, pinShareUrl, toast } = CM;

  // Edit these organization details anytime before exporting Excel/CSV or PDF reports
  const COMPANY_INFO = {
    companyName: "RuGreeT Research and Development",
    softwareName: "CleanMaps",
    address: "Sample Office Block, Main Road, Hukumpeta, Alluri Sitarama Raju District, Andhra Pradesh - 533477, India",
    email: "contact@rugreet.in",
    mobile: "+91 90000 00000",
    registrationNumber: "REG-SAMPLE-2026-0001"
  };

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

  function getContributorInfo() {
    const user = STATE.currentUser;
    if (!user) {
      return {
        name: "Guest",
        handle: "—",
        email: "—",
        role: "—",
        orgCategory: "",
        verified: "No"
      };
    }
    const prof = STATE.profilesMap[user.id] || {};
    const rawHandle = prof.handle || (user.email || "").split("@")[0] || "user";
    return {
      name: prof.displayName || user.user_metadata?.full_name || rawHandle,
      handle: `@${cleanHandle(rawHandle)}`,
      email: user.email || "—",
      role: prof.role || "citizen",
      orgCategory: prof.role === "organization" ? (prof.orgCategory || "") : "",
      verified: prof.verified ? "Verified" : prof.pendingReview ? "Pending Review" : "Unverified"
    };
  }

  function formatDaysStatus(condition, eventTs) {
    if (!eventTs || !Number.isFinite(Number(eventTs))) return "—";
    const days = Math.max(0, Math.floor((Date.now() - Number(eventTs)) / 86400000));
    const isCleaned = condition === "cleaned";
    if (days === 0) {
      return isCleaned ? "Cleaned today" : "0 days (Not cleaned)";
    }
    const unit = days === 1 ? "day" : "days";
    return isCleaned ? `${days} ${unit} ago (Cleaned)` : `${days} ${unit} (Not cleaned)`;
  }

  function buildFullAddress(site) {
    const parts = [site.address, site.landmark, site.area].map(v => String(v || "").trim()).filter(Boolean);
    const unique = [];
    parts.forEach(p => {
      if (!unique.some(u => u.toLowerCase().includes(p.toLowerCase()))) {
        unique.push(p);
      }
    });
    return unique.join(", ") || "Address not recorded";
  }

  function generateContractNoteRef() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    const suffix = String(now.getTime()).slice(-5);
    return `CM-CN-${y}${m}${d}-${suffix}`;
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
      const fullAddress = buildFullAddress(site);

      if (site.byId && allowedUserIds.has(site.byId)) {
        const handleName = STATE.profilesMap[site.byId]?.handle || site.byHandle;
        const createdTs = site.createdTs || (site.created ? Date.parse(site.created) : null);
        const cond = site.status || "reported";
        rows.push({
          id: site.id,
          locationName: site.name,
          fullAddress,
          lat: Number(site.lat).toFixed(6),
          lng: Number(site.lng).toFixed(6),
          pinLink: pinShareUrl(site.id),
          imageLink: site.photo || "",
          thumb: site.photo || "",
          handle: handleName ? `@${cleanHandle(handleName)}` : site.by,
          stage: "Initial Pin",
          condition: cond,
          time: site.created || (createdTs ? new Date(createdTs).toLocaleString() : "—"),
          timestampMs: createdTs || 0,
          daysStatus: formatDaysStatus(cond, createdTs)
        });
      }

      (site.history || []).forEach(h => {
        if (h.byId && allowedUserIds.has(h.byId)) {
          const handleName = STATE.profilesMap[h.byId]?.handle || h.byHandle;
          const updTs = h.created || (h.time ? Date.parse(h.time) : null);
          const cond = h.condition || (h.type === "cleanup" ? "cleaned" : "reported");
          rows.push({
            id: h.id || site.id,
            locationName: site.name,
            fullAddress,
            lat: Number(site.lat).toFixed(6),
            lng: Number(site.lng).toFixed(6),
            pinLink: pinShareUrl(site.id),
            imageLink: h.photo || h.stages?.after || "",
            thumb: h.photo || h.stages?.after || "",
            handle: handleName ? `@${cleanHandle(handleName)}` : h.by,
            stage:
              h.type === "cleanup"
                ? h.stage === "before"
                  ? "Cleanup: Before"
                  : h.stage === "mid"
                    ? "Cleanup: Mid"
                    : "Before/Mid/After"
                : h.condition === "cleaned"
                  ? "Cleaned"
                  : "Not cleaned",
            condition: cond,
            time: h.time || (updTs ? new Date(updTs).toLocaleString() : "—"),
            timestampMs: updTs || 0,
            daysStatus: formatDaysStatus(cond, updTs)
          });
        }
      });
    });

    return rows.sort((a, b) => (b.timestampMs || 0) - (a.timestampMs || 0));
  };

  CM.getSelectedContributionRows = function getSelectedContributionRows() {
    if (!STATE.currentUser) return [];
    const allRows = CM.collectUserContributionRows();
    const indices = Array.from(document.querySelectorAll(".contrib-check:checked")).map(el =>
      Number(el.dataset.idx)
    );
    return indices.map(i => allRows[i]).filter(Boolean);
  };

  function csvCell(val) {
    return `"${String(val ?? "").replace(/"/g, '""')}"`;
  }

  function runJsonExport() {
    if (!STATE.currentUser) return toast("Sign in under Your Profile first.");
    const picked = CM.getSelectedContributionRows();
    if (!picked.length) return toast("Select at least one row to download.");
    const payload = {
      documentType: "CONTRACT_NOTE_AUDIT_STATEMENT",
      contractNoteRef: generateContractNoteRef(),
      organization: COMPANY_INFO,
      contributor: getContributorInfo(),
      exportedAt: new Date().toISOString(),
      totalRecords: picked.length,
      contributions: picked
    };
    triggerDownload("cleanmap-contributions.json", JSON.stringify(payload, null, 2), "application/json");
    toast(`Downloaded JSON (${picked.length} row${picked.length > 1 ? "s" : ""}).`);
  }

  function runCsvExport() {
    if (!STATE.currentUser) return toast("Sign in under Your Profile first.");
    const picked = CM.getSelectedContributionRows();
    if (!picked.length) return toast("Select at least one row to download.");

    const contrib = getContributorInfo();
    const refNo = generateContractNoteRef();
    const metaLines = [
      [csvCell("Document Type"), csvCell("CONTRACT NOTE — CIVIC HOTSPOT AUDIT STATEMENT")].join(","),
      [csvCell("Contract Note Ref"), csvCell(refNo)].join(","),
      [csvCell("Organization"), csvCell(COMPANY_INFO.companyName)].join(","),
      [csvCell("Software"), csvCell(COMPANY_INFO.softwareName)].join(","),
      [csvCell("Business Registration Number"), csvCell(COMPANY_INFO.registrationNumber)].join(","),
      [csvCell("Company Address"), csvCell(COMPANY_INFO.address)].join(","),
      [csvCell("Company Email"), csvCell(COMPANY_INFO.email)].join(","),
      [csvCell("Company Mobile"), csvCell(COMPANY_INFO.mobile)].join(","),
      "",
      [csvCell("Contributor Name"), csvCell(contrib.name)].join(","),
      [csvCell("Contributor Handle"), csvCell(contrib.handle)].join(","),
      [csvCell("Contributor Email"), csvCell(contrib.email)].join(","),
      [csvCell("Account Role"), csvCell(contrib.orgCategory ? `${contrib.role} (${contrib.orgCategory})` : contrib.role)].join(","),
      [csvCell("Verification Status"), csvCell(contrib.verified)].join(","),
      [csvCell("Exported On"), csvCell(new Date().toLocaleString())].join(","),
      ""
    ];

    const headers = [
      "locationName",
      "fullAddress",
      "lat",
      "lng",
      "stage",
      "daysStatus",
      "time",
      "handle",
      "pinLink",
      "imageLink"
    ];
    const headerLabels = [
      "Location Name",
      "Full Address",
      "Latitude",
      "Longitude",
      "Stage / Action",
      "Days Since (Status)",
      "Timestamp",
      "Handle",
      "Pin Link",
      "Photo Link"
    ];

    const tableLines = [
      headerLabels.map(csvCell).join(","),
      ...picked.map(r => headers.map(h => csvCell(r[h])).join(","))
    ];

    const csvContent = "\uFEFF" + [...metaLines, ...tableLines].join("\n");
    triggerDownload("cleanmap-contributions.csv", csvContent, "text/csv;charset=utf-8;");
    toast(`Downloaded Excel/CSV (${picked.length} row${picked.length > 1 ? "s" : ""}).`);
  }

  function runPdfExport() {
    if (!STATE.currentUser) return toast("Sign in under Your Profile first.");
    const picked = CM.getSelectedContributionRows();
    if (!picked.length) return toast("Select at least one row to download.");
    const win = window.open("", "_blank");
    if (!win) return toast("Allow pop-ups to print or save as PDF.");

    const contrib = getContributorInfo();
    const refNo = generateContractNoteRef();
    const generatedAt = new Date().toLocaleString();
    const cleanedCount = picked.filter(r => r.condition === "cleaned").length;
    const uncleanCount = picked.length - cleanedCount;

    win.document.write(`
      <html>
        <head>
          <title>Contract Note ${esc(refNo)} — ${esc(COMPANY_INFO.companyName)}</title>
          <style>
            * { box-sizing: border-box; }
            body {
              font-family: "Segoe UI", Arial, Helvetica, sans-serif;
              padding: 16px 20px;
              color: #111827;
              font-size: 11px;
              line-height: 1.38;
              background: #fff;
            }
            .cn-outer {
              border: 1.5px solid #1f2937;
              padding: 12px 14px;
            }
            .cn-topbar {
              display: flex;
              justify-content: space-between;
              align-items: flex-start;
              border-bottom: 1.5px solid #1f2937;
              padding-bottom: 8px;
              margin-bottom: 10px;
            }
            .cn-title {
              font-size: 15px;
              font-weight: 800;
              letter-spacing: 0.6px;
              text-transform: uppercase;
              color: #0f5132;
              margin: 0 0 2px;
            }
            .cn-subtitle {
              font-size: 10px;
              color: #4b5563;
              margin: 0;
            }
            .cn-doc-meta {
              text-align: right;
              font-size: 10px;
              border: 1px solid #9ca3af;
              background: #f9fafb;
              padding: 5px 8px;
              min-width: 215px;
            }
            .cn-doc-meta div { margin-bottom: 2px; }
            .cn-doc-meta div:last-child { margin-bottom: 0; }

            .cn-grid-2 {
              display: flex;
              gap: 10px;
              margin-bottom: 10px;
            }
            .cn-box {
              flex: 1;
              border: 1px solid #9ca3af;
              padding: 7px 9px;
              background: #fcfcfd;
            }
            .cn-box-head {
              font-size: 10px;
              font-weight: 700;
              text-transform: uppercase;
              letter-spacing: 0.4px;
              color: #0f5132;
              border-bottom: 1px solid #d1d5db;
              padding-bottom: 3px;
              margin-bottom: 5px;
            }
            .cn-kv { margin-bottom: 2px; font-size: 10.5px; }
            .cn-kv b { color: #1f2937; }

            .cn-summary-strip {
              display: flex;
              justify-content: space-between;
              border: 1px solid #9ca3af;
              background: #eef6f1;
              padding: 5px 9px;
              margin-bottom: 10px;
              font-size: 10.5px;
              font-weight: 600;
            }

            table.cn-table {
              width: 100%;
              border-collapse: collapse;
              table-layout: fixed;
              margin-bottom: 10px;
            }
            table.cn-table th,
            table.cn-table td {
              border: 1px solid #9ca3af;
              padding: 5px 6px;
              font-size: 10px;
              text-align: left;
              vertical-align: top;
              word-wrap: break-word;
            }
            table.cn-table th {
              background: #e5e7eb;
              color: #111827;
              font-weight: 700;
              text-transform: uppercase;
              font-size: 9.5px;
              letter-spacing: 0.3px;
            }
            .num-col { text-align: right !important; }
            .cn-thumb {
              width: 48px;
              height: 48px;
              object-fit: cover;
              border: 1px solid #9ca3af;
              display: block;
            }
            .muted { color: #4b5563; font-size: 9.5px; }
            .st-clean { color: #0f5132; font-weight: 700; }
            .st-unclean { color: #991b1b; font-weight: 700; }

            .cn-footer {
              border-top: 1px solid #9ca3af;
              padding-top: 6px;
              font-size: 9.5px;
              color: #4b5563;
              display: flex;
              justify-content: space-between;
              gap: 12px;
            }
            .cn-terms { max-width: 72%; }
            .cn-sign { text-align: right; font-weight: 600; color: #111827; }

            @media print {
              @page { size: landscape; margin: 10mm; }
              body { padding: 0; }
            }
          </style>
        </head>
        <body>
          <div class="cn-outer">
            <div class="cn-topbar">
              <div>
                <h1 class="cn-title">Contract Note — Civic Hotspot Audit Statement</h1>
                <p class="cn-subtitle">System-Generated Verification &amp; Field Observation Record (${esc(COMPANY_INFO.softwareName)} Platform)</p>
              </div>
              <div class="cn-doc-meta">
                <div><b>Contract Note No.:</b> ${esc(refNo)}</div>
                <div><b>Trade / Log Date:</b> ${esc(generatedAt)}</div>
                <div><b>Records Included:</b> ${picked.length}</div>
              </div>
            </div>

            <div class="cn-grid-2">
              <div class="cn-box">
                <div class="cn-box-head">Platform &amp; Issuing Entity</div>
                <div class="cn-kv"><b>Company:</b> ${esc(COMPANY_INFO.companyName)}</div>
                <div class="cn-kv"><b>Software:</b> ${esc(COMPANY_INFO.softwareName)}</div>
                <div class="cn-kv"><b>Reg. / License No.:</b> ${esc(COMPANY_INFO.registrationNumber)}</div>
                <div class="cn-kv"><b>Address:</b> ${esc(COMPANY_INFO.address)}</div>
                <div class="cn-kv"><b>Contact:</b> ${esc(COMPANY_INFO.email)} | ${esc(COMPANY_INFO.mobile)}</div>
              </div>
              <div class="cn-box">
                <div class="cn-box-head">Contributor / Account Details</div>
                <div class="cn-kv"><b>Contributor Name:</b> ${esc(contrib.name)}</div>
                <div class="cn-kv"><b>Handle:</b> ${esc(contrib.handle)}</div>
                <div class="cn-kv"><b>Account Type:</b> ${esc(contrib.orgCategory ? `${contrib.role} (${contrib.orgCategory})` : contrib.role)}</div>
                <div class="cn-kv"><b>Verification Status:</b> ${esc(contrib.verified)}</div>
                <div class="cn-kv"><b>Email:</b> ${esc(contrib.email)}</div>
              </div>
            </div>

            <div class="cn-summary-strip">
              <span>TOTAL AUDITED ENTRIES: ${picked.length}</span>
              <span>NOT CLEANED / ACTIVE: ${uncleanCount}</span>
              <span>CLEANED / RESOLVED: ${cleanedCount}</span>
              <span>GEO-VERIFICATION: GPS &amp; TIMESTAMP LOGGED</span>
            </div>

            <table class="cn-table">
              <thead>
                <tr>
                  <th style="width:4%" class="num-col">#</th>
                  <th style="width:7%">Photo</th>
                  <th style="width:31%">Location Name &amp; Mapped Address</th>
                  <th style="width:12%">Coordinates</th>
                  <th style="width:14%">Stage &amp; Days Status</th>
                  <th style="width:14%">Timestamp</th>
                  <th style="width:10%">Handle</th>
                  <th style="width:13%">Record Ref / Link</th>
                </tr>
              </thead>
              <tbody>
                ${picked
                  .map(
                    (r, idx) => `
                  <tr>
                    <td class="num-col">${idx + 1}</td>
                    <td>${r.thumb ? `<img class="cn-thumb" src="${esc(r.thumb)}" alt="" />` : "—"}</td>
                    <td>
                      <b>${esc(r.locationName)}</b><br />
                      <span class="muted">${esc(r.fullAddress)}</span>
                    </td>
                    <td class="muted">${esc(r.lat)},<br />${esc(r.lng)}</td>
                    <td>
                      <b>${esc(r.stage)}</b><br />
                      <span class="${r.condition === "cleaned" ? "st-clean" : "st-unclean"}">${esc(r.daysStatus)}</span>
                    </td>
                    <td>${esc(r.time)}</td>
                    <td>${esc(r.handle)}</td>
                    <td class="muted"><a href="${esc(r.pinLink)}">${esc(r.pinLink)}</a></td>
                  </tr>
                `
                  )
                  .join("")}
              </tbody>
            </table>

            <div class="cn-footer">
              <div class="cn-terms">
                <b>Note:</b> This contract note compiles timestamped GPS-tagged field entries recorded on ${esc(COMPANY_INFO.softwareName)} by ${esc(COMPANY_INFO.companyName)}. Status durations reflect elapsed time from the logged record timestamp to report generation.
              </div>
              <div class="cn-sign">
                Issued via ${esc(COMPANY_INFO.softwareName)}<br />
                ${esc(COMPANY_INFO.companyName)}
              </div>
            </div>
          </div>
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
      { id: "exportPdfBtn", format: "pdf", label: "Download Contract Note PDF" },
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
            <th>Location & Address</th>
            <th>Timestamp</th>
            <th>Days Status</th>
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
                <span class="sheet-hint">${esc(r.fullAddress)}</span><br />
                <span class="sheet-hint">${esc(r.stage)} · ${esc(r.lat)}, ${esc(r.lng)}</span>
              </td>
              <td><span class="sheet-hint">${esc(r.time)}</span></td>
              <td><span style="font-size:11px;font-weight:600;color:${r.condition === "cleaned" ? "#188038" : "#d93025"}">${esc(r.daysStatus)}</span></td>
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

  bindModeSelector("makeCardBtn", "card");
  bindModeSelector("exportPdfBtn", "pdf");
  bindModeSelector("exportCsvBtn", "csv");
  bindModeSelector("exportJsonBtn", "json");
  ensureUnifiedExportBar();
  syncExportControlsUI();
})();
