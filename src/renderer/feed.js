// The shared feed: the schedule, live status, news and ad breaks that the admin backend publishes for every copy of the app (GET /feed/v1/*.json).
// Loaded before ltn.js. It fetches (through feeds.js), checks everything that came over the wire, keeps the last good copy on this PC, and answers
// "does the feed know this right now?". A null answer always means: do what the app does without a feed.
const LTN_FEED = {
  liveMs: 2 * 60000, listMs: 30 * 60000,        // how often the live status, and the schedule and news, are asked for
  goneMs: 30 * 60000,                           // the server has no feed (no API keys yet): ask again this much later
  ytMaxAge: 25 * 60000, twMaxAge: 10 * 60000,   // a live answer older than this is not used
  skew: 10 * 60000,                             // ...nor one from further in the future than a PC clock is likely to be out
  newsMaxAge: 24 * 3600e3,                      // the news must have been confirmed by the server this recently
  newsMaxOld: 14 * 86400e3,                     // ...and have changed this recently (else the server has stopped working on it)
  keepMs: 30 * 86400e3,                         // a saved copy older than this is deleted (YouTube's 30-day rule)
  breaksMaxAge: 2 * 3600e3,                     // ad breaks are only shown while the server has confirmed them lately, so switching them off sticks
  server: "ltn-tv-admin.ltn-tv-admin.workers.dev",
  maxChannels: 41, maxSlots: 2000,
};
const ltnDocs = { live: null, schedule: null, news: null, breaks: null }; // the checked documents
const ltnDocText = {}, ltnDocAt = {}, ltnGoneAt = {}, ltnHeld = {};

const ltnObj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const ltnUc = (v) => /^UC[\w-]{22}$/.test(v);
const ltnVid = (v) => typeof v === "string" && /^[\w-]{11}$/.test(v);
const ltnSecs = (v) => (Number.isSafeInteger(v) && v > 0 && v < 1e11 ? v : 0); // a time in seconds, or 0

function ltnCleanSchedule(d) {
  const titles = ltnObj(d.videos), channels = new Map();
  for (const [id, c] of Object.entries(ltnObj(d.channels)).slice(0, LTN_FEED.maxChannels)) {
    const slots = c && c.slots;
    let at = ltnSecs(c && c.start);
    if (!ltnUc(id) || !at || !Array.isArray(slots) || !slots.length || slots.length > LTN_FEED.maxSlots) continue;
    const begin = at, order = [];
    for (const s of slots) { // one bad slot would move everything after it, so the channel is dropped instead
      if (!Array.isArray(s) || !ltnVid(s[0]) || !Number.isInteger(s[1]) || s[1] < 1 || s[1] > 86400) break;
      order.push({ id: s[0], len: s[1], brk: s[2] === 1, start: at, title: Object.hasOwn(titles, s[0]) ? ltnStr(titles[s[0]], 200) : "" });
      at += s[1];
    }
    if (order.length === slots.length) channels.set(id, { order, begin, end: at });
  }
  return { channels };
}

function ltnCleanLive(d) {
  const youtube = new Map(), twitch = new Map();
  for (const [id, e] of Object.entries(ltnObj(d.youtube)).slice(0, LTN_FEED.maxChannels)) {
    if (!ltnUc(id) || !e || typeof e.live !== "boolean" || !ltnSecs(e.checked) || (e.live && !ltnVid(e.video))) continue;
    youtube.set(id, { live: e.live, vid: e.live ? e.video : "", title: e.live ? ltnStr(e.title, 200) : "", checked: e.checked });
  }
  for (const [login, e] of Object.entries(ltnObj(d.twitch)).slice(0, 100)) {
    if (!/^[a-z0-9_]{3,25}$/.test(login) || !e || typeof e.live !== "boolean" || !ltnSecs(e.checked)) continue;
    twitch.set(login, { live: e.live, title: e.live ? ltnStr(e.title, 200) : "", game: e.live ? ltnStr(e.game, 100) : "", startedAt: ltnSecs(e.startedAt), checked: e.checked });
  }
  return { youtube, twitch, configVersion: Number.isFinite(d.configVersion) ? d.configVersion : null };
}

// A channel picture may only come from Google's image hosts (the server checks the same way: feed/youtube.js).
function ltnChannelPicture(v) {
  try {
    const u = new URL(String(v));
    const google = u.hostname === "yt3.ggpht.com" || u.hostname.endsWith(".googleusercontent.com");
    return u.protocol === "https:" && google && !u.port && !u.username && !u.password && u.href.length <= 500 && /^[\w.~%=\/:-]+$/.test(u.href) ? u.href : "";
  } catch { return ""; }
}
function ltnCleanNews(d) {
  const list = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
  const videos = list(d.videos, LTN_FEED.maxChannels * 5).filter((v) => v && ltnVid(v.id) && ltnUc(v.channel))
    .map((v) => ({ id: v.id, t: ltnStr(v.title, 200), at: ltnSecs(v.at) * 1000, show: ltnStr(v.show, 60), cid: v.channel }));
  const posts = list(d.posts, 9).filter((p) => p && ltnStr(p.title, 200))
    .map((p) => ({ t: ltnStr(p.title, 200), at: ltnSecs(p.at) * 1000, by: ltnStr(p.by, 60), cat: ltnStr(p.category, 60), img: String(p.image || "").length <= 500 ? ltnHttps(p.image) : "", text: ltnStr(p.text, 220) }));
  const logos = new Map(Object.entries(ltnObj(d.logos)).slice(0, LTN_FEED.maxChannels)
    .map(([id, url]) => [id, ltnChannelPicture(url)]).filter(([id, url]) => ltnUc(id) && url));
  return { videos, posts, logos, generated: ltnSecs(d.generated) * 1000 };
}

// A break picture may only come from a host we control: lovethynerd.com, its subdomains, or our server.
function ltnOurPicture(v) {
  try {
    const u = new URL(String(v));
    const ours = u.hostname === "lovethynerd.com" || u.hostname.endsWith(".lovethynerd.com") || u.hostname === LTN_FEED.server;
    return u.protocol === "https:" && ours && !u.port && !u.username && !u.password && u.href.length <= 500 ? u.href : "";
  } catch { return ""; }
}
function ltnCleanBreaks(d) {
  const promos = new Map(), channels = new Map();
  for (const [id, p] of Object.entries(ltnObj(d.promos)).slice(0, 20)) {
    if (!p || !ltnStr(p.title, 60)) continue;
    promos.set(id, { title: ltnStr(p.title, 60), text: ltnStr(p.text, 200), link: ltnStr(p.link, 60), sponsor: ltnStr(p.sponsor, 40), image: ltnOurPicture(p.image) });
  }
  for (const [id, list] of Object.entries(ltnObj(d.channels)).slice(0, LTN_FEED.maxChannels)) {
    if (!ltnUc(id) || !Array.isArray(list)) continue;
    channels.set(id, list.slice(0, LTN_FEED.maxSlots).filter((b) => Array.isArray(b) && ltnSecs(b[0]) && typeof b[1] === "string"));
  }
  return { promos, channels };
}

const LTN_CLEAN = { live: ltnCleanLive, schedule: ltnCleanSchedule, news: ltnCleanNews, breaks: ltnCleanBreaks };
/** The checked document, or null if the text is not a version 1 feed document. */
function ltnParseDoc(name, text) {
  try {
    const d = JSON.parse(text);
    return d && d.v === 1 && ltnSecs(d.generated) ? LTN_CLEAN[name](d) : null;
  } catch { return null; }
}

// ---- which schedule a channel is on ----

const ltnFeedSched = (id, now = Date.now() / 1000) => { // the feed's timeline for this channel, only while it covers `now`
  const s = ltnDocs.schedule && ltnDocs.schedule.channels.get(id);
  return s && now >= s.begin && now < s.end ? s : null;
};
/** The schedule in force on a channel, or null (then it plays its plain playlist). A programme that has started stays on the schedule it started on. */
function ltnSchedNow(id) {
  const now = Date.now() / 1000, held = ltnHeld[id];
  if (held && now < held.until) return held.sched;
  delete ltnHeld[id];
  return ltnFeedSched(id, now);
}
/** A new (or no) feed schedule: what is on now is held to the end of its programme. */
function ltnAdoptSchedule(doc) {
  const now = Date.now() / 1000, ids = new Set([...Object.keys(ltnHeld), ...(ltnDocs.schedule ? ltnDocs.schedule.channels.keys() : [])]);
  for (const id of ids) {
    const sched = ltnSchedNow(id);
    if (!sched || !sched.order.length) continue;
    const a = schedAt(sched, now);
    ltnHeld[id] = { sched, until: a.start + a.it.len };
  }
  ltnDocs.schedule = doc;
}

// ---- what the feed knows ----

const ltnFresh = (entry, maxAge) => { const age = entry ? Date.now() - entry.checked * 1000 : Infinity; return age <= maxAge && age >= -LTN_FEED.skew; };
const ltnFeedYt = (id) => { const e = ltnDocs.live && ltnDocs.live.youtube.get(id); return ltnFresh(e, LTN_FEED.ytMaxAge) ? e : null; };
const ltnFeedTw = (login) => { const e = ltnDocs.live && ltnDocs.live.twitch.get(login); return ltnFresh(e, LTN_FEED.twMaxAge) ? e : null; };
function ltnFeedNews() {
  const n = ltnDocs.news;
  return n && Date.now() - ltnDocAt.news <= LTN_FEED.newsMaxAge && Date.now() - n.generated <= LTN_FEED.newsMaxOld ? n : null;
}
/** The address of a channel's picture, or "" (none known). Unlike the news it does not go stale, only too old to keep. */
function ltnLogo(youtubeChannelId) {
  const n = ltnDocs.news;
  return (n && Date.now() - ltnDocAt.news <= LTN_FEED.keepMs && n.logos.get(youtubeChannelId)) || "";
}
const ltnFeedBreaks = () => (ltnDocs.breaks && Date.now() - ltnDocAt.breaks <= LTN_FEED.breaksMaxAge ? ltnDocs.breaks : null);
/** The published config version, only while the live status is being kept up to date (null = cannot tell). */
function ltnFeedConfigVersion() {
  const d = ltnDocs.live;
  if (!d) return null;
  const current = [...d.youtube.values()].some((e) => ltnFresh(e, LTN_FEED.twMaxAge)) || [...d.twitch.values()].some((e) => ltnFresh(e, LTN_FEED.twMaxAge));
  return current ? d.configVersion : null;
}

// ---- fetching and keeping ----

function ltnUseDoc(name, text, doc, at) {
  ltnDocAt[name] = at;
  if (ltnDocText[name] === text) return;
  ltnDocText[name] = text;
  if (name === "schedule") ltnAdoptSchedule(doc); else ltnDocs[name] = doc;
}
function ltnDropDoc(name) {
  delete ltnDocText[name];
  if (name === "schedule") { if (ltnDocs.schedule) ltnAdoptSchedule(null); } else ltnDocs[name] = null;
  try { localStorage.removeItem("ltn-feed-" + name); } catch { /* storage blocked */ }
}
function ltnFeedRestore() { // the copies saved on this PC, checked again like fresh ones
  for (const name of Object.keys(ltnDocs)) {
    try {
      const saved = JSON.parse(localStorage.getItem("ltn-feed-" + name) || "null");
      if (!saved) continue;
      const doc = Date.now() - saved.at <= LTN_FEED.keepMs ? ltnParseDoc(name, saved.text) : null;
      if (doc) ltnUseDoc(name, saved.text, doc, saved.at); else localStorage.removeItem("ltn-feed-" + name);
    } catch { /* no usable copy */ }
  }
}
const ltnAsking = {}; // name -> the request on its way, so that one document is not asked for twice at once
function ltnFeedFetch(name) {
  return (ltnAsking[name] ||= ltnFeedAsk(name).finally(() => { delete ltnAsking[name]; }));
}
async function ltnFeedAsk(name) {
  if (ltnGoneAt[name] && Date.now() - ltnGoneAt[name] < LTN_FEED.goneMs) return;
  let res;
  try { res = await feed("shared", name); } catch { return; } // cannot be reached: the copy we have stays in use while it is still good
  if (res && res.gone) { ltnGoneAt[name] = Date.now(); return ltnDropDoc(name); } // the server has no feed: the saved copy goes too
  const doc = res && typeof res.body === "string" ? ltnParseDoc(name, res.body) : null;
  if (!doc) return; // not one we understand: as if it could not be reached
  delete ltnGoneAt[name];
  ltnUseDoc(name, res.body, doc, Date.now());
  try { localStorage.setItem("ltn-feed-" + name, JSON.stringify({ at: Date.now(), text: res.body })); } catch { /* storage full or blocked */ }
}
