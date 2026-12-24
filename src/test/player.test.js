// The player core (renderer/player.js) against a stand-in page: the small rules that screenshots do not show.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const source = fs.readFileSync(path.join(__dirname, "../renderer/player.js"), "utf8");

function player() {
  const elements = new Map(), waits = [];
  const element = () => ({ style: {}, textContent: "", classList: { add() {}, remove() {}, toggle() {}, contains: () => false } });
  const $ = (s) => (elements.has(s) ? elements : elements.set(s, element())).get(s);
  const context = vm.createContext({
    window: {}, PLATFORM: { web: false }, localStorage: { getItem: () => null, setItem() {} },
    document: { querySelector: $, addEventListener() {}, body: element() },
    addEventListener() {}, setInterval: () => 0, clearTimeout() {}, setTimeout: (fn, ms) => waits.push({ fn, ms }),
  });
  vm.runInContext(source, context);
  return { run: (code) => vm.runInContext(code, context), waits };
}

test("the clock and the guide's lengths", () => {
  const p = player();
  assert.equal(p.run("clock(new Date(2026, 0, 1, 21, 5).getTime())"), "9:05P");
  assert.equal(p.run("clock(new Date(2026, 0, 1, 0, 0).getTime())"), "12:00A");
  assert.deepEqual(["1", "720", "7200", "7500"].map((s) => p.run(`lengthText(${s})`)), ["1 min", "12 min", "2 hr", "2 hr 5 min"]);
});

test("channel up and down keep to favorites, from a channel inside or outside them", () => {
  const p = player();
  p.run("channels.push({id:'a',num:1},{id:'b',num:2},{id:'c',num:3},{id:'d',num:4}); S.favOnly = true");
  assert.equal(p.run("chList().join()"), "0,1,2,3", "with no favorite every channel is listed");
  p.run("S.favorites = ['b', 'd']");
  assert.equal(p.run("chList().join()"), "1,3");
  assert.deepEqual([[1, 1], [3, 1], [1, -1], [2, 1], [2, -1], [0, -1]].map(([from, dir]) => p.run(`neighbour(chList(), ${from}, ${dir})`)), [3, 1, 3, 3, 1, 3]);
});

test("number entry waits longer only while a longer channel number could follow", () => {
  const p = player();
  p.run("channels.push({id:'a',num:1},{id:'b',num:2},{id:'c',num:12},{id:'d',num:123})");
  const after = (digits) => { p.run("typed = ''"); for (const d of digits) p.run(`typeDigit('${d}')`); return p.waits.at(-1).ms; };
  assert.deepEqual([after("1"), after("12"), after("2"), after("123")], [1800, 700, 300, 300]);
});

test("stored settings of the wrong shape are not used", () => {
  const p = player();
  p.run("adoptSettings({ volume: '1', favorites: [3], muteWindow: true, __proto__x: 1, toString: 'x' })");
  assert.equal(p.run("JSON.stringify([S.volume, S.favorites, S.muteWindow, Object.hasOwn(S, 'toString')])"), "[0.8,[],true,false]");
});
