import fs from "fs";
import path from "path";
import { createRequire } from "module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const BASE = "http://127.0.0.1:3456";
const OUT_DIR = "/home/madhavshroff/projects/bangkok-envelope/public/review-shots";
fs.mkdirSync(OUT_DIR, { recursive: true });
const snap = (page, file) =>
  page.screenshot({ path: path.join(OUT_DIR, file), animations: "disabled", timeout: 60000 });

async function main() {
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

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();

  const consoleErrors = [];
  const pageErrors = [];
  const failedHttp = [];

  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(String(err)));
  page.on("response", (res) => {
    if (res.status() >= 400 && !res.url().includes("kartaview")) {
      failedHttp.push(`${res.status()} ${res.url()}`);
    }
  });

  console.log("1. Opening Studio / ...");
  await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 45000 });

  // Wait for brutalist loading overlay to clear (means MapLibre + all 8 GIS layers + Three.js loaded!)
  await page.waitForSelector('[data-testid="map-loading-overlay"]', {
    state: "detached",
    timeout: 45000,
  });
  // Allow tiles + 180ms uDetailMix fade-in to settle cleanly
  await page.waitForTimeout(3200);

  const hudText = await page.locator("body").innerText();
  const hasRealRing = /0-200M REAL RING:\s*[1-9]\d*\s*BLDGS/i.test(hudText);
  const hasChanote = /BMA PARCEL #38608/i.test(hudText);
  const hasDatasetDates = /07 \/\/ DATASET DATES/i.test(hudText);
  const hasPipelinesTab = /PIPELINES/i.test(await page.locator("header").innerText());
  const hasHeaderTurntable = /TURNTABLE/i.test(await page.locator("header").innerText());
  const rightAside = page.locator("aside").nth(1);
  const allSectionBtns = await rightAside.locator("section").first().locator("button").allInnerTexts();
  const conceptBtns = allSectionBtns.filter((t) => /^0\d\s*\//.test(t.trim()));
  console.log("   Checks:", {
    hasRealRing,
    hasChanote,
    hasDatasetDates,
    hasPipelinesTab,
    hasHeaderTurntable,
    conceptCount: conceptBtns.length,
    conceptHeaders: conceptBtns.map((t) => t.split("\n")[0]),
  });
  if (
    !hasRealRing ||
    !hasChanote ||
    !hasDatasetDates ||
    hasPipelinesTab ||
    hasHeaderTurntable ||
    conceptBtns.length !== 4 ||
    !conceptBtns[0].includes("01 /") ||
    !conceptBtns[1].includes("02 /") ||
    !conceptBtns[2].includes("03 /") ||
    !conceptBtns[3].includes("04 /")
  ) {
    throw new Error("Hero studio checks failed!");
  }

  // Shot 1: Hero Tao Poon พ.3-6 with real neighbors, asphalt curbs, flyovers, sculpted cars, EVE pedestrians
  await snap(page, "01-v02-taopoon-p36-hero.png");
  console.log("   Captured 01-v02-taopoon-p36-hero.png");

  // Shot 1B: Street-level zoom-in close-up to inspect sculpted cars, hovering EVE humans on sidewalks, and asphalt curbs!
  await page.mouse.move(720, 480);
  for (let z = 0; z < 5; z++) {
    await page.mouse.wheel(0, -320);
    await page.waitForTimeout(180);
  }
  await page.waitForTimeout(1200);
  await snap(page, "09-v03-street-realism-closeup.png");
  console.log("   Captured 09-v03-street-realism-closeup.png");
  // Reset camera cleanly
  await page.getByRole("button", { name: /^RESET$/i }).click();
  await page.waitForTimeout(700);

  // Shot 2: Switch to Superblock #1601 -> Concept 03 (Twin-Wing Skybridge) -> Isolated 3D Turntable!
  console.log("2. Testing Creative Twin-Wing Skybridge in Isolated 3D Turntable...");
  await page.locator("aside").first().getByRole("button", { name: /Bang Sue Superblock #1601/i }).click();
  await page.waitForTimeout(1600);
  await rightAside.getByRole("button", { name: /03 \/ TWIN-WING SKYBRIDGE/i }).click();
  await page.waitForTimeout(700);
  await page.click('[data-testid="enter-turntable-btn"]');
  await page.waitForSelector('[data-testid="isolated-turntable-3d"]', { timeout: 15000 });
  await page.waitForTimeout(1600);
  // Drag mouse to exercise OrbitControls 360° orbit
  await page.mouse.move(720, 450);
  await page.mouse.down();
  await page.mouse.move(850, 420, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(600);
  await snap(page, "02-v02-turntable-3d.png");
  console.log("   Captured 02-v02-turntable-3d.png (Twin-Wing Skybridge Turntable)");

  // Also test Concept 02 (Pixelated Sky-Terrace) + Underground X-Ray right inside Isolated 3D!
  await rightAside.getByRole("button", { name: /02 \/ PIXELATED SKY-TERRACE/i }).click();
  await page.waitForTimeout(700);
  await page.click('[data-testid="turntable-underground-btn"]');
  await page.waitForTimeout(700);
  await snap(page, "07-v02-pixelated-sky-terrace.png");
  console.log("   Captured 07-v02-pixelated-sky-terrace.png (with Underground B1-B3 X-Ray!)");
  await page.click('[data-testid="turntable-underground-btn"]');

  // Test 4-Concept Developer Pro-Forma & 2D Section Modal!
  await page.click('[data-testid="open-proforma-btn"]');
  await page.waitForSelector('[data-testid="developer-brief-modal"]', { timeout: 10000 });
  const modalTxt = await page.locator('[data-testid="developer-brief-modal"]').innerText();
  if (!/EST\. GDV/i.test(modalTxt) || !/2:1 SKY PLANE/i.test(modalTxt)) {
    throw new Error("Pro-Forma / 2D Section modal missing expected content");
  }
  await snap(page, "08-v02-proforma-section.png");
  console.log("   Captured 08-v02-proforma-section.png");
  // Close modal
  await page.locator('[data-testid="developer-brief-modal"] button').last().click();
  await page.waitForTimeout(300);

  // Return to 3D City Map & Parcel #38608
  await page.getByRole("button", { name: /BACK TO 3D CITY MAP/i }).click();
  await page.waitForSelector('[data-testid="map-loading-overlay"]', {
    state: "detached",
    timeout: 45000,
  });
  await page.locator("aside").first().getByRole("button", { name: /Pracharat Sai 2 Parcel #38608/i }).click();
  await page.waitForTimeout(2400);

  // Exercise Map Ground X-Ray Opacity Toggle!
  await page.click('[data-testid="underground-xray-btn"]');
  await page.waitForTimeout(700);
  await page.click('[data-testid="underground-xray-btn"]');
  await page.waitForTimeout(400);

  // Shot 3: Dusk Time-of-Day Lighting (19:00) + Glass Tower Palette
  console.log("3. Testing Dusk Time-of-Day & Palette Switch...");
  const leftAside = page.locator("aside").first();
  // Click GLASS palette button in left rail
  await leftAside.getByRole("button", { name: /^GLASS$/i }).click();
  // Move Bangkok Sun slider right to ~19:00 dusk
  const sunSlider = leftAside.locator("[role='slider']").first();
  await sunSlider.focus();
  for (let i = 0; i < 18; i++) {
    await page.keyboard.press("ArrowRight");
  }
  await page.waitForTimeout(1200);
  await snap(page, "03-v02-dusk-beautification.png");
  console.log("   Captured 03-v02-dusk-beautification.png");

  // Restore Tropical palette & afternoon sun
  await leftAside.getByRole("button", { name: /^TROPICAL$/i }).click();
  await sunSlider.focus();
  for (let i = 0; i < 18; i++) {
    await page.keyboard.press("ArrowLeft");
  }
  await page.waitForTimeout(500);

  // Shot 4: Real Parcel #148053 (8m Inner Soi Legal Cliff)
  console.log("4. Testing Real Parcel #148053 (8m Inner Soi Cliff)...");
  await leftAside.getByRole("button", { name: /Tao Poon 8m Inner Soi/i }).click();
  await page.waitForTimeout(2200);
  const soiText = await leftAside.innerText();
  if (!/10m|HIGH-RISE BLOCKED|8\.0 m/i.test(soiText)) {
    throw new Error("Expected 8m soi cliff text in left rail");
  }
  await snap(page, "04-v02-8m-soi-cliff.png");
  console.log("   Captured 04-v02-8m-soi-cliff.png");

  // Shot 5: Hide All Context Affordance on Parcel #38608
  console.log("5. Testing Hide City Context Affordance...");
  await leftAside.getByRole("button", { name: /Pracharat Sai 2 Parcel #38608/i }).click();
  await page.waitForTimeout(2000);
  await page.click('[data-testid="toggle-all-context-btn"]');
  await page.waitForTimeout(900);
  const hideBtnText = await page.locator('[data-testid="toggle-all-context-btn"]').innerText();
  if (!/SHOW CITY/i.test(hideBtnText)) {
    throw new Error("Expected HIDE CITY button to toggle to SHOW CITY, got: " + hideBtnText);
  }
  await snap(page, "05-v02-hide-context.png");
  console.log("   Captured 05-v02-hide-context.png");
  // Restore city context
  await page.click('[data-testid="toggle-all-context-btn"]');
  await page.waitForTimeout(500);

  // Shot 6: DATA & DATES tab
  console.log("6. Testing DATA & DATES Provenance Tab...");
  await page.getByRole("tab", { name: /DATA & DATES/i }).click();
  await page.waitForTimeout(1000);
  const dataTabText = await page.locator("main").innerText();
  if (!/2013-05-16/i.test(dataTabText) || !/EPSG:32647/i.test(dataTabText)) {
    throw new Error("Dataset dates table missing expected dates/UTM datum");
  }
  await snap(page, "06-v02-data-dates-coverage.png");
  console.log("   Captured 06-v02-data-dates-coverage.png");

  // Step 7: Verify /review page loads ALL 6 newly captured v0.2 screenshots cleanly
  console.log("7. Verifying /review Hub...");
  const revRes = await page.goto(`${BASE}/review`, { waitUntil: "networkidle", timeout: 30000 });
  if (!revRes || revRes.status() !== 200) {
    throw new Error(`/review returned status ${revRes?.status()}`);
  }
  await page.waitForTimeout(1000);
  const imgStats = await page.evaluate(() => {
    const imgs = Array.from(document.querySelectorAll("img"));
    return imgs.map((im) => ({
      src: im.getAttribute("src"),
      complete: im.complete,
      naturalWidth: im.naturalWidth,
    }));
  });
  console.log("   /review images:", imgStats);
  const broken = imgStats.filter((x) => !x.complete || x.naturalWidth === 0);
  if (broken.length > 0) {
    throw new Error("Broken images on /review: " + JSON.stringify(broken));
  }

  await browser.close();

  console.log("\n=== E2E VERIFICATION SUMMARY ===");
  console.log("Console errors:", consoleErrors.length, consoleErrors);
  console.log("Page errors:", pageErrors.length, pageErrors);
  console.log("Failed HTTP:", failedHttp.length, failedHttp);

  if (consoleErrors.length > 0 || pageErrors.length > 0 || failedHttp.length > 0) {
    process.exit(1);
  }
  console.log("ALL v0.2 WEBGL E2E CHECKS PASSED CLEANLY!");
}

main().catch((err) => {
  console.error("E2E FAILED:", err);
  process.exit(1);
});
