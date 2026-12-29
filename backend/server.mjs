import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const DATA_DIR = path.join(__dirname, "data");
const CONVERTER_PY = path.resolve(__dirname, "..", "asset-pipeline", "sro_converter.py");
const PORT = Number(process.env.PORT || 8080);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

const VALID_JOBS = new Set(["stats", "textdata", "terrain", "objects", "chars", "all"]);
let activeJob = null;

function readJson(name, fallback) {
  const fp = path.join(DATA_DIR, name);
  if (!fs.existsSync(fp)) return fallback;
  try {
    return JSON.parse(fs.readFileSync(fp, "utf-8"));
  } catch {
    return fallback;
  }
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
  });
  res.end(JSON.stringify(payload));
}

function filterRows(rows, q, limit) {
  const query = (q || "").trim().toLowerCase();
  const max = Math.max(1, Math.min(200, Number(limit) || 50));
  if (!query) return { total: rows.length, rows: rows.slice(0, max) };
  const matched = rows.filter((r) =>
    Object.values(r).some((v) => String(v).toLowerCase().includes(query))
  );
  return { total: matched.length, rows: matched.slice(0, max) };
}

const server = http.createServer((req, res) => {
  const parsed = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);
  const pathname = parsed.pathname;

  // --- REST API ---
  if (pathname === "/api/stats" && req.method === "GET") {
    const stats = readJson("conversion_stats.json", {});
    return sendJson(res, 200, { ...stats, activeJob });
  }
  if (pathname === "/api/items" && req.method === "GET") {
    const items = readJson("items.json", []);
    return sendJson(res, 200, filterRows(items, parsed.searchParams.get("q"), parsed.searchParams.get("limit")));
  }
  if (pathname === "/api/skills" && req.method === "GET") {
    const skills = readJson("skills.json", []);
    return sendJson(res, 200, filterRows(skills, parsed.searchParams.get("q"), parsed.searchParams.get("limit")));
  }
  if (pathname === "/api/characters" && req.method === "GET") {
    const chars = readJson("characters.json", []);
    return sendJson(res, 200, filterRows(chars, parsed.searchParams.get("q"), parsed.searchParams.get("limit")));
  }
  if (pathname === "/api/job-status" && req.method === "GET") {
    return sendJson(res, 200, { activeJob });
  }
  if (pathname.startsWith("/api/convert/") && req.method === "POST") {
    const job = pathname.replace("/api/convert/", "").toLowerCase();
    if (!VALID_JOBS.has(job)) return sendJson(res, 400, { error: "Invalid job" });
    if (activeJob && activeJob.running) return sendJson(res, 409, { error: "A conversion job is already running", activeJob });

    const startedAt = new Date().toISOString();
    activeJob = { job, running: true, startedAt, finishedAt: null, exitCode: null, log: `Starting sro_converter.py ${job}...\n` };
    const proc = spawn("python", [CONVERTER_PY, job], { stdio: ["ignore", "pipe", "pipe"] });
    proc.stdout.on("data", (d) => {
      activeJob.log += d.toString();
    });
    proc.stderr.on("data", (d) => {
      activeJob.log += d.toString();
    });
    proc.on("close", (code) => {
      activeJob.running = false;
      activeJob.exitCode = code;
      activeJob.finishedAt = new Date().toISOString();
    });
    return sendJson(res, 202, { ok: true, activeJob });
  }

  // --- Static Dashboard UI ---
  const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      return res.end("Not Found");
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream" });
    res.end(data);
  });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Silkroad Web Backend & Dashboard running at http://127.0.0.1:${PORT}/`);
});
