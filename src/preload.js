const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("bw", {
  fullscreen: () => ipcRenderer.send("fullscreen"),
  quit: () => ipcRenderer.send("quit"),
  agree: () => ipcRenderer.send("agree"), // the first-run agreement screen (agree.js)
  openLegal: (name) => ipcRenderer.send("open-legal", name), // "privacy", "youtube" or "google"
  feed: (name, ...args) => ipcRenderer.invoke("feed", name, ...args), // a fixed list of sources (feeds.js), never an address
  openPrivacy: () => ipcRenderer.send("open-privacy"),
  openPage: (name) => ipcRenderer.send("open-page", name), // "advertise" or "join"
  missionTrips: () => ipcRenderer.invoke("missions-fetch"),
  getSettings: () => ipcRenderer.invoke("settings-get"),
  setSettings: (patch) => ipcRenderer.invoke("settings-set", patch),
  onAskQuit: (cb) => ipcRenderer.on("ask-quit", () => cb()),
  quitPromptShown: () => ipcRenderer.send("quit-prompt-shown"),
  onSettings: (cb) => ipcRenderer.on("settings-changed", (e, s) => cb(s)),
  onUpdate: (ev, cb) => ipcRenderer.on(ev, (e, d) => cb(d)),
  updateCheck: () => ipcRenderer.send("update-check"),
  updateGo: () => ipcRenderer.send("update-go"),
  accountStatus: () => ipcRenderer.invoke("account-status"),
  accountSignIn: (svc) => ipcRenderer.invoke("account-signin", svc),
  accountSignOut: (svc) => ipcRenderer.invoke("account-signout", svc),
  onAccount: (cb) => ipcRenderer.on("account-changed", (e, s) => cb(s)),
  version: "2.15.1",
});
