/**
 * Spawns a clean local mongod process with --logpath (avoiding stdout pipe buffer deadlocks)
 * and runs the full Pytest backend suite against it.
 */
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";

const testsDir = process.cwd();
const rootDir = path.resolve(testsDir, "..");
const backendDir = path.join(rootDir, "backend");
const pythonExe = path.join(backendDir, ".venv", "Scripts", "python.exe");
const mongodBin = path.join(
  testsDir,
  "node_modules",
  ".cache",
  "mongodb-memory-server",
  "mongod-x64-win32-7.0.24.exe"
);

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

async function main() {
  const port = await getFreePort();
  const runId = `${Date.now()}_${process.pid}`;
  const dbDir = path.join(testsDir, `.mongo-run-${runId}`);
  const logFile = path.join(testsDir, `.mongo-run-${runId}.log`);
  fs.mkdirSync(dbDir, { recursive: true });

  const mongodProc = spawn(
    mongodBin,
    ["--port", String(port), "--dbpath", dbDir, "--bind_ip", "127.0.0.1", "--logpath", logFile, "--logappend"],
    { stdio: "ignore" }
  );

  try {
    await waitForPort(port);
    const uri = `mongodb://127.0.0.1:${port}/`;
    console.log("Started real MongoDB instance at:", uri);

    const res = spawnSync(pythonExe, ["-m", "pytest", "-v"], {
      cwd: backendDir,
      stdio: "inherit",
      env: {
        ...process.env,
        MONGODB_URI: uri,
        APP_ENV: "test",
      },
    });
    process.exitCode = res.status ?? 1;
  } finally {
    const exitPromise = new Promise((resolve) => {
      mongodProc.once("exit", resolve);
      setTimeout(resolve, 2500);
    });
    try {
      if (process.platform === "win32" && mongodProc.pid) {
        spawnSync("taskkill", ["/pid", String(mongodProc.pid), "/T", "/F"], { stdio: "ignore" });
      } else {
        mongodProc.kill("SIGTERM");
      }
    } catch {
      // ignore
    }
    await exitPromise;
    try {
      fs.rmSync(dbDir, { recursive: true, force: true });
      fs.rmSync(logFile, { force: true });
    } catch {
      // best-effort temp cleanup
    }
    process.exit(process.exitCode ?? 0);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
