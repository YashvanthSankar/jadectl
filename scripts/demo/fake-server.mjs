/**
 * A simulated Jade server for the README recording (assets/demo.gif). Loaded with `node --import`, it answers
 * jadectl's requests to https://jade.yup.fyi in-process, so the real CLI runs unchanged and nothing leaves the machine.
 * Every project, task and key below is fictional. Never used by jadectl itself.
 */
const SERVER = "https://jade.yup.fyi";
const now = Date.now();
const fakeKey = (tool) => `jade_live_demo${tool.replace(/[^a-z]/g, "").padEnd(12, "0").slice(0, 12)}_${"x".repeat(43)}`;

const ORB = { id: "p-orb", key: "ORB", name: "Orbit app" };
const TASK = {
  ref: "ORB-12",
  title: "Fix the login redirect after sign-up",
  description: "New users land on /settings instead of the page they came from.",
  status: "in_progress",
  projectId: ORB.id,
  priority: 3,
};
const RUN = { id: "run_7k2m9q", endedAt: null, state: "working", leaseExpiresAt: new Date(now + 118 * 60_000).toISOString(), lastNote: "Reproducing the redirect loop" };

let polls = 0;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function route(method, path) {
  if (method === "POST" && path === "/api/v1/connect/start") {
    return json({ device_code: "d".repeat(43), user_code: "BCDF-GHJK", verification_url: `${SERVER}/connect?code=BCDF-GHJK`, expires_in: 600, interval: 1 });
  }
  if (method === "POST" && path === "/api/v1/connect/poll") {
    if (++polls < 3) return json({ error: "authorization_pending" }, 400);
    const tools = ["claude-code", "codex", "cursor"];
    return json({ workspace: "Orbit", keys: tools.map((tool) => ({ tool, key: fakeKey(tool), name: `${tool} on demo-mac` })), skipped: [] });
  }
  if (method === "GET" && path === "/api/v1/projects") return json({ projects: [ORB, { id: "p-lum", key: "LUM", name: "Lumen" }] });
  if (method === "GET" && path === "/api/v1/agents/me/tasks") return json({ tasks: [TASK] });
  if (method === "POST" && path === "/api/v1/tasks/ORB-12/claim") {
    return json({
      task: TASK,
      runId: RUN.id,
      checkpoint: { done: "Found the bug: the callback reads ?next from the query string.", next: "Read next from the signed state; add a test." },
      memory: { entries: [{ kind: "rule", text: "Run npm test before every commit." }, { kind: "gotcha", text: "The OAuth callback must read next from the signed state." }] },
    });
  }
  if (method === "GET" && path === "/api/v1/tasks/ORB-12/runs") return json({ runs: [RUN] });
  if (method === "POST" && /^\/api\/v1\/tasks\/ORB-12\/(progress|checkpoint|notes|complete)$/.test(path)) return json({ ok: true, task: { ...TASK, status: "done" } });
  if (method === "HEAD" && path === `/agents/runs/${RUN.id}`) return new Response(null, { status: 200 });
  return json({ error: "not_found" }, 404);
}

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(String(input));
  if (url.origin !== SERVER) return realFetch(input, init);
  await new Promise((r) => setTimeout(r, 120)); // a little network latency, for realism
  return route(init.method ?? "GET", url.pathname);
};
