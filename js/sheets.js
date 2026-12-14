(() => {
  "use strict";

  const CM = window.CleanMap;
  const { $ } = CM;

  const ALL_SHEET_IDS = [
    "createPinSheet",
    "orgsSheet",
    "siteDetailSheet",
    "aboutSheet",
    "contributionsSheet",
    "profileSheet"
  ];

  // Sheets that keep the map unobstructed at half height by default
  const HALF_SCREEN_SHEETS = new Set(["createPinSheet"]);

  let activeDrag = null;

  CM.openSheet = function openSheet(sheetId, customVh = null) {
    const target = $(sheetId);
    if (!target) return;

    ALL_SHEET_IDS.forEach(id => {
      if (id !== sheetId) {
        const other = $(id);
        if (other) other.classList.add("hidden");
      }
    });

    const defaultVh = Number(target.dataset.defaultVh || (HALF_SCREEN_SHEETS.has(sheetId) ? 50 : 68));
    target.style.height = `${customVh ?? defaultVh}dvh`;
    target.classList.toggle("half-sheet", (customVh ?? defaultVh) <= 52);
    target.classList.remove("hidden");

    const backdrop = $("sheetBackdrop");
    if (backdrop) {
      backdrop.classList.toggle("hidden", HALF_SCREEN_SHEETS.has(sheetId));
    }

    // Highlight matching bottom nav button if applicable
    document.querySelectorAll(".nav-tab[data-open-sheet]").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.openSheet === sheetId);
    });
  };

  CM.closeSheet = function closeSheet(sheetId) {
    const target = $(sheetId);
    if (!target) return;
    target.classList.add("hidden");
    target.style.height = "";

    const anyOpen = ALL_SHEET_IDS.some(id => {
      const el = $(id);
      return el && !el.classList.contains("hidden");
    });

    const backdrop = $("sheetBackdrop");
    if (backdrop && !anyOpen) {
      backdrop.classList.add("hidden");
    }

    document.querySelectorAll(".nav-tab[data-open-sheet]").forEach(btn => {
      btn.classList.remove("active");
    });

    if (sheetId === "createPinSheet" && typeof CM.cancelDraftPin === "function") {
      CM.cancelDraftPin(true);
    }
  };

  CM.closeAllSheets = function closeAllSheets() {
    ALL_SHEET_IDS.forEach(id => CM.closeSheet(id));
  };

  function setupDragHandlers() {
    document.querySelectorAll(".sheet-drag-zone[data-drag-target]").forEach(zone => {
      zone.addEventListener("pointerdown", e => {
        if (e.target.closest("button")) return;
        const sheetId = zone.dataset.dragTarget;
        const sheet = $(sheetId);
        if (!sheet || sheet.classList.contains("hidden")) return;

        zone.setPointerCapture(e.pointerId);
        sheet.classList.add("dragging");
        activeDrag = {
          sheetId,
          sheet,
          startY: e.clientY,
          startHeightPx: sheet.getBoundingClientRect().height
        };
      });

      zone.addEventListener("pointermove", e => {
        if (!activeDrag || activeDrag.sheetId !== zone.dataset.dragTarget) return;
        const deltaY = activeDrag.startY - e.clientY; // Dragging up increases height
        const viewportH = window.innerHeight || document.documentElement.clientHeight;
        const minPx = viewportH * 0.25;
        const maxPx = viewportH * 0.90;
        const nextPx = Math.max(minPx, Math.min(maxPx, activeDrag.startHeightPx + deltaY));
        activeDrag.sheet.style.height = `${nextPx}px`;
      });

      const finishDrag = e => {
        if (!activeDrag || activeDrag.sheetId !== zone.dataset.dragTarget) return;
        const { sheetId, sheet } = activeDrag;
        sheet.classList.remove("dragging");
        const viewportH = window.innerHeight || document.documentElement.clientHeight;
        const currentVh = (sheet.getBoundingClientRect().height / viewportH) * 100;

        // Dismiss if dragged below 28% viewport height; otherwise snap cleanly
        if (currentVh < 28) {
          CM.closeSheet(sheetId);
        } else if (currentVh > 78) {
          sheet.style.height = "86dvh";
        } else if (currentVh < 54 && sheetId === "createPinSheet") {
          sheet.style.height = "50dvh";
        } else {
          sheet.style.height = `${Math.round(currentVh)}dvh`;
        }

        if (zone.hasPointerCapture(e.pointerId)) {
          zone.releasePointerCapture(e.pointerId);
        }
        activeDrag = null;
      };

      zone.addEventListener("pointerup", finishDrag);
      zone.addEventListener("pointercancel", finishDrag);
    });
  }

  // Close buttons & backdrop
  document.querySelectorAll("[data-close-sheet]").forEach(btn => {
    btn.addEventListener("click", () => CM.closeSheet(btn.dataset.closeSheet));
  });

  const backdrop = $("sheetBackdrop");
  if (backdrop) {
    backdrop.addEventListener("click", () => CM.closeAllSheets());
  }

  // Bottom Navigation Tabs (About CleanMaps, Your Contributions, Your Profile)
  document.querySelectorAll(".nav-tab[data-open-sheet]").forEach(tab => {
    tab.addEventListener("click", async () => {
      const targetId = tab.dataset.openSheet;
      if (targetId === "profileSheet" && typeof CM.prepareProfileSheet === "function") {
        await CM.prepareProfileSheet();
      }
      if (targetId === "contributionsSheet" && typeof CM.renderContributionsTable === "function") {
        CM.renderContributionsTable();
      }
      CM.openSheet(targetId);
    });
  });

  setupDragHandlers();
})();
