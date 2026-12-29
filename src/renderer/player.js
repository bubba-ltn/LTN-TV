// The core of the player: state, tuning, on-screen messages, player controls, guide, settings, dialogs and input.
// A classic script sharing one scope with feed.js, ltn.js and breaks.js (loaded before) and upnext.js, stage.js or web.js (loaded after).

const $ = (selector) => document.querySelector(selector);
const bridge = window.bw || {}; // the browser version has only feed and fullscreen: everything else is checked before use

/* ---------- state ---------- */
const channels = []; // filled and re-ordered in place by ltn.js
let tuned = 0, mode = "tv", tuneGen = 0, started = false, gCh = 0, settingsOpen = false;
const DEFAULTS = {
  volume: 0.8, muteWindow: false, startFullscreen: true, minimizeToTray: false, closeToTray: false, launchAtLogin: false,
  startChannel: 1, favorites: [], favOnly: false, comingUp: true, spotifyLinks: "", signOutOnExit: false,
  wxMode: "auto", wxZip: "", twitchTrailer: "", // unused; kept so stored files stay compatible
  captions: false,
};
let S = { ...DEFAULTS };

/* ---------- settings store ---------- */
/** Take only known keys of the right type: browser storage can be edited by anyone. */
function adoptSettings(from) {
  for (const [key, value] of Object.entries(from || {})) {
    if (!Object.hasOwn(DEFAULTS, key)) continue;
    const list = Array.isArray(DEFAULTS[key]);
    if (list ? Array.isArray(value) && value.every((x) => typeof x === "string") : typeof value === typeof DEFAULTS[key]) S[key] = value;
  }
}
async function loadSettings() {
  if (bridge.getSettings) return adoptSettings(await bridge.getSettings());
  try { adoptSettings(JSON.parse(localStorage.getItem("bw-settings") || "{}")); } catch { /* none yet, or storage blocked */ }
}
function setS(patch) {
  Object.assign(S, patch);
  if (bridge.setSettings) bridge.setSettings(patch);
  else try { localStorage.setItem("bw-settings", JSON.stringify(S)); } catch { /* storage blocked */ }
  applySettings();
}
function applySettings() {
  ytAudio();
  renderSettings();
  renderGuide();
}

/* ---------- messages and banner ---------- */
let netShown = ""; // the trouble being reported, if any
function netCheck() {
  const kind = channels[tuned]?.kind;
  let text = "";
  if (started && !away && kind && kind !== "ltn") {
    if (!navigator.onLine) text = "NO INTERNET CONNECTION";
    else if (ytStalled && $("#yt").classList.contains("on") && ytInfo.currentTime == null) text = "THIS VIDEO IS NOT LOADING. TRYING AGAIN...";
  }
  if (text) { if ($("#msg").textContent !== text) showMsg(text); }
  else if (netShown && $("#msg").textContent === netShown) showMsg("");
  netShown = text;
}
setInterval(netCheck, 2000);
addEventListener("offline", netCheck);
addEventListener("online", () => { netCheck(); if (started && channels[tuned]?.kind !== "ltn" && !ytDemand) tune(tuned, false); });
let msgTimer = null, bannerTimer = null;
function showMsg(text) {
  clearTimeout(msgTimer);
  const box = $("#msg");
  box.textContent = text;
  box.style.display = text ? "flex" : "none";
}
function flash(text) {
  showMsg(text);
  msgTimer = setTimeout(() => showMsg(""), 1400);
}
function loadingOn(on) { $("#bars").style.display = on ? "flex" : "none"; }
function clock(ms) {
  const d = new Date(ms), h = d.getHours();
  return (h % 12 || 12) + ":" + String(d.getMinutes()).padStart(2, "0") + (h < 12 ? "A" : "P");
}
function nowLine(channel) {
  if (ytDemand && channel === channels[tuned]) return { t: ytDemand.title, n: "", demand: true };
  return ltnIsOwn(channel) ? ltnNow(channel) : { t: channel.name, n: "" };
}
function hideBanner() {
  clearTimeout(bannerTimer);
  $("#banner").classList.remove("on");
}
function banner() {
  const channel = channels[tuned];
  if (!channel || inPlayerControls()) return;
  const line = nowLine(channel);
  $("#bnum").textContent = channel.num;
  $("#bname").textContent = channel.name;
  $("#btitle").textContent = line.t || "";
  $("#bnext").textContent = line.demand ? "FROM THE START  \u2022  L = BACK TO LIVE" : line.n ? (/^next /i.test(line.n) ? line.n : "NEXT: " + line.n.replace(/^Up next: /, "")) : ""; // the line may already say what it is
  $("#bclock").textContent = clock(Date.now());
  $("#upnext").classList.remove("on");
  $("#banner").classList.add("on");
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(hideBanner, 8000);
}

/* ---------- favorites, volume ---------- */
function isFav(id) { return S.favorites.includes(id); }
function toggleFav(id) {
  if (!id) return;
  const had = isFav(id);
  setS({ favorites: had ? S.favorites.filter((x) => x !== id) : [...S.favorites, id] });
  flash(had ? "REMOVED FROM FAVORITES" : "★ ADDED TO FAVORITES");
}
const hasFavorite = () => channels.some((c) => isFav(c.id));
function chList() {
  const all = channels.map((c, i) => i);
  return S.favOnly && hasFavorite() ? all.filter((i) => isFav(channels[i].id)) : all;
}
function toggleFavOnly() {
  setS({ favOnly: !S.favOnly });
  announce(!S.favOnly ? "ALL CHANNELS" : hasFavorite() ? "FAVORITES ONLY" : "NO FAVORITES YET: ALL CHANNELS");
}
const volumeText = () => "VOLUME " + Math.round(S.volume * 100);
/** The settings menu shows the value itself, so changes made there are not announced. */
const announce = (text) => { if (!settingsOpen) flash(text); };
function nudgeVolume(delta) {
  setS({ volume: Math.round(Math.min(1, Math.max(0, S.volume + delta)) * 100) / 100 });
  announce(volumeText());
}
function toggleMute() {
  setS({ muteWindow: !S.muteWindow });
  flash(S.muteWindow ? "MUTE" : volumeText());
}
function toggleCaptions() {
  setS({ captions: !S.captions });
  if (S.captions) ytCmd("loadModule", ["captions"]); else ytNoCaptions();
  flash(S.captions ? "CAPTIONS ON" : "CAPTIONS OFF");
}
function fullscreen() {
  if (bridge.fullscreen) return bridge.fullscreen();
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen?.();
}
/** Run something that needs the app; the browser version says so instead. */
function appOnly(name, run) {
  if (bridge[name]) return run();
  flash("NOT AVAILABLE");
}

/* ---------- tuning ---------- */
/** The next index in `list` from `from` in direction `dir`, wrapping; `from` need not be listed. */
function neighbour(list, from, dir) {
  const at = list.indexOf(from);
  if (at >= 0) return list[(at + dir + list.length) % list.length];
  if (dir > 0) return list.find((i) => i > from) ?? list[0];
  return list.findLast((i) => i < from) ?? list[list.length - 1];
}
function tune(index, showBanner = true) {
  const count = channels.length;
  if (!count) return;
  tuned = ((index % count) + count) % count;
  if (away) return; // out of sight: it is tuned when the window comes back
  const gen = ++tuneGen, channel = channels[tuned];
  try { localStorage.setItem("bw-last", channel.id); } catch { /* storage blocked */ }
  setPlayerControls(false, false);
  clearPreview();
  $("#upnext").classList.remove("on");
  ltnStop();
  hideTip();
  showMsg("");
  const play = { ltn: playLtn, yt: playYt, twitch: playTwitch }[channel.kind];
  if (play) play(channel, gen);
  if (showBanner) banner();
  defaultControls();
  renderGuide();
  requestPreview();
}
let away = false; // minimized or in the tray
let awayDemand = null; // the on demand programme to go back to
function setAway(next) {
  if (next === away) return;
  away = next;
  if (!started) return;
  if (!away) {
    const back = awayDemand;
    awayDemand = null;
    tune(tuned, false);
    if (back && back.channel === tuned) ltnPlayDemand(back, back.at);
    return;
  }
  awayDemand = ytDemand && { ...ytDemand, channel: tuned };
  closeEpisodes();
  ++tuneGen; // whatever was on its way is dropped
  setPlayerControls(false, false);
  ltnStop();
  showMsg("");
}
/** Is the tuned channel still on screen or on its way? (A Twitch player that never loaded is not: choosing it again tries again.) */
function onAir() {
  const on = (id) => $("#" + id).classList.contains("on");
  if (on("tw") && !$("#twp").firstChild) return false;
  return ["ltn", "yt", "tw", "brk"].some(on) || $("#bars").style.display === "flex";
}
/** The viewer chose a channel. The one already running is just shown, never loaded again (tune() is what loads). */
function select(index) {
  if (index !== tuned || !onAir()) return tune(index);
  setPlayerControls(false);
  banner();
  defaultControls();
  renderGuide();
}
function surf(dir) {
  if (channels.length) select(neighbour(chList(), tuned, dir));
}

/* ---------- number entry ---------- */
let typed = "", typedTimer = null;
function typeDigit(digit) {
  typed = typed.length >= 3 ? digit : typed + digit;
  const box = $("#digits");
  box.textContent = typed;
  box.style.display = "block";
  const longer = channels.some((c) => String(c.num).length > typed.length && String(c.num).startsWith(typed));
  clearTimeout(typedTimer);
  typedTimer = setTimeout(() => {
    const found = channels.findIndex((c) => c.num === Number(typed));
    typed = "";
    box.style.display = "none";
    if (found < 0) return;
    closeGuide(found !== tuned);
    select(found);
  }, !longer ? 300 : typed.length === 1 ? 1800 : 700);
}

/* ---------- player controls: the only way the video itself can be touched ---------- */
function inPlayerControls() { return document.body.classList.contains("pc"); }
/** Is there a player on screen? The browser version may show a notice where Twitch's frame would be. */
function playerUp() {
  if ($("#yt").classList.contains("on") && $("#ytf")) return true;
  return $("#tw").classList.contains("on") && (!PLATFORM.web || !!$("#twp iframe"));
}
function setPlayerControls(on, resume = true) {
  if (on === inPlayerControls()) return;
  if (on) {
    if (!playerUp()) return flash("NO VIDEO ON THIS CHANNEL");
    closeGuide();
    hideBanner();
    $("#upnext").classList.remove("on");
  }
  document.body.classList.toggle("pc", on);
  $("#pchint").classList.toggle("on", on);
  if (!on) {
    const focused = document.activeElement;
    if (focused && focused.tagName === "IFRAME") { focused.blur(); window.focus(); }
    if (resume) {
      ytCmd("playVideo");
      try { twPlayer?.play(); } catch { /* not ready */ }
    }
  }
  document.dispatchEvent(new Event("playercontrols"));
}
function togglePlayerControls() { setPlayerControls(!inPlayerControls()); }
/** The Daily Audio Bible, and only it, starts with player controls on. */
function defaultControls() {
  if ((mode === "tv" || PLATFORM.pinned) && !settingsOpen && !epsOpen && !inPlayerControls() && channels[tuned]?.id === "ltn-bible" && playerUp()) setPlayerControls(true);
}

/* ---------- guide ---------- */
const HALF_HOUR = 1800;
let SPAN = 7200; // one hour on a narrow screen (a phone, in the browser version)
let gTime = 0, gEdge = 0, gTop = 0; // selected moment, left edge of the grid (both in seconds), first row drawn
const nowSeconds = () => Date.now() / 1000;
function halfHourBefore(seconds) {
  const d = new Date(seconds * 1000);
  d.setMinutes(d.getMinutes() < 30 ? 0 : 30, 0, 0);
  return d.getTime() / 1000;
}
function timeLabel(seconds) { // always 12-hour, whatever the system's locale says
  const d = new Date(seconds * 1000), h = d.getHours();
  return (h % 12 || 12) + ":" + String(d.getMinutes()).padStart(2, "0") + (h < 12 ? " AM" : " PM");
}
function lengthText(seconds) {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  if (minutes < 60) return minutes + " min";
  return Math.floor(minutes / 60) + " hr" + (minutes % 60 ? " " + (minutes % 60) + " min" : "");
}
function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
/** For lists that are rebuilt from scratch: each box starts from the look it had, so selecting and deselecting still ease (index.html). */
function redraw(parent, nodes) {
  const boxes = () => [...parent.querySelectorAll("[data-key]")];
  const before = new Map(boxes().map((n) => { const s = getComputedStyle(n); return [n.dataset.key, [s.backgroundColor, s.color, s.boxShadow]]; }));
  parent.replaceChildren(...nodes);
  const held = boxes().filter((n) => before.has(n.dataset.key));
  for (const n of held) [n.style.backgroundColor, n.style.color, n.style.boxShadow] = before.get(n.dataset.key);
  void parent.offsetWidth; // the old look is now the starting point
  for (const n of held) n.style.backgroundColor = n.style.color = n.style.boxShadow = "";
}
function programmeAt(channel, moment) {
  const from = moment >= gEdge && moment < gEdge + SPAN ? gEdge : halfHourBefore(moment);
  const list = ltnPrograms(channel, from, from + SPAN);
  return list.find((p) => p.s <= moment && moment < p.e) || list[0];
}

function openGuide() {
  if (!channels.length) return;
  hideTip();
  setPlayerControls(false);
  hideBanner();
  endGuideFade();
  mode = "guide";
  gCh = tuned;
  gTime = nowSeconds();
  gEdge = halfHourBefore(gTime);
  gTop = 0;
  document.body.classList.add("gmode");
  $("#guide").classList.add("on");
  window.stageLayout?.(); // the player docks before the rows are measured
  clearPreview();
  renderGuide();
  requestPreview();
}
function closeGuide(changing = false) { // changing: another channel follows, so its player fades in too
  if (mode !== "guide" || PLATFORM.pinned) return; // on a phone the guide never closes
  mode = "tv";
  const fade = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (fade) {
    document.body.classList.toggle("fresh", changing || !playerUp());
    document.body.classList.add("guideout");
    $("#guide").classList.add("out");
    guideFade = setTimeout(endGuideFade, 500);
  }
  document.body.classList.remove("gmode");
  $("#guide").classList.remove("on");
  clearPreview();
  if (!changing) defaultControls();
}
let guideFade = null;
function endGuideFade() {
  clearTimeout(guideFade);
  document.body.classList.remove("guideout", "fresh");
  $("#guide").classList.remove("out");
}
function watch(index) {
  closeGuide(index !== tuned);
  if (PLATFORM.pinned) { gCh = index; gTime = nowSeconds(); } // the guide stays up: its highlight goes with the choice
  select(index);
}

/* the channel cell's right side: its YouTube logo, or LTN's icon for LTN's own channels, or else its name */
const deadLogos = new Set(); // pictures that failed once are not asked for again
function guideLogo(channel) {
  const slot = make("span", "glogo");
  const name = () => make("span", "gname", channel.name);
  const picture = (src) => {
    const img = make("img");
    img.alt = channel.name;
    img.referrerPolicy = "no-referrer";
    img.src = src;
    return img;
  };
  const mark = channel.kind === "ltn" ? "news.svg" : { "ltn-bible": "bible.svg", "ltn-longplay": "longplay.svg" }[channel.id];
  if (mark) {
    slot.classList.add("own"); // LTN's own have their own marks; the name is on the button and the picture
    slot.append(picture(mark));
    return slot;
  }
  const ytid = channel.ytid || (channel.kind === "twitch" ? LTN.playsId : "");
  const url = ytid && typeof ltnLogo === "function" ? ltnLogo(ytid) : "";
  if (!/^https:\/\//.test(url) || deadLogos.has(url)) {
    slot.append(name());
    return slot;
  }
  const img = picture(url);
  img.onerror = () => { deadLogos.add(url); slot.replaceChildren(name()); };
  slot.append(img);
  return slot;
}
function guideCell(channel) {
  const box = make("button", "gch"), id = make("span", "gid");
  const fav = isFav(channel.id), live = isLive(channel);
  box.type = "button";
  box.tabIndex = -1; // the arrow keys move in the guide
  box.title = channel.name;
  box.setAttribute("aria-label", "Channel " + channel.num + ", " + channel.name + (fav ? ", favorite" : "") + (live ? ", live" : ""));
  id.append(make("b", "", channel.num));
  if (fav) id.append(make("i", "gstar", "\u2605"));
  if (live) id.append(make("i", "glive", "LIVE"));
  box.append(id, guideLogo(channel));
  return box;
}

function guideRow(index, now) {
  const channel = channels[index], end = gEdge + SPAN;
  const row = make("div", index === tuned ? "grow cur" : "grow");
  const box = guideCell(channel);
  box.onclick = () => watch(index);
  const track = make("div", "gtrack");
  for (const p of ltnPrograms(channel, gEdge, end)) {
    const left = Math.max(p.s, gEdge), width = Math.min(p.e, end) - left;
    if (width <= 0) continue;
    const selected = index === gCh && p.s <= gTime && gTime < p.e, before = p.s < gEdge;
    const block = make("button", "blk");
    block.type = "button";
    block.tabIndex = -1;
    block.dataset.key = channel.id + "@" + p.s;
    block.classList.toggle("sel", selected);
    block.classList.toggle("sliver", width < SPAN / 40);
    block.classList.toggle("live", p.s <= now && now < p.e);
    block.classList.toggle("cont", before);
    block.classList.toggle("onair", !!p.live);
    block.style.left = ((left - gEdge) / SPAN) * 100 + "%";
    block.style.width = "calc(" + (width / SPAN) * 100 + "% - .5vw)";
    block.append(make("span", "bt", (before ? "◂ " : "") + p.t));
    if (p.sub) block.append(make("span", "bs", p.sub));
    block.onclick = () => {
      if (selected || PLATFORM.pinned) return watch(index);
      gCh = index;
      gTime = Math.max(p.s, nowSeconds());
      renderGuide();
      requestPreview();
    };
    track.append(block);
  }
  row.append(box, track);
  return row;
}

function guideInfo(now) {
  const channel = channels[gCh], p = programmeAt(channel, gTime);
  if (!p) return;
  const name = channel.num + "  " + channel.name, airing = p.s <= now && now < p.e;
  let beside, meta, description;
  if (p.sched) {
    beside = airing ? lengthText(p.e - now) + " left" : "Starts in " + lengthText(p.s - now);
    meta = [name, timeLabel(p.s) + " - " + timeLabel(p.e), lengthText(p.e - p.s)];
    description = p.next ? "UP NEXT: " + p.next.t + "  •  " + timeLabel(p.next.s) + " - " + timeLabel(p.next.e) : p.filler ? "" : channel.blurb;
  } else {
    beside = p.live ? "● LIVE NOW" : "ALWAYS ON";
    meta = [name, p.sub];
    description = channel.blurb;
  }
  $("#gtitle").textContent = p.t;
  $("#gbar").hidden = !(p.sched && airing);
  $("#gbar i").style.width = airing ? ((now - p.s) / (p.e - p.s)) * 100 + "%" : "0";
  $("#gleft").textContent = beside;
  $("#gmeta").textContent = meta.filter(Boolean).join("  •  ");
  $("#gdesc").textContent = description || "";
  $("#gdesc").classList.toggle("next", !!(p.sched && p.next)); // phones show this line only when it says what is up next
  $("#geps").hidden = !ltnSource(channel);
  $("#glive").hidden = !ltnOffLive();
  $("#gtags").textContent = [isFav(channel.id) ? "★ FAVORITE" : "", channel.cat].filter(Boolean).join("  •  ");
}

function renderGuide() {
  if (mode !== "guide" || !channels.length) return;
  const phone = PLATFORM.web && matchMedia("(max-width: 700px) and (orientation: portrait)").matches; // web.css
  SPAN = phone || PLATFORM.pinned ? 3600 : 7200;
  const now = nowSeconds();
  gTime = Math.max(gTime, now);
  gEdge = Math.max(gEdge, halfHourBefore(now));
  const list = chList();
  if (!list.includes(gCh)) gCh = list.find((i) => i > gCh) ?? list[0];

  $("#gclock").textContent = new Date(now * 1000).toLocaleDateString([], { weekday: "short", month: "numeric", day: "numeric" }).toUpperCase();
  $("#gticks").replaceChildren(...Array.from({ length: SPAN / HALF_HOUR }, (_, n) => {
    const tick = make("span", "", timeLabel(gEdge + n * HALF_HOUR));
    tick.style.left = ((n * HALF_HOUR) / SPAN) * 100 + "%";
    return tick;
  }));

  $("#gprev").hidden = PLATFORM.pinned || (gCh === tuned && playerUp()); // the real player is docked there instead
  guideInfo(now); // written first: the rows are counted in the room it leaves
  const rows = $("#grows"), gap = 0; // rows touch: each section is one surface
  const fit = Math.max(PLATFORM.web ? 1 : 3, Math.floor((rows.clientHeight + gap) / ((PLATFORM.pinned ? (innerHeight <= 500 ? 48 : 56) : phone ? 56 : PLATFORM.web && innerHeight <= 500 ? 48 : innerHeight * 0.084) + gap)));
  const highlight = list.indexOf(gCh), group = list.findIndex((i) => channels[i].grp === "NCMC");
  const firstRow = (count) => Math.max(0, Math.min(Math.max(Math.min(gTop, highlight), highlight - count + 1), list.length - count));
  let count = fit;
  gTop = firstRow(count);
  if (fit > 1 && group >= gTop && group < gTop + count) { // the group heading takes a row's room
    count = fit - 1;
    gTop = firstRow(count);
  }
  const drawn = [];
  for (let at = gTop; at < Math.min(gTop + count, list.length); at++) {
    if (at === group && fit > 1) drawn.push(make("div", "ghead", "NERD CULTURE MINISTRY COLLECTIVE"));
    const row = guideRow(list[at], now);
    if (at === list.length - 1 || at + 1 === group) row.classList.add("last"); // last of its section
    drawn.push(row);
  }
  const nowAt = ((now - gEdge) / SPAN) * 100; // the play head: one piece in the time row, one down each lane
  if (nowAt >= 0 && nowAt <= 100) {
    for (const lane of [$("#gticks"), ...drawn.map((n) => n.querySelector(".gtrack")).filter(Boolean)]) {
      const head = make("i", "gnow");
      head.style.left = nowAt + "%";
      lane.append(head);
    }
  }
  redraw(rows, drawn);
}

/* moving the highlight */
function guideRows(by, wrap) {
  const list = chList(), at = Math.max(0, list.indexOf(gCh));
  const to = wrap ? (at + by + list.length) % list.length : Math.min(list.length - 1, Math.max(0, at + by));
  gCh = list[to];
  renderGuide();
  requestPreview();
}
function showMoment() {
  const half = halfHourBefore(gTime);
  if (gTime < gEdge) gEdge = half;
  else if (gTime >= gEdge + SPAN) gEdge = half - SPAN + HALF_HOUR;
  renderGuide();
  requestPreview();
}
function guideTime(dir) {
  const now = nowSeconds(), channel = channels[gCh], current = programmeAt(channel, gTime);
  if (!current) return;
  if (dir > 0) {
    if (current.e - now >= 86400) return;
    gTime = current.e;
  } else {
    if (current.s <= now) return;
    gTime = Math.max(programmeAt(channel, current.s - 1).s, now);
  }
  showMoment();
}
function guideNow() {
  gTime = nowSeconds();
  gEdge = halfHourBefore(gTime);
  showMoment();
}

/* preview box */
let previewFor = null, previewTimer = null;
function clearPreview() {
  clearTimeout(previewTimer);
  previewFor = null;
  ltnPreviewClear();
  $("#gprevmsg").textContent = "";
}
function requestPreview() {
  if (mode !== "guide" || $("#gprev").hidden) return;
  const channel = channels[gCh];
  if (previewFor === channel.id) return;
  clearPreview();
  previewFor = channel.id;
  const note = $("#gprevmsg");
  note.textContent = "TUNING...";
  note.style.alignItems = "center";
  previewTimer = setTimeout(() => ltnPreview(channel), 450);
}

/* ---------- settings menu ---------- */
let sSel = 0, sEdit = null; // highlighted row, and the text being edited
const onOff = (value) => (value ? "ON" : "OFF");
// flip: an on/off switch, which Left and Right may also change. Rows without it do something (sign in or out, open, close), so only Enter runs them.
const toggleRow = (label, key) => ({ l: label, v: onOff(S[key]), flip: true, tog: () => setS({ [key]: !S[key] }) });

function accountRow(label, service) {
  const name = service.toUpperCase();
  const tog = () => appOnly("accountSignIn", async () => {
    if (!acct[service]) return bridge.accountSignIn(service);
    await bridge.accountSignOut(service);
    flash(name + " SIGNED OUT");
  });
  return { l: label, v: acct[service] ? "SIGNED IN" : "SIGNED OUT", account: true, tog };
}
function startChannelRow() {
  const chosen = channels.find((c) => c.num === S.startChannel);
  return {
    l: "START CHANNEL",
    v: chosen ? chosen.num + " " + chosen.name : "LAST WATCHED",
    step: (dir) => {
      const choices = [0, ...channels.map((c) => c.num)];
      setS({ startChannel: choices[(Math.max(0, choices.indexOf(S.startChannel)) + dir + choices.length) % choices.length] });
    },
    edit: {
      text: S.startChannel ? String(S.startChannel) : "", max: 3, digits: true,
      save: (text) => {
        const num = Number(text);
        if (num && !channels.some((c) => c.num === num)) return flash("NO SUCH CHANNEL");
        setS({ startChannel: num });
      },
    },
  };
}
function spotifyRow() {
  const n = ltnSpotifyIds().length;
  return {
    l: "SPOTIFY PLAYLISTS",
    v: n + (n === 1 ? " PLAYLIST" : " PLAYLISTS") + (S.spotifyLinks.trim() ? " (YOURS)" : ""),
    edit: {
      text: S.spotifyLinks, max: 4000,
      save: (text) => {
        setS({ spotifyLinks: text.trim() });
        ltnLoad(true).then(() => { if (channels[tuned]?.kind === "ltn") ltnDraw(); }).catch(() => {});
      },
    },
  };
}
/** Every row of the Settings screen, in the order shown; `group` is the heading it stands under. */
function settingRows() {
  const channel = channels[tuned], saved = channels.filter((c) => isFav(c.id)).length;
  const groups = {
    "WATCHING": [
      { l: "VOLUME", v: Math.round(S.volume * 100) + "%", step: (dir) => nudgeVolume(dir * 0.05) },
      toggleRow("MUTE", "muteWindow"),
      { l: "CAPTIONS (C)", v: onOff(S.captions), flip: true, tog: () => toggleCaptions() },
      { l: "PLAYER CONTROLS (P)", v: "SKIP ADS, USE LINKS", tog: () => { closeSettings(); setPlayerControls(true); } },
      toggleRow("COMING UP NOTICE", "comingUp"),
      startChannelRow(),
      { l: "FAVORITE THIS CHANNEL", v: channel && isFav(channel.id) ? "\u2605 YES" : "NO", flip: true, tog: () => toggleFav(channel?.id) },
      { l: "SHOW FAVORITES ONLY", v: onOff(S.favOnly) + "  " + (saved ? "(" + saved + " SAVED)" : "(NONE SAVED: ALL SHOWN)"), flip: true, tog: () => toggleFavOnly() },
    ],
    "APP AND WINDOW": [
      toggleRow("START IN FULL SCREEN", "startFullscreen"),
      toggleRow("MINIMIZE TO TRAY", "minimizeToTray"),
      toggleRow("CLOSE BUTTON GOES TO TRAY", "closeToTray"),
      toggleRow("OPEN WHEN WINDOWS STARTS", "launchAtLogin"),
      { l: "CHECK FOR UPDATES (U)", v: bridge.version ? "YOU HAVE " + bridge.version : "", tog: () => appOnly("updateCheck", () => bridge.updateCheck()) },
    ],
    "ACCOUNTS": [
      accountRow("TWITCH", "twitch"),
      accountRow("YOUTUBE", "youtube"),
      { ...toggleRow("SIGN OUT WHEN CLOSING", "signOutOnExit"), account: true },
    ],
    "LTN NEWS": [spotifyRow()],
    "LOVE THY NERD": [
      { l: "ADVERTISE WITH US", v: "OPENS BROWSER", link: true, tog: () => appOnly("openPage", () => bridge.openPage("advertise")) },
      { l: "JOIN LTN TV", v: "OPENS BROWSER", link: true, tog: () => appOnly("openPage", () => bridge.openPage("join")) },
    ],
    "ABOUT AND LEGAL": [
      { l: "PRIVACY NOTICE", v: "OPENS BROWSER", link: true, tog: () => appOnly("openPrivacy", () => bridge.openPrivacy()) },
      { l: "LTN TV TERMS OF SERVICE", v: "OPENS BROWSER", link: true, tog: () => appOnly("openLegal", () => bridge.openLegal("terms")) },
      { l: "YOUTUBE TERMS OF SERVICE", v: "OPENS BROWSER", link: true, tog: () => appOnly("openLegal", () => bridge.openLegal("youtube")) },
    ],
  };
  if (PLATFORM.web) webSettings(groups);
  return Object.entries(groups).flatMap(([group, rows]) => rows.map((row) => ({ ...row, group })));
}

/** A browser tab has no tray, updates, accounts or Spotify; it has its own links, and the agreement can be withdrawn. */
function webSettings(groups) {
  const open = (l, url) => ({ l, v: "OPENS NEW TAB", link: true, tog: () => window.open(url, "_blank", "noopener,noreferrer") });
  groups.WATCHING[0].tog = () => nudgeVolume(S.volume >= 1 ? -1 : 0.1); // a tap: louder, then round to silent
  delete groups.ACCOUNTS;
  delete groups["LTN NEWS"];
  if (document.fullscreenEnabled && !PLATFORM.pinned) groups["APP AND WINDOW"] = [{ l: "FULL SCREEN (F)", v: onOff(!!document.fullscreenElement), tog: () => fullscreen() }];
  else delete groups["APP AND WINDOW"]; // a phone or tablet, or a browser without it
  groups["LOVE THY NERD"] = [open("ADVERTISE WITH US", LTN_SITE + "/advertise/"), open("JOIN LTN TV", LTN_SITE + "/join/")];
  groups["ABOUT AND LEGAL"] = [
    open("PRIVACY NOTICE", LTN_WEB.api + "/privacy"),
    open("LTN TV TERMS OF SERVICE", LTN_SITE + "/terms/"),
    open("YOUTUBE TERMS OF SERVICE", "https://www.youtube.com/t/terms"),
    open("GOOGLE PRIVACY POLICY", "https://policies.google.com/privacy"),
    { l: "WITHDRAW MY AGREEMENT", v: "STOPS PLAYING", tog: () => webWithdraw() },
  ];
}
/** dir 0 is Enter or a click; -1 and 1 are Left and Right, which only change a value. */
function settingAct(dir) {
  const row = settingRows()[sSel];
  if (!row) return;
  if (dir === 0) {
    if (row.edit) sEdit = { ...row.edit, box: null };
    else if (row.tog) row.tog();
  } else if (row.step) row.step(dir);
  else if (row.flip) row.tog();
  renderSettings();
}

function editBox() {
  if (!sEdit.box) {
    const box = make("input");
    Object.assign(box, { type: "text", spellcheck: false, maxLength: sEdit.max, value: sEdit.text });
    box.setAttribute("aria-label", settingRows()[sSel].l);
    if (sEdit.digits) {
      box.inputMode = "numeric";
      box.oninput = () => { box.value = box.value.replace(/\D/g, ""); };
    }
    box.onclick = (e) => e.stopPropagation();
    if (PLATFORM.web) box.onchange = () => { if (sEdit?.box === box) endEdit(true); }; // a phone's number pad has no Enter
    sEdit.box = box;
    queueMicrotask(() => { box.focus(); box.select(); });
  }
  return sEdit.box;
}
function endEdit(save) {
  const edit = sEdit;
  sEdit = null;
  if (save && edit.box) edit.save(edit.box.value);
  renderSettings();
}
const HELP = {
  keys: "UP/DOWN SELECT   LEFT/RIGHT CHANGE   ENTER TOGGLE OR EDIT   F FULLSCREEN   S/ESC CLOSE",
  editing: "TYPE THEN ENTER TO SAVE   ESC CANCEL",
  account: "YOU SIGN IN ON TWITCH'S OR GOOGLE'S OWN PAGE. LTN TV NEVER SEES OR KEEPS YOUR PASSWORD, AND SENDS NOTHING ANYWHERE. SIGNING OUT DELETES THE LOGIN FROM THIS PC.",
};
function renderSettings() {
  if (!settingsOpen) return;
  const rows = settingRows(), list = $("#srows");
  const typing = sEdit?.box === document.activeElement;
  let group = "";
  redraw(list, rows.flatMap((row, index) => {
    const editing = sEdit && index === sSel;
    const line = make(editing ? "div" : "button", index === sSel ? "srow sel" : "srow");
    if (!editing) line.type = "button";
    line.dataset.key = row.l;
    const value = make("span", "sv", editing ? undefined : row.v);
    if (editing) value.append(editBox());
    line.append(make("span", "sl", row.l), value);
    line.onclick = () => {
      sSel = index;
      sEdit = null;
      settingAct(0);
    };
    if (row.group === group) return [line];
    group = row.group;
    return [make("h3", "shdr", group), line];
  }));
  $("#shelp").textContent = sEdit ? HELP.editing : rows[sSel].account ? HELP.account : HELP.keys;
  const chosen = list.querySelector(".srow.sel");
  if (chosen?.previousElementSibling?.classList.contains("shdr")) chosen.previousElementSibling.scrollIntoView({ block: "nearest" });
  chosen?.scrollIntoView({ block: "nearest" });
  if (typing) sEdit.box.focus(); // moving the box to its new row drops focus
}
function moveSetting(by, wrap) {
  const count = settingRows().length;
  sSel = wrap ? (sSel + by + count) % count : Math.min(count - 1, Math.max(0, sSel + by));
  renderSettings();
}
function openSettings() {
  hideTip();
  setPlayerControls(false);
  hideBanner();
  settingsOpen = true;
  sEdit = null;
  $("#sver").textContent = bridge.version ? "v" + bridge.version : "";
  $("#settings").classList.add("on");
  window.stageLayout?.();
  renderSettings();
}
function closeSettings() {
  settingsOpen = false;
  sEdit = null;
  $("#settings").classList.remove("on");
  defaultControls();
}

/* ---------- episodes: start the programme over, or choose a recent one ---------- */
let epsOpen = false, eSel = 0, eRows = []; // eRows: what is on screen, so Enter runs the row that is highlighted
function startOver() {
  const current = ltnEpisodes(channels[tuned])?.current;
  if (!current) return flash("NOTHING TO START OVER HERE");
  ltnPlayDemand(current);
  banner();
}
/** Reload the players, staying on the programme being watched on demand. */
function retune() {
  const back = ytDemand && { ...ytDemand };
  tune(tuned, false);
  if (back) ltnPlayDemand(back, back.at);
}
function backToLive() {
  if (!ltnOffLive()) return;
  closeGuide();
  tune(tuned);
}
/** The menu's rows, in order: {l, v, run}. */
function episodeRows() {
  const found = ltnEpisodes(channels[tuned]);
  if (!found) return [];
  const play = (video) => () => { closeEpisodes(); ltnPlayDemand(video); banner(); };
  const day = (ms) => (ms ? new Date(ms).toLocaleDateString([], { month: "short", day: "numeric" }).toUpperCase() : "");
  const rows = [];
  if (ltnOffLive()) rows.push({ l: "BACK TO LIVE (L)", v: "", run: () => { closeEpisodes(); backToLive(); } });
  if (found.current) rows.push({ l: "START OVER (R): " + found.current.title, v: "ON NOW", run: play(found.current) });
  for (const video of found.list) rows.push({ l: video.title, v: day(video.when), run: play(video), group: found.heading });
  return rows;
}
function renderEpisodes() {
  if (!epsOpen) return;
  const rows = (eRows = episodeRows()), list = $("#erows");
  eSel = Math.max(0, Math.min(eSel, rows.length - 1));
  let group;
  list.replaceChildren(...rows.flatMap((row, index) => {
    const line = make("button", index === eSel ? "srow sel" : "srow");
    line.type = "button";
    line.append(make("span", "sl", row.l), make("span", "sv", row.v));
    line.onclick = () => row.run();
    if (row.group === group) return [line];
    group = row.group;
    return [make("h3", "shdr", group), line];
  }));
  if (!rows.length) list.append(make("p", "enone", "No episodes to show just now."));
  const chosen = list.querySelector(".srow.sel");
  if (chosen?.previousElementSibling?.classList.contains("shdr")) chosen.previousElementSibling.scrollIntoView({ block: "nearest" });
  chosen?.scrollIntoView({ block: "nearest" });
}
function openEpisodes() {
  const channel = channels[tuned];
  if (!ltnSource(channel)) return flash("NO EPISODES ON THIS CHANNEL");
  setPlayerControls(false);
  hideBanner();
  hideTip();
  epsOpen = true;
  eSel = 0;
  $("#etitle").textContent = channel.name;
  $("#eps").classList.add("on");
  window.stageLayout?.();
  renderEpisodes();
  if (!ltnFeedNews()) ltnFeedFetch("news").then(renderEpisodes).catch(() => {});
}
function closeEpisodes() {
  if (!epsOpen) return;
  epsOpen = false;
  $("#eps").classList.remove("on");
  defaultControls();
}
function moveEpisode(by, wrap) {
  const count = eRows.length;
  if (!count) return;
  eSel = wrap ? (eSel + by + count) % count : Math.min(count - 1, Math.max(0, eSel + by));
  renderEpisodes();
}
function episodesKey(key) {
  if (key === "Tab") return true;
  if (key === "ArrowUp" || key === "ArrowDown") moveEpisode(key === "ArrowUp" ? -1 : 1, true);
  else if ((key === "Enter" || key === " ") && document.activeElement?.id !== "eclose") eRows[eSel]?.run();
  else if (key === "Escape" || key === "Backspace" || key === "e" || key === "Enter" || key === " ") closeEpisodes();
  else if (key === "f" || key === "F11") fullscreen();
  else return false;
  return true;
}
/** From the guide: watch the highlighted channel, then do `what` there. */
function fromGuide(what) {
  if (mode === "guide") watch(gCh);
  what();
}

/* ---------- close question ---------- */
let quitAsked = false;
function askQuit() {
  if (PLATFORM.web) return;
  setPlayerControls(false);
  hideBanner();
  quitAsked = true;
  $("#quit").classList.add("on");
  bridge.quitPromptShown?.(); // otherwise Windows asks by itself
}
function dismissQuit() {
  quitAsked = false;
  $("#quit").classList.remove("on");
  defaultControls();
}
function quitNow() {
  if (PLATFORM.web) return;
  if (bridge.quit) bridge.quit();
  else window.close();
}

/* ---------- update dialog ---------- */
let update = null; // {accept: function or null, locked: boolean} while the dialog is up
function showUpdate({ title, body, yes = "", no = "", help = "", accept = null, locked = false, bar = false }) {
  setPlayerControls(false);
  update = { accept, locked };
  $("#utitle").textContent = title;
  $("#usub").textContent = body;
  for (const [selector, label] of [["#uyes", yes], ["#uno", no]]) {
    $(selector).textContent = label;
    $(selector).hidden = !label;
  }
  $("#uhelp").textContent = help;
  $("#ubar").hidden = !bar;
  $("#upd").classList.add("on");
}
function closeUpdate() {
  update = null;
  $("#upd").classList.remove("on");
}
function downloadUpdate() {
  $("#ubar i").style.width = "0";
  showUpdate({ title: "DOWNLOADING UPDATE", body: "LTN TV restarts by itself once the new version is installed.", locked: true, bar: true });
  bridge.updateGo();
}
function offerUpdate({ version, notes, portable }) {
  if (update?.locked) return;
  const lines = String(notes || "").split("\n").slice(0, 6).join("\n");
  showUpdate({
    title: "UPDATE AVAILABLE",
    body: "LTN TV " + version + " is ready (you have " + bridge.version + ").\n\n" + lines,
    yes: portable ? "OPEN DOWNLOAD PAGE" : "DOWNLOAD & UPDATE",
    no: "LATER",
    help: "ENTER / Y = UPDATE   ESC / N = LATER",
    accept: portable ? () => { bridge.updateGo(); closeUpdate(); } : downloadUpdate,
  });
}
const notice = (title, body) => showUpdate({ title, body, no: "OK" });
const updateFailed = (message) => notice("UPDATE FAILED", String(message || "") + "\nTry again later, or download it from the releases page.");
const updateNone = (message) => (message ? notice("COULD NOT CHECK", String(message)) : notice("YOU'RE UP TO DATE", "Version " + bridge.version + " is the newest there is."));

/* ---------- keyboard ---------- */
function updateKey(key) {
  if (update.locked) return;
  if (update.accept && (key === "Enter" || key === "y")) update.accept();
  else if (key === "Escape" || key === "n" || key === "Backspace" || (!update.accept && key === "Enter")) closeUpdate();
}
function quitKey(key) {
  if (key === "Enter" || key === "y") quitNow();
  else if (key === "Escape" || key === "n" || key === "Backspace") dismissQuit();
}
/** @returns {boolean} whether the browser's own action should be suppressed */
function settingsKey(key) {
  if (key === "Tab") return true; // the arrows move here: Tab must not leave focus on a row other than the highlighted one
  if (sEdit) {
    if (key !== "Enter" && key !== "Escape") return false;
    endEdit(key === "Enter");
  } else if (key === "ArrowUp" || key === "ArrowDown") moveSetting(key === "ArrowUp" ? -1 : 1, true);
  else if (key === "ArrowLeft" || key === "ArrowRight") settingAct(key === "ArrowLeft" ? -1 : 1);
  else if ((key === "Enter" || key === " ") && document.activeElement?.id === "sclose") closeSettings();
  else if (key === "Enter" || key === " ") settingAct(0);
  else if (key === "Escape" || key === "Backspace" || key === "s") closeSettings();
  else if (key === "f" || key === "F11") fullscreen();
  else if (key === "u") appOnly("updateCheck", () => bridge.updateCheck());
  else return false;
  return true;
}
function back() { // Backspace, and the first half of Esc
  if (inPlayerControls()) setPlayerControls(false);
  else if (mode === "guide") closeGuide();
  else return false;
  return true;
}
function mainKey(key) {
  const guide = mode === "guide";
  // a guide button reached with Tab is pressed by Enter or space, not the highlighted programme
  if (guide && (key === "Enter" || key === " ") && document.activeElement?.parentElement?.id === "gbtns") document.activeElement.click();
  else if (/^[0-9]$/.test(key)) typeDigit(key);
  else switch (key) {
    case "ArrowUp": if (guide) guideRows(-1, true); else surf(1); break;
    case "ArrowDown": if (guide) guideRows(1, true); else surf(-1); break;
    case "PageUp": if (guide) guideRows(-5, false); else surf(1); break;
    case "PageDown": if (guide) guideRows(5, false); else surf(-1); break;
    case "ArrowLeft": if (guide) guideTime(-1); else nudgeVolume(-0.05); break;
    case "ArrowRight": if (guide) guideTime(1); else nudgeVolume(0.05); break;
    case "Enter": if (guide) watch(gCh); else openGuide(); break;
    case " ": if (guide) watch(gCh); else if (channels[tuned].kind === "ltn") ltnTogglePause(); else openGuide(); break;
    case "g": if (guide) closeGuide(); else openGuide(); break;
    case "n": if (guide) guideNow(); break;
    case "s": openSettings(); break;
    case "h": toggleFav(channels[guide ? gCh : tuned].id); break;
    case "v": toggleFavOnly(); break;
    case "i": banner(); break;
    case "m": toggleMute(); break;
    case "c": toggleCaptions(); break;
    case "+": case "=": nudgeVolume(0.05); break;
    case "-": case "_": nudgeVolume(-0.05); break;
    case "f": case "F11": fullscreen(); break;
    case "p": togglePlayerControls(); break;
    case "e": fromGuide(openEpisodes); break;
    case "r": fromGuide(startOver); break;
    case "l": backToLive(); break;
    case "u": appOnly("updateCheck", () => bridge.updateCheck()); break;
    case "Escape": if (!back()) askQuit(); break;
    case "Backspace": back(); break;
    case "q": quitNow(); break;
    default: return false;
  }
  return true;
}
addEventListener("keydown", (e) => {
  if (PLATFORM.web && (e.ctrlKey || e.metaKey || e.altKey)) return;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  let handled = true;
  if (update) updateKey(key);
  else if (quitAsked) quitKey(key);
  else if (!channels.length) return;
  else if (!started) begin();
  else handled = settingsOpen ? settingsKey(key) : epsOpen ? episodesKey(key) : mainKey(key);
  if (handled) e.preventDefault();
});

/* ---------- mouse ---------- */
// Capture phase: what was open is read before the click's own handler changes it.
document.addEventListener("click", (e) => {
  if (update || quitAsked) return;
  if (!started) return begin();
  if (PLATFORM.pinned && e.target.closest("#ltnpause")) return ltnTogglePause();
  if (settingsOpen || epsOpen || mode !== "tv") return;
  if (e.target.closest("#pchint, #upnext, a, #start, #touchbar")) return;
  if (e.target.closest("#ltnpause")) return ltnTogglePause();
  openGuide();
}, true);
document.addEventListener("dblclick", (e) => { if (started && !PLATFORM.pinned && !e.target.closest("#upnext")) fullscreen(); });
addEventListener("wheel", (e) => {
  if (!started || update || quitAsked || !e.deltaY) return;
  const down = e.deltaY > 0;
  if (settingsOpen) { if (!sEdit) moveSetting(down ? 1 : -1, false); }
  else if (epsOpen) moveEpisode(down ? 1 : -1, false);
  else if (mode === "guide") guideRows(down ? 1 : -1, true);
  else surf(down ? -1 : 1);
}, { passive: true });
let idleTimer = null;
addEventListener("mousemove", () => {
  document.body.classList.remove("idle");
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => document.body.classList.add("idle"), 2500);
});
$("#pchint").onclick = () => setPlayerControls(false);
$("#sclose").onclick = closeSettings;
$("#eclose").onclick = closeEpisodes;
$("#geps").onclick = () => fromGuide(openEpisodes);
$("#glive").onclick = () => backToLive();
$("#erows").addEventListener?.("wheel", (e) => e.preventDefault(), { passive: false });
// the wheel moves the highlight (below); left to scroll the list as well, it would run ahead and leave the highlight out of sight
$("#srows").addEventListener?.("wheel", (e) => e.preventDefault(), { passive: false });
$("#qyes").onclick = quitNow;
$("#qno").onclick = dismissQuit;
$("#uyes").onclick = () => update?.accept?.();
$("#uno").onclick = closeUpdate;

/* ---------- the app's messages ---------- */
function setAccounts(status) {
  const next = { twitch: !!status?.twitch, youtube: !!status?.youtube };
  if (next.twitch === acct.twitch && next.youtube === acct.youtube) return;
  acct = next;
  renderSettings();
  const kind = channels[tuned]?.kind;
  if (started && (kind === "yt" || kind === "twitch")) retune(); // the players must reload to pick up the login
}
bridge.onAskQuit?.(askQuit);
if (bridge.onUpdate) {
  bridge.onUpdate("away", setAway);
  bridge.onUpdate("update-available", offerUpdate);
  bridge.onUpdate("update-progress", (percent) => { $("#ubar i").style.width = Math.min(100, Math.max(0, Number(percent) || 0)) + "%"; });
  bridge.onUpdate("update-failed", updateFailed);
  bridge.onUpdate("update-none", updateNone);
}

/* ---------- start-up ---------- */
/** How to get around, said once, on the News screen: never over a video. The web page has its buttons on show and needs none. */
function firstRunTip() {
  if (channels[tuned]?.kind !== "ltn") return;
  try {
    if (localStorage.getItem("ltn-tip")) return;
    localStorage.setItem("ltn-tip", "1");
  } catch { return; /* storage blocked */ }
  $("#ltntip").classList.add("on");
  setTimeout(hideTip, 30000);
}
function hideTip() { $("#ltntip")?.classList.remove("on"); }
/** A link can name the channel to open on: #ch=7. In a browser only; the app is never opened with one. */
function askedIndex() {
  const m = /^#ch=(\d{1,3})$/.exec(globalThis.location?.hash || "");
  return m ? channels.findIndex((c) => c.num === Number(m[1])) : -1;
}
function startIndex() {
  let found = askedIndex();
  if (found < 0 && S.startChannel) found = channels.findIndex((c) => c.num === S.startChannel);
  if (found < 0) try {
    const last = localStorage.getItem("bw-last");
    found = channels.findIndex((c) => c.id === last);
  } catch { /* storage blocked */ }
  return Math.max(0, found);
}
function begin() {
  if (started || !channels.length) return;
  started = true;
  $("#start").style.display = "none";
  const asked = askedIndex(); // looked up again: the server's channel list may have arrived since start-up
  if (asked >= 0) { tuned = asked; history.replaceState(null, "", location.pathname + location.search); } // used once, so a reload keeps your own channel
  tune(tuned);
  firstRunTip();
  if (PLATFORM.pinned) { openGuide(); defaultControls(); }
  bridge.accountStatus?.().then(setAccounts).catch(() => {});
  bridge.onAccount?.(setAccounts);
}
async function boot() {
  try {
    await loadSettings();
    bridge.onSettings?.((next) => { adoptSettings(next); applySettings(); });
    applySettings();
    injectLtnChannels();
    ltnStart();
    tuned = startIndex();
    $("#start .go").textContent = PLATFORM.autoStart ? "TUNING IN..." : "TAP TO START";
    if (PLATFORM.autoStart) setTimeout(begin, 3000);
  } catch {
    $("#start .go").textContent = "CANNOT REACH THE SERVICE. CHECK YOUR INTERNET CONNECTION.";
  }
}

setInterval(() => {
  if (mode !== "guide") return;
  renderGuide();
  if (!$("#gprev").hidden) ltnPreview(channels[gCh]);
}, 15000);
addEventListener("resize", () => {
  renderGuide();
  renderSettings();
});

const bootP = boot();
