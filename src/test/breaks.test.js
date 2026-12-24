// Ad breaks (renderer/breaks.js): the player is gone during one, comes back after it, and without one nothing differs.
const test = require("node:test");
const assert = require("node:assert/strict");
const { page } = require("./page");

const UC = "UC" + "a".repeat(22), NOW = 1_800_000_000, [F1, F2] = ["feedaaaaaaa", "feedbbbbbbb"];
const CH = `({ id: "c", kind: "yt", ytid: "${UC}", name: "SHOW", twitch: [], yt: { list: "UULF${UC.slice(2)}", sched: true, wall: true, extra: [] } })`;
// F1 runs from 100 s ago for 600 s; a 30 s break slot (holding the next video's id) follows 500 s from now, then F2
const sched = (slots) => JSON.stringify({ v: 1, generated: NOW, until: NOW + 1130, channels: { [UC]: { start: NOW - 100, slots } }, videos: { [F1]: "One", [F2]: "Two" } });
const schedule = sched([[F1, 600], [F2, 30, 1], [F2, 600]]);
const breaks = (at = NOW + 500, promo = {}) => JSON.stringify({ v: 1, generated: NOW, promos: { p1: { title: "Give <now>", text: "Hello", image: "https://lovethynerd.com/a.png", link: "lovethynerd.com/give", ...promo } }, channels: { [UC]: [[at, "p1"]] } });

function setup(doc) {
  const feed = { schedule, breaks: doc };
  const p = page({ shared: (name) => (feed[name] === undefined ? undefined : { body: feed[name] }) });
  const fetch = (name) => p.run(`ltnFeedFetch('${name}')`);
  const start = async () => { await fetch("schedule"); await fetch("breaks"); p.run(`playYt(${CH}, 1)`); await new Promise(setImmediate); };
  const tick = async (seconds) => { p.clock.now += seconds * 1000; p.run(`ytTick(${CH}, 1)`); await new Promise(setImmediate); };
  const on = () => p.own("#brk").classList.contains("on");
  return { p, feed, fetch, start, tick, on };
}

// the player reports what it is doing
const playing = (p, vid, t, state = 1) => p.say(p.frame().contentWindow, { videoData: { video_id: vid }, currentTime: t, duration: 600, playerState: state });

test("a break comes after the programme, with no player; then the next programme starts from its beginning", async () => {
  const { p, start, tick, on } = setup(breaks());
  await start();
  const before = p.frame();
  assert.match(before.src, new RegExp(F1));
  await tick(499);
  assert.equal(on(), false);
  playing(p, F1, 600, 0);
  await tick(1);
  assert.equal(on(), true);
  assert.equal(before.contentWindow, null);
  assert.equal(p.frame().src, "");
  assert.equal(p.own("#yt").classList.contains("on"), false);
  assert.equal(p.own("#brkfrom").textContent, "From Love Thy Nerd");
  assert.equal(p.own("#brktitle").textContent, "Give <now>");
  assert.equal(p.own("#brkleft").textContent, "Back in 0:30");
  assert.equal(p.own("#brknext").textContent, "Next: Two");
  assert.equal(p.run("ltnComingUp()"), null);
  await tick(29);
  assert.equal(p.own("#brkleft").textContent, "Back in 0:01");
  await tick(1);
  assert.equal(on(), false);
  assert.match(p.frame().src, new RegExp(F2 + "\\?start=0&"));
});

test("a player running behind is let finish its video before the break card", async () => {
  const { p, start, tick, on } = setup(breaks());
  await start();
  await tick(495);
  const frame = p.frame();
  playing(p, F1, 588);
  await tick(5);
  assert.equal(on(), false);
  assert.equal(p.frame(), frame);
  playing(p, F1, 600, 0);
  await tick(7);
  assert.equal(on(), true);
  assert.equal(p.own("#brkleft").textContent, "Back in 0:23");
});

test("tuning in during a break shows it, with no player; a sponsor is named", async () => {
  const { p, start, on } = setup(breaks(NOW + 500, { sponsor: "Acme" }));
  p.clock.now += 510e3;
  await start();
  assert.equal(on(), true);
  assert.equal(p.frame().src, "");
  assert.equal(p.own("#brkfrom").textContent, "Sponsored by Acme");
  assert.equal(p.own("#brkleft").textContent, "Back in 0:20");
  p.run("ltnStop()");
  assert.equal(on(), false);
});

test("a break slot with no promo to show (none listed, ads off, or a stale copy) is a plain card", async () => {
  const empty = JSON.stringify({ v: 1, generated: 1, promos: {}, channels: {} });
  for (const doc of [undefined, empty, "<html>", breaks(NOW + 200)]) {
    const { p, start, tick, on } = setup(doc);
    await start();
    await tick(505);
    assert.equal(on(), true, String(doc));
    assert.equal(p.own("#brktitle").textContent, "Back soon");
    assert.equal(p.own("#brkfrom").textContent, "LTN TV");
  }
  const stale = setup(breaks());
  await stale.start();
  stale.p.run("ltnDocAt.breaks -= 3 * 3600e3");
  await stale.tick(505);
  assert.equal(stale.p.own("#brktitle").textContent, "Back soon");
});

test("without break slots nothing differs, whatever the breaks document says", async () => {
  const { p, feed, start, tick, on } = setup(breaks(NOW + 200));
  feed.schedule = sched([[F1, 600], [F2, 600]]);
  await start();
  for (const s of [200, 15, 260, 30]) { await tick(s); assert.equal(on(), false); }
});

test("the banner and guide name the break sensibly; the guide folds it into the programme before", async () => {
  const { p, start } = setup(breaks());
  await start();
  const slots = () => JSON.parse(p.run(`JSON.stringify(ltnPrograms(${CH}, ${NOW - 100}, ${NOW + 1130}))`));
  assert.deepEqual(slots().map((x) => [x.s, x.e, x.t, x.next.t, x.next.s]), [[NOW - 100, NOW + 530, "One", "Two", NOW + 530], [NOW + 530, NOW + 1130, "Two", "SHOW", NOW + 1130]]);
  assert.equal(p.run(`ltnNow(${CH}).n`), "Up next: Two");
  p.clock.now += 510e3;
  assert.equal(p.run(`ltnNow(${CH}).t`), "Short break");
});

test("never during a live stream", async () => {
  const { p, start, tick, on } = setup(breaks());
  await start();
  p.run(`ltnLiveMap["${UC}"] = { live: true, vid: "livevideo01" }`);
  await tick(505);
  assert.equal(on(), false);
});

test("a promo withdrawn while its break is on leaves the plain card", async () => {
  const { p, feed, fetch, start, tick } = setup(breaks());
  await start();
  await tick(505);
  assert.equal(p.own("#brktitle").textContent, "Give <now>");
  feed.breaks = JSON.stringify({ v: 1, generated: NOW + 1, promos: {}, channels: {} });
  await fetch("breaks");
  await tick(1);
  assert.equal(p.own("#brktitle").textContent, "Back soon");
});

test("break pictures come only from hosts we control", () => {
  const p = setup(breaks()).p;
  const keep = (u) => p.run(`ltnOurPicture(${JSON.stringify(u)})`) !== "";
  for (const u of ["https://lovethynerd.com/a.png", "https://tv.lovethynerd.com/a.png", "https://ltn-tv-admin.ltn-tv-admin.workers.dev/a.png"]) assert.ok(keep(u), u);
  for (const u of ["http://lovethynerd.com/a.png", "https://evillovethynerd.com/a.png", "https://lovethynerd.com.evil.example/a.png", "https://other.workers.dev/a.png", "https://lovethynerd.com@evil.example/a.png", "https://lovethynerd.com:8443/a.png", ""]) assert.ok(!keep(u), u);
});

// What the released app does with a schedule that has break slots: its own scripts, read from the tag.
let released = null;
try {
  const git = (f) => require("child_process").execFileSync("git", ["show", "v2.13.0:src/renderer/" + f], { cwd: __dirname, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  released = git("feed.js") + "\n" + git("ltn.js");
} catch { /* a checkout without tags */ }

test("2.13.0 stays in step and never seeks past a video's end: it plays the next video's start during the break, then starts it again", { skip: !released && "tag v2.13.0 is not here" }, async () => {
  const run = async (from) => {
    const p = page({ shared: (name) => (name === "schedule" ? { body: schedule } : undefined) }, {}, released);
    p.clock.now += from * 1000;
    await p.run("ltnFeedFetch('schedule')");
    assert.equal(p.run(`ltnDocs.schedule.channels.get("${UC}").order.length`), 3);
    p.run(`playYt(${CH}, 1)`);
    await new Promise(setImmediate);
    const loads = () => p.posted.filter((x) => x.msg.func === "loadVideoById").map((x) => x.msg.args);
    const tick = async (seconds, vid, t, state) => { p.clock.now += seconds * 1000; if (vid) playing(p, vid, t, state); p.run(`ytTick(${CH}, 1)`); await new Promise(setImmediate); };
    return { p, loads, tick };
  };
  const a = await run(0);
  await a.tick(499, F1, 599);
  await a.tick(1, F1, 600, 0);   // the programme ends: the next video's start fills the break
  await a.tick(10, F2, 10);
  await a.tick(19, F2, 29);
  await a.tick(1, F2, 30);       // the break ends: from the beginning again
  await a.tick(10, F2, 10);
  assert.deepEqual(a.loads(), [[F2, 0], [F2, 0]]);
  const b = await run(515);      // tuned in during a break
  assert.match(b.p.frame().src, new RegExp(F2 + "\\?start=15&"));
  await b.tick(14, F2, 29);
  await b.tick(1, F2, 30);
  assert.deepEqual(b.loads(), [[F2, 0]]);
});

test("the break card is in the app page and the browser page, outside both players", () => {
  const fs = require("fs"), path = require("path");
  const html = fs.readFileSync(path.join(__dirname, "../renderer/index.html"), "utf8");
  assert.ok(html.indexOf('id="brk"') > html.indexOf('id="twp"') && html.indexOf('id="brk"') < html.indexOf('id="guide"'));
  assert.match(html, /<script src="breaks\.js"><\/script>/);
});
