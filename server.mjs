/**
 * server.mjs — local development server: hosts the two sites on two
 * different origins (ports), exactly as they would be deployed, with CORS
 * enabled on the public agent artifacts.
 *
 *   node server.mjs
 *   Travel desk:  http://127.0.0.1:8080/
 *   Ferry:        http://127.0.0.1:8090/
 */

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
};

function serve(rootDir, port) {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://127.0.0.1:${port}`);
      let path = decodeURIComponent(url.pathname);
      if (path.endsWith("/")) path += "index.html";
      let file;
      if (path.startsWith("/shared/")) {
        file = join(ROOT, normalize(path));
      } else {
        file = join(ROOT, rootDir, normalize(path));
      }
      const data = await readFile(file);
      res.writeHead(200, {
        "Content-Type": TYPES[extname(file)] || "application/octet-stream",
        // Public agent artifacts must be readable cross-origin (spec 3.4).
        "Access-Control-Allow-Origin": "*",
      });
      res.end(data);
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("not found");
    }
  });
  server.listen(port, "127.0.0.1", () => {
    console.log(`Serving ${rootDir} at http://127.0.0.1:${port}/`);
  });
}

serve("souk-and-sail", 8080);
serve("harbor-ferry", 8090);
