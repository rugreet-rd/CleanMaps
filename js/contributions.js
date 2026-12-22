(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $, STATE, esc, cleanHandle, toast } = CM;

  let activeTabHandle = "all"; // "all" = Organisation + all workers
  let filterFromDate = "";
  let filterToDate = "";
  let lastFilteredRows = [];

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

    // From organization_workers table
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

    // Include any linked workers in profilesMap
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

  function collectFilteredRows() {
    const teamIds = getTeamUserIds();
    const myHandle = cleanHandle(getOrgProfile().handle);
    const rows = [];

    const matchesTeam = (byId, byHandle) => {
      if (byId && teamIds.has(byId)) return true;
      const h = cleanHandle(byHandle);
      return Boolean(myHandle && h && (h === myHandle || h.endsWith(`.${myHandle}`)));
    };

    const matchesTab = (byHandle) => {
      if (activeTabHandle === "all") return true;
      return cleanHandle(byHandle) === cleanHandle(activeTabHandle);
    };

    (STATE.sites || []).forEach(site => {
      const siteTs = rowTimestamp(site.created, site.createdTs);
      if (matchesTeam(site.byId, site.byHandle) && matchesTab(site.byHandle) && passesDateFilter(siteTs)) {
        rows.push({
          id: site.id,
          siteId: site.id,
          siteName: site.name,
          area: site.area || "",
          type: "Pin Created",
          status: site.status,
          by: site.by || "",
          byHandle: cleanHandle(site.byHandle),
          time: site.created || "",
          ts: siteTs,
          photo: site.photo || ""
        });
      }

      (site.history || []).forEach(h => {
        if (h.type === "cleanup" && h.stageItems) {
          ["before", "mid", "after"].forEach(stage => {
            const item = h.stageItems[stage];
            if (!item) return;
            const ts = rowTimestamp(item.time, item.created);
            if (matchesTeam(item.byId, item.byHandle) && matchesTab(item.byHandle) && passesDateFilter(ts)) {
              rows.push({
                id: `${h.id}-${stage}`,
                siteId: site.id,
                siteName: site.name,
                area: site.area || "",
                type: `Cleanup (${stage})`,
                status: stage === "after" ? "cleaned" : "in progress",
                by: item.by || "",
                byHandle: cleanHandle(item.byHandle),
                time: item.time || "",
                ts,
                photo: item.photo || ""
              });
            }
          });
        } else {
          const ts = rowTimestamp(h.time, h.created);
          if (matchesTeam(h.byId, h.byHandle) && matchesTab(h.byHandle) && passesDateFilter(ts)) {
            rows.push({
              id: h.id,
              siteId: site.id,
              siteName: site.name,
              area: site.area || "",
              type: "Status Update",
              status: h.condition || "",
              by: h.by || "",
              byHandle: cleanHandle(h.byHandle),
              time: h.time || "",
              ts,
              photo: h.photo || ""
            });
          }
        }
      });
    });

    return rows.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  }

  function getSelectedRowsForExport() {
    const checkedIds = new Set(
      Array.from(document.querySelectorAll(".contrib-row-check:checked")).map(cb => cb.dataset.rowId)
    );
    if (checkedIds.size > 0) {
      return lastFilteredRows.filter(r => checkedIds.has(r.id));
    }
    return lastFilteredRows;
  }

  function buildReportMetadata() {
    const org = getOrgProfile();
    const workers = getTeamWorkers();
    const isSingleWorker = activeTabHandle !== "all";

    const selectedWorkers = isSingleWorker
      ? workers.filter(w => cleanHandle(w.handle) === cleanHandle(activeTabHandle))
      : workers;

    return {
      generatedAt: new Date().toLocaleString(),
      dateRange: filterFromDate || filterToDate
        ? `${filterFromDate || "Start"} to ${filterToDate || "Present"}`
        : "All dates",
      organisation: {
        name: org.displayName || "Organisation",
        handle: org.handle ? `@${cleanHandle(org.handle)}` : "",
        category: org.orgCategory || org.role || "",
        phone: org.contactPhone || "",
        email: org.contactEmail || STATE.currentUser?.email || "",
        details: org.orgDetails || ""
      },
      scope: isSingleWorker ? `Worker: @${activeTabHandle}` : "Organisation (All Team Uploads)",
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
    if (!rows.length) return toast("No rows to export.");
    const payload = {
      report: buildReportMetadata(),
      records: rows.map(r => ({
        siteName: r.siteName,
        area: r.area,
        type: r.type,
        status: r.status,
        by: r.by,
        byHandle: r.byHandle ? `@${r.byHandle}` : "",
        time: r.time
      }))
    };
    const slug = activeTabHandle === "all" ? "org-team" : activeTabHandle;
    downloadBlob(JSON.stringify(payload, null, 2), `cleanmap-${slug}-report.json`, "application/json");
    toast("JSON report downloaded.");
  }

  function exportCsv() {
    const rows = getSelectedRowsForExport();
    if (!rows.length) return toast("No rows to export.");
    const meta = buildReportMetadata();
    const escCsv = v => `"${String(v ?? "").replace(/"/g, '""')}"`;

    const lines = [
      ["Organisation", meta.organisation.name, meta.organisation.handle].map(escCsv).join(","),
      ["Category", meta.organisation.category].map(escCsv).join(","),
      ["Contact", meta.organisation.phone, meta.organisation.email].map(escCsv).join(","),
      ["Address / Details", meta.organisation.details].map(escCsv).join(","),
      ["Scope", meta.scope, "Date Range", meta.dateRange].map(escCsv).join(",")
    ];

    if (meta.workers.length) {
      lines.push(["Workers", meta.workers.map(w => `${w.name} (@${w.handle}) ${w.email}`).join(" | ")].map(escCsv).join(","));
    }

    lines.push("");
    lines.push(["Site Name", "Area / PIN", "Action", "Status", "Contributor", "Handle", "Date & Time"].map(escCsv).join(","));
    rows.forEach(r => {
      lines.push([r.siteName, r.area, r.type, r.status, r.by, r.byHandle ? `@${r.byHandle}` : "", r.time].map(escCsv).join(","));
    });

    const slug = activeTabHandle === "all" ? "org-team" : activeTabHandle;
    downloadBlob(lines.join("\n"), `cleanmap-${slug}-report.csv`, "text/csv;charset=utf-8");
    toast("CSV report downloaded.");
  }

  function exportPdf() {
    const rows = getSelectedRowsForExport();
    if (!rows.length) return toast("No rows to export.");
    const meta = buildReportMetadata();

    const workerHtml = meta.workers.length
      ? meta.workers.map(w =>
          `<li><b>${esc(w.name)}</b> · <code>@${esc(w.handle)}</code>${w.email ? ` · ${esc(w.email)}` : ""}</li>`
        ).join("")
      : `<li>No linked workers listed.</li>`;

    const tableRowsHtml = rows.map(r => `
      <tr>
        <td>${esc(r.siteName)}${r.area ? `<br><small>${esc(r.area)}</small>` : ""}</td>
        <td>${esc(r.type)}</td>
        <td>${esc(r.status)}</td>
        <td>${esc(r.by)}<br><small>@${esc(r.byHandle || "—")}</small></td>
        <td>${esc(r.time)}</td>
      </tr>
    `).join("");

    const win = window.open("", "_blank");
    if (!win) return toast("Allow pop-ups to export the PDF report.");

    win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>CleanMaps Progress Report - ${esc(meta.organisation.name)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; color: #202124; padding: 24px; max-width: 960px; margin: 0 auto; }
    .header-box { border: 1px solid #dadce0; border-radius: 10px; padding: 14px 16px; margin-bottom: 16px; background: #f8fbf9; }
    h1 { margin: 0 0 6px; font-size: 20px; color: #13652c; }
    h2 { margin: 14px 0 6px; font-size: 14px; }
    p { margin: 3px 0; font-size: 13px; }
    ul { margin: 4px 0 0; padding-left: 18px; font-size: 12.5px; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 12px; }
    th, td { border: 1px solid #dadce0; padding: 7px 8px; text-align: left; vertical-align: top; }
    th { background: #e6f4ea; color: #13652c; }
    @media print { button { display: none; } }
  </style>
</head>
<body>
  <div class="header-box">
    <h1>${esc(meta.organisation.name)} ${esc(meta.organisation.handle)}</h1>
    ${meta.organisation.category ? `<p><b>Category:</b> ${esc(meta.organisation.category)}</p>` : ""}
    ${meta.organisation.phone || meta.organisation.email ? `<p><b>Contact:</b> ${esc([meta.organisation.phone, meta.organisation.email].filter(Boolean).join(" · "))}</p>` : ""}
    ${meta.organisation.details ? `<p><b>Address / Jurisdiction:</b> ${esc(meta.organisation.details)}</p>` : ""}
    <p><b>Report Scope:</b> ${esc(meta.scope)} · <b>Date Range:</b> ${esc(meta.dateRange)} · <b>Generated:</b> ${esc(meta.generatedAt)}</p>
    <h2>${activeTabHandle === "all" ? "Workers Included" : "Selected Worker Details"}</h2>
    <ul>${workerHtml}</ul>
  </div>

  <table>
    <thead>
      <tr>
        <th>Site &amp; Area</th>
        <th>Action</th>
        <th>Status</th>
        <th>Uploaded By</th>
        <th>Date &amp; Time</th>
      </tr>
    </thead>
    <tbody>${tableRowsHtml}</tbody>
  </table>

  <script>window.onload = () => { window.print(); };</script>
</body>
</html>`);
    win.document.close();
  }

  CM.renderContributionsTable = function renderContributionsTable() {
    const container = $("contributionsTableContainer");
    const countPill = $("contribCountPill");
    if (!container) return;

    if (!STATE.currentUser) {
      if (countPill) countPill.textContent = "0";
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
