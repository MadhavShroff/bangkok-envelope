/**
 * Real Behavioral UI/UX Integration Test Suite (Desktop 1440x900 + Mobile 390x844)
 *
 * Tests actual user-visible browser behavior against the live production Next.js server:
 *   1. Security & data-protection HTTP gate (404 static GIS, 403 unsigned API/tiles, headers)
 *   2. Unified Gestalt control dock collapse/expand & viewport occlusion budget (<4% collapsed)
 *   3. Configurable on-screen control group visibility + localStorage persistence
 *   4. Info / Legend modal (?) content & Escape-key close behavior
 *   5. Real desktop hover behaviors:
 *      - Control button computed-style hover delta
 *      - Cursor-tracking map tooltip over real BMA parcels & buildings
 *      - Tooltip follows mouse movement & stays clamped inside canvas
 *      - Tooltip vanishes cleanly on mouseleave
 *      - Plot vertex handle hover style feedback
 *   6. Underground Rail (U/G RAIL) toggle + automatic X-Ray ground opacity drop & restore
 *   7. Official BMA 1:1000 City Map Overlay (BMA MAP) live PNG tile delivery via /api/bma-map-tile
 *   8. 4 unique architectural concepts (no duplicates), Pro-Forma modal, & Isolated 3D turntable
 *   9. Responsive Mobile (390x844) layout: zero horizontal overflow, collapsed dock default,
 *      >=70% map height budget, and bottom tab switching without losing WebGL state
 *  10. Zero console errors, zero uncaught page errors across desktop & mobile
 */
import assert from "assert";
import fs from "fs";
import path from "path";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const BASE_URL = process.env.E2E_BASE_URL || "http://127.0.0.1:3456";
const SHOTS_DIR = path.join(process.cwd(), "public/review-shots");
const CAPTURE_SHOTS = process.env.CAPTURE_SHOTS === "1";

fs.mkdirSync(SHOTS_DIR, { recursive: true });

function pass(name, detail = "") {
  console.log(`  ✓ ${name}${detail ? ` — ${detail}` : ""}`);
}

async function run() {
  console.log(`\nRunning Behavioral UI/UX Integration Suite against ${BASE_URL}\n`);

  // =========================================================================
  // 1. REAL SECURITY & DATA-PROTECTION HTTP GATE
  // =========================================================================
  {
    for (const p of [
      "/data/bma-buildings-2569.geojson",
      "/data/tao-poon-underground.geojson",
      "/data/tao-poon-mobility.geojson",
      "/data/bma-parcels-taopoon.geojson",
    ]) {
      const r = await fetch(`${BASE_URL}${p}`);
      assert.strictEqual(r.status, 404, `Expected 404 for raw static GIS ${p}, got ${r.status}`);
    }
    const rPack = await fetch(`${BASE_URL}/api/scene-pack?layer=underground`);
    assert.strictEqual(rPack.status, 403, `Expected 403 for unsigned /api/scene-pack, got ${rPack.status}`);

    const rTile = await fetch(`${BASE_URL}/api/bma-map-tile?bbox=11190000,1551000,11192000,1553000`);
    assert.strictEqual(rTile.status, 403, `Expected 403 for naked /api/bma-map-tile, got ${rTile.status}`);

    const rHome = await fetch(`${BASE_URL}/`);
    assert.strictEqual(rHome.status, 200);
    assert.strictEqual(rHome.headers.get("x-frame-options"), "DENY");
    assert.strictEqual(rHome.headers.get("x-content-type-options"), "nosniff");
    assert.ok((rHome.headers.get("content-security-policy") || "").includes("frame-ancestors 'none'"));
    pass("1. Security & Data-Protection Gate", "404 raw GIS · 403 unsigned APIs · DENY/CSP headers");
  }

  const browser = await chromium.launch({
    headless: true,
    args: [
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-webgl",
      "--ignore-gpu-blocklist",
      "--no-sandbox",
    ],
  });

  const allConsoleErrors = [];
  const allPageErrors = [];

  try {
    // =======================================================================
    // DESKTOP BEHAVIORAL SUITE (1440x900)
    // =======================================================================
    const dCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await dCtx.newPage();
    page.on("console", (msg) => {
      if (msg.type() === "error") allConsoleErrors.push(`[desktop] ${msg.text()}`);
    });
    page.on("pageerror", (err) => allPageErrors.push(`[desktop] ${err.message}`));

    await page.goto(BASE_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForSelector('[data-testid="map-loading-overlay"]', {
      state: "detached",
      timeout: 45000,
    });
    await page.waitForTimeout(1800);

    // Pause continuous animation if capturing static screenshots, then re-enable
    const canvasBox = await page.locator('[data-testid="bangkok-3d-canvas"]').boundingBox();
    assert.ok(canvasBox && canvasBox.width > 500 && canvasBox.height > 600, "Desktop 3D canvas must mount cleanly");

    // -----------------------------------------------------------------------
    // 2. UNIFIED GESTALT DOCK & VIEWPORT OCCLUSION BUDGET
    // -----------------------------------------------------------------------
    {
      const dockLoc = page.locator('[data-testid="viewport-control-dock"]');
      assert.strictEqual(await dockLoc.count(), 1, "Must have exactly ONE unified control dock");

      // Default collapsed on 1440px -> verify collapsed pill takes < 4% of canvas!
      assert.strictEqual(
        await page.locator('[data-testid="dock-panel"]').count(),
        0,
        "Dock should default collapsed on 1440px laptop screens to keep >=96% of 3D canvas open"
      );
      const collapsedBox = await dockLoc.boundingBox();
      assert.ok(collapsedBox, "Collapsed dock must have bounding box");
      assert.ok(
        collapsedBox.x + collapsedBox.width >= canvasBox.x + canvasBox.width - 30,
        "Unified dock must anchor cleanly at top-right"
      );
      const canvasArea = canvasBox.width * canvasBox.height;
      const collapsedRatio = (collapsedBox.width * collapsedBox.height) / canvasArea;
      assert.ok(
        collapsedRatio < 0.04,
        `Collapsed dock took ${(collapsedRatio * 100).toFixed(2)}% of canvas (must be < 4%)`
      );

      // Capture clean unobstructed desktop hero screenshot!
      if (CAPTURE_SHOTS) {
        await page.screenshot({
          path: path.join(SHOTS_DIR, "01-v02-taopoon-p36-hero.png"),
          animations: "disabled",
        });
      }

      // Click TOOLS to expand dock -> verify panel mounts cleanly
      await page.click('[data-testid="dock-toggle-btn"]');
      await page.waitForTimeout(150);
      assert.strictEqual(await page.locator('[data-testid="dock-panel"]').count(), 1);
      pass(
        "2. Unified Gestalt Control Dock",
        `Single top-right hub · default collapsed footprint ${(collapsedRatio * 100).toFixed(2)}% of canvas`
      );
    }

    // -----------------------------------------------------------------------
    // 3. CONFIGURABLE ON-SCREEN BUTTON VISIBILITY + PERSISTENCE
    // -----------------------------------------------------------------------
    {
      await page.click('[data-testid="dock-config-btn"]');
      await page.waitForSelector('[data-testid="dock-config-popover"]', { timeout: 3000 });
      assert.strictEqual(await page.locator('[data-testid="dock-group-layers3d"]').count(), 1);

      // Uncheck 3D & Transit group -> verify actual DOM removal & localStorage persistence
      await page.click('[data-testid="dock-vis-toggle-layers3d"]');
      await page.waitForTimeout(120);
      assert.strictEqual(
        await page.locator('[data-testid="dock-group-layers3d"]').count(),
        0,
        "Unchecking Layers group must remove it from the dock"
      );
      const stored = await page.evaluate(() => window.localStorage.getItem("bkk_viewport_dock_vis_v1"));
      assert.ok(stored && stored.includes('"layers3d":false'), "Visibility config must persist in localStorage");

      // Re-check -> verify immediate restoration, then Escape closes popover
      await page.click('[data-testid="dock-vis-toggle-layers3d"]');
      await page.waitForTimeout(120);
      assert.strictEqual(await page.locator('[data-testid="dock-group-layers3d"]').count(), 1);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(120);
      assert.strictEqual(await page.locator('[data-testid="dock-config-popover"]').count(), 0);
      pass("3. Configurable Button Visibility", "Group hide/restore works & persists to localStorage");
    }

    // -----------------------------------------------------------------------
    // 4. CONTROLS LEGEND / INFO MODAL (?) BEHAVIOR
    // -----------------------------------------------------------------------
    {
      await page.click('[data-testid="legend-open-btn"]');
      const modal = page.locator('[data-testid="viewport-legend-modal"]');
      await modal.waitFor({ state: "visible", timeout: 3000 });
      const modalText = await modal.innerText();
      for (const expected of ["U/G RAIL", "BMA MAP", "ISOLATE 3D", "MR 50 Cl. 4", "Shift + Click"]) {
        assert.ok(
          modalText.includes(expected),
          `Legend modal missing description for "${expected}"`
        );
      }
      await page.keyboard.press("Escape");
      await page.waitForTimeout(150);
      assert.strictEqual(await modal.count(), 0, "Pressing Escape must close Legend modal");
      pass("4. Info / Legend Modal (?)", "Opens full control & 3D color key, closes on Escape");
    }

    // -----------------------------------------------------------------------
    // 5. REAL DESKTOP HOVER BEHAVIORS (Button + Map Cursor-Tracking + Mouseleave + Handle)
    // -----------------------------------------------------------------------
    {
      // 5a. Control button real hover style delta
      const isoBtn = page.locator('[data-testid="enter-turntable-btn"]');
      const beforeBg = await isoBtn.evaluate((el) => getComputedStyle(el).backgroundColor);
      await isoBtn.hover();
      await page.waitForFunction(
        ({ sel, prev }) => {
          const el = document.querySelector(sel);
          return el && el.matches(":hover") && getComputedStyle(el).backgroundColor !== prev;
        },
        { sel: '[data-testid="enter-turntable-btn"]', prev: beforeBg },
        { timeout: 3000 }
      );

      // 5b. Plot vertex handle real hover scale/color feedback
      const handle = page.locator(".bkk-vertex-handle").first();
      assert.ok((await handle.count()) >= 1, "At least one vertex handle must render on active plot");
      const hBefore = await handle.evaluate((el) => getComputedStyle(el).backgroundColor);
      await handle.hover();
      await page.waitForFunction(
        ({ prev }) => {
          const el = document.querySelector(".bkk-vertex-handle");
          return el && el.matches(":hover") && getComputedStyle(el).backgroundColor !== prev;
        },
        { prev: hBefore },
        { timeout: 3000 }
      );

      // 5c. Cursor-tracking hover tooltip across real BMA buildings & Chanote parcels
      // Collapse dock briefly so we have wide clean sweep space across real Tao Poon buildings/parcels
      await page.click('[data-testid="dock-toggle-btn"]');
      await page.waitForTimeout(120);

      let firstHit = null;
      let secondHit = null;
      const samplePts = [
        [0.32, 0.45],
        [0.38, 0.52],
        [0.44, 0.40],
        [0.54, 0.60],
        [0.62, 0.55],
        [0.28, 0.62],
        [0.48, 0.72],
        [0.68, 0.42],
      ];

      for (const [fx, fy] of samplePts) {
        const mx = Math.round(canvasBox.x + canvasBox.width * fx);
        const my = Math.round(canvasBox.y + canvasBox.height * fy);
        await page.mouse.move(mx, my);
        await page.waitForTimeout(110);
        const tip = page.locator('[data-testid="map-hover-tooltip"]');
        if ((await tip.count()) > 0) {
          const box = await tip.boundingBox();
          const txt = await tip.innerText();
          if (box && txt.trim().length > 8) {
            // Verify tooltip stays strictly clamped inside the canvas!
            assert.ok(
              box.x >= canvasBox.x - 2 && box.x + box.width <= canvasBox.x + canvasBox.width + 2,
              "Hover tooltip must stay horizontally clamped inside canvas"
            );
            assert.ok(
              box.y >= canvasBox.y - 2 && box.y + box.height <= canvasBox.y + canvasBox.height + 2,
              "Hover tooltip must stay vertically clamped inside canvas"
            );
            if (!firstHit) {
              firstHit = { x: box.x, y: box.y, txt };
            } else if (Math.hypot(box.x - firstHit.x, box.y - firstHit.y) > 35) {
              secondHit = { x: box.x, y: box.y, txt };
              break;
            }
          }
        }
      }

      assert.ok(firstHit, "Hovering over Tao Poon map must trigger cursor-tracking tooltip");
      assert.ok(secondHit, "Moving cursor across map must move hover tooltip to track cursor");
      assert.ok(
        firstHit.txt.includes("CHANOTE #") || firstHit.txt.includes("BMA 2569") || firstHit.txt.includes("m ·"),
        `Tooltip must display real parcel or building metadata; got: ${firstHit.txt}`
      );

      // 5d. Moving cursor OFF the map canvas must clear hover tooltip cleanly!
      await page.mouse.move(25, 220);
      await page.waitForTimeout(160);
      assert.strictEqual(
        await page.locator('[data-testid="map-hover-tooltip"]').count(),
        0,
        "Hover tooltip must vanish immediately when cursor leaves the map canvas"
      );

      // Re-expand dock for next tests
      await page.click('[data-testid="dock-toggle-btn"]');
      await page.waitForTimeout(120);
      pass(
        "5. Real Desktop Hover Behaviors",
        `Button & handle hover delta · cursor-tracking tooltip moved (${Math.round(firstHit.x)},${Math.round(firstHit.y)})→(${Math.round(secondHit.x)},${Math.round(secondHit.y)}) · cleared on mouseleave`
      );
    }

    // -----------------------------------------------------------------------
    // 6. UNDERGROUND RAIL (U/G RAIL) + AUTO X-RAY OPACITY BEHAVIOR
    // -----------------------------------------------------------------------
    {
      const opBefore = await page.locator('[data-testid="map-opacity-readout"]').innerText();
      assert.strictEqual(opBefore.trim(), "100%");

      await page.click('[data-testid="toggle-underground-rail-btn"]');
      await page.waitForTimeout(1400);
      const opAfter = await page.locator('[data-testid="map-opacity-readout"]').innerText();
      const opPct = parseInt(opAfter, 10);
      assert.ok(
        opPct <= 45,
        `Enabling U/G RAIL must automatically drop ground opacity for subsurface view (got ${opAfter})`
      );

      if (CAPTURE_SHOTS) {
        await page.screenshot({
          path: path.join(SHOTS_DIR, "10-v04-underground-rail-xray.png"),
          animations: "disabled",
        });
      }

      // Toggle OFF -> opacity restores cleanly to 100%
      await page.click('[data-testid="toggle-underground-rail-btn"]');
      await page.waitForTimeout(400);
      const opRestored = await page.locator('[data-testid="map-opacity-readout"]').innerText();
      assert.strictEqual(opRestored.trim(), "100%");

      await page.click('[data-testid="reset-camera-btn"]');
      await page.waitForTimeout(800);
      pass("6. Underground Rail & X-Ray Auto-Opacity", `100% → ${opAfter} → ${opRestored}`);
    }

    // -----------------------------------------------------------------------
    // 7. OFFICIAL BMA 1:1000 CITY MAP OVERLAY (/api/bma-map-tile LIVE PNG)
    // -----------------------------------------------------------------------
    {
      let bmaTile200Count = 0;
      let bmaTileBytes = 0;
      const onResp = async (res) => {
        if (res.url().includes("/api/bma-map-tile") && res.status() === 200) {
          const ct = res.headers()["content-type"] || "";
          if (ct.includes("image/png")) {
            bmaTile200Count++;
            try {
              const buf = await res.body();
              bmaTileBytes = Math.max(bmaTileBytes, buf.length);
            } catch {
              // ignore aborted tile reads
            }
          }
        }
      };
      page.on("response", onResp);

      await page.click('[data-testid="toggle-bma-map-btn"]');
      const tStart = Date.now();
      while (bmaTile200Count < 1 && Date.now() - tStart < 15000) {
        await page.waitForTimeout(250);
      }
      await page.waitForTimeout(1200);
      assert.ok(
        bmaTile200Count >= 1,
        "Enabling BMA MAP overlay must fetch live HTTP 200 image/png tiles from /api/bma-map-tile"
      );

      if (CAPTURE_SHOTS) {
        await page.screenshot({
          path: path.join(SHOTS_DIR, "11-v04-bma-official-map-overlay.png"),
          animations: "disabled",
        });
      }

      page.off("response", onResp);
      await page.click('[data-testid="toggle-bma-map-btn"]');
      await page.waitForTimeout(300);
      pass("7. Official BMA 1:1000 Map Overlay", `${bmaTile200Count} live PNG tiles served (max ${bmaTileBytes} B)`);
    }

    // -----------------------------------------------------------------------
    // 8. 4 UNIQUE ARCHITECTURAL CONCEPTS + PRO-FORMA + ISOLATED 3D TURNTABLE
    // -----------------------------------------------------------------------
    {
      const conceptButtons = page.locator("aside").nth(1).locator("button").filter({ hasText: /^0[1-4] \// });
      assert.strictEqual(await conceptButtons.count(), 4, "Must render strictly 4 unique concepts (01..04)");
      const titles = await conceptButtons.allInnerTexts();
      const prefixes = titles.map((t) => t.slice(0, 4));
      assert.deepStrictEqual(prefixes, ["01 /", "02 /", "03 /", "04 /"], `Unexpected concept order: ${prefixes}`);

      // Switch to 02 & 03
      await conceptButtons.nth(1).click();
      await page.waitForTimeout(250);
      await conceptButtons.nth(2).click();
      await page.waitForTimeout(250);

      // Open Pro-Forma modal
      await page.click('[data-testid="open-proforma-btn"]');
      await page.waitForSelector('[data-testid="developer-brief-modal"]', { timeout: 3000 });
      await page.click('[data-testid="close-brief-modal-btn"]');
      await page.waitForTimeout(200);
      assert.strictEqual(await page.locator('[data-testid="developer-brief-modal"]').count(), 0);

      // Enter Isolated 3D Turntable, toggle underground plinth, return
      await page.click('[data-testid="enter-turntable-btn"]');
      await page.waitForSelector('[data-testid="isolated-turntable-3d"]', { timeout: 10000 });
      await page.waitForTimeout(600);
      const ugBtn = page.locator('[data-testid="turntable-underground-btn"]');
      if ((await ugBtn.count()) > 0) {
        await ugBtn.click();
        await page.waitForTimeout(300);
      }
      await page.click('[data-testid="exit-turntable-btn"]');
      await page.waitForSelector('[data-testid="bangkok-3d-canvas"]', { timeout: 10000 });
      pass("8. 4 Concepts, Pro-Forma & Isolated 3D", "01/..04/ unique · Pro-Forma · Isolated 3D round-trip");
    }

    await dCtx.close();

    // =======================================================================
    // 9. MOBILE VIEWPORT BEHAVIORAL SUITE (390x844 iPhone 14)
    // =======================================================================
    {
      const mCtx = await browser.newContext({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      });
      const mPage = await mCtx.newPage();
      mPage.on("console", (msg) => {
        if (msg.type() === "error") allConsoleErrors.push(`[mobile] ${msg.text()}`);
      });
      mPage.on("pageerror", (err) => allPageErrors.push(`[mobile] ${err.message}`));

      await mPage.goto(BASE_URL, { waitUntil: "domcontentloaded", timeout: 45000 });
      await mPage.waitForSelector('[data-testid="map-loading-overlay"]', {
        state: "detached",
        timeout: 45000,
      });
      await mPage.waitForTimeout(1600);

      // Zero horizontal overflow
      const overflow = await mPage.evaluate(() => ({
        sw: document.documentElement.scrollWidth,
        iw: window.innerWidth,
      }));
      assert.ok(
        overflow.sw <= overflow.iw,
        `Mobile horizontal overflow detected: scrollWidth=${overflow.sw} > innerWidth=${overflow.iw}`
      );

      // Unified dock defaults COLLAPSED on mobile!
      assert.strictEqual(
        await mPage.locator('[data-testid="dock-panel"]').count(),
        0,
        "Dock must default collapsed on mobile (<1024px) to protect map viewport"
      );

      // Mobile map canvas must claim >= 70% of viewport height
      const mCanvasBox = await mPage.locator('[data-testid="bangkok-3d-canvas"]').boundingBox();
      assert.ok(mCanvasBox, "Mobile 3D canvas must be visible on default MAP tab");
      const heightShare = mCanvasBox.height / 844;
      assert.ok(
        heightShare >= 0.7,
        `Mobile 3D map height share ${(heightShare * 100).toFixed(1)}% must be >= 70%`
      );

      if (CAPTURE_SHOTS) {
        await mPage.screenshot({
          path: path.join(SHOTS_DIR, "12-v04-mobile-390x844.png"),
          animations: "disabled",
        });
      }

      // Switch to PLOT & RULES tab
      await mPage.click('[data-testid="mobile-tab-controls"]');
      await mPage.waitForTimeout(250);
      assert.ok(
        await mPage.locator("text=01 // PLOT").first().isVisible(),
        "Mobile PLOT & RULES tab must reveal controls rail"
      );

      // Switch to CONCEPTS tab
      await mPage.click('[data-testid="mobile-tab-concepts"]');
      await mPage.waitForTimeout(250);
      assert.ok(
        await mPage.locator("text=CONCEPT DESIGNS (4)").first().isVisible(),
        "Mobile CONCEPTS tab must reveal 4 concept cards"
      );

      // Switch back to 3D MAP tab -> canvas restores cleanly without reload
      await mPage.click('[data-testid="mobile-tab-map"]');
      await mPage.waitForTimeout(300);
      const backBox = await mPage.locator('[data-testid="bangkok-3d-canvas"]').boundingBox();
      assert.ok(backBox && backBox.height >= 580, "Returning to Mobile 3D MAP tab must preserve full canvas");

      await mCtx.close();
      pass(
        "9. Mobile Layout (390x844)",
        `0px horizontal overflow · collapsed dock default · ${(heightShare * 100).toFixed(1)}% map height · 3-tab switch`
      );
    }

    // -----------------------------------------------------------------------
    // 10. ZERO CONSOLE / PAGE ERRORS ACROSS DESKTOP & MOBILE
    // -----------------------------------------------------------------------
    assert.strictEqual(
      allConsoleErrors.length,
      0,
      `Console errors found:\n${allConsoleErrors.join("\n")}`
    );
    assert.strictEqual(
      allPageErrors.length,
      0,
      `Uncaught page errors found:\n${allPageErrors.join("\n")}`
    );
    pass("10. Zero Runtime Errors", "0 console errors · 0 page errors across Desktop & Mobile");

    console.log("\nALL 10 BEHAVIORAL UI/UX INTEGRATION TESTS PASSED!\n");
  } finally {
    await browser.close();
  }
}

run().catch((err) => {
  console.error("\nBEHAVIORAL UI/UX INTEGRATION TEST FAILED:\n", err);
  process.exit(1);
});
