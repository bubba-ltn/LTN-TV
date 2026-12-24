// The only way the main process reads the web for the page and the updater: https, to hosts named by the caller, redirects checked at every step,
// no cookies or logins sent. `net` is Electron's net module (passed in so this can be tested without Electron).

/** Is this an https address on one of the allowed hosts? */
function allowed(url, hosts) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && !u.port && !u.username && !u.password && hosts.includes(u.hostname);
  } catch { return false; }
}

/**
 * Open a request and hand back the response as a stream.
 * @param {{request: Function}} net
 * @param {string} url
 * @param {{hosts: string[], method?: "GET"|"HEAD", headers?: Record<string,string>, timeoutMs?: number}} opts
 * @returns {Promise<{status: number, url: string, headers: Record<string, string|string[]>, stream: AsyncIterable<Buffer>, close: () => void}>}
 */
function open(net, url, { hosts, method = "GET", headers = {}, timeoutMs = 20000 }) {
  return new Promise((resolve, reject) => {
    if (!allowed(url, hosts)) return reject(new Error("address not allowed"));
    let finalUrl = url, done = false, timer = null;
    const req = net.request({ url, method, redirect: "manual", useSessionCookies: false, cache: "no-store" });
    const close = () => { if (done) return; done = true; clearTimeout(timer); try { req.abort(); } catch { /* already finished */ } };
    const fail = (e) => { if (done) return; close(); reject(e); };
    timer = setTimeout(() => fail(new Error("timed out")), timeoutMs);
    for (const [k, v] of Object.entries(headers)) req.setHeader(k, v);
    req.on("redirect", (status, m, to) => {
      if (!allowed(to, hosts)) return fail(new Error("redirect to an address that is not allowed"));
      finalUrl = to;
      req.followRedirect();
    });
    req.on("error", fail);
    req.on("response", (res) => {
      clearTimeout(timer); // from here on the timeout is for silence between pieces
      const idle = () => { clearTimeout(timer); timer = setTimeout(() => { res.destroy?.(new Error("timed out")); close(); }, timeoutMs); };
      idle();
      const stream = (async function* () {
        try { for await (const chunk of res) { idle(); yield chunk; } } finally { close(); }
      })();
      resolve({ status: res.statusCode, url: finalUrl, headers: res.headers || {}, stream, close });
    });
    req.end();
  });
}

/** Read a whole text response, up to maxBytes. */
async function text(net, url, { maxBytes = 8 * 1024 * 1024, ...opts }) {
  const res = await open(net, url, opts);
  const parts = [];
  let size = 0;
  for await (const chunk of res.stream) {
    size += chunk.length;
    if (size > maxBytes) throw new Error("response too large");
    parts.push(chunk);
  }
  return { status: res.status, url: res.url, headers: res.headers, body: Buffer.concat(parts).toString("utf8") };
}

module.exports = { allowed, open, text };
