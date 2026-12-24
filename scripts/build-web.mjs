import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { googleTagBootstrap, measurementId } from "../web/analytics.js";
import {
  verifyHtmlScriptHashes,
  writeCspHashManifest,
} from "./csp-hashes.mjs";
import { readHtmlSecurityHeaders } from "./preview-server.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const webDir = resolve(root, "web");
const nextOutDir = resolve(webDir, "out");
const lockDir = resolve(webDir, ".build-lock");

const args = process.argv.slice(2);
let outDir = resolve(root, "dist");
let skipConfigCheck = false;

for (let i = 0; i < args.length; i += 1) {
  if (args[i] === "--outDir" && args[i + 1]) {
    outDir = resolve(root, args[i + 1]);
    i += 1;
  } else if (args[i] === "--skip-config-check") {
    skipConfigCheck = true;
  }
}

if (!skipConfigCheck) {
  execFileSync(process.execPath, [resolve(root, "scripts/check-config.mjs")], {
    cwd: root,
    env: process.env,
    stdio: "inherit",
  });
}

const gaId = measurementId(
  process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID ?? process.env.VITE_GA_MEASUREMENT_ID ?? "",
);

// Serialize concurrent Next.js builds (e.g. parallel node --test files) so
// they never race on web/.next or web/out.
const sleepBuf = new Int32Array(new SharedArrayBuffer(4));
const deadline = Date.now() + 120_000;
while (true) {
  try {
    mkdirSync(lockDir);
    break;
  } catch (err) {
    if (err?.code !== "EEXIST" || Date.now() > deadline) {
      throw err;
    }
    Atomics.wait(sleepBuf, 0, 0, 150);
  }
}

try {
  rmSync(nextOutDir, { recursive: true, force: true });

  execFileSync(
    process.platform === "win32" ? "npx.cmd" : "npx",
    ["next", "build", "web"],
    {
      cwd: root,
      env: {
        ...process.env,
        NEXT_TELEMETRY_DISABLED: "1",
      },
      stdio: "inherit",
    },
  );

  if (!existsSync(nextOutDir)) {
    throw new Error(`Next.js static export did not produce ${nextOutDir}`);
  }

  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  cpSync(nextOutDir, outDir, { recursive: true });

  const bootstrap = googleTagBootstrap(gaId);
  if (bootstrap) {
    writeFileSync(resolve(outDir, "gtag-bootstrap.js"), bootstrap, "utf8");
  }

  const { hashes } = writeCspHashManifest(outDir);
  const baseHeaders = readHtmlSecurityHeaders();
  verifyHtmlScriptHashes({
    outDir,
    basePolicy: baseHeaders["content-security-policy"],
    hashes,
  });
} finally {
  rmSync(lockDir, { recursive: true, force: true });
}
