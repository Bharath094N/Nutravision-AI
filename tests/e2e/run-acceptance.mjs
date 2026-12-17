/**
 * Full-stack Cross-Portal Playwright E2E Runner:
 * 1. Boots real MongoDB (mongod with --logpath)
 * 2. Runs scripts/init_db.py, scripts/seed_nutrition_data.py, scripts/create_admin.py
 * 3. Boots FastAPI (:8000), User Frontend (:3000), Admin Frontend (:3001)
 * 4. Runs Playwright acceptance tests across both portals
 * 5. Cleans up all child processes
 */
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

const testsDir = process.cwd();
const rootDir = path.resolve(testsDir, "..");
const backendDir = path.join(rootDir, "backend");
const userDir = path.join(rootDir, "user-frontend");
const adminDir = path.join(rootDir, "admin-frontend");
const pythonExe = path.join(backendDir, ".venv", "Scripts", "python.exe");
const mongodBin = path.join(
  testsDir,
  "node_modules",
  ".cache",
  "mongodb-memory-server",
  "mongod-x64-win32-7.0.24.exe"
);
const pwBrowsersDir = path.join(testsDir, ".pw-browsers");
const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
    srv.on("error", reject);
  });
}

async function waitForPort(port, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ok = await new Promise((resolve) => {
      const sock = net.connect(port, "127.0.0.1", () => {
        sock.destroy();
        resolve(true);
      });
      sock.on("error", () => resolve(false));
    });
    if (ok) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for mongod on port ${port}`);
}

async function waitForHttp(url, timeoutMs = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function main() {
  const mongoPort = await getFreePort();
  const runId = `e2e_${Date.now()}_${process.pid}`;
  const dbDir = path.join(testsDir, `.mongo-${runId}`);
  const logFile = path.join(testsDir, `.mongo-${runId}.log`);
  fs.mkdirSync(dbDir, { recursive: true });

  const mongodProc = spawn(
    mongodBin,
    ["--port", String(mongoPort), "--dbpath", dbDir, "--bind_ip", "127.0.0.1", "--logpath", logFile, "--logappend"],
    { stdio: "ignore" }
  );

  const children = [mongodProc];
  try {
    await waitForPort(mongoPort);
    const mongoUri = `mongodb://127.0.0.1:${mongoPort}/`;
    const dbName = "nutrivision_e2e_db";

    const sharedEnv = {
      ...process.env,
      MONGODB_URI: mongoUri,
      MONGODB_DB_NAME: dbName,
      ADMIN_BOOTSTRAP_SECRET: "e2e-bootstrap-secret-12345",
      ENABLE_DEMO_AI_FALLBACK: "true",
      GEMINI_API_KEY: "",
      OPENAI_API_KEY: "",
      APP_ENV: "test",
      NEXT_PUBLIC_API_URL: "http://localhost:8000/api/v1",
      PLAYWRIGHT_BROWSERS_PATH: pwBrowsersDir,
    };

    console.log("[E2E] MongoDB ready:", mongoUri);

    for (const [label, args] of [
      ["init_db", [path.join(rootDir, "scripts", "init_db.py")]],
      ["seed_nutrition_data", [path.join(rootDir, "scripts", "seed_nutrition_data.py")]],
      [
        "create_admin",
        [
          path.join(rootDir, "scripts", "create_admin.py"),
          "--email",
          "admin@nutrivision.app",
          "--name",
          "E2E Platform Admin",
          "--password",
          "AdminMasterPass123!",
          "--secret",
          "e2e-bootstrap-secret-12345",
        ],
      ],
    ]) {
      console.log(`[E2E] Running ${label}...`);
      const r = spawnSync(pythonExe, args, { cwd: backendDir, env: sharedEnv, stdio: "inherit" });
      if (r.status !== 0) throw new Error(`${label} failed with exit code ${r.status}`);
    }

    console.log("[E2E] Starting FastAPI backend on :8000...");
    const backendProc = spawn(pythonExe, ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000"], {
      cwd: backendDir,
      env: sharedEnv,
      stdio: "inherit",
    });
    children.push(backendProc);

    console.log("[E2E] Starting User Portal on :3000...");
    const userProc = spawn(npmCmd, ["run", "start"], {
      cwd: userDir,
      env: sharedEnv,
      shell: true,
      stdio: "inherit",
    });
    children.push(userProc);

    console.log("[E2E] Starting Admin Portal on :3001...");
    const adminProc = spawn(npmCmd, ["run", "start"], {
      cwd: adminDir,
      env: sharedEnv,
      shell: true,
      stdio: "inherit",
    });
    children.push(adminProc);

    await waitForHttp("http://127.0.0.1:8000/health");
    await waitForHttp("http://127.0.0.1:3000");
    await waitForHttp("http://127.0.0.1:3001/admin/login");
    console.log("[E2E] All services healthy! Launching Playwright...");

    const pw = spawnSync(npxCmd, ["playwright", "test"], {
      cwd: testsDir,
      env: sharedEnv,
      shell: true,
      stdio: "inherit",
    });
    process.exitCode = pw.status ?? 1;
  } finally {
    const waitExits = children.map(
      (c) =>
        new Promise((resolve) => {
          c.once("exit", resolve);
          setTimeout(resolve, 2500);
        })
    );
    for (const c of children) {
      try {
        if (process.platform === "win32" && c.pid) {
          spawnSync("taskkill", ["/pid", String(c.pid), "/T", "/F"], { stdio: "ignore" });
        } else {
          c.kill("SIGTERM");
        }
      } catch {
        // ignore
      }
    }
    await Promise.all(waitExits);
    try {
      fs.rmSync(dbDir, { recursive: true, force: true });
      fs.rmSync(logFile, { force: true });
    } catch {
      // best-effort cleanup
    }
    process.exit(process.exitCode ?? 0);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
