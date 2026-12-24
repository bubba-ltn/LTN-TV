// Channel switching: the player script (renderer/ltn.js) run against a stand-in page, and the live checks in feeds.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("events");
const { createFeeds } = require("../feeds");
const { page } = require("./page");

const UC = "UC" + "a".repeat(22);

test("a report still queued from the last channel is ignored, and the new player is asked until it reports", () => {
  const p = page();
  p.run("ytShow('https://www.youtube-nocookie.com/embed/aaaaaaaaaaa', 1)");
  const first = p.frame(), firstWindow = first.contentWindow;
  p.run("ytShow('https://www.youtube-nocookie.com/embed/bbbbbbbbbbb', 1)");
  const second = p.frame();
  assert.notEqual(second, first);
  assert.match(second.src, /bbbbbbbbbbb/);

  p.say(firstWindow, { currentTime: 100, videoData: { video_id: "aaaaaaaaaaa" } });
  assert.equal(p.run("ytInfo.currentTime"), undefined);
  second.onload();
  p.posted.length = 0;
  p.tick();
  assert.equal(p.posted.filter((m) => m.to === second && m.msg.event === "listening").length, 1);

  p.say(second.contentWindow, { currentTime: 5, videoData: { video_id: "bbbbbbbbbbb" } });
  p.posted.length = 0;
  p.tick();
  assert.equal(p.posted.filter((m) => m.msg.event === "listening").length, 0);
  assert.equal(p.run("ytInfo.videoData.video_id"), "bbbbbbbbbbb");
});

test("Twitch: only an uptime means live; an error or limit notice keeps the last answer", async () => {
  let uptime = "1 hour, 2 minutes, 3 seconds";
  const p = page({ twitch: (login, field) => (field === "uptime" ? uptime : "x") });
  await p.run("ltnCheckTwitch()");
  assert.equal(p.run("ltnTw.live"), true);
  for (const bad of ["Too Many Requests", "<!DOCTYPE html>", "", "error code: 502", "User not found: lovethynerd"]) {
    uptime = bad;
    for (let i = 0; i < 2; i++) { p.clock.now += 75000; await p.run("ltnCheckTwitch()"); }
    assert.equal(p.run("ltnTw.live"), true, bad);
  }
  for (const good of ["5 seconds", "1 day, 1 second", "2 weeks, 3 days, 1 minute"]) {
    uptime = good;
    assert.equal((await p.run("ltnTwitch()")).live, true, good);
  }
});

test("a live stream ends only on a second 'not live', and a failed check changes nothing", async () => {
  let answer = { live: true, vid: "aaaaaaaaaaa" };
  const p = page({ ytLive: () => answer });
  const check = async (next) => { answer = next; p.clock.now += 75000; await p.run(`ltnCheckYt('${UC}')`); return p.run(`ltnLiveMap['${UC}'].live`); };
  assert.equal(await check({ live: true, vid: "aaaaaaaaaaa" }), true);
  assert.equal(await check({ live: false }), true);
  assert.equal(await check(undefined), true);
  assert.equal(await check({ live: true, vid: "aaaaaaaaaaa" }), true);
  assert.equal(await check({ live: false }), true, "the count starts again after a 'live'");
  answer = { live: false };
  await p.run(`ltnCheckYt('${UC}')`); // another check at the same moment
  assert.equal(p.run(`ltnLiveMap['${UC}'].live`), true);
  assert.equal(await check({ live: false }), false);
});

test("drift: no seek while buffering or in an advert, and only one per programme", () => {
  const p = page();
  p.run(`ytSched = ltnBuildSchedule([{ id: "aaaaaaaaaaa", len: 3000 }], "x"); ytSchedActive = true; ytLoadAt = Date.now();`);
  const seeks = () => p.posted.filter((m) => m.msg.func === "seekTo").length;
  p.run(`ytShow('https://www.youtube-nocookie.com/embed/aaaaaaaaaaa', 1)`);
  const offset = () => p.run("schedAt(ytSched, Date.now() / 1000).offset");
  const play = (seconds, extra = {}) => {
    for (let i = 0; i < seconds; i++) {
      p.clock.now += 1000;
      p.say(p.frame().contentWindow, { playerState: 1, duration: 3000, currentTime: offset() - (extra.behind || 100), videoData: { video_id: "aaaaaaaaaaa" }, ...extra });
      p.run("ytTick({}, 1)");
    }
  };
  play(60, { playerState: 3 });
  play(60, { duration: 30 }); // an advert
  play(60, { behind: 20 }); // a little behind is left alone
  assert.equal(seeks(), 0);
  play(120);
  assert.equal(seeks(), 1);
});

/** A stand-in for Electron's net: address -> {status, body}. */
const fakeNet = (routes) => ({
  request({ url }) {
    const req = new EventEmitter();
    req.setHeader = () => {};
    req.abort = () => {};
    req.end = () => setImmediate(() => {
      const r = routes[url] || { status: 404, body: "" };
      const res = (async function* () { yield Buffer.from(r.body || ""); })();
      res.statusCode = r.status || 200;
      req.emit("response", res);
    });
    return req;
  },
});

test("a live check that cannot be read is an error, not 'not live'", async () => {
  const live = "https://www.youtube.com/channel/" + UC + "/live";
  const ask = (routes) => createFeeds(fakeNet(routes))("ytLive", UC);
  const canonical = (to) => `<link rel="canonical" href="https://www.youtube.com/${to}">`;
  await assert.rejects(ask({ [live]: { status: 429, body: canonical("channel/" + UC) } }), /429/);
  await assert.rejects(ask({ [live]: { body: "<html>something else</html>" } }), /unreadable/);
  assert.deepEqual(await ask({ [live]: { body: canonical("channel/" + UC) } }), { live: false });
  assert.equal((await ask({ [live]: { body: canonical("watch?v=aaaaaaaaaaa") + '"isLive":true' } })).live, true);
  const soon = canonical("watch?v=aaaaaaaaaaa") + '"isUpcoming":true "isLive":true';
  assert.deepEqual(await ask({ [live]: { body: soon } }), { live: false }, "a scheduled stream is not on yet");
  assert.deepEqual(await ask({ [live]: { body: soon + '"width":1920,"height":1080,"quality"' } }), { live: false });
  // a vertical stream, and the list of the channel's other streams cannot be read
  const tall = canonical("watch?v=aaaaaaaaaaa") + '"isLive":true "width":720,"height":1280,"quality"';
  await assert.rejects(ask({ [live]: { body: tall } }), /404/);
  await assert.rejects(createFeeds(fakeNet({ "https://decapi.me/twitch/uptime/abc": { status: 429, body: "5 seconds" } }))("twitch", "abc", "uptime"), /429/);
});

test("coming up names the next programme only while the player is on the scheduled one", () => {
  const p = page();
  p.run("ytSched = ltnBuildSchedule([{ id: 'aaaaaaaaaaa', title: 'One', len: 600 }, { id: 'bbbbbbbbbbb', title: 'Two', len: 600 }], 1); ytSchedActive = true");
  assert.equal(p.run("ltnComingUp()"), null); // nothing reported yet
  const a = p.run("schedAt(ytSched, Date.now() / 1000)");
  p.run(`ytInfo.videoData = { video_id: '${a.it.id}' }`);
  const c = p.run("ltnComingUp()");
  assert.equal(c.title, a.next.title);
  assert.equal(c.left, a.it.len - a.offset);
  p.run("ytInfo.videoData = { video_id: 'ccccccccccc' }");
  assert.equal(p.run("ltnComingUp()"), null);
  p.run("ytSchedActive = false");
  assert.equal(p.run("ltnComingUp()"), null);
});

test("Twitch asks for the source stream once, and goes back to auto if it keeps running dry", () => {
  const p = page();
  p.run(`var asked = [], handlers = {}, buffer = 4; var Twitch = { Player: { PLAYING: "playing" } };
    var tp = { addEventListener: (e, f) => { handlers[e] = f; }, getQualities: () => [{ group: "auto" }, { group: "chunked" }], setQuality: (q) => asked.push(q),
      getPlaybackStats: () => ({ bufferSize: buffer }), isPaused: () => false };
    twPlayer = tp; ltnTwBest(tp, 1); handlers.playing(); handlers.playing()`);
  p.tick(); p.tick(); p.tick();
  assert.equal(p.run("asked.join()"), "chunked");
  p.run("buffer = 0.2"); p.tick(); p.tick();
  assert.equal(p.run("asked.join()"), "chunked"); // two dry checks are not enough
  p.tick(); p.tick();
  assert.equal(p.run("asked.join()"), "chunked,auto");
});
