import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CONFIG_PATH = path.join(__dirname, "config.json");
const PORT = Number(process.env.PORT || 4173);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".svg": "image/svg+xml; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".jpg": "image/jpeg",
  ".png": "image/png",
};

function renderColumn(config, mode) {
  const img = (name, alt, width) =>
    `<img src="/profile/cards/${name}-${mode}.svg" alt="${alt}" style="width:${width};height:auto;display:inline-block;vertical-align:top;">`;

  const proj = config.projects.map(
    (p) =>
      `<a href="${p.url}" target="_blank" rel="noopener noreferrer" style="display:inline-block;width:49%;">${img(
        `project-${p.id}`,
        p.name,
        "100%"
      )}</a>`
  );

  const links = config.links.map(
    (l) =>
      `<a href="${l.url}" target="_blank" rel="noopener noreferrer" style="display:inline-block;width:23.5%;">${img(
        `link-${l.id}`,
        l.label,
        "100%"
      )}</a>`
  );

  return `
    <div class="gh-canvas gh-${mode}">
      <div class="gh-header-bar">
        <span class="dot"></span>
        <span>${config.username} / README.md — <strong>${mode.toUpperCase()} MODE</strong> (896px GitHub width)</span>
      </div>
      <div class="gh-readme">
        <div class="row">${img("header", "Header", "100%")}</div>
        <div class="row">${img("about", "About", "100%")}</div>
        <div class="row">${img("stack", "Stack", "100%")}</div>
        <div class="row pair">
          ${img("stats", "Stats", "49%")}
          ${img("languages", "Languages", "49%")}
        </div>
        <div class="row">${img("streak", "Streak", "100%")}</div>
        <div class="row">${img("projects-heading", "Projects", "100%")}</div>
        <div class="row pair">
          ${proj[0]}
          ${proj[1]}
        </div>
        <div class="row pair">
          ${proj[2]}
          ${proj[3]}
        </div>
        <div class="row links">
          ${links.join("\n          ")}
        </div>
        <div class="row">${img("footer", "Footer", "100%")}</div>
      </div>
    </div>
  `;
}

async function buildPreviewHtml() {
  const config = JSON.parse(await fs.readFile(CONFIG_PATH, "utf8"));
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${config.username} — GitHub Profile README Preview</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
      background: #161b22;
      color: #e6edf3;
    }
    .toolbar {
      position: sticky;
      top: 0;
      z-index: 10;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 12px 24px;
      background: #0d1117;
      border-bottom: 1px solid #30363d;
      gap: 16px;
      flex-wrap: wrap;
    }
    .toolbar h1 {
      margin: 0;
      font-size: 15px;
      font-weight: 600;
    }
    .controls {
      display: flex;
      gap: 8px;
    }
    .controls button {
      background: #21262d;
      color: #e6edf3;
      border: 1px solid #30363d;
      border-radius: 6px;
      padding: 6px 14px;
      font-size: 13px;
      cursor: pointer;
    }
    .controls button.active {
      background: #E1141A;
      border-color: #E1141A;
      color: #fff;
      font-weight: 600;
    }
    .stage {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 32px;
      padding: 28px 20px 64px;
    }
    .stage.split {
      flex-direction: row;
      align-items: flex-start;
      justify-content: center;
      flex-wrap: wrap;
    }
    .gh-canvas {
      width: 100%;
      max-width: 944px;
      border-radius: 12px;
      overflow: hidden;
      border: 1px solid #30363d;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.35);
    }
    .gh-light {
      background: #ffffff;
      color: #1f2328;
      border-color: #d0d7de;
    }
    .gh-dark {
      background: #0d1117;
      color: #e6edf3;
    }
    .gh-header-bar {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 10px 24px;
      font-size: 12px;
      border-bottom: 1px solid rgba(128, 128, 128, 0.2);
    }
    .gh-header-bar .dot {
      width: 9px;
      height: 9px;
      border-radius: 2px;
      background: #E1141A;
      display: inline-block;
    }
    .gh-readme {
      max-width: 896px;
      margin: 0 auto;
      padding: 24px 0 28px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .row {
      width: 100%;
    }
    .pair {
      display: flex;
      justify-content: space-between;
      align-items: stretch;
    }
    .links {
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <div class="toolbar">
    <h1>GitHub Profile README Preview — @${config.username}</h1>
    <div class="controls">
      <button id="btn-both" class="active" onclick="setView('both')">Light + Dark</button>
      <button id="btn-light" onclick="setView('light')">Light Only</button>
      <button id="btn-dark" onclick="setView('dark')">Dark Only</button>
    </div>
  </div>
  <main id="stage" class="stage">
    <section id="wrap-light" style="width:100%;display:flex;justify-content:center;">
      ${renderColumn(config, "light")}
    </section>
    <section id="wrap-dark" style="width:100%;display:flex;justify-content:center;">
      ${renderColumn(config, "dark")}
    </section>
  </main>
  <script>
    function setView(mode) {
      document.getElementById('wrap-light').classList.toggle('hidden', mode === 'dark');
      document.getElementById('wrap-dark').classList.toggle('hidden', mode === 'light');
      document.getElementById('btn-both').classList.toggle('active', mode === 'both');
      document.getElementById('btn-light').classList.toggle('active', mode === 'light');
      document.getElementById('btn-dark').classList.toggle('active', mode === 'dark');
    }
  </script>
</body>
</html>`;
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);
    const pathname = decodeURIComponent(reqUrl.pathname);

    if (pathname === "/" || pathname === "/index.html") {
      const html = await buildPreviewHtml();
      res.writeHead(200, { "Content-Type": MIME[".html"], "Cache-Control": "no-store" });
      res.end(html);
      return;
    }

    const resolved = path.resolve(ROOT, "." + pathname);
    if (!resolved.startsWith(ROOT)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    const data = await fs.readFile(resolved);
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end("Not found");
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Preview server running at http://127.0.0.1:${PORT}`);
});
