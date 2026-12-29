// Builds the browser version into a static folder, to be hosted at tv.lovethynerd.com/watch. It is the app's own renderer with src/web/ on top.
//   node scripts/build-web.js                         -> web-dist/watch, reading the live server
//   node scripts/build-web.js --api=http://localhost:8787 --serve=8790    local preview against a local Worker
// Nothing here uploads anything.
const fs = require("fs");
const path = require("path");
const http = require("http");

const ROOT = path.join(__dirname, "..");
const SRC = path.join(ROOT, "src");
const API = "https://ltn-tv-admin.ltn-tv-admin.workers.dev";
const SITE = "https://tv.lovethynerd.com";
const DESCRIPTION = "Love Thy Nerd TV in your browser: our shows, streams and news, always on.";

const read = (...p) => fs.readFileSync(path.join(SRC, ...p), "utf8").replace(/\r\n/g, "\n");
/** Replace exactly one occurrence; a changed app page must fail the build rather than ship half converted. */
function swap(text, from, to) {
  const parts = text.split(from);
  if (parts.length !== 2) throw new Error("web build: expected one of " + String(from).slice(0, 60) + ", found " + (parts.length - 1));
  return parts[0] + to + parts[1];
}

const csp = (api) => "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; font-src 'self'; connect-src " + api
  + "; frame-src https://www.youtube.com https://www.youtube-nocookie.com https://player.twitch.tv; object-src 'none'; base-uri 'none'; form-action 'none'; manifest-src 'self'";

const meta = (title) => `<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="strict-origin-when-cross-origin">
<meta name="description" content="${DESCRIPTION}">
<link rel="canonical" href="${SITE}/watch/">
<meta property="og:type" content="website">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${DESCRIPTION}">
<meta property="og:url" content="${SITE}/watch/">
<meta property="og:image" content="${SITE}/assets/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="icon.png">
<link rel="manifest" href="manifest.webmanifest">
<link rel="apple-touch-icon" href="icon-180.png">
<meta name="theme-color" content="#140e29">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="LTN TV">
<title>${title}</title>`;

// Added to a phone's home screen, the player opens on its own, without the browser's bars.
const MANIFEST = JSON.stringify({ name: "LTN TV", short_name: "LTN TV", description: DESCRIPTION, start_url: "./", scope: "./", display: "standalone", background_color: "#140e29", theme_color: "#140e29",
  icons: [{ src: "icon-192.png", sizes: "192x192", type: "image/png" }, { src: "icon.png", sizes: "512x512", type: "image/png" }] }) + "\n";

// What a browser needs that the app does not: a way to these by touch, as there may be no keyboard.
const ICON = (d) => `<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const key = (id, label, d) => `<button type="button" id="${id}">${ICON(d)}<span>${label}</span></button>`;
const TOUCHBAR = `<nav id="touchbar" aria-label="TV controls">
  ${key("teps", "Episodes", '<path d="M4 6h16M4 12h10M4 18h10"/><path d="m17 13 4 2.5-4 2.5z"/>')}
  ${key("tplayer", "Controls", '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3z"/>')}
  ${key("tsettings", "Settings", '<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.5"/><circle cx="8" cy="17" r="2.5"/>')}
  ${key("tfav", "Favorite", '<path d="m12 4 2.4 5 5.4.6-4 3.7 1.1 5.4L12 16l-4.9 2.7 1.1-5.4-4-3.7 5.4-.6z"/>')}
</nav>`;
const BUTTONS = `  <button type="button" id="wpc">Player Controls (P)</button>
        <button type="button" id="wsettings">Settings (S)</button>
        <button type="button" id="wclose">Close Guide (G)</button>
      </div>`;

function playerPage(api) {
  let h = read("renderer", "index.html");
  h = swap(h, "<title>LTN TV</title>", meta("LTN TV"));
  h = h.replace(/<meta http-equiv="Content-Security-Policy" content="[^"]*">/, () => `<meta http-equiv="Content-Security-Policy" content="${csp(api)}">`);
  h = swap(h, "</style>", '</style>\n<link rel="stylesheet" href="web.css">');
  h = swap(h, "<body>", '<body class="web">\n' + TOUCHBAR);
  h = swap(h, '<button type="button" id="glive" hidden>Back to Live (L)</button>\n      </div>', '<button type="button" id="glive" hidden>Back to Live (L)</button>\n      ' + BUTTONS);
  h = swap(h, 'allow="autoplay; encrypted-media"', 'allow="autoplay; encrypted-media; fullscreen" title="YouTube player" tabindex="-1" inert');
  h = swap(h, '<div class="go">LOADING THE GUIDE...</div>', '<button type="button" class="go">LOADING THE GUIDE...</button>\n  <p>Tap to start with sound.</p>');
  const from = h.indexOf('<script src="platform.js">'), to = h.lastIndexOf("</script>") + "</script>".length;
  if (from < 0) throw new Error("web build: scripts not found");
  const scripts = ["config.js", "platform.js", "feed.js", "ltn.js", "breaks.js", "player.js", "upnext.js", "stage.js", "web.js"].map((s) => `<script src="${s}"></script>`).join("\n");
  return h.slice(0, from) + scripts + h.slice(to);
}

function agreePage() {
  let h = read("renderer", "agree.html");
  h = swap(h, '<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>LTN TV: before you watch</title>', meta("LTN TV: before you watch"));
  h = swap(h, "<!-- Nothing here comes from anywhere but the app itself. -->", "<!-- Nothing here comes from anywhere but this site. -->");
  h = swap(h, "basic details about your app", "basic details about your browser");
  h = swap(h, "Your settings and favorites stay on this PC.", "Your choices and favorites stay in this browser.");
  h = swap(h, "(opens in your web browser)", "(opens in a new tab)");
  h = h.replace(/ data-doc="\w+"/g, ' target="_blank" rel="noopener noreferrer"');
  h = swap(h, ">Quit</button>", ">No thanks</button>");
  h = swap(h, "Arrow keys or Tab move. Enter chooses. Links open in your web browser.", "Links open in a new tab.");
  h = swap(h, "base-uri 'none'; form-action", "manifest-src 'self'; base-uri 'none'; form-action");
  return swap(h, '<script src="agree.js"></script>', '<script src="config.js"></script>\n<script src="agree.js"></script>');
}

function build({ out = path.join(ROOT, "web-dist", "watch"), api = API } = {}) {
  if (!/^(https:\/\/[\w.-]+|http:\/\/localhost(:\d+)?)$/.test(api)) throw new Error("web build: the api must be an https origin or http://localhost");
  const { TERMS_VERSION } = require(path.join(SRC, "consent.js"));
  const files = {
    "index.html": agreePage(),
    "tv.html": playerPage(api),
    "config.js": "window.LTN_WEB = " + JSON.stringify({ api, terms: TERMS_VERSION }) + ";\n",
    "manifest.webmanifest": MANIFEST,
    ".htaccess": read("web", "htaccess").replace("__CSP__", () => csp(api)),
  };
  for (const f of ["platform.js", "agree.js", "web.js", "web.css"]) files[f] = read("web", f);
  for (const f of ["feed.js", "ltn.js", "breaks.js", "player.js", "upnext.js", "stage.js"]) files[f] = read("renderer", f);
  // The host tells browsers to keep scripts and pages for months, except the front page of a folder (index.html).
  // So every file it leads to is named with the version of this build.
  const hash = require("crypto").createHash("sha256");
  for (const text of Object.values(files)) hash.update(text);
  const v = "?v=" + hash.digest("hex").slice(0, 10);
  for (const page of ["index.html", "tv.html"]) files[page] = files[page].replace(/(<script src="|<link rel="stylesheet" href=")([\w-]+\.(?:js|css))"/g, (m, tag, f) => tag + f + v + '"');
  files["agree.js"] = files["agree.js"].replace(/"tv\.html"/g, () => '"tv.html' + v + '"');
  fs.mkdirSync(out, { recursive: true });
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(out, name), text);
  fs.copyFileSync(path.join(SRC, "renderer", "ltn-wordmark.png"), path.join(out, "ltn-wordmark.png"));
  fs.copyFileSync(path.join(SRC, "icon.png"), path.join(out, "icon.png"));
  for (const f of ["icon-180.png", "icon-192.png"]) fs.copyFileSync(path.join(SRC, "web", f), path.join(out, f));
  fs.copyFileSync(path.join(SRC, "renderer", "bg.webp"), path.join(out, "bg.webp"));
  fs.copyFileSync(path.join(SRC, "renderer", "bible.svg"), path.join(out, "bible.svg"));
  fs.copyFileSync(path.join(SRC, "renderer", "news.svg"), path.join(out, "news.svg"));
  fs.copyFileSync(path.join(SRC, "renderer", "longplay.svg"), path.join(out, "longplay.svg"));
  for (const f of ["manrope-latin.woff2", "manrope-latin-ext.woff2", "unbounded-latin.woff2", "unbounded-latin-ext.woff2", "OFL-manrope.txt", "OFL-unbounded.txt"]) fs.copyFileSync(path.join(SRC, "renderer", f), path.join(out, f));
  return out;
}

/** Local preview only: this computer, this folder, at /watch/. */
function serve(dir, port) {
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".txt": "text/plain", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" };
  return http.createServer((req, res) => {
    const url = new URL(req.url, "http://localhost").pathname;
    if (url === "/watch" || url === "/") return res.writeHead(302, { Location: "/watch/" }).end();
    const name = url === "/watch/" ? "index.html" : url.slice("/watch/".length);
    if (!url.startsWith("/watch/") || !/^\w[\w.-]*$/.test(name) || !types[path.extname(name)] || !fs.existsSync(path.join(dir, name))) return res.writeHead(404).end("Not found");
    res.writeHead(200, { "Content-Type": types[path.extname(name)], "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }).end(fs.readFileSync(path.join(dir, name)));
  }).listen(port, "127.0.0.1", () => console.log("preview on http://localhost:" + port + "/watch/"));
}

module.exports = { build };

if (require.main === module) {
  const arg = (n) => (process.argv.find((a) => a.startsWith("--" + n + "=")) || "").slice(n.length + 3);
  const out = build({ api: arg("api") || API, out: arg("out") || undefined });
  console.log("built " + out);
  if (arg("serve")) serve(out, +arg("serve"));
}
