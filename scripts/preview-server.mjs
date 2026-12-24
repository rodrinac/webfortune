import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CSP_HASH_MANIFEST_FILENAME,
  readCspHashManifest,
  withScriptHashes,
} from "./csp-hashes.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
  ".ico": "image/x-icon",
};

export function readHtmlSecurityHeaders(outDir) {
  const text = readFileSync(
    resolve(root, "worker/html-security-headers.txt"),
    "utf8",
  );
  const headers = {};
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf(":");
    if (separator === -1) {
      throw new Error(`Invalid security header: ${trimmed}`);
    }
    const name = trimmed.slice(0, separator).trim();
    const value = trimmed.slice(separator + 1).trim();
    if (!name || !value) throw new Error(`Invalid security header: ${trimmed}`);
    headers[name] = value;
  }
  if (outDir && headers["content-security-policy"]) {
    const manifestPath = join(resolve(outDir), CSP_HASH_MANIFEST_FILENAME);
    if (existsSync(manifestPath)) {
      const hashes = readCspHashManifest(resolve(outDir));
      headers["content-security-policy"] = withScriptHashes(
        headers["content-security-policy"],
        hashes,
      );
    }
  }
  return headers;
}

export async function startPreviewServer({
  outDir = resolve(root, "dist"),
  host = "127.0.0.1",
  port = 5173,
} = {}) {
  const baseDir = resolve(outDir);
  const securityHeaders = readHtmlSecurityHeaders(baseDir);

  const server = createServer((req, res) => {
    const method = req.method || "GET";
    if (method !== "GET" && method !== "HEAD") {
      res.writeHead(405, { "content-type": "text/plain; charset=utf-8" });
      res.end("Method Not Allowed\n");
      return;
    }

    const reqUrl = new URL(req.url || "/", `http://${host}`);
    let pathname = decodeURIComponent(reqUrl.pathname);
    if (pathname.endsWith("/")) {
      pathname += "index.html";
    }
    const safePath = normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, "");
    let filePath = join(baseDir, safePath);

    if (!filePath.startsWith(baseDir)) {
      res.writeHead(403);
      res.end("Forbidden\n");
      return;
    }

    if (existsSync(filePath) && statSync(filePath).isDirectory()) {
      filePath = join(filePath, "index.html");
    } else if (!existsSync(filePath) && !extname(filePath)) {
      const asDirIndex = join(filePath, "index.html");
      const asHtml = `${filePath}.html`;
      if (existsSync(asDirIndex)) filePath = asDirIndex;
      else if (existsSync(asHtml)) filePath = asHtml;
    }

    if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
      const notFound = join(baseDir, "404.html");
      if (existsSync(notFound)) {
        const body = readFileSync(notFound);
        res.writeHead(404, {
          "content-type": "text/html; charset=utf-8",
          ...securityHeaders,
        });
        res.end(method === "HEAD" ? undefined : body);
        return;
      }
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Not Found\n");
      return;
    }

    const ext = extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    const headers = { "content-type": contentType };
    if (ext === ".html") {
      Object.assign(headers, securityHeaders);
      if (pathname.startsWith("/studio/")) {
        headers["x-robots-tag"] = "noindex, nofollow";
        headers["cache-control"] = "private, no-store";
      }
    }
    const body = readFileSync(filePath);
    headers["content-length"] = String(body.length);
    res.writeHead(200, headers);
    res.end(method === "HEAD" ? undefined : body);
  });

  await new Promise((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(port, host, () => resolveListen());
  });

  const address = server.address();
  const actualPort = typeof address === "object" && address ? address.port : port;

  return {
    server,
    port: actualPort,
    url: `http://${host}:${actualPort}`,
    close: () =>
      new Promise((resolveClose, rejectClose) =>
        server.close((err) => (err ? rejectClose(err) : resolveClose())),
      ),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  let port = 5173;
  let host = "127.0.0.1";
  let outDir = resolve(root, "dist");
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--port" && args[i + 1]) {
      port = Number(args[i + 1]);
      i += 1;
    } else if (args[i] === "--host" && args[i + 1]) {
      host = args[i + 1];
      i += 1;
    } else if (args[i] === "--outDir" && args[i + 1]) {
      outDir = resolve(root, args[i + 1]);
      i += 1;
    }
  }
  const instance = await startPreviewServer({ outDir, host, port });
  console.log(`Preview server listening on ${instance.url} (${outDir})`);
}
