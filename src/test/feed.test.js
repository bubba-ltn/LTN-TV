// The shared feed (renderer/feed.js and its use in ltn.js): one test or more for every row of the fallback table, and no change of schedule mid-programme.
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("events");
const { page } = require("./page");
const { createFeeds } = require("../feeds");

const UC = "UC" + "a".repeat(22), OTHER = "UC" + "b".repeat(22);
const NOW = 1_800_000_000; // the fake clock's start, in seconds
const [F1, F2, F3] = ["feedaaaaaaa", "feedbbbbbbb", "feedccccccc"];
const UPLOADS = new RegExp("videoseries\\?list=UULF" + UC.slice(2)); // the channel's plain uploads playlist
const CH = `({ id: "c", kind: "yt", ytid: "${UC}", name: "SHOW", twitch: [], yt: { list: "UULF${UC.slice(2)}", sched: true, wall: true, extra: [] } })`;

const schedule = (channels, videos = {}) => JSON.stringify({ v: 1, generated: NOW, until: NOW + 3600, channels, videos });
const timeline = (slots, start = NOW - 100) => schedule({ [UC]: { start, slots } }, { [F1]: "One", [F2]: "Two", [F3]: "Three" });
const PLAIN = [[F1, 600], [F2, 600], [F3, 600]];
const live = (youtube = {}, twitch = {}, configVersion = 3) => JSON.stringify({ v: 1, generated: NOW, configVersion, youtube, twitch });
/** A page whose feed answers are set by the test: a string is a document, "gone" is 404/503, undefined cannot be reached. */
function setup(answers = {}) {
  const feed = {};
  const p = page({
    shared: (name) => (feed[name] === undefined ? undefined : feed[name] === "gone" ? { gone: true } : { body: feed[name] }),
    ...answers,
  });
  const fetch = async (name, body) => { feed[name] = body; p.run("delete ltnGoneAt." + name); await p.run(`ltnFeedFetch('${name}')`); };
  const tune = async () => { p.run(`playYt(${CH}, 1)`); await new Promise(setImmediate); };
  const loads = () => p.posted.filter((m) => m.msg.func === "loadVideoById").map((m) => m.msg.args);
  /** Move the clock, let the player report, and run one tick. */
  const tick = async (seconds, info) => {
    p.clock.now += seconds * 1000;
    if (info) p.say(p.frame().contentWindow, info);
    p.run(`ytTick(${CH}, 1)`);
    await new Promise(setImmediate);
  };
  const onPlain = () => p.run("!!ytPlain && !ytSchedActive");
  return { p, fetch, tune, loads, tick, feed, onPlain };
}
const playing = (id, currentTime, playerState = 1) => ({ playerState, currentTime, duration: 600, videoData: { video_id: id } });

test("no keys, 404, 503, unreadable or an unknown version: the uploads playlist, nothing live, no page read", async () => {
  const bad = [undefined, "gone", "<html>", "{", "null", "[]", JSON.stringify({ v: 2, generated: NOW, channels: {} }), JSON.stringify({ configured: false })];
  for (const answer of bad) {
    const { p, fetch, tune, onPlain } = setup({ twitch: () => "x is offline" });
    for (const name of ["live", "schedule", "news"]) await fetch(name, answer);
    assert.equal(p.run(`ltnFeedSched('${UC}')`), null, answer);
    assert.equal(p.run("ltnFeedNews()"), null);
    assert.equal(p.run("ltnConfigDue()"), true);
    p.run(`ltnCheckYt('${UC}')`);
    await p.run("ltnCheckTwitch()");
    assert.equal(p.run(`isLive(${CH})`), false);
    await tune();
    assert.match(p.frame().src, UPLOADS, String(answer));
    assert.ok(onPlain());
    assert.equal(p.run(`ltnNow(${CH}).n`), "Always on");
    assert.equal(p.run(`JSON.stringify(ltnPrograms(${CH}, 0, 7200).map((x) => x.t))`), '["SHOW"]');
    assert.equal(p.run("ltnComingUp()"), null);
    assert.ok(p.asked.every((a) => /^(shared|twitch) /.test(a)), p.asked.join());
    assert.equal(p.stored.has("ltn-feed-schedule"), false);
  }
});

test("a server with no feed is asked far less often, and a withdrawn feed's saved copy is deleted", async () => {
  const { p, fetch, feed } = setup();
  await fetch("schedule", timeline(PLAIN));
  assert.ok(p.stored.has("ltn-feed-schedule"));
  await fetch("schedule", "gone");
  assert.equal(p.stored.has("ltn-feed-schedule"), false);
  assert.equal(p.run(`ltnFeedSched('${UC}')`), null);
  feed.schedule = timeline(PLAIN);
  p.asked.length = 0;
  p.clock.now += 29 * 60000;
  await p.run("ltnFeedFetch('schedule')");
  assert.equal(p.asked.length, 0);
  p.clock.now += 2 * 60000;
  await p.run("ltnFeedFetch('schedule')");
  assert.equal(p.asked.length, 1);
});

test("a passing failure keeps the saved schedule and does not delay the next try", async () => {
  const { p, fetch, feed } = setup();
  await fetch("schedule", timeline(PLAIN));
  for (const answer of [undefined, "<html>", JSON.stringify({ v: 2, generated: NOW })]) {
    await fetch("schedule", answer);
    assert.ok(p.stored.has("ltn-feed-schedule"), answer);
    assert.ok(p.run(`ltnFeedSched('${UC}')`), answer);
  }
  feed.schedule = timeline(PLAIN);
  p.asked.length = 0;
  await p.run("ltnFeedFetch('schedule')");
  assert.equal(p.asked.length, 1);
});

test("feed unreachable: the saved schedule is used while it still covers now", async () => {
  const first = setup();
  await first.fetch("schedule", timeline(PLAIN));
  const { p, fetch, tune } = setup();
  for (const [k, v] of first.p.stored) p.stored.set(k, v);
  p.run("ltnFeedRestore()");
  await fetch("schedule", undefined);
  await tune();
  assert.match(p.frame().src, new RegExp(F1 + "\\?start=100"));
  assert.equal(p.run(`ltnNow(${CH}).t`), "One");
});

test("a saved copy that is damaged or over 30 days old is deleted unused", () => {
  const { p } = setup();
  p.stored.set("ltn-feed-schedule", JSON.stringify({ at: NOW * 1000 - 31 * 86400000, text: timeline(PLAIN) }));
  p.stored.set("ltn-feed-news", JSON.stringify({ at: NOW * 1000, text: "junk" }));
  p.stored.set("ltn-feed-live", "junk");
  p.run("ltnFeedRestore()");
  assert.equal(p.run(`ltnFeedSched('${UC}')`), null);
  assert.equal(p.stored.has("ltn-feed-schedule") || p.stored.has("ltn-feed-news"), false);
});

test("schedule run out, or the channel not in it: the uploads playlist", async () => {
  for (const doc of [timeline(PLAIN, NOW - 5000), timeline(PLAIN, NOW + 60), schedule({ [OTHER]: { start: NOW - 100, slots: PLAIN } })]) {
    const { p, fetch, tune, onPlain } = setup();
    await fetch("schedule", doc);
    await tune();
    assert.match(p.frame().src, UPLOADS);
    assert.ok(onPlain());
  }
});

test("the feed running out ends at a programme boundary, then the uploads playlist takes over", async () => {
  const { p, fetch, tune, loads, tick, onPlain } = setup();
  await fetch("schedule", timeline([[F1, 200]]));
  await tune();
  await tick(50, playing(F1, 150));
  assert.equal(loads().length, 0);
  await tick(60, playing(F1, 200, 0)); // past the end: the feed is asked, has nothing newer
  assert.match(p.frame().src, UPLOADS);
  assert.ok(onPlain());
});

test("a player that never reports (no connection) is loaded again until it does", async () => {
  const { p, tune } = setup();
  await tune();
  const first = p.frame();
  p.clock.now += 19000;
  p.tick();
  assert.equal(p.frame(), first);
  p.clock.now += 2000;
  p.tick();
  assert.notEqual(p.frame(), first);
  assert.match(p.frame().src, UPLOADS);
  p.say(p.frame().contentWindow, playing(F3, 5)); // back online
  const second = p.frame();
  p.clock.now += 60000;
  p.tick();
  assert.equal(p.frame(), second, "a player that reports is left alone");
});

test("a feed that arrives while the playlist plays changes nothing until the video ends, then its schedule is joined", async () => {
  const { p, fetch, tune, onPlain } = setup();
  p.run(`channels.push(${CH}); var retuned = 0; var tune = () => { retuned++; };`);
  await p.run(`playYt(channels[0], 1)`);
  await new Promise(setImmediate);
  const here = "channels[0]";
  const report = (t) => p.say(p.frame().contentWindow, { ...playing(F3, t), playlist: [F3, F2], playlistIndex: 0 });
  report(100);
  await fetch("schedule", timeline([[F1, 40000]]));
  report(110);
  assert.ok(onPlain());
  assert.equal(p.run("retuned"), 0);
  const [now, next] = p.run(`ltnPrograms(${here}, Date.now() / 1000, Date.now() / 1000 + 7200)`);
  assert.equal(now.sched, undefined, "the guide shows the playlist until the video ends");
  assert.equal(now.e - Math.floor(p.clock.now / 1000), 490);
  assert.equal(next.t, "One");
  assert.equal(next.s, now.e);
  report(599);
  assert.equal(p.run("retuned"), 1);
});

test("a feed withdrawn mid-programme changes nothing until the programme ends", async () => {
  const { p, fetch, tune, loads, tick, onPlain } = setup();
  await fetch("schedule", timeline([[F1, 600]]));
  await tune();
  await fetch("schedule", "gone");
  await tick(10, playing(F1, 110));
  assert.equal(p.run(`ltnNow(${CH}).t`), "One");
  assert.equal(loads().length, 0);
  assert.equal(onPlain(), false);
  await tick(500, playing(F1, 600, 0));
  assert.match(p.frame().src, UPLOADS);
});

test("a video repeated in further slots starts over, and is reloaded only once the player has finished it", async () => {
  const { fetch, tune, loads, tick } = setup();
  await fetch("schedule", timeline([[F1, 600], [F1, 600], [F1, 50], [F2, 600]]));
  await tune();
  await tick(480, playing(F1, 580));
  assert.equal(loads().length, 0);
  await tick(30, playing(F1, 600, 0));
  assert.deepEqual(loads(), [[F1, 10]]);
});

test("a feed video that will not play: the next slot's video fills the slot and nothing moves", async () => {
  const { p, fetch, tune, loads, tick } = setup();
  await fetch("schedule", timeline(PLAIN));
  await tune();
  p.say(p.frame().contentWindow, playing(F1, 100));
  p.run("ytOnError()");
  await tick(5, playing(F1, 100));
  assert.deepEqual(loads(), [[F2, 105]], "as far in as the slot is, the same for everyone");
  assert.equal(p.run("ytSched.order.length"), 3);
  await tick(500, playing(F2, 500)); // the next slot: its own programme, from its start
  assert.deepEqual(loads().at(-1), [F2, 5]);
});

test("live or not comes only from a current feed answer", async () => {
  const { p, fetch } = setup({ twitch: () => "x is offline" });
  const stamp = (ago) => ({ live: true, video: F1, title: "Stream", game: "Game", startedAt: NOW - 3720, checked: NOW - ago });
  await fetch("live", live({ [UC]: stamp(24 * 60) }, { lovethynerd: stamp(9 * 60) }));
  p.run(`ltnCheckYt('${UC}')`);
  await p.run("ltnCheckTwitch()");
  assert.equal(p.run(`ltnLiveMap['${UC}'].vid`), F1);
  assert.equal(p.run("ltnTw.uptime"), "1 hour, 2 minutes");
  assert.equal(p.asked.some((a) => a.startsWith("twitch")), false);
  p.clock.now += 2 * 60000; // now 26 and 11 minutes old
  p.run(`ltnCheckYt('${UC}')`);
  await p.run("ltnCheckTwitch()");
  assert.equal(p.run(`ltnLiveMap['${UC}']`), undefined, "a stale answer is not live");
  assert.ok(p.asked.includes("twitch lovethynerd uptime"), "Twitch is still asked about");
  p.run(`ltnCheckYt('${OTHER}')`);
  assert.equal(p.run(`ltnLiveMap['${OTHER}']`), undefined);
});

test("the feed's 'not live' ends a YouTube stream at once, but a Twitch stream only on a second one", async () => {
  const { p, fetch } = setup();
  p.run(`LTN.shows = [{ id: '${UC}', name: 'SHOW' }]`);
  const at = async (on) => {
    const e = { live: on, video: F1, checked: p.clock.now / 1000 };
    await fetch("live", live({ [UC]: e }, { lovethynerd: e }));
    await p.run("ltnFeedLivePoll()");
    return [p.run(`!!(ltnLiveMap['${UC}'] && ltnLiveMap['${UC}'].live)`), p.run("!!(ltnTw && ltnTw.live)")];
  };
  assert.deepEqual(await at(true), [true, true]);
  p.clock.now += 2 * 60000;
  assert.deepEqual(await at(false), [false, true]);
});

test("with no current timeline the lists are asked for again with the live status, not half an hour later", async () => {
  const { p, fetch } = setup();
  await p.run("ltnFeedLivePoll()");
  assert.ok(p.asked.includes("shared schedule"));
  await new Promise(setImmediate);
  await fetch("schedule", timeline(PLAIN));
  p.asked.length = 0;
  await p.run("ltnFeedLivePoll()");
  assert.deepEqual(p.asked, ["shared live"]);
});

test("first run with nothing reachable: LTN News says so instead of loading for ever", async () => {
  const { p } = setup();
  assert.match(p.run("ltnPages()[0]()[1]"), /Getting the latest/);
  await p.run("ltnLoad(true)");
  p.run("ltnData.spotify = []");
  assert.match(p.run("ltnPages()[0]()[1]"), /No news to show just now/);
});

test("the config is read again only when the published version changes, or the live status goes quiet", async () => {
  const { p, fetch } = setup({ config: () => ({ version: 3 }) });
  await fetch("live", live({}, { lovethynerd: { live: false, checked: NOW } }, 3));
  await p.run("ltnRemotePoll()");
  assert.equal(p.run("ltnConfigDue()"), false);
  await fetch("live", live({}, { lovethynerd: { live: false, checked: NOW } }, 4));
  assert.equal(p.run("ltnConfigDue()"), true);
  await fetch("live", live({}, { lovethynerd: { live: false, checked: NOW } }, 3));
  p.clock.now += 11 * 60000;
  assert.equal(p.run("ltnConfigDue()"), true);
});

test("news comes from the feed; a show or the posts it lacks come from the RSS feeds", async () => {
  const { p, fetch } = setup({ ytFeed: () => undefined, siteFeed: () => undefined });
  p.run(`LTN.shows = [{ id: '${UC}', name: 'SHOW' }]`);
  const doc = JSON.stringify({ v: 1, generated: NOW, videos: [{ id: F1, title: "One", at: NOW - 60, show: "Show", channel: UC }], posts: [{ title: "Post", at: NOW, image: "javascript:alert(1)" }] });
  await fetch("news", doc);
  assert.equal((await p.run("ltnYoutube()")).videos[0].t, "One");
  const posts = await p.run("ltnSite()");
  assert.equal(posts[0].t, "Post");
  assert.equal(posts[0].img, "");
  assert.equal(p.asked.some((a) => a.startsWith("ytFeed") || a === "siteFeed"), false);
  p.clock.now += 25 * 3600e3; // not confirmed by the server for a day
  assert.equal(p.run("ltnFeedNews()"), null);
});

test("mission trips, Spotify and the Daily Bible do not use the feed", async () => {
  const p = page({ spotify: () => ({ thumbnail_url: "https://i.scdn.co/x", title: "T" }) }, { missionTrips: async () => [{ title: "Trip", when: "Dec 3, 2030" }] });
  assert.equal((await p.run("ltnTripsMissions()"))[0].t, "TRIP");
  await p.run("ltnSpotify()");
  assert.ok(p.asked.every((a) => a.startsWith("spotify ")));
  p.run("playYt({ kind: 'yt', yt: { list: LTN.bible.playlist, first: LTN.bible.first, wall: false }, twitch: [] }, 1)");
  assert.match(p.frame().src, new RegExp(p.run("LTN.bible.first") + "\\?list="));
});

test("what comes over the wire is checked and cut to length", async () => {
  const { p, fetch } = setup();
  const long = "x".repeat(5000);
  await fetch("schedule", schedule({
    [UC]: { start: NOW - 1, slots: [[F1, 60], ["constructor", 60]] },
    [OTHER]: { start: NOW - 1, slots: [[F1, 60], ["not an id", 60]] },
    ["UC" + "c".repeat(22)]: { start: "1", slots: [[F1, 60]] },
    ["UC" + "d".repeat(22)]: { start: NOW, slots: [[F1, 1.5]] },
    ["UC" + "e".repeat(22)]: { start: NOW, slots: Array(2001).fill([F1, 60]) },
    constructor: { start: NOW, slots: [[F1, 60]] },
  }, { [F1]: long }));
  assert.deepEqual([...p.run("ltnDocs.schedule.channels.keys()")], [UC]);
  assert.equal(p.run(`ltnDocs.schedule.channels.get('${UC}').order[0].title.length`), 200);
  assert.equal(p.run(`ltnDocs.schedule.channels.get('${UC}').order[1].title`), "");
  await fetch("live", live({ [UC]: { live: true, video: "../../x", checked: NOW }, [OTHER]: { live: true, video: F1, title: long, checked: NOW + 3600 } }, { "bad login": { live: true, checked: NOW } }));
  assert.equal(p.run(`ltnFeedYt('${UC}')`), null);
  assert.equal(p.run(`ltnFeedYt('${OTHER}')`), null, "a time in the future never goes stale, so it is not used");
  assert.equal(p.run("ltnDocs.live.twitch.size"), 0);
});

test("the app asks only for the three documents, sends the ETag, and tells 'none here' from 'cannot be reached'", async () => {
  const asked = [];
  let next;
  const net = { request({ url }) {
    const req = new EventEmitter(), headers = {};
    req.setHeader = (k, v) => { headers[k] = v; };
    req.abort = () => {};
    req.end = () => setImmediate(() => {
      asked.push({ url, headers });
      const res = (async function* () { yield Buffer.from(next.body || ""); })();
      res.statusCode = next.status;
      res.headers = next.headers || {};
      req.emit("response", res);
    });
    return req;
  } };
  const feeds = createFeeds(net);
  next = { status: 200, body: "doc", headers: { etag: ['"abc"'] } };
  assert.deepEqual(await feeds("shared", "live"), { body: "doc" });
  assert.equal(asked[0].url, "https://ltn-tv-admin.ltn-tv-admin.workers.dev/feed/v1/live.json");
  next = { status: 304 };
  assert.deepEqual(await feeds("shared", "live"), { body: "doc" });
  assert.equal(asked[1].headers["If-None-Match"], '"abc"');
  next = { status: 503, body: '{"configured":false}' };
  assert.deepEqual(await feeds("shared", "news"), { gone: true });
  for (const [status, body] of [[503, '{"configured":true}'], [503, "<html>"], [503, "null"], [404], [429], [500], [304]]) {
    next = { status, body };
    await assert.rejects(feeds("shared", "news"), new RegExp(status));
  }
  for (const name of ["x", "../config", "constructor"]) await assert.rejects(feeds("shared", name), /bad id/);
  next = { status: 200, body: "x".repeat(200 * 1024) };
  await assert.rejects(feeds("shared", "live"), /too large/);
});

const newsWith = (logos) => JSON.stringify({ v: 1, generated: NOW, videos: [], posts: [], logos });
const PIC = "https://yt3.ggpht.com/ytc/AIdro_x=s240-c-k-c0x00ffffff-no-rj";

test("channel pictures: ltnLogo gives the address from the feed, and \"\" for anything else", async () => {
  const { p, fetch } = setup();
  const logo = (id) => p.run(`ltnLogo(${JSON.stringify(id)})`);
  assert.equal(logo(UC), "");
  await fetch("news", newsWith({ [UC]: PIC, [OTHER]: "https://lh3.googleusercontent.com/a-/b=s88" }));
  assert.equal(logo(UC), PIC);
  assert.equal(logo(OTHER), "https://lh3.googleusercontent.com/a-/b=s88");
  for (const id of ["", "nope", "__proto__", "constructor"]) assert.equal(logo(id), "", id);
  for (const bad of ["http://yt3.ggpht.com/a", "https://evil.example/a", "https://yt3.ggpht.com.evil.example/a", "https://evilgoogleusercontent.com/a", "https://yt3.ggpht.com@evil.example/a",
    "https://yt3.ggpht.com:8443/a", "https://yt3.ggpht.com/a'b", "https://yt3.ggpht.com/a)b", "javascript:alert(1)", "data:image/png;base64,AA", 7, null, "https://yt3.ggpht.com/" + "a".repeat(500)]) {
    await fetch("news", newsWith({ [UC]: bad }));
    assert.equal(logo(UC), "", String(bad));
  }
  for (const logos of [undefined, null, "x", [PIC]]) {
    await fetch("news", newsWith(logos));
    assert.equal(logo(UC), "");
    assert.ok(p.run("ltnFeedNews()"), "the rest of the news is still used");
  }
});

test("channel pictures: from the saved copy too, past the news freshness limit, but not past 30 days", async () => {
  const first = setup();
  await first.fetch("news", newsWith({ [UC]: PIC }));
  const restored = () => {
    const { p } = setup();
    for (const [k, v] of first.p.stored) p.stored.set(k, v);
    return p;
  };
  const p = restored();
  p.clock.now += 2 * 86400000;
  p.run("ltnFeedRestore()");
  assert.equal(p.run(`ltnLogo('${UC}')`), PIC);
  assert.equal(p.run("ltnFeedNews()"), null);
  p.clock.now += 29 * 86400000;
  assert.equal(p.run(`ltnLogo('${UC}')`), "");
  const late = restored();
  late.clock.now += 31 * 86400000;
  late.run("ltnFeedRestore()");
  assert.equal(late.run(`ltnLogo('${UC}')`), "");
});
