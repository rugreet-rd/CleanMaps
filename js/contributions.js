(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, CONFIG, STATE, esc, cleanHandle, pinShareUrl, toast } = CM;

  let activeTabHandle = "all"; // "all" = Organisation + all workers
  let filterFromDate = "";
  let filterToDate = "";
  let lastFilteredRows = [];
  let rowLookupMap = new Map();

  const PLATFORM_META = {
    platformName: "CleanMaps (RuGreeT R&D)",
    website: "https://cleanmaps.rugreet.in",
    websiteLabel: "cleanmaps.rugreet.in",
    tagline: "See your nearby illegal dumping sites, dustbins cleaned or not.",
    subtitle: "A free public plastic and sanitation reporting platform.",
    hq: "Visakhapatnam, Andhra Pradesh, Bharat",
    supportEmail: "support@rugreet.in"
  };

  function isOrgAccount() {
    if (!STATE.currentUser) return false;
    const role = STATE.profilesMap[STATE.currentUser.id]?.role;
    return role === "organization" || role === "government";
  }

  function getOrgProfile() {
    if (!STATE.currentUser) return {};
    return STATE.profilesMap[STATE.currentUser.id] || {};
  }

  function getTeamWorkers() {
    if (!STATE.currentUser) return [];
    const meId = STATE.currentUser.id;
    const myHandle = cleanHandle(getOrgProfile().handle);
    const map = new Map();

    (STATE.orgWorkersList || []).forEach(w => {
      if (w.orgUserId === meId || (myHandle && cleanHandle(w.orgHandle) === myHandle)) {
        const h = cleanHandle(w.fullSubHandle || `${w.subPrefix}.${w.orgHandle}`);
        if (!h) return;
        map.set(h, {
          name: w.workerName || h,
          handle: h,
          email: w.workerEmail || "",
          linkedUserId: w.linkedUserId || null
        });
      }
    });

    Object.entries(STATE.profilesMap).forEach(([uid, p]) => {
      if (p.parentOrgId === meId && p.handle) {
        const h = cleanHandle(p.handle);
        if (!map.has(h)) {
          map.set(h, {
            name: p.displayName || h,
            handle: h,
            email: p.contactEmail || "",
            linkedUserId: uid
          });
        }
      }
    });

    return Array.from(map.values()).sort((a, b) => a.handle.localeCompare(b.handle));
  }

  function getTeamUserIds() {
    const ids = new Set();
    if (!STATE.currentUser) return ids;
    ids.add(STATE.currentUser.id);
    getTeamWorkers().forEach(w => {
      if (w.linkedUserId) ids.add(w.linkedUserId);
    });
    return ids;
  }

  function rowTimestamp(rawTime, fallbackCreated) {
    if (fallbackCreated && Number.isFinite(Number(fallbackCreated))) return Number(fallbackCreated);
    if (rawTime) {
      const parsed = Date.parse(rawTime);
      if (Number.isFinite(parsed)) return parsed;
    }
    return 0;
  }

  function passesDateFilter(ts) {
    if (!filterFromDate && !filterToDate) return true;
    if (!ts) return false;
    const d = new Date(ts);
    if (filterFromDate) {
      const start = new Date(`${filterFromDate}T00:00:00`).getTime();
      if (d.getTime() < start) return false;
    }
    if (filterToDate) {
      const end = new Date(`${filterToDate}T23:59:59.999`).getTime();
      if (d.getTime() > end) return false;
    }
    return true;
  }

  function computeSiteConditionDays(site) {
    if (typeof CM.daysStatusBadge === "function") {
      const tmp = document.createElement("div");
      tmp.innerHTML = CM.daysStatusBadge(site);
      const text = (tmp.textContent || "").trim();
      if (text) return text;
    }

    const latestTs = Math.max(
      rowTimestamp(site.created, site.createdTs),
      ...(site.history || []).map(h => rowTimestamp(h.time, h.created))
    );
    const days = latestTs ? Math.max(0, Math.floor((Date.now() - latestTs) / 86400000)) : 0;
    const label = site.status === "cleaned" ? "Cleaned" : "Not Cleaned";
    return `${label} · ${days}d`;
  }

  function collectFilteredRows() {
    const teamIds = getTeamUserIds();
    const myHandle = cleanHandle(getOrgProfile().handle);
    const rows = [];
    rowLookupMap = new Map();

    const matchesTeam = (byId, byHandle) => {
      if (byId && teamIds.has(byId)) return true;
      const h = cleanHandle(byHandle);
      return Boolean(myHandle && h && (h === myHandle || h.endsWith(`.${myHandle}`)));
    };

    const matchesTab = (byHandle) => {
      if (activeTabHandle === "all") return true;
      return cleanHandle(byHandle) === cleanHandle(activeTabHandle);
    };

    const pushRow = (row) => {
      rows.push(row);
      rowLookupMap.set(row.id, row);
    };

    (STATE.sites || []).forEach(site => {
      const siteTs = rowTimestamp(site.created, site.createdTs);
      const conditionDays = computeSiteConditionDays(site);
      const latStr = Number.isFinite(Number(site.lat)) ? Number(site.lat).toFixed(5) : "0.00000";
      const lngStr = Number.isFinite(Number(site.lng)) ? Number(site.lng).toFixed(5) : "0.00000";
      const shareUrl = typeof pinShareUrl === "function" ? pinShareUrl(site.id) : `${PLATFORM_META.website}?pin=${encodeURIComponent(site.id)}`;

      if (matchesTeam(site.byId, site.byHandle) && matchesTab(site.byHandle) && passesDateFilter(siteTs)) {
        pushRow({
          id: site.id,
          siteId: site.id,
          siteName: site.name,
          locationName: site.name,
          area: site.area || "",
          type: "Pin Created",
          stage: "Pin Created",
          siteCondition: conditionDays,
          status: site.status,
          condition: site.status || "reported",
          by: site.by || "",
          byHandle: cleanHandle(site.byHandle),
          handle: site.byHandle ? `@${cleanHandle(site.byHandle)}` : "@cleanmap",
          lat: latStr,
          lng: lngStr,
          pinLink: shareUrl,
          time: site.created || "",
          ts: siteTs,
          photo: site.photo || "",
          thumb: site.photo || ""
        });
      }

      (site.history || []).forEach(h => {
        if (h.type === "cleanup" && h.stageItems) {
          ["before", "mid", "after"].forEach(stage => {
            const item = h.stageItems[stage];
            if (!item) return;
            const ts = rowTimestamp(item.time, item.created);
            if (matchesTeam(item.byId, item.byHandle) && matchesTab(item.byHandle) && passesDateFilter(ts)) {
              const cond = stage === "after" ? "cleaned" : (site.status || "reported");
              pushRow({
                id: `${h.id}-${stage}`,
                siteId: site.id,
                siteName: site.name,
                locationName: site.name,
                area: site.area || "",
                type: `Cleanup (${stage})`,
                stage: `Cleanup · ${stage}`,
                siteCondition: conditionDays,
                status: stage === "after" ? "cleaned" : "in progress",
                condition: cond,
                by: item.by || "",
                byHandle: cleanHandle(item.byHandle),
                handle: item.byHandle ? `@${cleanHandle(item.byHandle)}` : "@cleanmap",
                lat: latStr,
                lng: lngStr,
                pinLink: shareUrl,
                time: item.time || "",
                ts,
                photo: item.photo || "",
                thumb: item.photo || site.photo || ""
              });
            }
          });
        } else {
          const ts = rowTimestamp(h.time, h.created);
          if (matchesTeam(h.byId, h.byHandle) && matchesTab(h.byHandle) && passesDateFilter(ts)) {
            const cond = h.condition || site.status || "reported";
            pushRow({
              id: h.id,
              siteId: site.id,
              siteName: site.name,
              locationName: site.name,
              area: site.area || "",
              type: "Status Update",
              stage: "Status Update",
              siteCondition: conditionDays,
              status: cond,
              condition: cond,
              by: h.by || "",
              byHandle: cleanHandle(h.byHandle),
              handle: h.byHandle ? `@${cleanHandle(h.byHandle)}` : "@cleanmap",
              lat: latStr,
              lng: lngStr,
              pinLink: shareUrl,
              time: h.time || "",
              ts,
              photo: h.photo || "",
              thumb: h.photo || site.photo || ""
            });
          }
        }
      });
    });

    return rows.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  }

  function getSelectedRowsForExport() {
    const checkedIds = Array.from(document.querySelectorAll(".contrib-row-check:checked"))
      .map(cb => cb.dataset.rowId);
    if (checkedIds.length > 0) {
      return checkedIds.map(id => rowLookupMap.get(id)).filter(Boolean);
    }
    return lastFilteredRows;
  }

  CM.getSelectedContributionRows = function getSelectedContributionRows() {
    const checkedIds = Array.from(document.querySelectorAll(".contrib-row-check:checked"))
      .map(cb => cb.dataset.rowId);
    const maxRows = CONFIG?.MAX_CARD_ROWS || 4;
    if (checkedIds.length > 0) {
      return checkedIds.map(id => rowLookupMap.get(id)).filter(Boolean).slice(0, maxRows);
    }
    return [];
  };

  function buildReportMetadata() {
    const org = getOrgProfile();
    const workers = getTeamWorkers();
    const isSingleWorker = activeTabHandle !== "all";

    const selectedWorkers = isSingleWorker
      ? workers.filter(w => cleanHandle(w.handle) === cleanHandle(activeTabHandle))
      : workers;

    const contractRef = `CM-CN-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${cleanHandle(org.handle || "ORG").toUpperCase().slice(0, 8)}`;

    return {
      contractRef,
      generatedAt: new Date().toLocaleString(),
      dateRange: filterFromDate || filterToDate
        ? `${filterFromDate || "Start"} to ${filterToDate || "Present"}`
        : "All dates",
      platform: PLATFORM_META,
      organisation: {
        name: org.displayName || STATE.currentUser?.user_metadata?.full_name || "Contributor",
        handle: org.handle ? `@${cleanHandle(org.handle)}` : "",
        category: org.orgCategory || org.role || "Individual",
        phone: org.contactPhone || "",
        email: org.contactEmail || STATE.currentUser?.email || "",
        details: org.orgDetails || ""
      },
      scope: isSingleWorker ? `Worker: @${activeTabHandle}` : "Organisation (All Team Uploads)",
      isSingleWorker,
      workers: selectedWorkers
    };
  }

  function downloadBlob(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function exportJson() {
    const rows = getSelectedRowsForExport();
    if (!rows.length) return toast("Select rows or ensure uploads exist to export.");
    const payload = {
      contractNote: buildReportMetadata(),
      records: rows.map(r => ({
        siteName: r.siteName,
        area: r.area,
        type: r.type,
        siteCondition: r.siteCondition,
        status: r.status,
        by: r.by,
        byHandle: r.byHandle ? `@${r.byHandle}` : "",
        time: r.time,
        pinLink: r.pinLink
      }))
    };
    const slug = activeTabHandle === "all" ? "org-team" : activeTabHandle;
    downloadBlob(JSON.stringify(payload, null, 2), `cleanmap-${slug}-contract-note.json`, "application/json");
    toast("JSON contract note downloaded.");
  }

  function exportCsv() {
    const rows = getSelectedRowsForExport();
    if (!rows.length) return toast("Select rows or ensure uploads exist to export.");
    const meta = buildReportMetadata();
    const escCsv = v => `"${String(v ?? "").replace(/"/g, '""')}"`;

    const lines = [
      ["Platform", meta.platform.platformName, "Website", meta.platform.website].map(escCsv).join(","),
      ["Contract Note Ref", meta.contractRef, "Generated", meta.generatedAt].map(escCsv).join(","),
      ["Organisation", meta.organisation.name, meta.organisation.handle].map(escCsv).join(","),
      ["Category", meta.organisation.category, "Contact", [meta.organisation.phone, meta.organisation.email].filter(Boolean).join(" / ")].map(escCsv).join(","),
      ["Address / Details", meta.organisation.details].map(escCsv).join(","),
      ["Scope", meta.scope, "Date Range", meta.dateRange].map(escCsv).join(",")
    ];

    if (meta.workers.length) {
      const label = meta.isSingleWorker ? "Selected Worker" : "Workers Included";
      lines.push([label, meta.workers.map(w => `${w.name} (@${w.handle}) ${w.email}`).join(" | ")].map(escCsv).join(","));
    }

    lines.push("");
    lines.push(["Site Name", "Area / PIN", "Action", "Site Condition", "Status", "Contributor", "Handle", "Date & Time"].map(escCsv).join(","));
    rows.forEach(r => {
      lines.push([r.siteName, r.area, r.type, r.siteCondition, r.status, r.by, r.byHandle ? `@${r.byHandle}` : "", r.time].map(escCsv).join(","));
    });

    const slug = activeTabHandle === "all" ? "org-team" : activeTabHandle;
    downloadBlob(lines.join("\n"), `cleanmap-${slug}-contract-note.csv`, "text/csv;charset=utf-8");
    toast("CSV contract note downloaded.");
  }

  function exportPdf() {
    const rows = getSelectedRowsForExport();
    if (!rows.length) return toast("Select rows or ensure uploads exist to export.");
    const meta = buildReportMetadata();

    const workerHtml = meta.workers.length
      ? meta.workers.map(w =>
          `<li><b>${esc(w.name)}</b> · <code>@${esc(w.handle)}</code>${w.email ? ` · ${esc(w.email)}` : ""}</li>`
        ).join("")
      : `<li>${esc(meta.organisation.name)} (${esc(meta.organisation.handle || "Direct")})</li>`;

    const tableRowsHtml = rows.map(r => `
      <tr>
        <td><b>${esc(r.siteName)}</b>${r.area ? `<br><small>${esc(r.area)}</small>` : ""}</td>
        <td>${esc(r.type)}</td>
        <td>${esc(r.siteCondition)}</td>
        <td>${esc(r.status)}</td>
        <td>${esc(r.by)}<br><small>@${esc(r.byHandle || "—")}</small></td>
        <td>${esc(r.time)}</td>
      </tr>
    `).join("");

    const win = window.open("", "_blank");
    if (!win) return toast("Allow pop-ups to export the PDF contract note.");

    win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Contract Note - ${esc(meta.contractRef)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; color: #202124; padding: 24px; max-width: 980px; margin: 0 auto; }
    .cn-wrap { border: 2px solid #13652c; border-radius: 10px; overflow: hidden; }
    .cn-top { display: flex; justify-content: space-between; gap: 12px; background: #13652c; color: #fff; padding: 14px 18px; }
    .cn-top h1 { margin: 0; font-size: 18px; letter-spacing: 0.4px; }
    .cn-sub { font-size: 11.5px; opacity: 0.92; margin-top: 2px; }
    .cn-meta-grid { display: grid; grid-template-columns: 1.2fr 1fr; border-bottom: 1px solid #dadce0; }
    .cn-cell { padding: 12px 16px; border-right: 1px solid #dadce0; font-size: 12.5px; }
    .cn-cell:last-child { border-right: 0; }
    .cn-label { font-size: 10px; font-weight: 800; text-transform: uppercase; color: #13652c; letter-spacing: 0.6px; margin-bottom: 4px; }
    .cn-workers { padding: 10px 16px; background: #f8fbf9; border-bottom: 1px solid #dadce0; font-size: 12px; }
    .cn-workers ul { margin: 4px 0 0; padding-left: 18px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { border-bottom: 1px solid #dadce0; padding: 8px 10px; text-align: left; vertical-align: top; }
    th { background: #e6f4ea; color: #13652c; font-size: 11px; text-transform: uppercase; }
    .cn-foot { padding: 10px 16px; background: #f1f3f4; font-size: 11px; color: #5f6368; display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  <div class="cn-wrap">
    <div class="cn-top">
      <div>
        <h1>CONTRACT NOTE · PROOF OF WORK LEDGER</h1>
        <div class="cn-sub">${esc(meta.platform.platformName)} · ${esc(meta.platform.tagline)}</div>
      </div>
      <div style="text-align:right;font-size:12px;">
        <div><b>Ref:</b> ${esc(meta.contractRef)}</div>
        <div><b>Date:</b> ${esc(meta.generatedAt)}</div>
      </div>
    </div>

    <div class="cn-meta-grid">
      <div class="cn-cell">
        <div class="cn-label">Organisation / Account Details</div>
        <div><b>${esc(meta.organisation.name)}</b> ${esc(meta.organisation.handle)}</div>
        <div>Category: ${esc(meta.organisation.category)}</div>
        ${meta.organisation.phone || meta.organisation.email ? `<div>Contact: ${esc([meta.organisation.phone, meta.organisation.email].filter(Boolean).join(" · "))}</div>` : ""}
        ${meta.organisation.details ? `<div>Address / Jurisdiction: ${esc(meta.organisation.details)}</div>` : ""}
      </div>
      <div class="cn-cell">
        <div class="cn-label">Statement Summary</div>
        <div><b>Scope:</b> ${esc(meta.scope)}</div>
        <div><b>Period:</b> ${esc(meta.dateRange)}</div>
        <div><b>Total Records:</b> ${rows.length}</div>
        <div><b>Portal:</b> ${esc(meta.platform.websiteLabel)}</div>
      </div>
    </div>

    <div class="cn-workers">
      <div class="cn-label">${meta.isSingleWorker ? "Contributing Worker Details" : "Contributing Workers Included"}</div>
      <ul>${workerHtml}</ul>
    </div>

    <table>
      <thead>
        <tr>
          <th>Site &amp; Area</th>
          <th>Action</th>
          <th>Site Condition</th>
          <th>Status</th>
          <th>Uploaded By</th>
          <th>Timestamp</th>
        </tr>
      </thead>
      <tbody>${tableRowsHtml}</tbody>
    </table>

    <div class="cn-foot">
      <span>${esc(meta.platform.subtitle)}</span>
      <span>${esc(meta.platform.hq)} · ${esc(meta.platform.supportEmail)}</span>
    </div>
  </div>
  <script>window.onload = () => { window.print(); };</script>
</body>
</html>`);
    win.document.close();
  }

  function ensureDownloadActionButton() {
    const bar = document.querySelector(".export-bar");
    if (!bar || $("downloadSelectedBtn")) return;

    const btn = document.createElement("button");
    btn.id = "downloadSelectedBtn";
    btn.type = "button";
    btn.className = "btn primary";
    btn.textContent = "⬇ Download Selected";
    btn.style.touchAction = "manipulation";
    bar.appendChild(btn);

    btn.addEventListener("click", () => {
      const format = $("contribDownloadFormat")?.value || "pdf";
      if (format === "json") return exportJson();
      if (format === "csv") return exportCsv();
      return exportPdf();
    });

    if (!$("contribDownloadFormat")) {
      const sel = document.createElement("select");
      sel.id = "contribDownloadFormat";
      sel.className = "sheet-search";
      sel.style.cssText = "width:auto;margin-top:0;padding:8px 10px;";
      sel.innerHTML = `
        <option value="pdf">PDF Contract Note</option>
        <option value="csv">CSV</option>
        <option value="json">JSON</option>
      `;
      bar.appendChild(sel);
    }
  }

  CM.renderContributionsTable = function renderContributionsTable() {
    const container = $("contributionsTableContainer");
    const countPill = $("contribCountPill");
    if (!container) return;

    ensureDownloadActionButton();

    if (!STATE.currentUser) {
      if (countPill) countPill.textContent = "0";
      lastFilteredRows = [];
      rowLookupMap = new Map();
      container.innerHTML = `<p class="sheet-hint">Sign in under <b>Your Profile</b> to view your recorded pins and updates.</p>`;
      return;
    }

    const showTeamControls = isOrgAccount();
    const workers = showTeamControls ? getTeamWorkers() : [];
    const orgHandle = cleanHandle(getOrgProfile().handle) || "org";

    lastFilteredRows = collectFilteredRows();
    if (countPill) countPill.textContent = String(lastFilteredRows.length);

    const tabsHtml = showTeamControls
      ? `<div class="contrib-worker-tabs" role="tablist" aria-label="Filter by organisation or worker">
          <button type="button" class="contrib-tab ${activeTabHandle === "all" ? "active" : ""}" data-tab-handle="all">
            🏢 Org (@${esc(orgHandle)})
          </button>
          ${workers.map(w => `
            <button type="button" class="contrib-tab ${cleanHandle(activeTabHandle) === cleanHandle(w.handle) ? "active" : ""}" data-tab-handle="${esc(w.handle)}">
              @${esc(w.handle)}
            </button>
          `).join("")}
        </div>`
      : "";

    const dateFilterHtml = `
      <div class="contrib-date-bar">
        <label>From <input type="date" id="contribDateFrom" value="${esc(filterFromDate)}" /></label>
        <label>To <input type="date" id="contribDateTo" value="${esc(filterToDate)}" /></label>
        <button type="button" id="contribClearDatesBtn" class="btn light">Clear</button>
      </div>
    `;

    const tableHtml = !lastFilteredRows.length
      ? `<p class="sheet-hint">No uploads match this selection or date range.</p>`
      : `<table class="contrib-table">
          <thead>
            <tr>
              <th><input type="checkbox" id="contribSelectAll" /></th>
              <th>Photo</th>
              <th>Site &amp; Action</th>
              <th>Site Condition</th>
              <th>By (@handle)</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            ${lastFilteredRows.map(r => `
              <tr>
                <td><input type="checkbox" class="contrib-row-check" data-row-id="${esc(r.id)}" /></td>
                <td>${r.photo ? `<img class="contrib-thumb" src="${esc(r.photo)}" alt="" />` : "—"}</td>
                <td><b>${esc(r.siteName)}</b><br><small>${esc(r.type)} · ${esc(r.time || "")}</small></td>
                <td><small>${esc(r.siteCondition)}</small></td>
                <td>${esc(r.by || "—")}<br><code>@${esc(r.byHandle || "—")}</code></td>
                <td>${esc(r.status || "")}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>`;

    container.innerHTML = `${tabsHtml}${dateFilterHtml}${tableHtml}`;

    container.querySelectorAll(".contrib-tab").forEach(btn => {
      btn.addEventListener("click", () => {
        activeTabHandle = btn.dataset.tabHandle || "all";
        CM.renderContributionsTable();
      });
    });

    $("contribDateFrom")?.addEventListener("change", e => {
      filterFromDate = e.target.value;
      CM.renderContributionsTable();
    });
    $("contribDateTo")?.addEventListener("change", e => {
      filterToDate = e.target.value;
      CM.renderContributionsTable();
    });
    $("contribClearDatesBtn")?.addEventListener("click", () => {
      filterFromDate = "";
      filterToDate = "";
      CM.renderContributionsTable();
    });
    $("contribSelectAll")?.addEventListener("change", e => {
      container.querySelectorAll(".contrib-row-check").forEach(cb => {
        cb.checked = e.target.checked;
      });
    });
  };

  $("exportJsonBtn")?.addEventListener("click", exportJson);
  $("exportCsvBtn")?.addEventListener("click", exportCsv);
  $("exportPdfBtn")?.addEventListener("click", exportPdf);

  CM.getActiveContributionRows = () => lastFilteredRows;
})();
