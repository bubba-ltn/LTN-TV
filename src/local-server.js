// The app serves its own page from http://localhost, because Twitch's and YouTube's players need a real web address (parent=localhost).
// "localhost" may mean ::1 or 127.0.0.1, so the app must hold BOTH addresses on its port: otherwise another program listening on the other one
// would be the page the window loads.
const http = require("http");
const path = require("path");
const fs = require("fs");

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".txt": "text/plain", ".svg": "image/svg+xml", ".json": "application/json" };

function handler(root) {
  return (req, res) => {
    try {
      const rel = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
      if (rel === "/") { res.writeHead(302, { Location: "/renderer/index.html" }); return res.end(); }
      if (rel.includes("..") || !/^\/(renderer\/[\w.\-]+|icon\.png)$/.test(rel)) { res.writeHead(404); return res.end(); }
      const file = path.join(root, rel);
      const data = fs.readFileSync(file); // reads from inside app.asar too
      res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "frame-ancestors 'none'" });
      res.end(data);
    } catch { res.writeHead(404); res.end(); }
  };
}

const listen = (server, port, host) => new Promise((resolve, reject) => {
  const fail = (e) => reject(e);
  server.once("error", fail);
  server.listen({ port, host, exclusive: true }, () => { server.removeListener("error", fail); resolve(server.address().port); });
});

// one port on both loopback addresses, or nothing
async function both(root, port) {
  const v4 = http.createServer(handler(root)), v6 = http.createServer(handler(root));
  const got = await listen(v4, port, "127.0.0.1");
  try {
    await listen(v6, got, "::1");
    return { port: got, close: () => { v4.close(); v6.close(); } };
  } catch (e) {
    if (e.code === "EADDRNOTAVAIL" || e.code === "EAFNOSUPPORT") return { port: got, close: () => v4.close() }; // this PC has no IPv6: nothing can listen there
    v4.close();
    throw e;
  }
}

/**
 * Serve root on the preferred port (keeps the page's saved data between runs), or on a random one if either address is taken.
 * @returns {Promise<{port: number, close: () => void}>}
 */
async function startServer(root, preferred, log = () => {}) {
  let last;
  for (const port of [preferred, 0, 0, 0, 0]) {
    try { return await both(root, port); } catch (e) { last = e; log("server error", e.message); }
  }
  throw last;
}

module.exports = { startServer };
