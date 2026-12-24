import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  readCspHashManifest,
  verifyHtmlScriptHashes,
} from "./csp-hashes.mjs";
import { readHtmlSecurityHeaders } from "./preview-server.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

const args = process.argv.slice(2);
let outDir = resolve(root, "dist");
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === "--outDir" && args[i + 1]) {
    outDir = resolve(root, args[i + 1]);
    i += 1;
  }
}

const baseHeaders = readHtmlSecurityHeaders();
const basePolicy = baseHeaders["content-security-policy"];
const hashes = readCspHashManifest(outDir);
const result = verifyHtmlScriptHashes({
  outDir,
  basePolicy,
  hashes,
  requiredFiles: [
    "index.html",
    "animated/index.html",
    "studio/index.html",
    "404.html",
  ],
});

console.log(
  `CSP script hashes verified: ${result.hashCount} unique hashes across ${result.fileCount} HTML files (${outDir}).`,
);
