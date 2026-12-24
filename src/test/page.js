// The player's scripts (renderer/feed.js and ltn.js) run against a stand-in page. A helper for the tests; it has none of its own.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const read = (f) => fs.readFileSync(path.join(__dirname, "../renderer", f), "utf8");
const PLATFORM = read("platform.js");
const SOURCE = [PLATFORM, ...["feed.js", "ltn.js", "breaks.js"].map(read)].join("\n");

/** A fake clock, fake timers, fake storage and a fake player frame. `answers` stands in for what the app reads from other sites. */
function page(answers = {}, more = {}, source = SOURCE) { // source: another version's scripts
  const clock = { now: 1_800_000_000_000 };
  const timers = new Map(), posted = [], listeners = {}, stored = new Map(), asked = [];
  let id = 0, frame;
  const element = () => ({ classList: { add() {}, remove() {}, toggle() {} }, style: {}, dataset: {}, textContent: "", addEventListener() {}, getAttribute: () => "" });
  const makeFrame = () => {
    const f = {
      ...element(), src: "", contentWindow: null,
      cloneNode: () => makeFrame(),
      removeAttribute: () => { f.src = ""; },
      getAttribute: () => f.src,
      replaceWith: (next) => { frame = next; f.contentWindow = null; },
    };
    f.contentWindow = { postMessage: (m) => posted.push({ to: f, msg: JSON.parse(m) }) };
    return f;
  };
  frame = makeFrame();
  const other = element();
  const elements = {}; // the ad break's own elements, so what is on them can be read back
  const own = (s) => (elements[s] ||= { ...element(), classList: { list: new Set(), add(c) { this.list.add(c); }, remove(c) { this.list.delete(c); }, toggle() {}, contains(c) { return this.list.has(c); } } });
  const context = vm.createContext({
    console, URL, Intl,
    Date: class extends Date { static now() { return clock.now; } },
    setTimeout: (fn) => (timers.set(++id, { fn, once: true }), id),
    setInterval: (fn) => (timers.set(++id, { fn }), id),
    clearTimeout: (i) => timers.delete(i),
    clearInterval: (i) => timers.delete(i),
    addEventListener: (type, fn) => { listeners[type] = fn; },
    document: { querySelector: () => other, getElementById: () => null },
    localStorage: { getItem: (k) => (stored.has(k) ? stored.get(k) : null), setItem: (k, v) => stored.set(k, String(v)), removeItem: (k) => stored.delete(k) },
    location: {},
    $: (s) => (s === "#ytf" ? frame : s === "#yt" || s.startsWith("#brk") ? own(s) : other),
    S: { muteWindow: true, volume: 1 }, acct: {}, tuneGen: 1, tuned: 0, mode: "tv", started: true, channels: [],
    loadingOn() {},
    window: { bw: { feed: async (name, ...args) => { asked.push([name, ...args].join(" ")); const a = answers[name]; const r = typeof a === "function" ? a(...args) : a; if (r === undefined) throw new Error("no answer"); return r; }, ...more } },
  });
  vm.runInContext(source === SOURCE ? source : PLATFORM + "\n" + source, context);
  const run = (code) => vm.runInContext(code, context);
  return {
    run, clock, posted, stored, asked, own,
    frame: () => frame,
    tick: () => { for (const [i, t] of [...timers]) { if (t.once) timers.delete(i); t.fn(); } },
    say: (from, info) => listeners.message({ origin: "https://www.youtube-nocookie.com", source: from, data: JSON.stringify({ event: "infoDelivery", info }) }),
  };
}

module.exports = { page };
