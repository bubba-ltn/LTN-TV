// Channel switching: the player script (renderer/ltn.js) run against a stand-in page.
const test = require("node:test");
const assert = require("node:assert/strict");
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

test("drift: no seek while buffering or in an advert, and only one per programme", () => {
  const p = page();
  p.run(`ytSched = { order: [{ id: "aaaaaaaaaaa", len: 3000, start: Date.now() / 1000 - 100 }], end: Date.now() / 1000 + 2900 }; ytUntil = ytSched.end; ytSchedActive = true; ytLoadAt = Date.now();`);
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

test("coming up names the next programme only while the player is on the scheduled one", () => {
  const p = page();
  p.run("var s = Date.now() / 1000 - 100; ytSched = { order: [{ id: 'aaaaaaaaaaa', title: 'One', len: 600, start: s }, { id: 'bbbbbbbbbbb', title: 'Two', len: 600, start: s + 600 }], end: s + 1200 }; ytSchedActive = true");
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
