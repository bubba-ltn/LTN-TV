// Ad breaks: Love Thy Nerd's own announcements, or a named sponsor's. A break is a slot of its own on the shared schedule, between two programmes, so
// no video is cut or covered and everyone sees the same thing. /feed/v1/breaks.json says which promo fills it; without one it is a plain "back soon"
// card. While one is on there is no player (ltn.js: ytRemovePlayer). Never during a live stream. Nothing is counted or sent anywhere.
let brkOn = ""; // the break on screen, as "channel@start"

const BRK_PLAIN = { title: "Back soon", text: "", link: "", sponsor: "", image: "", plain: true };

/** The break on this channel at this moment, or null. */
function ltnBreakAt(sched, cid, now) {
  if (!sched || !sched.feed || now >= sched.end) return null;
  const a = schedAt(sched, now);
  if (!a.it.brk) return null;
  const doc = ltnFeedBreaks(), at = a.it.start;
  const b = doc && (doc.channels.get(cid) || []).find(([start]) => start === at);
  return { key: cid + "@" + at, promo: (b && doc.promos.get(b[1])) || BRK_PLAIN, left: at + a.it.len - now, next: a.next.title || "" };
}

/** Is the player still on the programme before the break? A PC running behind is let finish it: the break gets what is left, the video is not cut. */
const ltnStillPlaying = () => [1, 2, 3].includes(ytInfo.playerState) && ytInfo.duration > 0 && ytInfo.currentTime < ytInfo.duration - 0.5;

function brkShow(b) {
  const tag = b.key + (b.promo.plain ? "" : b.promo.title); // the promo may arrive, or be withdrawn, while the break is on
  if (brkOn !== tag) {
    brkOn = tag;
    ytRemovePlayer();
    const p = b.promo, from = p.plain ? "LTN TV" : p.sponsor ? "Sponsored by " + p.sponsor : "From Love Thy Nerd", img = $("#brkimg");
    $("#brkfrom").textContent = from;
    $("#brktitle").textContent = p.title;
    $("#brktext").textContent = p.text;
    $("#brklink").textContent = p.link;
    $("#brknext").textContent = b.next ? "Next: " + b.next : "";
    img.hidden = !p.image;
    img.onerror = () => { img.hidden = true; };
    if (p.image) img.src = p.image;
    $("#brk").classList.add("on");
    $("#brksay").textContent = "Short break. " + from + ": " + [p.title, p.text, p.link].filter(Boolean).join(". "); // read out once
  }
  const s = Math.max(1, Math.ceil(b.left));
  $("#brkleft").textContent = "Back in " + Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}

function brkHide() {
  if (!brkOn) return;
  brkOn = "";
  $("#brk").classList.remove("on");
  $("#brksay").textContent = "";
}
