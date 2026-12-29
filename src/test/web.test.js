// The browser version: the build, the agreement gate and the platform layer. No network and no browser.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const { build } = require("../../scripts/build-web");

const out = build({ out: fs.mkdtempSync(path.join(os.tmpdir(), "ltn-web-")) });
const read = (f) => fs.readFileSync(path.join(out, f), "utf8");
const src = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");

test("every file a page loads is in the folder, and every script parses", () => {
  for (const page of ["index.html", "tv.html"]) {
    for (const [, ref] of read(page).matchAll(/<(?:script src|img[^>]*? src|link rel="(?:stylesheet|icon)" href)="([^"]+)"/g)) {
      assert.ok(fs.existsSync(path.join(out, ref.split("?")[0])), page + ": " + ref);
      if (/\.(js|css)/.test(ref)) assert.match(ref, /\?v=[0-9a-f]{10}$/, page + " must name the version: " + ref); // the host caches these for a year
    }
  }
  for (const f of fs.readdirSync(path.join(__dirname, "..", "renderer")).filter((f) => f.endsWith(".svg"))) assert.ok(fs.existsSync(path.join(out, f)), "channel icon " + f);
  for (const f of fs.readdirSync(out).filter((f) => f.endsWith(".js"))) new vm.Script(read(f), { filename: f });
});

test("the agreement page loads nothing from anyone else", () => {
  const h = read("index.html");
  assert.doesNotMatch(h, /<(script|img|iframe|link rel="stylesheet")[^>]*(src|href)="https?:/);
  assert.match(h, /id="agree"/);
  assert.match(h, /script-src 'self';/);
  assert.doesNotMatch(read("agree.js"), /fetch|XMLHttpRequest/);
});

test("the player page runs the app's own screens, and a policy that allows only our server and the two players", () => {
  const h = read("tv.html");
  assert.doesNotMatch(h, /<script src="[^"]*(hls\.min|node_modules)/);
  for (const f of ["player.js", "upnext.js", "stage.js", "web.js"]) assert.match(h, new RegExp('<script src="' + f.replace(".", "\\.") + "\\?v="), f);
  assert.match(h, /script-src 'self';/);
  assert.match(h, /connect-src https:\/\/ltn-tv-admin\.ltn-tv-admin\.workers\.dev;/);
  assert.doesNotMatch(h, /content="[^"]*\*/);
  for (const id of ["guide", "banner", "settings", "eps", "upnext", "wpc", "wsettings", "wclose", "touchbar", "teps", "tplayer", "tsettings", "tfav"]) assert.ok(h.includes('id="' + id + '"'), id);
});

test("the browser page starts with its player locked, and offers player controls", () => {
  const h = read("tv.html"), css = read("web.css");
  assert.match(h, /<iframe id="ytf"[^>]* tabindex="-1" inert>/);
  assert.match(h, /<div id="pchint"[ >]/); // the way back out of player controls, under the player (stage.js makes room)
  assert.match(read("web.js"), /setAttribute\("inert"|toggleAttribute\("inert"/);
  assert.doesNotMatch(css, /#(ytf|yt|tw)\b[^{}]*\{[^}]*pointer-events: auto/, "web.css must not unlock a player");
  assert.match(h, /body\.pc #ytf, body\.pc #twp iframe \{ pointer-events: auto; \}/);
});

// the web platform.js in a stand-in page
function platform({ agreed, width = 390, respond } = {}) {
  const asked = [], moved = [], on = {};
  const box = { textContent: "", append() {} };
  const context = vm.createContext({
    LTN_WEB: { api: "https://api.test", terms: 1 }, AbortSignal, JSON, Error, Object, encodeURIComponent,
    location: { hostname: "tv.lovethynerd.com", origin: "https://tv.lovethynerd.com", replace: (u) => moved.push(u) },
    localStorage: { getItem: () => (agreed ? '{"v":1}' : null) },
    document: { documentElement: { clientWidth: width, clientHeight: 800 }, getElementById: () => box, createElement: () => ({ append() {} }) },
    window: {}, addEventListener: (type, fn) => { on[type] = fn; },
    fetch: async (url) => { asked.push(url); const r = respond(url); return { status: r.status || 200, ok: (r.status || 200) < 300, text: async () => r.body }; },
  });
  vm.runInContext(read("platform.js") + "\nwindow.P = PLATFORM;", context);
  return { P: context.window.P, bw: context.window.bw, asked, moved, on, context };
}

test("withdrawing in another tab stops this one: players gone, saved copies gone, back to the agreement", () => {
  const p = platform({ agreed: true, respond: () => ({}) });
  const stored = { "ltn-feed-news": "x", "bw-settings": "x", other: "x" };
  let removed = 0;
  p.context.document.querySelectorAll = () => [{ remove: () => removed++ }];
  p.context.localStorage = new Proxy(stored, { get: (t, k) => (k === "getItem" ? () => null : k === "removeItem" ? (key) => delete t[key] : t[k]) });
  p.on.storage({ key: "bw-settings" });
  assert.deepEqual(p.moved, []);
  p.on.storage({ key: "ltn-agreed" });
  assert.deepEqual([p.moved, removed, Object.keys(stored)], [["./"], 1, ["other"]]);
});

test("before the agreement the player page sends the visitor back, and nothing is requested", async () => {
  const p = platform({ agreed: false, respond: () => ({ body: "{}" }) });
  assert.deepEqual(p.moved, ["./"]);
  await assert.rejects(p.bw.feed("config"));
  assert.equal(p.asked.length, 0);
});

test("after it, only the shared feed and the config are read: nothing is scraped or proxied", async () => {
  const p = platform({ agreed: true, respond: (u) => (u.endsWith("news.json") ? { status: 503, body: '{"configured":false}' } : u.endsWith("schedule.json") ? { status: 500, body: "" } : { body: '{"v":1}' }) });
  assert.equal((await p.bw.feed("shared", "live")).body, '{"v":1}');
  assert.equal((await p.bw.feed("shared", "news")).gone, true);
  await assert.rejects(p.bw.feed("shared", "schedule"));
  await p.bw.feed("config");
  for (const name of ["ytFeed", "siteFeed", "outreach", "twitch", "spotify"]) await assert.rejects(p.bw.feed(name, "x"), /not on the web/);
  await assert.rejects(p.bw.feed("shared", "../config"));
  assert.ok(p.asked.every((u) => /^https:\/\/api\.test\/(config\.json|feed\/v1\/\w+\.json)$/.test(u)), p.asked.join());
  assert.equal(p.bw.missionTrips, undefined);
  assert.equal(p.bw.accountSignIn, undefined);
});

test("Twitch gets the real host as parent, and no player below 400 pixels wide", () => {
  const narrow = platform({ agreed: true, width: 390, respond: () => ({}) });
  assert.equal(narrow.P.twitchParent, "tv.lovethynerd.com");
  assert.equal(narrow.P.twitchRoom("lovethynerd"), false);
  assert.equal(platform({ agreed: true, width: 400, respond: () => ({}) }).P.twitchRoom("lovethynerd"), true);
});

test("the app keeps its own values, so it behaves as before", () => {
  const P = vm.runInNewContext(src("renderer/platform.js") + "\nPLATFORM");
  assert.deepEqual([P.web, P.autoStart, P.spotify, P.controls, P.fs, P.embedExtra, P.reloadStuck, P.twitchParent], [false, true, true, 0, 0, "", true, "localhost"]);
  assert.equal(P.twitchRoom(), true);
  const { page } = require("./page");
  const url = page().run('ytEmbed("abc")');
  assert.equal(url, "https://www.youtube-nocookie.com/embed/abc?autoplay=1&loop=1&controls=0&disablekb=1&modestbranding=1&rel=0&iv_load_policy=3&fs=0&playsinline=1&cc_load_policy=0&enablejsapi=1");
});

test("the browser page shows Twitch in a plain frame and never loads Twitch's script", async () => {
  const { page } = require("./page");
  const p = page();
  const made = [];
  p.run("PLATFORM.twitchScript = false; PLATFORM.twitchParent = 'tv.lovethynerd.com'");
  p.run("this.frames = []; document.createElement = (tag) => ({ tag }); document.head = { append() { throw new Error('a script was added'); } }");
  p.run("$ = ((old) => (s) => (s === '#twp' ? { textContent: '', append: (f) => frames.push(f) } : old(s)))($)");
  await p.run("ltnTwitchShow('lovethynerd', 1)");
  made.push(...p.run("frames"));
  assert.equal(made.length, 1);
  assert.equal(made[0].tag, "iframe");
  assert.equal(made[0].src, "https://player.twitch.tv/?channel=lovethynerd&parent=tv.lovethynerd.com&autoplay=true&muted=true");
});
