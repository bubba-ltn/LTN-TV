// The browser version's platform layer: built into the web folder in place of renderer/platform.js. config.js (written by the build) comes first.
// Data comes from our own server only (the shared feed and the public config): nothing is scraped and nothing is proxied.
const PLATFORM = {
  web: true,
  autoStart: false,      // sound needs a tap
  spotify: false,        // covers would need a request per playlist to Spotify
  controls: 0, fs: 0,    // as in the app: the picture only
  // A phone or tablet: the video and the guide are on screen together all the time (web.css "pin").
  get pinned() { return typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches; },
  embedExtra: "&origin=" + encodeURIComponent(location.origin),
  reloadStuck: false,    // a browser may hold a player until it is tapped: reloading it would undo the tap
  twitchScript: false,   // no Twitch code runs in our page: its player is a plain frame
  twitchParent: location.hostname,
  twitchFits() {
    const w = document.documentElement.clientWidth, h = document.documentElement.clientHeight;
    if (!PLATFORM.pinned) return w >= 400 && h >= 360;
    return w > h ? w >= 620 && h >= 356 : w >= 400 && h >= 600; // beside or above the guide and its buttons
  },
  // Twitch's player may not be smaller than 400 x 300: on a smaller screen it is not loaded, and a link stands in its place
  twitchRoom(login) {
    if (PLATFORM.twitchFits()) return true;
    const box = document.getElementById("twp"), p = document.createElement("p"), a = document.createElement("a");
    p.textContent = "This screen is too small for the Twitch player. You can ";
    a.href = "https://www.twitch.tv/" + encodeURIComponent(login); a.target = "_blank"; a.rel = "noopener noreferrer"; a.textContent = "watch on Twitch";
    p.append(a, ".");
    box.textContent = ""; box.append(p);
    return false;
  },
};

const LTN_SITE = "https://tv.lovethynerd.com";

const webAgreed = () => { try { return JSON.parse(localStorage.getItem("ltn-agreed")).v >= LTN_WEB.terms; } catch { return false; } };
if (!webAgreed()) location.replace("./" + (location.hash || "")); // the agreement screen comes first; until then feed() below also refuses

// Withdrawn in another tab, or come back to with the Back button: stop the players, forget what this tab may have saved since, and leave.
const webStop = () => {
  if (webAgreed()) return;
  for (const f of document.querySelectorAll("iframe")) f.remove();
  for (const k of Object.keys(localStorage)) if (/^(ltn|bw)-/.test(k)) localStorage.removeItem(k);
  location.replace("./");
};
addEventListener("storage", (e) => { if (e.key === null || e.key === "ltn-agreed") webStop(); });
addEventListener("pageshow", webStop);

(() => {
  const DOCS = { live: 128 * 1024, schedule: 2 * 1024 * 1024, news: 512 * 1024, breaks: 256 * 1024 }; // the same limits as the app (feeds.js)
  // "no-cache" lets the browser revalidate with the ETag by itself; no cookies or logins are sent
  const get = (path) => fetch(LTN_WEB.api + path, { cache: "no-cache", credentials: "omit", referrerPolicy: "origin", signal: AbortSignal.timeout(8000) });
  const read = async (res, max) => { const t = await res.text(); if (t.length > max) throw new Error("response too large"); return t; };
  async function feed(name, arg) {
    if (!webAgreed()) throw new Error("not agreed");
    if (name === "config") { const r = await get("/config.json"); if (!r.ok) throw new Error("HTTP " + r.status); return JSON.parse(await read(r, 512 * 1024)); }
    if (name !== "shared" || !Object.hasOwn(DOCS, arg)) throw new Error("not on the web");
    const r = await get("/feed/v1/" + arg + ".json"), body = await read(r, DOCS[arg]);
    if (r.status === 503) { let off = false; try { off = JSON.parse(body).configured === false; } catch { /* some other 503 */ } if (off) return { gone: true }; }
    if (!r.ok) throw new Error("HTTP " + r.status);
    return { body };
  }
  window.bw = {
    feed,
    fullscreen() { // the whole screen area, so nothing ends up over a player
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen?.().catch(() => {}); // the whole page: the screens keep the player clear
    },
  };
})();
