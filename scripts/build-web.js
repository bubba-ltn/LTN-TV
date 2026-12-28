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

const csp = (api) => "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; connect-src " + api
  + "; frame-src https://www.youtube.com https://www.youtube-nocookie.com https://player.twitch.tv; object-src 'none'; base-uri 'none'; form-action 'none'";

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
<title>${title}</title>`;

const CHROME = `</div>
  <section id="webinfo" aria-label="Now playing"><div role="status"><button type="button" id="wpcnote" hidden>Player controls are on: you can use the video now. To leave, press here, the Controls on button, P or Esc.</button></div><p id="wpchint" hidden>To skip an ad, or to start a video that will not play, turn on Player controls.</p><p id="webchannel"></p><h1 id="webtitle"></h1><p id="webnext"></p><p id="webstatus" role="status"></p></section>
  <div class="bar">
    <button type="button" id="wprev">Previous</button>
    <button type="button" id="wnext">Next</button>
    <button type="button" id="wmute">Mute</button>
    <button type="button" id="wcc" aria-pressed="false">Captions off</button>
    <button type="button" id="wfull">Full screen</button>
    <button type="button" id="wpc" aria-pressed="false" hidden>Player controls</button>
    <button type="button" id="wfav" aria-pressed="false">Favorite</button>
    <button type="button" id="wfavonly">Favorites only</button>
    <button type="button" id="wpause" hidden>Pause news</button>
    <button type="button" id="wover" hidden>Start over</button>
    <button type="button" id="weps" aria-expanded="false" aria-controls="wepslist" hidden>Episodes on Demand</button>
  </div>
  <div id="wepslist" role="group" aria-label="Episodes" hidden></div>
  <nav id="weblist" aria-label="Channels"></nav>
  <footer>
    <a href="${SITE}/terms/" target="_blank" rel="noopener noreferrer">Terms of Service</a>
    <a href="${API}/privacy" target="_blank" rel="noopener noreferrer">Privacy notice</a>
    <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer">YouTube Terms of Service</a>
    <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">Google Privacy Policy</a>
    <a href="${SITE}/advertise/">Advertise with us</a>
    <a href="${SITE}/join/">Join LTN TV</a>
    <button type="button" id="wwithdraw">Withdraw my agreement</button>
  </footer>
</main>
`;

function playerPage(api) {
  let h = read("renderer", "index.html");
  h = swap(h, "<title>LTN TV</title>", meta("LTN TV"));
  h = h.replace(/<meta http-equiv="Content-Security-Policy" content="[^"]*">/, () => `<meta http-equiv="Content-Security-Policy" content="${csp(api)}">`);
  h = swap(h, "</style>", '</style>\n<link rel="stylesheet" href="web.css">');
  h = swap(h, "<body>", '<body class="web">');
  h = swap(h, '<div class="layer" id="ltn">', '<main>\n<div id="screen">\n<div class="layer" id="ltn">');
  h = swap(h, '<div class="layer" id="guide">', CHROME + '<div class="layer" id="guide">');
  h = swap(h, 'allow="autoplay; encrypted-media"', 'allow="autoplay; encrypted-media; fullscreen" title="YouTube player" tabindex="-1" inert');
  h = swap(h, '<div class="go">LOADING THE GUIDE...</div>', '<button type="button" class="go">LOADING THE GUIDE...</button>\n  <p>Tap to start with sound.</p>');
  const from = h.indexOf('<script src="platform.js">'), to = h.lastIndexOf("</script>") + "</script>".length;
  if (from < 0) throw new Error("web build: scripts not found");
  const scripts = ["config.js", "platform.js", "feed.js", "ltn.js", "breaks.js", "player.js", "web.js"].map((s) => `<script src="${s}"></script>`).join("\n");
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
  return swap(h, '<script src="agree.js"></script>', '<script src="config.js"></script>\n<script src="agree.js"></script>');
}

function build({ out = path.join(ROOT, "web-dist", "watch"), api = API } = {}) {
  if (!/^(https:\/\/[\w.-]+|http:\/\/localhost(:\d+)?)$/.test(api)) throw new Error("web build: the api must be an https origin or http://localhost");
  const { TERMS_VERSION } = require(path.join(SRC, "consent.js"));
  const files = {
    "index.html": agreePage(),
    "tv.html": playerPage(api),
    "config.js": "window.LTN_WEB = " + JSON.stringify({ api, terms: TERMS_VERSION }) + ";\n",
    ".htaccess": read("web", "htaccess").replace("__CSP__", () => csp(api)),
  };
  for (const f of ["platform.js", "agree.js", "web.js", "web.css"]) files[f] = read("web", f);
  for (const f of ["feed.js", "ltn.js", "breaks.js", "player.js"]) files[f] = read("renderer", f);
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
  fs.copyFileSync(path.join(SRC, "renderer", "bg.webp"), path.join(out, "bg.webp"));
  fs.copyFileSync(path.join(SRC, "renderer", "bible.svg"), path.join(out, "bible.svg"));
  fs.copyFileSync(path.join(SRC, "renderer", "news.svg"), path.join(out, "news.svg"));
  return out;
}

/** Local preview only: this computer, this folder, at /watch/. */
function serve(dir, port) {
  const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml" };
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
