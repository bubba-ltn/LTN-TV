// The agreement screen in the browser. Nothing on it comes from anywhere but this site, and the player page is only opened after "I agree".
(() => {
  const agreed = () => { try { return JSON.parse(localStorage.getItem("ltn-agreed")).v >= LTN_WEB.terms; } catch { return false; } };
  if (agreed()) return location.replace("tv.html" + location.hash);
  document.getElementById("agree").addEventListener("click", () => {
    try { localStorage.setItem("ltn-agreed", JSON.stringify({ v: LTN_WEB.terms, at: new Date().toISOString() })); }
    catch { return void (document.querySelector(".help").textContent = "This browser will not let the page save your choice (private mode or blocked storage), so it cannot continue."); }
    location.replace("tv.html" + location.hash);
  });
  document.getElementById("quit").addEventListener("click", () => {
    const main = document.querySelector("main"), p = document.createElement("p");
    p.textContent = "Nothing from YouTube, Twitch or other services was loaded, and nothing was saved. You can close this tab, or reload the page to see this screen again.";
    main.removeAttribute("aria-describedby");
    main.replaceChildren(document.getElementById("title"), p);
    document.getElementById("title").textContent = "No problem";
  });
})();
