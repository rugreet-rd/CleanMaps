(() => {
  "use strict";

  const CM = window.CleanMap;
  const { STATE, esc } = CM;

  const DAY_MS = 86400000;

  function eventTimestamp(item) {
    if (item?.created && Number.isFinite(Number(item.created))) return Number(item.created);
    if (item?.time) {
      const parsed = Date.parse(item.time);
      if (Number.isFinite(parsed)) return parsed;
    }
    return 0;
  }

  function bucketByDay(timestamps, daysWindow = 30) {
    const now = Date.now();
    const start = now - daysWindow * DAY_MS;
    const buckets = new Array(daysWindow).fill(0);

    timestamps.forEach(ts => {
      if (!Number.isFinite(ts) || ts < start || ts > now) return;
      const idx = Math.min(daysWindow - 1, Math.floor((ts - start) / DAY_MS));
      buckets[idx] += 1;
    });

    return buckets;
  }

  function svgBars(values, strokeClass) {
    const max = Math.max(1, ...values);
    const w = 96;
    const h = 24;
    const gap = 1;
    const barW = Math.max(2, (w - gap * (values.length - 1)) / values.length);

    const rects = values
      .map((v, i) => {
        const bh = Math.max(2, Math.round((v / max) * (h - 2)));
        const x = (i * (barW + gap)).toFixed(1);
        const y = (h - bh).toFixed(1);
        return `<rect x="${x}" y="${y}" width="${barW.toFixed(1)}" height="${bh}" rx="1" />`;
      })
      .join("");

    return `<svg class="metric-chart ${strokeClass}" viewBox="0 0 ${w} ${h}" aria-hidden="true">${rects}</svg>`;
  }

  CM.siteCycleCounts = function siteCycleCounts(site) {
    let state = "reported";
    let cleanedCount = 0;
    let repollutedCount = 0;
    const cleanedTimes = [];
    const repollutedTimes = [];

    const events = (site?.history || [])
      .slice()
      .sort((a, b) => eventTimestamp(a) - eventTimestamp(b));

    events.forEach(h => {
      const ts = eventTimestamp(h);
      let nextState = null;

      if (h.type === "cleanup") {
        const hasAfterPhoto = Boolean(h.stageItems?.after?.photo || h.stages?.after);
        if (hasAfterPhoto || h.condition === "cleaned") {
          nextState = "cleaned";
        }
      } else {
        nextState = h.condition === "cleaned" ? "cleaned" : "reported";
      }

      if (!nextState) return;

      if (state === "reported" && nextState === "cleaned") {
        cleanedCount += 1;
        if (ts) cleanedTimes.push(ts);
        state = "cleaned";
      } else if (state === "cleaned" && nextState === "reported") {
        repollutedCount += 1;
        if (ts) repollutedTimes.push(ts);
        state = "reported";
      }
    });

    return { cleanedCount, repollutedCount, cleanedTimes, repollutedTimes };
  };

  CM.computeSiteMetrics = function computeSiteMetrics(site) {
    const cycle = CM.siteCycleCounts(site);
    const createdTs = Number(site?.createdTs) || eventTimestamp(site) || Date.now();
    const history = site?.history || [];

    const lastCleanedEvent = history
      .slice()
      .sort((a, b) => eventTimestamp(b) - eventTimestamp(a))
      .find(h => h.condition === "cleaned" || h.stageItems?.after?.photo || h.stages?.after);

    const anchorTs = site?.status === "cleaned"
      ? eventTimestamp(lastCleanedEvent) || createdTs
      : createdTs;

    const daysInCurrentState = Math.max(0, Math.floor((Date.now() - anchorTs) / DAY_MS));

    const agingBuckets = bucketByDay(
      history.map(eventTimestamp).filter(Boolean),
      14
    );

    return {
      ...cycle,
      daysInCurrentState,
      agingChart: svgBars(agingBuckets, "chart-age"),
      cleanedChart: svgBars(bucketByDay(cycle.cleanedTimes, 30), "chart-cleaned"),
      repollutedChart: svgBars(bucketByDay(cycle.repollutedTimes, 30), "chart-repolluted")
    };
  };

  CM.renderMetricCards = function renderMetricCards(site) {
    const m = CM.computeSiteMetrics(site);
    const isDustbin = site.category === "dustbin";
    const ageLabel = site.status === "cleaned"
      ? "Days Since Clean"
      : isDustbin
        ? "Days Since Service"
        : "Days Not Cleaned";

    const catClass = isDustbin ? "metric-dustbin" : "metric-illegal";
    const catText = esc(CM.LABELS?.[site.category] || site.category);

    return `
      <div class="site-metrics-grid">
        <div class="metric-card metric-card-age">
          <div class="metric-card-top">
            <span class="metric-label">${ageLabel}</span>
            <b class="metric-value">${m.daysInCurrentState}d</b>
          </div>
          ${m.agingChart}
        </div>
        <div class="metric-card metric-card-cleaned">
          <div class="metric-card-top">
            <span class="metric-label">Times Cleaned</span>
            <b class="metric-value">${m.cleanedCount}</b>
          </div>
          ${m.cleanedChart}
        </div>
        <div class="metric-card metric-card-repolluted">
          <div class="metric-card-top">
            <span class="metric-label">Repolluted</span>
            <b class="metric-value">${m.repollutedCount}</b>
          </div>
          ${m.repollutedChart}
        </div>
      </div>
      <div class="site-category-row">
        <span class="metric-pill ${catClass}">${catText}</span>
        ${typeof CM.daysStatusBadge === "function" ? CM.daysStatusBadge(site) : ""}
      </div>
    `;
  };

  void STATE;
})();
