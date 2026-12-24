// The agreement screen: a mouse, a keyboard, or a remote that sends arrows and Enter. It has no other shortcuts.
(() => {
  const items = [...document.querySelectorAll("a[data-doc], button")];
  for (const a of document.querySelectorAll("a[data-doc]")) a.addEventListener("click", (e) => { e.preventDefault(); window.bw.openLegal(a.dataset.doc); });
  document.getElementById("agree").addEventListener("click", () => window.bw.agree());
  document.getElementById("quit").addEventListener("click", () => window.bw.quit());
  addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.repeat) return e.preventDefault(); // a held key chooses once
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const at = items.indexOf(document.activeElement);
    items[at < 0 ? 0 : (at + step + items.length) % items.length].focus();
  });
  items[0].focus(); // a link, not "I agree": a stray Enter must not agree to anything
})();
