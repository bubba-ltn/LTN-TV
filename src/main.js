// LTN TV for Windows: a window around the player page in renderer/, plus settings and a tray icon.
// Keyboard and mouse only. The page runs with normal web security; what it needs from other sites the app reads for it (see feeds.js).
const { app, BrowserWindow, ipcMain, session, shell, Tray, Menu, nativeImage, dialog, net } = require("electron");
const path = require("path");
const fs = require("fs");
const { startServer } = require("./local-server");
const { validSetting } = require("./settings");
const { fetchMissions } = require("./missions");
const { createFeeds } = require("./feeds");
const update = require("./update");
const RELEASE_KEY = require("./release-key");
const { TERMS_VERSION, LEGAL_LINKS, BEFORE_AGREEING, hasAgreed } = require("./consent");

const PAGES = { advertise: "https://tv.lovethynerd.com/advertise/", join: "https://tv.lovethynerd.com/join/" };

app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
if (!app.requestSingleInstanceLock()) app.quit();

/* ---------- log (app data folder, bwtv.log): what went wrong, in case something does ---------- */
const logFile = () => path.join(app.getPath("userData"), "bwtv.log");
function log(...a) {
  try {
    const line = new Date().toISOString() + " " + a.map((x) => (x && x.stack) || (typeof x === "string" ? x : JSON.stringify(x))).join(" ") + "\n";
    fs.mkdirSync(path.dirname(logFile()), { recursive: true });
    fs.appendFileSync(logFile(), line);
  } catch { /* logging must never throw */ }
}
process.on("uncaughtException", (e) => log("uncaughtException", e));
process.on("unhandledRejection", (e) => log("unhandledRejection", e));
app.on("render-process-gone", (e, wc, d) => log("render-process-gone", d));
app.on("child-process-gone", (e, d) => log("child-process-gone", d));

/* ---------- settings (one small JSON file in the user's app data) ---------- */
const DEFAULTS = {
  volume: 0.8,            // 0..1
  muteWindow: false,      // silence the app's own speakers
  startFullscreen: true,  // open fullscreen, or in a normal window
  minimizeToTray: false,  // minimizing hides the window to the tray icon
  closeToTray: false,     // the close button hides to the tray instead of quitting
  launchAtLogin: false,   // start with Windows
  startChannel: 1,        // 0 = the channel you watched last, otherwise a channel number (new installs start on channel 1)
  favorites: [],          // channel ids
  lineup: 2,              // which channel numbering startChannel refers to (2: LTN Long Play took number 3)
  captions: false,        // ask the players for captions
  comingUp: true,         // name the next programme in a bar just before it starts
  favOnly: false,         // guide and channel up/down use favorites only
  wxMode: "auto",         // weather location: "auto" (by your internet connection) or "zip"
  wxZip: "",              // US ZIP code used when wxMode is "zip"
  spotifyLinks: "",       // Spotify playlist links shown on LTN NEWS (empty = the built-in list)
  signOutOnExit: false,   // delete the Twitch / YouTube logins from this PC every time LTN TV closes
  twitchTrailer: "",      // link to the video shown on the Twitch channel while we are offline (YouTube, Twitch video or clip)
  agreedTerms: 0,         // version of the terms the user agreed to (see consent.js); 0 = not yet
};
let S = { ...DEFAULTS };
const settingsFile = () => path.join(app.getPath("userData"), "settings.json");
function loadSettings() {
  const read = (file) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } };
  let j = read(settingsFile());
  if (j) for (const k of Object.keys(DEFAULTS)) if (k in j && validSetting(DEFAULTS, k, j[k])) S[k] = j[k];
  if (j && !("lineup" in j) && S.startChannel >= 3) S.startChannel++; // chosen before LTN Plays Games and the shows moved down one: keep the same channel
}
let saveT;
function saveSettings() {
  clearTimeout(saveT);
  saveT = setTimeout(() => { try { fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(S, null, 2)); } catch { /* read-only profile: keep going */ } }, 250);
}
function broadcast() {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send("settings-changed", S);
}
function applySettings() {
  try { app.setLoginItemSettings({ openAtLogin: !!S.launchAtLogin, path: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath }); } catch { /* not supported here */ }
  updateTray();
  broadcast();
  saveSettings();
}
// only the app's own page, in its main frame, may use these
const fromApp = (e) => !!(appUrl && e.senderFrame && !e.senderFrame.parent && e.senderFrame.url.startsWith(appUrl + "/renderer/"));
// ...and until the user has agreed to the terms, only the agreement screen's few messages do anything
const allowed = (e, name) => fromApp(e) && (hasAgreed(S) || BEFORE_AGREEING.has(name));
const handle = (name, fn) => ipcMain.handle(name, (e, ...a) => { if (!allowed(e, name)) throw new Error("not allowed"); return fn(...a); });
const listen = (name, fn) => ipcMain.on(name, (e, ...a) => { if (allowed(e, name)) fn(...a); });
const openExternal = (url) => { if (/^https:\/\//i.test(String(url))) shell.openExternal(String(url)).catch((e) => log("open link failed", e.message)); };
let feeds = null;
handle("feed", (name, ...args) => (feeds || (feeds = createFeeds(net)))(name, ...args));
listen("open-privacy", () => openExternal(LEGAL_LINKS.privacy));
listen("open-legal", (name) => { if (Object.hasOwn(LEGAL_LINKS, name)) openExternal(LEGAL_LINKS[name]); });
listen("open-page", (name) => { if (Object.hasOwn(PAGES, name)) openExternal(PAGES[name]); }); // the two public forms; the page names one, never an address
// the mission trips shown in LTN News: read from the public missions site by a hidden window (see missions.js); the page cannot ask for any other address
let missionsBusy = null;
handle("missions-fetch", async () => {
  if (!missionsBusy) missionsBusy = fetchMissions().catch((e) => { log("missions fetch failed", e.message); return null; }).finally(() => { missionsBusy = null; });
  return missionsBusy;
});
/* ---------- Twitch / YouTube sign-in (see accounts.js: the app never sees a password, and keeps nothing but the site's own login cookie on this PC) ---------- */
const accounts = require("./accounts");
const tellAccounts = async () => { if (win && !win.isDestroyed()) win.webContents.send("account-changed", await accounts.status()); };
handle("account-status", () => accounts.status());
handle("account-signin", (svc) => { const ok = accounts.signIn(svc, win, tellAccounts); if (ok) log("sign-in window opened:", svc); return ok; });
handle("account-signout", async (svc) => { const ok = await accounts.signOut(svc); log("signed out:", svc); await tellAccounts(); return ok; });
handle("settings-get", () => S);
handle("settings-set", (patch) => {
  if (patch && typeof patch === "object") for (const k of Object.keys(DEFAULTS)) if (k !== "agreedTerms" && k in patch && validSetting(DEFAULTS, k, patch[k])) S[k] = patch[k];
  applySettings();
  return S;
});

// the app's own page is served from http://localhost (see local-server.js)
let appUrl = null;

/* ---------- main window and tray ---------- */
let win, tray = null, quitting = false;
function showWin() { if (!win) return; win.show(); if (win.isMinimized()) win.restore(); win.focus(); }
function create() {
  win = new BrowserWindow({
    width: 1280, height: 720, minWidth: 960, minHeight: 600, backgroundColor: "#000000", autoHideMenuBar: true, fullscreen: !!S.startFullscreen, title: "LTN TV",
    icon: path.join(__dirname, "icon.png"),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true, backgroundThrottling: false },
  });
  win.setMenuBarVisibility(false);
  loadPage();
  win.webContents.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: "deny" }; });
  const stay = (e) => { if (!hasAgreed(S) || !e.url.startsWith(appUrl + "/renderer/")) { e.preventDefault(); log("blocked navigation"); } };
  win.webContents.on("will-navigate", stay);
  win.webContents.on("will-redirect", (e) => { if (e.isMainFrame) stay(e); });
  win.webContents.on("console-message", (e) => { if (e.level === "error" && !/net::ERR/.test(e.message)) log("window error:", e.message, String(e.sourceId) + ":" + e.lineNumber); });
  win.webContents.on("render-process-gone", (e, d) => log("window process gone", d));
  let moves = 0;
  const logMove = (what) => { if (moves++ < 100) log("window", what, JSON.stringify(win.getBounds()), win.isFullScreen() ? "fullscreen" : "windowed"); };
  win.on("move", () => logMove("move")); win.on("resize", () => logMove("resize"));
  win.on("minimize", () => { if (S.minimizeToTray) win.hide(); });
  // nothing plays out of sight: the page stops its players when the window is minimized or in the tray, and tunes again when it is back
  const tellAway = () => send("away", win.isMinimized() || !win.isVisible());
  for (const event of ["minimize", "hide", "restore", "show", "maximize", "resize", "focus"]) win.on(event, tellAway);
  win.on("close", (e) => {
    if (quitting) return;
    if (!hasAgreed(S)) { quitting = true; return app.quit(); } // on the agreement screen, closing is quitting
    e.preventDefault();
    if (S.closeToTray) return win.hide(); // the user chose the tray
    askQuit();                            // otherwise: ask before closing
  });
  win.on("session-end", () => { quitting = true; }); // Windows is logging off or shutting down: do not hold it up
  win.on("closed", () => { win = null; });
}
/* ---------- the agreement screen comes first (see consent.js): the player page, and everything it contacts, waits for "I agree" ---------- */
const loadPage = () => win.loadURL(appUrl + "/renderer/" + (hasAgreed(S) ? "index.html" : "agree.html")).catch((e) => log("load failed", e));
listen("agree", async () => {
  if (hasAgreed(S) || !win) return;
  S.agreedTerms = TERMS_VERSION;
  saveSettings();
  log("terms agreed", TERMS_VERSION);
  await loadPage();
  if (win) win.webContents.navigationHistory.clear(); // Back must not return to the agreement screen
  setTimeout(() => checkUpdate(false), 8000);
});
function updateTray() {
  const want = S.minimizeToTray || S.closeToTray;
  if (!want) { if (tray) { tray.destroy(); tray = null; } if (win && !win.isVisible()) showWin(); return; }
  if (!tray) {
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, "icon.png")).resize({ width: 16, height: 16 }));
    tray.setToolTip("LTN TV");
    tray.on("click", showWin);
  }
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Show LTN TV", click: showWin },
    { type: "separator" },
    { label: "Mute window", type: "checkbox", checked: !!S.muteWindow, click: (m) => { S.muteWindow = m.checked; applySettings(); } },
    { type: "separator" },
    { label: "Check for updates", click: () => { showWin(); checkUpdate(true); } },
    { label: "Quit", click: () => app.quit() },
  ]));
}

app.whenReady().then(async () => {
  try { if (fs.statSync(logFile()).size > 512 * 1024) fs.unlinkSync(logFile()); } catch { /* no log yet */ }
  log("start", app.getVersion(), "electron", process.versions.electron);
  loadSettings();
  const ses = session.defaultSession;
  // nothing gets the camera, microphone, location, notifications or anything else; the player page may only go fullscreen
  const may = (wc, perm) => perm === "fullscreen" && !!win && wc === win.webContents;
  ses.setPermissionRequestHandler((wc, perm, cb) => cb(may(wc, perm)));
  ses.setPermissionCheckHandler((wc, perm) => may(wc, perm));
  try { appUrl = "http://localhost:" + (await startServer(__dirname, 47831, log)).port; } catch (e) { log("server failed", e.message); }
  if (!appUrl) { // the players only run on a web address
    dialog.showErrorBox("LTN TV", "LTN TV could not start its local player page. Close other copies and try again.");
    quitting = true; return app.quit();
  }
  log("app url", appUrl);
  create();
  applySettings();
  setTimeout(() => checkUpdate(false), 8000);
  setInterval(() => checkUpdate(false), 6 * 3600 * 1000);
});

// Esc in the player and the window's X both ask before the app closes: the page shows the question; if it does not answer, Windows asks instead
let quitAck = false;
listen("quit-prompt-shown", () => { quitAck = true; });
function askQuit() {
  if (!win || win.isDestroyed()) return;
  quitAck = false;
  showWin();
  win.webContents.send("ask-quit");
  setTimeout(() => {
    if (quitAck || !win || win.isDestroyed()) return;
    const r = dialog.showMessageBoxSync(win, { type: "question", buttons: ["Close LTN TV", "Keep watching"], defaultId: 0, cancelId: 1, title: "LTN TV", message: "Close LTN TV?", detail: "This stops all channels." });
    if (r === 0) { quitting = true; app.quit(); }
  }, 900);
}
/* ---------- updates: look for a newer GitHub release, ask, download the installer, check it, run it (see update.js) ---------- */
let updInfo = null, updBusy = false, updAsked = "";
const send = (c, p) => { if (win && !win.isDestroyed()) win.webContents.send(c, p); };
async function checkUpdate(manual) {
  if (!hasAgreed(S)) return; // the agreement screen has no update question, and nothing is requested while it is up
  try {
    const rel = await update.latestRelease(net, !!process.env.PORTABLE_EXECUTABLE_FILE);
    if (!rel.tag || !update.verNewer(rel.tag, app.getVersion())) { log("update: current", app.getVersion(), "latest", rel.tag); if (manual) send("update-none"); return; }
    updInfo = rel;
    log("update available", rel.version);
    if (manual || updAsked !== rel.version) { updAsked = rel.version; send("update-available", { version: rel.version, notes: rel.notes, portable: rel.portable }); }
  } catch (e) { log("update check failed", e.message); if (manual) send("update-none", String(e.message)); }
}
listen("update-check", () => checkUpdate(true));
listen("update-go", async () => {
  if (!updInfo || updBusy) return;
  if (updInfo.portable) return openExternal(updInfo.url); // the portable build cannot replace itself: open the release page instead
  updBusy = true;
  try {
    if (!updInfo.asset) throw new Error("this release has no installer LTN TV can use");
    let last = 0;
    const file = await update.downloadInstaller(net, updInfo.asset, {
      tmpDir: app.getPath("temp"), version: updInfo.version, current: app.getVersion(), publicKey: RELEASE_KEY,
      onProgress: (p) => { if (Date.now() - last > 250) { last = Date.now(); send("update-progress", p); } },
    });
    send("update-progress", 100);
    log("update downloaded and checked", updInfo.version);
    // /S = no installer pages (it reuses the folder LTN TV is already in). A small helper waits for the installer to finish and then opens LTN TV again
    // from the same place, so the update never leaves the app closed. (If the installer also reopens it, the second copy just brings the first forward.)
    const exe = app.getPath("exe");
    const helper = update.installerCommand(file, exe, process.env);
    const inst = require("child_process").spawn(helper.command, helper.args, helper.options);
    inst.on("error", (e) => { log("update: installer would not start", e.message); send("update-failed", "The installer could not be started: " + e.message); updBusy = false; });
    inst.unref();
    await new Promise((ok) => setTimeout(ok, 700)); // a start failure is reported before we close
    if (!updBusy) return;
    quitting = true;
    setTimeout(() => app.quit(), 300);
  } catch (e) { log("update failed", e.message); send("update-failed", String(e.message)); }
  updBusy = false;
});

let wiped = false;
app.on("before-quit", (e) => {
  quitting = true;
  if (S.signOutOnExit && !wiped) { // the user chose to be signed out when LTN TV closes: remove the logins first, then really quit
    e.preventDefault(); wiped = true;
    accounts.signOutAll().catch(() => {}).finally(() => app.quit());
  }
});

listen("fullscreen", () => { if (win) win.setFullScreen(!win.isFullScreen()); });
listen("quit", () => app.quit());
app.on("web-contents-created", (e, wc) => { // defaults for every window; a window may replace the first one with its own rule
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.on("will-attach-webview", (ev) => ev.preventDefault());
});
app.on("second-instance", () => showWin());
app.on("window-all-closed", () => app.quit());
