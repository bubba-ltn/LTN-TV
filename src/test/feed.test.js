// The shared feed (renderer/feed.js and its use in ltn.js): one test or more for every row of the fallback table, and no change of schedule mid-programme.
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("events");
const { page } = require("./page");
const { createFeeds } = require("../feeds");

const UC = "UC" + "a".repeat(22), OTHER = "UC" + "b".repeat(22);
const NOW = 1_800_000_000; // the fake clock's start, in seconds
const [F1, F2, F3, L1] = ["feedaaaaaaa", "feedbbbbbbb", "feedccccccc", "localaaaaaa"];
const CH = `({ id: "c", kind: "yt", ytid: "${UC}", name: "SHOW", twitch: [], yt: { list: "UULF${UC.slice(2)}", sched: true, wall: true, extra: [] } })`;

const schedule = (channels, videos = {}) => JSON.stringify({ v: 1, generated: NOW, until: NOW + 3600, channels, videos });
const timeline = (slots, start = NOW - 100) => schedule({ [UC]: { start, slots } }, { [F1]: "One", [F2]: "Two", [F3]: "Three" });
const PLAIN = [[F1, 600], [F2, 600], [F3, 600]];
const live = (youtube = {}, twitch = {}, configVersion = 3) => JSON.stringify({ v: 1, generated: NOW, configVersion, youtube, twitch });
const listPage = (id, len = "50:00") => "<script>var ytInitialData = " + JSON.stringify({ x: { lockupViewModel: { contentType: "LOCKUP_CONTENT_TYPE_VIDEO", contentId: id,
  badge: { thumbnailBadgeViewModel: { text: len } }, metadata: { lockupMetadataViewModel: { title: { content: "Local" } } } } } }) + ";</script>";

/** A page whose feed answers are set by the test: a string is a document, "gone" is 404/503, undefined cannot be reached. */
function setup(answers = {}) {
  const feed = {};
  const p = page({
    shared: (name) => (feed[name] === undefined ? undefined : feed[name] === "gone" ? { gone: true } : { body: feed[name] }),
    ytPlaylist: () => listPage(L1),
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
  return { p, fetch, tune, loads, tick, feed };
}
const playing = (id, currentTime, playerState = 1) => ({ playerState, currentTime, duration: 600, videoData: { video_id: id } });

test("no keys, 404, 503, unreadable or an unknown version: exactly what the app does without a feed", async () => {
  const bad = ["gone", "<html>", "{", "null", "[]", JSON.stringify({ v: 2, generated: NOW, channels: {} }), JSON.stringify({ configured: false })];
  for (const answer of bad) {
    const { p, fetch, tune } = setup({ ytLive: () => ({ live: false }), twitch: () => "x is offline" });
    for (const name of ["live", "schedule", "news"]) await fetch(name, answer);
    assert.equal(p.run(`ltnFeedSched('${UC}')`), null, answer);
    assert.equal(p.run("ltnFeedNews()"), null);
    assert.equal(p.run("ltnConfigDue()"), true);
    await p.run(`ltnCheckYt('${UC}')`);
    await p.run("ltnCheckTwitch()");
    assert.ok(p.asked.includes("ytLive " + UC) && p.asked.includes("twitch lovethynerd uptime"), answer);
    await tune();
    assert.match(p.frame().src, new RegExp(L1), answer);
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
  assert.equal(p.asked.some((a) => a.startsWith("ytPlaylist")), false);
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

test("schedule run out, or the channel not in it: this PC's own schedule for that channel", async () => {
  for (const doc of [timeline(PLAIN, NOW - 5000), timeline(PLAIN, NOW + 60), schedule({ [OTHER]: { start: NOW - 100, slots: PLAIN } })]) {
    const { p, fetch, tune } = setup();
    await fetch("schedule", doc);
    await tune();
    assert.match(p.frame().src, new RegExp(L1));
  }
});

test("the feed running out ends at a programme boundary, then this PC's list takes over", async () => {
  const { p, fetch, tune, loads, tick } = setup();
  await fetch("schedule", timeline([[F1, 200]]));
  await tune();
  await tick(50, playing(F1, 150));
  assert.equal(loads().length, 0);
  await tick(60, playing(F1, 200, 0)); // past the end: the list is read
  await tick(5, playing(F1, 200, 0));
  assert.equal(loads().at(-1)[0], L1);
  assert.equal(p.run("ytSched.feed"), undefined);
});

test("a feed that arrives, or is withdrawn, mid-programme changes nothing until the programme ends", async () => {
  const { p, fetch, tune, loads, tick } = setup();
  await tune();
  const length = 3000, offset = () => p.run("schedAt(ytSched, Date.now() / 1000).offset");
  const left = length - offset();
  await fetch("schedule", timeline([[F1, 40000]]));
  await tick(10, playing(L1, offset() + 10));
  assert.equal(loads().length, 0);
  assert.equal(p.run(`ltnNow(${CH}).t`), "Local", "the guide agrees with the player");
  assert.equal(p.run(`ltnNow(${CH}).n`), "Up next: Local");
  await tick(left, playing(L1, length));
  assert.equal(loads().at(-1)[0], F1);
  assert.equal(p.run(`ltnNow(${CH}).t`), "One");

  await fetch("schedule", "gone");
  const before = loads().length;
  await tick(10, playing(F1, 100));
  assert.equal(p.run(`ltnNow(${CH}).t`), "One");
  assert.equal(loads().length, before);
  p.clock.now = (NOW - 100 + 40000) * 1000;
  await tick(5, playing(F1, 40000, 0));
  await tick(5, playing(F1, 40000, 0));
  assert.equal(loads().at(-1)[0], L1);
});

test("the guide shows the feed's programmes from the end of the one on now", async () => {
  const { p, fetch, tune } = setup();
  await tune();
  await fetch("schedule", timeline([[F1, 40000]]));
  const [first, second] = p.run(`ltnPrograms(${CH}, Date.now() / 1000, Date.now() / 1000 + 7200)`);
  assert.equal(first.t, "Local");
  assert.equal(second.t, "One");
  assert.equal(second.s, first.e);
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

test("a live answer from the feed is used instead of this PC's check, until it is too old", async () => {
  const { p, fetch } = setup({ ytLive: () => ({ live: false }), twitch: () => "x is offline" });
  const stamp = (ago) => ({ live: true, video: F1, title: "Stream", game: "Game", startedAt: NOW - 3720, checked: NOW - ago });
  await fetch("live", live({ [UC]: stamp(24 * 60) }, { lovethynerd: stamp(9 * 60) }));
  await p.run(`ltnCheckYt('${UC}')`);
  await p.run("ltnCheckTwitch()");
  assert.equal(p.run(`ltnLiveMap['${UC}'].vid`), F1);
  assert.equal(p.run("ltnTw.uptime"), "1 hour, 2 minutes");
  assert.equal(p.asked.some((a) => a.startsWith("ytLive") || a.startsWith("twitch")), false);
  p.clock.now += 2 * 60000; // now 26 and 11 minutes old
  await p.run(`ltnCheckYt('${UC}')`);
  await p.run("ltnCheckTwitch()");
  assert.ok(p.asked.includes("ytLive " + UC) && p.asked.includes("twitch lovethynerd uptime"));
  await p.run(`ltnCheckYt('${OTHER}')`);
  assert.ok(p.asked.includes("ytLive " + OTHER), "a channel the feed does not have is checked here");
});

test("one 'not live' from the feed does not end a Twitch stream or one this PC found", async () => {
  const { p, fetch } = setup({ ytLive: () => ({ live: true, vid: F1 }) });
  p.run(`LTN.shows = [{ id: '${UC}', name: 'SHOW' }]`);
  const at = async (ago, on) => {
    const e = { live: on, video: F1, checked: p.clock.now / 1000 - ago };
    await fetch("live", live({ [UC]: e }, { lovethynerd: e }));
    await p.run("ltnFeedLivePoll()");
    return [p.run(`!!(ltnLiveMap['${UC}'] && ltnLiveMap['${UC}'].live)`), p.run("!!(ltnTw && ltnTw.live)")];
  };
  await p.run(`ltnCheckYt('${UC}')`); // found by this PC
  p.run("ltnTw = { live: true }");
  assert.deepEqual(await at(5, false), [true, true]);
  p.clock.now += 2 * 60000;
  assert.deepEqual(await at(0, false), [false, false]);
  p.clock.now += 2 * 60000;
  assert.deepEqual(await at(0, true), [true, true]);
  p.clock.now += 2 * 60000;
  assert.deepEqual(await at(0, false), [false, true], "the server has already confirmed its own YouTube answer");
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

test("news comes from the feed; a show or the posts it lacks are read as before", async () => {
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
