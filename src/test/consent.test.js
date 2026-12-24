const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const Module = require("module");
const { TERMS_VERSION, LEGAL_LINKS, hasAgreed } = require("../consent");

const read = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const wait = (ms = 50) => new Promise((r) => setTimeout(r, ms));

/** main.js against a stand-in Electron, with `saved` as the settings file already on this PC. */
async function launch(saved) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), "ltn-consent-"));
  if (saved) fs.writeFileSync(path.join(userData, "settings.json"), JSON.stringify(saved));
  const ipc = {}, loaded = [], opened = [], requested = [], appOn = {}, winOn = {}, timers = [];
  let quits = 0;
  const contents = { setWindowOpenHandler() {}, on() {}, send() {}, navigationHistory: { clear() {} } };
  class BrowserWindow {
    constructor() { this.webContents = contents; }
    static getAllWindows() { return []; }
    setMenuBarVisibility() {} isDestroyed() { return false; } isVisible() { return true; }
    on(name, fn) { winOn[name] = fn; }
    loadURL(u) { loaded.push(u.replace(/^.*\/renderer\//, "")); return Promise.resolve(); }
  }
  const app = {
    commandLine: { appendSwitch() {} }, requestSingleInstanceLock: () => true, setLoginItemSettings() {},
    getPath: (n) => (n === "userData" ? userData : path.join(userData, n)), getVersion: () => "0.0.0",
    on: (name, fn) => { appOn[name] = fn; }, whenReady: () => Promise.resolve(), quit: () => { quits++; },
  };
  const electron = {
    app, BrowserWindow, Tray: class {}, Menu: {}, nativeImage: {}, dialog: {},
    ipcMain: { handle: (n, fn) => { ipc[n] = fn; }, on: (n, fn) => { ipc[n] = fn; } },
    session: { defaultSession: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
    shell: { openExternal: (u) => { opened.push(u); return Promise.resolve(); } },
    net: { request: ({ url }) => { requested.push(url); throw new Error("offline"); } },
  };
  const load = Module._load;
  Module._load = function (name, ...rest) {
    if (name === "electron") return electron;
    if (name === "./local-server") return { startServer: async () => ({ port: 1 }) };
    return load.call(this, name, ...rest);
  };
  const realTimeout = global.setTimeout, realInterval = global.setInterval;
  global.setTimeout = (fn, ms) => (ms >= 1000 ? timers.push(fn) : realTimeout(fn, ms));
  global.setInterval = (fn) => timers.push(fn);
  delete require.cache[require.resolve("../main")];
  require("../main");
  await wait(0);
  Module._load = load;
  const from = { senderFrame: { url: "http://localhost:1/renderer/agree.html" } };
  return {
    loaded, opened, requested, winOn,
    quits: () => quits,
    send: (n, ...a) => ipc[n](from, ...a),
    stored: () => JSON.parse(fs.readFileSync(path.join(userData, "settings.json"), "utf8")),
    async runTimers() { for (const fn of timers.splice(0)) fn(); await wait(); }, // the delayed and repeating update checks
    done() { global.setTimeout = realTimeout; global.setInterval = realInterval; fs.rmSync(userData, { recursive: true, force: true }); },
  };
}

test("only the current version of the terms counts as agreed", () => {
  for (const s of [{}, { agreedTerms: 0 }, { agreedTerms: "1" }, { agreedTerms: true }, { agreedTerms: TERMS_VERSION - 1 }]) assert.equal(hasAgreed(s), false, JSON.stringify(s));
  assert.equal(hasAgreed({ agreedTerms: TERMS_VERSION }), true);
});

test("a new user, and one updated from before the agreement, see the screen and nothing is contacted", async () => {
  for (const saved of [null, { volume: 0.5, startChannel: 3 }]) {
    const a = await launch(saved);
    try {
      assert.deepEqual(a.loaded, ["agree.html"]);
      for (const name of ["feed", "missions-fetch", "account-status", "account-signin", "settings-get", "settings-set"]) assert.throws(() => a.send(name, "x"), /not allowed/, name);
      for (const name of ["open-privacy", "open-page", "update-check", "update-go", "fullscreen"]) a.send(name, "join");
      await a.runTimers();
      assert.deepEqual(a.opened, []);
      assert.deepEqual(a.requested, []);
    } finally { a.done(); }
  }
});

test("the screen's links open only the four documents", async () => {
  const a = await launch(null);
  try {
    for (const name of ["terms", "privacy", "youtube", "google", "toString", "https://evil.example"]) a.send("open-legal", name);
    assert.deepEqual(a.opened, Object.values(LEGAL_LINKS));
    const html = read("renderer/agree.html");
    for (const [name, url] of Object.entries(LEGAL_LINKS)) assert.ok(html.includes(`href="${url}" data-doc="${name}"`), name);
  } finally { a.done(); }
});

test("I agree is saved with its version, then the player loads and updates are checked", async () => {
  const a = await launch({ volume: 0.5 });
  try {
    a.send("agree");
    await wait(400); // settings are written a moment later
    assert.deepEqual(a.loaded, ["agree.html", "index.html"]);
    assert.equal(a.stored().agreedTerms, TERMS_VERSION);
    assert.equal(a.stored().volume, 0.5);
    assert.equal(a.send("settings-get").agreedTerms, TERMS_VERSION);
    a.send("settings-set", { agreedTerms: 0 });
    assert.equal(a.send("settings-get").agreedTerms, TERMS_VERSION, "a page cannot change it");
    await a.runTimers();
    assert.match(a.requested[0], /^https:\/\/api\.github\.com\//);
  } finally { a.done(); }
});

test("someone who has agreed goes straight to the player; older terms are asked again", async () => {
  for (const [agreedTerms, page] of [[TERMS_VERSION, "index.html"], [TERMS_VERSION - 1, "agree.html"]]) {
    const a = await launch({ agreedTerms });
    try { assert.deepEqual(a.loaded, [page]); } finally { a.done(); }
  }
});

test("closing the window on the agreement screen quits", async () => {
  const a = await launch(null);
  try {
    let held = false;
    a.winOn.close({ preventDefault: () => { held = true; } });
    assert.equal(held, false);
    assert.equal(a.quits(), 1);
  } finally { a.done(); }
});

test("arrows move between links and buttons, a stray or held Enter does not agree, and nothing else is bound", () => {
  const chosen = [];
  let active, key;
  const item = (name) => ({ name, dataset: { doc: name }, on: null, addEventListener(t, fn) { this.on = fn; }, focus() { active = this; } });
  const all = ["terms", "privacy", "youtube", "google", "agree", "quit"].map(item);
  vm.runInNewContext(read("renderer/agree.js"), {
    document: { querySelectorAll: (q) => (q.includes("button") ? all : all.slice(0, 4)), getElementById: (id) => all.find((x) => x.name === id), get activeElement() { return active; } },
    addEventListener: (t, fn) => { key = fn; },
    window: { bw: { agree: () => chosen.push("agree"), quit: () => chosen.push("quit"), openLegal: (n) => chosen.push(n) } },
  });
  const press = (k, more = {}) => { let stopped = false; key({ key: k, preventDefault: () => { stopped = true; }, ...more }); return stopped; };
  assert.equal(active.name, "terms");
  press("ArrowUp"); assert.equal(active.name, "quit");
  press("ArrowRight"); assert.equal(active.name, "terms");
  for (let i = 0; i < 4; i++) press("ArrowDown");
  assert.equal(active.name, "agree");
  assert.equal(press("Enter", { repeat: true }), true);
  for (const k of ["s", "g", "q", "u", "Escape", " ", "Tab", "Enter"]) assert.equal(press(k), false, k); // left to the browser
  for (const x of all) x.on({ preventDefault() {} });
  assert.deepEqual(chosen, ["terms", "privacy", "youtube", "google", "agree", "quit"]);
});

test("the screen loads nothing from outside, and is packaged", () => {
  const html = read("renderer/agree.html");
  assert.match(html, /default-src 'none'; script-src 'self';/);
  assert.ok(![...html.matchAll(/\b(?:src)="([^"]*)"/g)].some((m) => /:|^\/\//.test(m[1])));
  assert.match(html, /bound by the YouTube Terms of Service/);
  assert.ok(require("../package.json").build.files.includes("consent.js"));
});
