// What the player page may ask the app to read for it. The page never passes an address: it names one of these and gives an id, the id is checked,
// and the address is built here. Adding a source = adding an entry here and its host to HOSTS (and to the privacy notice).
const http = require("./http");

const HOSTS = ["www.youtube.com", "lovethynerd.com", "decapi.me", "open.spotify.com", "ltn-tv-admin.ltn-tv-admin.workers.dev"];
const CONFIG_URL = "https://ltn-tv-admin.ltn-tv-admin.workers.dev/config.json";
const FEED_URL = "https://ltn-tv-admin.ltn-tv-admin.workers.dev/feed/v1/";
const FEED_MAX = { live: 128 * 1024, schedule: 2 * 1024 * 1024, news: 512 * 1024, breaks: 256 * 1024 }; // the four shared documents, and the most each may weigh
const EN = { "Accept-Language": "en-US" };

const need = (re, v) => { const s = String(v ?? ""); if (!re.test(s)) throw new Error("bad id"); return s; };
const listId = (v) => need(/^(PL|UU)[\w-]{10,60}$/, v); // a playlist, or a channel's uploads (UU..., UULF...)
const videoId = (v) => need(/^[\w-]{11}$/, v);
const channelId = (v) => need(/^UC[\w-]{22}$/, v);
const login = (v) => need(/^[a-z0-9_]{3,25}$/, v);
// A stream that is only scheduled (YouTube shows its waiting screen, sometimes for months) is marked "live" too.
const onAir = (page) => /"isLive":true/.test(page) && !/"isUpcoming":true/.test(page);
const titleOf = (buf) => { const t = /<title>([^<]*)<\/title>/.exec(buf); return t ? t[1].replace(/ - YouTube$/, "").replace(/&amp;/g, "&").replace(/&#39;/g, "'") : ""; };

const notConfigured = (body) => { try { return JSON.parse(body).configured === false; } catch { return false; } };

/** @param {{request: Function}} net Electron's net module */
function createFeeds(net) {
  const open = (url, opts) => http.open(net, url, { hosts: HOSTS, ...opts });
  const text = (url, opts) => http.text(net, url, { hosts: HOSTS, ...opts });
  const okText = async (url, opts) => { const r = await text(url, opts); if (r.status !== 200) throw new Error("HTTP " + r.status); return r.body; };

  // What a watch page says: live now?, picture size, title. Reads only as far as it needs to.
  async function watchInfo(vid) {
    const r = await open("https://www.youtube.com/watch?v=" + videoId(vid), { headers: EN });
    if (r.status !== 200) throw new Error("HTTP " + r.status);
    let buf = "";
    const dec = new TextDecoder();
    for await (const chunk of r.stream) {
      buf += dec.decode(chunk, { stream: true });
      const live = onAir(buf), d = /"width":(\d+),"height":(\d+),"quality"/.exec(buf);
      if ((live && d) || buf.length > 1500000) return { live, w: d ? +d[1] : 0, h: d ? +d[2] : 0, title: titleOf(buf) };
    }
    return { live: false, w: 0, h: 0, title: "" };
  }
  // A channel can stream twice at once (a vertical one for phones and a widescreen one). Look through its streams for a live widescreen video.
  async function liveWide(id, skip) {
    const html = await okText("https://www.youtube.com/channel/" + id + "/streams?hl=en&gl=US", { headers: EN });
    const all = [...new Set([...html.matchAll(/"videoId":"([\w-]{11})"/g)].map((m) => m[1]))];
    if (!all.length) throw new Error("no stream list");
    for (const v of all.filter((v) => v !== skip).slice(0, 5)) {
      const i = await watchInfo(v);
      if (i.live && i.w >= i.h) return { live: true, vid: v, title: i.title };
    }
    return { live: false, vertical: true };
  }
  // Is this YouTube channel live? Its /live page names a watch link only while a stream is on. The page is huge, so stop reading once we know.
  // A page that cannot be read is an error, not "not live": the app then keeps what it last knew.
  async function ytLive(id) {
    const r = await open("https://www.youtube.com/channel/" + channelId(id) + "/live", { headers: EN });
    if (r.status !== 200) throw new Error("HTTP " + r.status);
    let buf = "";
    const dec = new TextDecoder();
    for await (const chunk of r.stream) {
      buf += dec.decode(chunk, { stream: true });
      const m = /rel="canonical" href="([^"]*)"/.exec(buf);
      if (m) {
        const w = /watch\?v=([\w-]{11})/.exec(m[1]);
        if (!w) return { live: false }; // canonical is the channel page: nothing live
        if (onAir(buf)) {
          const d = /"width":(\d+),"height":(\d+),"quality"/.exec(buf); // the stream's own picture size, once the page has told us
          if (d && +d[2] > +d[1]) return liveWide(id, w[1]); // a vertical (phone-shaped) stream is never shown
          if (d || buf.length > 1400000) return { live: true, vid: w[1], title: titleOf(buf) };
        } else if (buf.length > m.index + 150000) return { live: false }; // a watch page that is not live: an old stream
      }
      if (buf.length > 1500000) break;
    }
    const end = /rel="canonical" href="([^"]*)"/.exec(buf);
    if (!end) throw new Error("unreadable live page");
    const w = /watch\?v=([\w-]{11})/.exec(end[1]); // the page ran out before it gave the picture size
    return w && onAir(buf) ? { live: true, vid: w[1], title: titleOf(buf) } : { live: false };
  }

  // One of the backend's shared documents. {body} is its text; {gone: true} means the server says it has no feed (503 {"configured":false}, until its
  // API keys are set). Anything else, another 503 included, is an error ("cannot be reached"): the page keeps the copy it has and asks again.
  const kept = {}; // name -> {etag, body}: an unchanged document is not sent again
  async function shared(name) {
    if (!Object.prototype.hasOwnProperty.call(FEED_MAX, name)) throw new Error("bad id");
    const had = kept[name];
    const r = await text(FEED_URL + name + ".json", { maxBytes: FEED_MAX[name], timeoutMs: 5000, headers: had ? { "If-None-Match": had.etag } : {} });
    if (r.status === 304 && had) return { body: had.body };
    if (r.status === 503 && notConfigured(r.body)) { delete kept[name]; return { gone: true }; }
    if (r.status !== 200) throw new Error("HTTP " + r.status);
    const etag = String([].concat(r.headers.etag || "")[0] || "");
    if (etag && etag.length <= 100) kept[name] = { etag, body: r.body }; else delete kept[name];
    return { body: r.body };
  }

  const table = {
    shared,
    ytFeed: (id) => okText("https://www.youtube.com/feeds/videos.xml?playlist_id=" + listId(id)),
    ytPlaylist: (id) => okText("https://www.youtube.com/playlist?list=" + listId(id), { headers: EN }),
    // a Short stays on /shorts/<id>; an ordinary video is redirected to /watch
    ytIsShort: async (id) => { const r = await text("https://www.youtube.com/shorts/" + videoId(id), { method: "HEAD" }); return /\/shorts\//.test(r.url); },
    ytLive,
    siteFeed: () => okText("https://lovethynerd.com/feed"),
    outreach: () => okText("https://lovethynerd.com/outreach/"),
    twitch: async (name, field) => (await okText("https://decapi.me/twitch/" + need(/^(uptime|title|game)$/, field) + "/" + login(name), { maxBytes: 4096 })).trim(),
    spotify: async (id) => JSON.parse(await okText("https://open.spotify.com/oembed?url=" + encodeURIComponent("https://open.spotify.com/playlist/" + need(/^[A-Za-z0-9]{22}$/, id)), { maxBytes: 65536 })),
    config: async () => JSON.parse(await okText(CONFIG_URL, { maxBytes: 512 * 1024 })),
  };
  return (name, ...args) => {
    if (!Object.prototype.hasOwnProperty.call(table, name)) return Promise.reject(new Error("unknown feed"));
    return Promise.resolve().then(() => table[name](...args));
  };
}

module.exports = { createFeeds, HOSTS, CONFIG_URL };
