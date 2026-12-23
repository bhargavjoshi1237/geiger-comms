// An in-process stand-in for Supabase's REST API: `answers` maps "table" or "rpc/name" to a value or (request) => value, and every
// call is recorded. Return { status, body } to fail. An unexpected call answers 404, so a route can't quietly read something new.

import { createServer } from "node:http";

export async function fakeSupabase() {
  const calls = [];
  let answers = {};
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const url = new URL(req.url, "http://localhost");
    const name = url.pathname.replace(/^\/rest\/v1\//, "");
    const call = {
      name,
      method: req.method,
      query: Object.fromEntries(url.searchParams),
      body: raw ? JSON.parse(raw) : null,
      schema: req.headers["content-profile"] ?? req.headers["accept-profile"] ?? null,
    };
    calls.push(call);
    const answer = answers[name];
    const result = typeof answer === "function" ? answer(call) : answer;
    const failed = result === undefined || (result && typeof result === "object" && "status" in result && "body" in result);
    const status = failed ? (result?.status ?? 404) : 200;
    const body = failed ? (result?.body ?? { message: `unexpected call: ${name}` }) : result;
    // Single-row reads ask for an object; list reads get an array.
    const single = String(req.headers.accept ?? "").includes("vnd.pgrst.object");
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(status === 200 && !single && !name.startsWith("rpc/") && !Array.isArray(body) ? [body] : body));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    calls,
    reset(next) {
      calls.length = 0;
      answers = next;
    },
    named: (name) => calls.filter((c) => c.name === name),
    close: () =>
      new Promise((done) => {
        server.closeAllConnections();
        server.close(done);
      }),
  };
}
