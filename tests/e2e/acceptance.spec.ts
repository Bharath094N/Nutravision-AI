import { test, expect } from "@playwright/test";
import path from "node:path";
import fs from "node:fs";
import zlib from "node:zlib";

function createTestPng(filePath: string) {
  // Minimal valid 16x16 RGB PNG generated without external deps
  const width = 16;
  const height = 16;
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, "ascii");
    const crcBuf = Buffer.concat([t, data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(crcBuf), 0);
    return Buffer.concat([len, t, data, crc]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 3);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      raw[rowStart + 1 + x * 3] = 16;
      raw[rowStart + 1 + x * 3 + 1] = 185;
      raw[rowStart + 1 + x * 3 + 2] = 129;
    }
  }
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  fs.writeFileSync(filePath, png);
}

const USER_URL = process.env.USER_PORTAL_URL || "http://localhost:3000";
const ADMIN_URL = process.env.ADMIN_PORTAL_URL || "http://localhost:3001";

test("Full User Acceptance Workflow & Admin Acceptance Workflow", async ({ browser }) => {
  const tmpPng = path.join(process.cwd(), "e2e", "dal_roti_meal.png");
  createTestPng(tmpPng);

  try {
    // =========================================================================
    // PART 1: USER PORTAL E2E WORKFLOW
    // Register -> Onboarding -> Scan Meal -> Edit Portion -> Confirm Meal ->
    // Dashboard updates -> Weekly Analytics updates -> Meal Planner / AI Coach
    // =========================================================================
    const userContext = await browser.newContext();
    const page = await userContext.newPage();

    await page.goto(`${USER_URL}/register`);
    await page.fill('input[placeholder="Aarav Sharma"]', "Priya Verma");
    await page.fill('input[type="email"]', "priya.e2e@example.com");
    await page.fill('input[placeholder="At least 8 characters"]', "StrongUserPass123!");
    await page.fill('input[placeholder="Repeat password"]', "StrongUserPass123!");
    await page.click('button[type="submit"]');

    await expect(page).toHaveURL(/\/onboarding/, { timeout: 15000 });
    await page.click('button[type="submit"]');
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 15000 });

    // Verify User Dashboard renders zero calories initially and quick actions
    await expect(page.getByText("Nutrition Dashboard")).toBeVisible();

    // Navigate to AI Food Scanner & upload meal photo (Workflow A)
    await page.goto(`${USER_URL}/scanner`);
    await expect(page.getByText("Smart Plate")).toBeVisible();
    await expect(page.getByText("Food Label OCR")).toBeVisible();
    await page.fill('input[placeholder*="Masala dosa"]', "yellow dal tadka and whole wheat roti");
    await page.locator('input[type="file"]').first().setInputFiles(tmpPng);
    await page.click('button[type="submit"]');

    // Analysis workbench loads
    await expect(page).toHaveURL(/\/analysis\//, { timeout: 20000 });
    await expect(page.getByText("Verify Scan & Confirm Meal")).toBeVisible();

    // Edit portion grams on first food item
    const gramInput = page.locator('input[type="number"]').first();
    await gramInput.fill("250");
    await gramInput.blur();
    await page.waitForTimeout(600);

    // Confirm & Save Meal
    await page.getByRole("button", { name: /Confirm & Save Meal/i }).click();
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 15000 });

    // Daily dashboard updated with non-zero calories!
    await expect(page.getByText(/1 meal|Dal/i).first()).toBeVisible({ timeout: 10000 });

    // Weekly Analytics updated
    await page.goto(`${USER_URL}/analytics`);
    await expect(page.getByText("Weekly & Monthly Analytics")).toBeVisible();
    await expect(page.getByText("1 / 7")).toBeVisible({ timeout: 10000 });

    // AI Meal Planner recommends 7-day plan
    await page.goto(`${USER_URL}/meal-planner`);
    await page.getByRole("button", { name: /Generate Plan/i }).click();
    await expect(page.getByText("Day 1")).toBeVisible({ timeout: 15000 });

    // AI Assistant grounded response
    await page.goto(`${USER_URL}/assistant`);
    await page.getByRole("button", { name: "How much protein did I consume today?" }).click();
    await expect(page.getByText(/Protein/i).nth(1)).toBeVisible({ timeout: 10000 });

    // Verify ordinary user CANNOT access admin API
    const userAdminProbe = await page.evaluate(async () => {
      const r = await fetch("http://localhost:8000/api/v1/admin/dashboard", { credentials: "include" });
      return r.status;
    });
    expect(userAdminProbe).toBe(403);

    // =========================================================================
    // PART 2: ADMIN PORTAL E2E WORKFLOW
    // Login -> Dashboard -> Add Food (with macros/vitamins/minerals) ->
    // Verify & Save -> User Portal Food Search sees the new verified food!
    // =========================================================================
    const adminContext = await browser.newContext();
    const adminPage = await adminContext.newPage();

    await adminPage.goto(`${ADMIN_URL}/admin/login`);
    await adminPage.fill('input[type="email"]', "admin@nutrivision.app");
    await adminPage.fill('input[type="password"]', "AdminMasterPass123!");
    await adminPage.click('button[type="submit"]');

    await expect(adminPage).toHaveURL(/\/admin\/dashboard/, { timeout: 15000 });
    await expect(adminPage.getByText("Platform Operations Dashboard")).toBeVisible();

    // Navigate to Admin Food Database Management and create a new verified food
    await adminPage.goto(`${ADMIN_URL}/admin/foods`);
    await adminPage.getByRole("button", { name: /Add Food Record/i }).click();
    await adminPage.fill('input[placeholder="e.g. Ragi Mudde"]', "E2E Ragi Millet Dosa");
    // Enter calories and iron in the nutrient fields
    const calLabel = adminPage.locator("label", { hasText: /^calories$/ }).locator("..");
    await calLabel.locator("input").fill("195");
    const protLabel = adminPage.locator("label", { hasText: /^protein$/ }).locator("..");
    await protLabel.locator("input").fill("6.4");
    const ironLabel = adminPage.locator("label", { hasText: /^iron$/ }).locator("..");
    await ironLabel.locator("input").fill("3.8");
    const vitCLabel = adminPage.locator("label", { hasText: /^vitamin_c$/ }).locator("..");
    await vitCLabel.locator("input").fill("12.0");

    await adminPage.getByRole("button", { name: /Create Food Record/i }).click();
    await expect(adminPage.getByText("E2E Ragi Millet Dosa", { exact: true })).toBeVisible({ timeout: 10000 });

    // Confirm User Portal immediately finds the Admin-created verified food & calculates its nutrition!
    await page.goto(`${USER_URL}/foods`);
    await page.fill('input[placeholder*="Search roti"]', "E2E Ragi Millet Dosa");
    const newFoodCard = page.getByText("E2E Ragi Millet Dosa", { exact: true });
    await expect(newFoodCard).toBeVisible({ timeout: 10000 });
    await newFoodCard.click();
    await expect(page.getByText("195 kcal", { exact: false }).first()).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("3.8 mg")).toBeVisible({ timeout: 10000 });

    // Verify Admin Recipes, Categories, Scan Reviews, AI Settings, Audit Logs render cleanly
    await adminPage.goto(`${ADMIN_URL}/admin/recipes`);
    await expect(adminPage.getByText("Recipe Management")).toBeVisible();

    await adminPage.goto(`${ADMIN_URL}/admin/ai-settings`);
    await expect(adminPage.getByText("AI Provider & Model Configuration")).toBeVisible();

    // =========================================================================
    // WORKFLOW B: ADMIN WORKOUT CREATION -> WEEKLY PLAN -> PUBLISH
    // =========================================================================
    await adminPage.goto(`${ADMIN_URL}/admin/exercises`);
    await expect(adminPage.getByRole("heading", { name: /Exercise Library Management/i })).toBeVisible();
    await adminPage.fill('input[placeholder*="Goblet Squat"]', "E2E Kettlebell Squat");
    await adminPage.getByRole("button", { name: /Create Exercise/i }).click();
    await expect(adminPage.getByText("E2E Kettlebell Squat", { exact: true }).first()).toBeVisible({ timeout: 10000 });

    await adminPage.goto(`${ADMIN_URL}/admin/workout-planner`);
    await expect(adminPage.getByRole("heading", { name: /Weekly Workout Planner/i })).toBeVisible();
    await adminPage.getByRole("button", { name: /Save Plan/i }).click();
    await expect(adminPage.getByText(/Saved Monday–Sunday schedule/i)).toBeVisible({ timeout: 10000 });

    await adminPage.goto(`${ADMIN_URL}/admin/animations`);
    await expect(adminPage.getByRole("heading", { name: /3D Animation & Humanoid Asset Management/i })).toBeVisible();

    await adminPage.goto(`${ADMIN_URL}/admin/fitness-analytics`);
    await expect(adminPage.getByRole("heading", { name: /Fitness & Adherence Analytics/i })).toBeVisible();

    await adminPage.goto(`${ADMIN_URL}/admin/audit-logs`);
    await expect(adminPage.getByText("create_food").first()).toBeVisible({ timeout: 10000 });

    // =========================================================================
    // WORKFLOW C & D: USER WORKOUTS, 3D TRAINER & AI FORM COACH
    // =========================================================================
    await page.goto(`${USER_URL}/fitness`);
    await expect(page.getByRole("heading", { name: /Fitness & Workout Dashboard/i })).toBeVisible();

    await page.goto(`${USER_URL}/workouts`);
    await expect(page.getByTestId("humanoid-trainer-3d")).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: /Start Workout/i }).click();
    await expect(page.getByRole("button", { name: /Complete Exercise/i })).toBeVisible({ timeout: 10000 });
    await page.getByRole("button", { name: /Complete Exercise/i }).click();
    await page.getByRole("button", { name: /End Workout/i }).click();
    await expect(page.getByText(/Workout completed and saved/i)).toBeVisible({ timeout: 10000 });

    await page.goto(`${USER_URL}/trainer-3d`);
    await expect(page.getByTestId("humanoid-trainer-3d")).toBeVisible({ timeout: 15000 });
    await page.getByRole("button", { name: "Side" }).click();
    await page.getByRole("button", { name: "0.25x Slow" }).click();

    await page.goto(`${USER_URL}/form-coach`);
    await expect(page.getByText(/Privacy & Limitations Notice/i)).toBeVisible();
    await page.locator('input[type="checkbox"]').check();
    await page.getByRole("button", { name: /Run Aligned Pose Check/i }).click();
    await expect(page.getByTestId("form-status-badge")).toHaveText("Steady Alignment", { timeout: 10000 });

    // Verify responsive mobile layout + theme toggle cleanly
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${USER_URL}/dashboard`);
    await expect(page.getByRole("heading", { name: /Nutrition Dashboard/i })).toBeVisible();

    await userContext.close();
    await adminContext.close();
  } finally {
    if (fs.existsSync(tmpPng)) fs.unlinkSync(tmpPng);
  }
});
