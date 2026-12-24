// What the player page may ask the app to read for it. The page never passes an address: it names one of these and gives an id, the id is checked,
// and the address is built here. Adding a source = adding an entry here and its host to HOSTS (and to the privacy notice).
const http = require("./http");

const HOSTS = ["www.youtube.com", "lovethynerd.com", "decapi.me", "open.spotify.com", "ltn-tv-admin.ltn-tv-admin.workers.dev"];
const CONFIG_URL = "https://ltn-tv-admin.ltn-tv-admin.workers.dev/config.json";
const FEED_URL = "https://ltn-tv-admin.ltn-tv-admin.workers.dev/feed/v1/";
const FEED_MAX = { live: 128 * 1024, schedule: 2 * 1024 * 1024, news: 512 * 1024, breaks: 256 * 1024 }; // the four shared documents, and the most each may weigh

const need = (re, v) => { const s = String(v ?? ""); if (!re.test(s)) throw new Error("bad id"); return s; };
const listId = (v) => need(/^(PL|UU)[\w-]{10,60}$/, v); // a playlist, or a channel's uploads (UU..., UULF...)
const login = (v) => need(/^[a-z0-9_]{3,25}$/, v);
const notConfigured = (body) => { try { return JSON.parse(body).configured === false; } catch { return false; } };

/** @param {{request: Function}} net Electron's net module */
function createFeeds(net) {
  const text = (url, opts) => http.text(net, url, { hosts: HOSTS, ...opts });
  const okText = async (url, opts) => { const r = await text(url, opts); if (r.status !== 200) throw new Error("HTTP " + r.status); return r.body; };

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
