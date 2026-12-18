<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>CleanMaps — Repollution & Cleaned Counter</title>
  <script src="https://cdn.maptiler.com/maptiler-sdk-js/v4.1.0/maptiler-sdk.umd.min.js"></script>
  <link href="https://cdn.maptiler.com/maptiler-sdk-js/v4.1.0/maptiler-sdk.css" rel="stylesheet" />
  <style>
    body { margin: 0; padding: 0; font-family: system-ui, -apple-system, sans-serif; }
    #map { position: absolute; top: 0; bottom: 0; width: 100%; }

    .cm-popup { min-width: 220px; font-size: 13px; line-height: 1.45; color: #1f2937; }
    .cm-popup h3 { margin: 0 0 6px; font-size: 14px; }
    .cm-badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
      margin-bottom: 6px;
    }
    .cm-red { background: #fee2e2; color: #991b1b; }
    .cm-green { background: #dcfce7; color: #166534; }
    .cm-stats {
      border-top: 1px solid #e5e7eb;
      margin-top: 6px;
      padding-top: 6px;
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 6px;
      font-size: 12px;
    }
    .cm-stat-box {
      background: #f9fafb;
      border: 1px solid #e5e7eb;
      border-radius: 6px;
      padding: 4px 6px;
    }
    .cm-stat-box strong { display: block; font-size: 13px; }
    .cm-actions { display: flex; gap: 6px; margin-top: 8px; }
    .cm-btn {
      flex: 1;
      border: none;
      border-radius: 6px;
      padding: 6px 8px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    .cm-btn-clean { background: #16a34a; color: #fff; }
    .cm-btn-dirty { background: #dc2626; color: #fff; }
  </style>
</head>
<body>
  <div id="map"></div>

  <script>
    maptilersdk.config.apiKey = 'YOUR_MAPTILER_API_KEY';

    const map = new maptilersdk.Map({
      container: 'map',
      style: 'basic',
      center: [82.7785, 18.1806], // Hukumpeta / ASR area
      zoom: 12
    });

    /**
     * Exact state-transition counter:
     * - Initial pin = State 0 (not cleaned / reported)
     * - Only counts a transition:
     *     reported -> cleaned   : cleanedCount++
     *     cleaned  -> reported  : repollutedCount++
     * - Consecutive same-state updates do NOT increment counters.
     */
    function computePinMetrics(site) {
      let currentState = 'reported'; // State 0 at pin creation
      let cleanedCount = 0;
      let repollutedCount = 0;
      let lastStateChangeTs = site.createdTs || Date.now();

      // Sort history oldest -> newest before walking transitions
      const sortedHistory = [...(site.history || [])].sort(
        (a, b) => (a.timestamp || 0) - (b.timestamp || 0)
      );

      for (const h of sortedHistory) {
        const nextState =
          h.type === 'cleanup' || h.condition === 'cleaned'
            ? 'cleaned'
            : 'reported';

        if (currentState === 'reported' && nextState === 'cleaned') {
          cleanedCount += 1;
          currentState = 'cleaned';
          lastStateChangeTs = h.timestamp || lastStateChangeTs;
        } else if (currentState === 'cleaned' && nextState === 'reported') {
          repollutedCount += 1;
          currentState = 'reported';
          lastStateChangeTs = h.timestamp || lastStateChangeTs;
        }
        // Same state (reported -> reported or cleaned -> cleaned): no counter change
      }

      const daysSince = Math.max(
        0,
        Math.floor((Date.now() - lastStateChangeTs) / 86400000)
      );
      const dayLabel = daysSince === 1 ? '1 day' : `${daysSince} days`;
      const daysText =
        currentState === 'cleaned'
          ? `Cleaned ${dayLabel} ago`
          : `Not cleaned (${dayLabel})`;

      return {
        currentState,
        cleanedCount,
        repollutedCount,
        daysSince,
        daysText
      };
    }

    // Sample pin (State 0 + updates to verify the transition rule)
    const samplePins = [
      {
        id: 'pin-1',
        name: 'Main Road Bus Stand Corner',
        lng: 82.7785,
        lat: 18.1806,
        createdTs: Date.now() - 10 * 86400000, // Created 10 days ago (State 0)
        history: [
          // Still reported -> ignored by repollutedCount
          { condition: 'reported', timestamp: Date.now() - 8 * 86400000 },
          // 1st cleaned -> cleanedCount = 1
          { condition: 'cleaned', timestamp: Date.now() - 6 * 86400000 },
          // Back to not cleaned -> repollutedCount = 1
          { condition: 'reported', timestamp: Date.now() - 3 * 86400000 },
          // Another not cleaned -> STILL repollutedCount = 1
          { condition: 'reported', timestamp: Date.now() - 1 * 86400000 }
        ]
      }
    ];

    function buildPopupHtml(site) {
      const m = computePinMetrics(site);
      const isClean = m.currentState === 'cleaned';
      return `
        <div class="cm-popup">
          <h3>${site.name}</h3>
          <span class="cm-badge ${isClean ? 'cm-green' : 'cm-red'}">
            ${isClean ? 'CLEANED' : 'NOT CLEANED'}
          </span>
          <div><b>Status Duration:</b> ${m.daysText}</div>
          <div class="cm-stats">
            <div class="cm-stat-box">
              <span>Times Cleaned</span>
              <strong>${m.cleanedCount}</strong>
            </div>
            <div class="cm-stat-box">
              <span>Times Repolluted</span>
              <strong>${m.repollutedCount}</strong>
            </div>
          </div>
          <div class="cm-actions">
            <button class="cm-btn cm-btn-clean" onclick="addUpdate('${site.id}', 'cleaned')">
              Mark Cleaned
            </button>
            <button class="cm-btn cm-btn-dirty" onclick="addUpdate('${site.id}', 'reported')">
              Mark Not Cleaned
            </button>
          </div>
        </div>
      `;
    }

    const markersById = {};

    function renderPin(site) {
      const m = computePinMetrics(site);
      const color = m.currentState === 'cleaned' ? '#16a34a' : '#dc2626';

      if (markersById[site.id]) {
        markersById[site.id].remove();
      }

      const popup = new maptilersdk.Popup({ offset: 25 }).setHTML(buildPopupHtml(site));
      const marker = new maptilersdk.Marker({ color })
        .setLngLat([site.lng, site.lat])
        .setPopup(popup)
        .addTo(map);

      markersById[site.id] = marker;
      return marker;
    }

    window.addUpdate = function (siteId, condition) {
      const site = samplePins.find(p => p.id === siteId);
      if (!site) return;
      site.history.push({ condition, timestamp: Date.now() });
      const marker = renderPin(site);
      marker.togglePopup();
    };

    samplePins.forEach(renderPin);
  </script>
</body>
</html>
