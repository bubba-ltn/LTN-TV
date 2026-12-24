const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { EventEmitter } = require("events");
const net = require("net");
const { spawn } = require("child_process");
const { startServer } = require("../local-server");
const { validSetting } = require("../settings");
const http = require("../http");
const update = require("../update");
const { createFeeds } = require("../feeds");

/** A stand-in for Electron's net: routes maps an address to {status, body} or {redirect}. */
function fakeNet(routes, seen = []) {
  return {
    request({ url }) {
      const req = new EventEmitter();
      let at = url;
      req.setHeader = () => {};
      req.abort = () => {};
      const step = () => {
        seen.push(at);
        const r = routes[at] || { status: 404, body: "" };
        if (r.redirect) {
          let followed = false;
          req.followRedirect = () => { followed = true; };
          req.emit("redirect", 302, "GET", r.redirect);
          if (followed) { at = r.redirect; step(); }
          return;
        }
        const res = (async function* () { yield Buffer.from(r.body || ""); })();
        res.statusCode = r.status || 200;
        req.emit("response", res);
      };
      req.end = () => setImmediate(step);
      return req;
    },
  };
}

const keys = () => crypto.generateKeyPairSync("ed25519", { publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
const KEY = keys();
const BYTES = "pretend installer";
const SHA = crypto.createHash("sha256").update(BYTES).digest("hex");
const NAME = "LTN-TV-Setup-2.9.1.exe";
const BASE = "https://github.com/bubba-ltn/LTN-TV/releases/download/v2.9.1/";
const sign = (facts, key = KEY.privateKey) => crypto.sign(null, update.signedMessage(facts), key).toString("base64");
const goodSig = sign({ version: "2.9.1", name: NAME, sha256: SHA });
const asset = { name: NAME, url: BASE + NAME, sigUrl: BASE + NAME + ".sig", size: BYTES.length, digest: "sha256:" + SHA };
const trust = { version: "2.9.1", current: "2.9.0", signature: goodSig, publicKey: KEY.publicKey };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "ltn-test-"));
const put = (name = NAME, body = BYTES) => { const f = path.join(tmp(), name); fs.writeFileSync(f, body); return f; };

test("only https to a named host is allowed", () => {
  const ok = (u) => http.allowed(u, ["github.com"]);
  assert.equal(ok("https://github.com/x"), true);
  for (const u of ["http://github.com/x", "https://github.com.evil.example/x", "https://evil.example/github.com", "https://user@github.com/x", "https://github.com:8443/x", "file:///c:/x", "nonsense"]) assert.equal(ok(u), false, u);
});

test("a redirect off the allowlist is refused and never requested", async () => {
  const seen = [];
  const net = fakeNet({ "https://github.com/a": { redirect: "https://evil.example/a" } }, seen);
  await assert.rejects(http.text(net, "https://github.com/a", { hosts: ["github.com"] }), /not allowed/);
  assert.deepEqual(seen, ["https://github.com/a"]);
});

test("responses over the size cap are refused", async () => {
  const net = fakeNet({ "https://github.com/a": { body: "x".repeat(100) } });
  await assert.rejects(http.text(net, "https://github.com/a", { hosts: ["github.com"], maxBytes: 10 }), /too large/);
});

test("feeds take ids, not addresses", async () => {
  const seen = [];
  const feed = createFeeds(fakeNet({ "https://lovethynerd.com/feed": { body: "<rss/>" } }, seen));
  assert.equal(await feed("siteFeed"), "<rss/>");
  for (const args of [["ytFeed", "https://evil.example"], ["ytPlaylist", "PL../../x"], ["ytLive", "abc"], ["ytIsShort", "a&b=c"], ["twitch", "a/b", "title"], ["twitch", "abc", "../x"], ["spotify", "x"]]) await assert.rejects(feed(...args), /bad id/, args.join(" "));
  for (const name of ["fetch", "toString", "__proto__", "constructor"]) await assert.rejects(feed(name, "https://evil.example"), /unknown feed/, name);
  assert.deepEqual(seen, ["https://lovethynerd.com/feed"]);
});

test("a Short is told apart by where YouTube sends it", async () => {
  const feed = createFeeds(fakeNet({
    "https://www.youtube.com/shorts/aaaaaaaaaaa": { status: 200 },
    "https://www.youtube.com/shorts/bbbbbbbbbbb": { redirect: "https://www.youtube.com/watch?v=bbbbbbbbbbb" },
  }));
  assert.equal(await feed("ytIsShort", "aaaaaaaaaaa"), true);
  assert.equal(await feed("ytIsShort", "bbbbbbbbbbb"), false);
});

test("only this repository's installer for this tag is offered", () => {
  const release = (url, name = NAME) => ({ tag_name: "v2.9.1", html_url: "https://evil.example", assets: [{ name, browser_download_url: url, size: 1, digest: asset.digest }] });
  assert.equal(update.readRelease(release(BASE + NAME), false).asset.name, NAME);
  assert.equal(update.readRelease(release(BASE + NAME), false).url, update.RELEASES_PAGE);
  for (const url of ["https://evil.example/" + NAME, "https://github.com/someone/LTN-TV/releases/download/v2.9.1/" + NAME, BASE.replace("v2.9.1", "v2.9.0") + NAME, "http" + (BASE + NAME).slice(5)])
    assert.equal(update.readRelease(release(url), false).asset, null, url);
  assert.equal(update.readRelease(release(BASE + "evil-setup.exe", "evil-setup.exe"), false).asset, null);
});

test("a signed installer that matches its checksum passes", async () => {
  const f = put();
  await update.verifyInstaller(f, asset, trust);
  assert.equal(fs.existsSync(f), true);
});

test("anything else is refused and deleted", async () => {
  const cases = {
    "no checksum": [{ ...asset, digest: "" }, trust, /no checksum/],
    "wrong checksum": [{ ...asset, digest: "sha256:" + "0".repeat(64) }, trust, /does not match/],
    "no signature": [asset, { ...trust, signature: "" }, /not signed/],
    "another key": [asset, { ...trust, signature: sign({ version: "2.9.1", name: NAME, sha256: SHA }, keys().privateKey) }, /not signed/],
    "signed for other contents": [asset, { ...trust, signature: sign({ version: "2.9.1", name: NAME, sha256: "1".repeat(64) }) }, /not signed/],
    "old signed installer offered as new": [asset, { ...trust, version: "2.9.2", signature: goodSig }, /not signed/],
    "downgrade": [asset, { ...trust, current: "3.0.0" }, /not newer/],
  };
  for (const [name, [a, t, why]] of Object.entries(cases)) {
    const f = put();
    await assert.rejects(update.verifyInstaller(f, a, t), why, name);
    assert.equal(fs.existsSync(f), false, name);
  }
});

test("download keeps a good installer and leaves nothing behind for a bad one", async () => {
  const opts = (dir) => ({ tmpDir: dir, version: "2.9.1", current: "2.9.0", publicKey: KEY.publicKey });
  const routes = (body) => ({
    [asset.sigUrl]: { redirect: "https://release-assets.githubusercontent.com/sig" },
    "https://release-assets.githubusercontent.com/sig": { body: goodSig + "\n" },
    [asset.url]: { body },
  });
  const dir = tmp();
  const file = await update.downloadInstaller(fakeNet(routes(BYTES)), asset, opts(dir));
  assert.equal(fs.readFileSync(file, "utf8"), BYTES);
  const bad = tmp();
  await assert.rejects(update.downloadInstaller(fakeNet(routes("pretend INSTALLER")), asset, opts(bad)), /does not match/);
  assert.deepEqual(fs.readdirSync(bad), []);
  await assert.rejects(update.downloadInstaller(fakeNet({}), { ...asset, sigUrl: "" }, opts(bad)), /not signed/);
});

test("the embedded release key is an ed25519 public key", () => {
  assert.equal(crypto.createPublicKey(require("../release-key")).asymmetricKeyType, "ed25519");
});

test("settings of the wrong shape are not used", () => {
  const d = { volume: 0.8, favorites: [] };
  assert.equal(validSetting(d, "favorites", ["a"]), true);
  for (const bad of [null, {}, "a", 3, [1], [null]]) assert.equal(validSetting(d, "favorites", bad), false, JSON.stringify(bad));
  assert.equal(validSetting(d, "volume", 0.5), true);
  assert.equal(validSetting(d, "volume", "1"), false);
  assert.equal(validSetting(d, "toString", () => 1), false);
});

test("the page server holds both loopback addresses, or moves to a port where it can", async () => {
  const squatter = net.createServer();
  const taken = await new Promise((r) => squatter.listen({ port: 0, host: "::1" }, () => r(squatter.address().port)));
  const server = await startServer(path.join(__dirname, ".."), taken);
  try {
    assert.notEqual(server.port, taken);
    for (const host of ["127.0.0.1", "[::1]"]) assert.equal((await fetch("http://" + host + ":" + server.port + "/renderer/index.html")).status, 200, host);
    assert.equal((await fetch("http://127.0.0.1:" + server.port + "/main.js")).status, 404);
  } finally { server.close(); squatter.close(); }
});

test("the update helper runs installer then app, even from a folder with % in its name", { skip: process.platform !== "win32" }, async () => {
  const dir = path.join(tmp(), "50%TEMP% off & more");
  fs.mkdirSync(dir);
  const installer = path.join(dir, "setup.exe"), app = path.join(dir, "app.exe"), seen = path.join(dir, "seen.txt"), marker = path.join(tmp(), "marker.js");
  fs.copyFileSync(process.execPath, installer); // copies of node stand in for both programs; marker.js notes who ran
  fs.copyFileSync(process.execPath, app);
  fs.writeFileSync(marker, "require('fs').appendFileSync(process.env.SEEN, require('path').basename(process.execPath) + ' ' + process.argv.slice(1).length + '\\n'); process.exit(0);");
  const h = update.installerCommand(installer, app, { ...process.env, SEEN: seen, NODE_OPTIONS: '--require "' + marker.replace(/\\/g, "/") + '"' });
  assert.match(h.command, /System32[\\/]cmd\.exe$/i);
  assert.match(h.options.cwd, /System32$/i);
  assert.ok(!h.args.join(" ").includes(dir), "no path is written into the command line");
  await new Promise((r) => spawn(h.command, h.args, { ...h.options, detached: false }).on("exit", r));
  for (let i = 0; i < 100 && !(fs.existsSync(seen) && fs.readFileSync(seen, "utf8").includes("app.exe")); i++) await new Promise((r) => setTimeout(r, 100));
  assert.match(fs.readFileSync(seen, "utf8"), /^setup\.exe \d\napp\.exe 0\n$/);
});

test("the form pages open only from a fixed table of https addresses", () => {
  const main = fs.readFileSync(path.join(__dirname, "..", "main.js"), "utf8");
  const preload = fs.readFileSync(path.join(__dirname, "..", "preload.js"), "utf8");
  const player = fs.readFileSync(path.join(__dirname, "..", "renderer", "player.js"), "utf8");
  const table = /const PAGES = \{([^}]*)\}/.exec(main)[1];
  for (const name of ["advertise", "join"]) {
    assert.ok(table.includes(`${name}: "https://tv.lovethynerd.com/${name}/"`), name);
    assert.ok(player.includes(`openPage("${name}")`), name);
  }
  assert.match(main, /listen\("open-page", \(name\) => \{ if \(Object\.hasOwn\(PAGES, name\)\) openExternal\(PAGES\[name\]\)/);
  const version = require("../package.json").version;
  assert.ok(preload.includes(`version: "${version}"`), "preload shows the packaged version");
});

test("Left and Right never open the browser from Settings", () => {
  const player = fs.readFileSync(path.join(__dirname, "..", "renderer", "player.js"), "utf8");
  const src = /function settingAct\(dir\) \{[\s\S]*?\n\}/.exec(player)[0];
  for (const label of ["ADVERTISE WITH US", "JOIN LTN TV", "PRIVACY NOTICE"]) assert.match(player, new RegExp(`l: "${label}",[^\\n]*link: true`));
  let opened = 0;
  const act = new Function("rows", `let sSel = 0, sEdit = null; const settingRows = () => rows, renderSettings = () => {}; ${src}; return settingAct;`)([{ link: true, tog: () => opened++ }]);
  act(-1); act(1); assert.equal(opened, 0);
  act(0); assert.equal(opened, 1);
});
