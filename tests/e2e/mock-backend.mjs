import http from "node:http";

const PORT = Number(process.env.MOCK_BACKEND_PORT ?? "54399");

const MOCK_USER = {
  id: "00000000-0000-4000-8000-000000000001",
  aud: "authenticated",
  role: "authenticated",
  email: "tanishk@cockpit.local",
  email_confirmed_at: "2026-11-18T00:00:00.000Z",
  app_metadata: { provider: "github", providers: ["github", "google"] },
  user_metadata: {
    full_name: "Tanishk Sinha",
    user_name: "tanishksinha",
  },
  identities: [],
  created_at: "2026-11-18T00:00:00.000Z",
  updated_at: "2026-11-18T00:00:00.000Z",
};

const VALID_ACCESS_TOKEN = "e2e-valid-access-token";

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${String(PORT)}`);

  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "authorization, apikey, content-type, x-client-info, accept, accept-profile",
  );
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  if (url.pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  // OAuth authorization endpoint
  if (url.pathname === "/auth/v1/authorize" && req.method === "GET") {
    const provider = url.searchParams.get("provider") ?? "unknown";
    const redirectTo = url.searchParams.get("redirect_to") ?? "http://localhost:3000/auth/callback";
    const callbackUrl = new URL(redirectTo);
    callbackUrl.searchParams.set("code", `mock_code_${provider}`);

    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Mock OAuth - ${provider}</title></head>
  <body>
    <main>
      <h1 data-testid="oauth-provider">Authorize ${provider}</h1>
      <a data-testid="oauth-approve" href="${callbackUrl.toString()}">Approve ${provider} sign-in</a>
    </main>
  </body>
</html>`);
    return;
  }

  // PKCE code exchange endpoint
  if (url.pathname === "/auth/v1/token" && req.method === "POST") {
    const expiresIn = 3600;
    const expiresAt = Math.floor(Date.now() / 1000) + expiresIn;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        access_token: VALID_ACCESS_TOKEN,
        token_type: "bearer",
        expires_in: expiresIn,
        expires_at: expiresAt,
        refresh_token: "e2e-valid-refresh-token",
        user: MOCK_USER,
      }),
    );
    return;
  }

  // Current user verification endpoint
  if (url.pathname === "/auth/v1/user" && req.method === "GET") {
    const auth = req.headers.authorization ?? "";
    if (auth === `Bearer ${VALID_ACCESS_TOKEN}`) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(MOCK_USER));
      return;
    }
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ message: "Invalid JWT" }));
    return;
  }

  // Logout endpoint
  if (url.pathname === "/auth/v1/logout" && req.method === "POST") {
    res.writeHead(204);
    res.end();
    return;
  }

  // PostgREST profiles endpoint
  if (url.pathname === "/rest/v1/profiles" && req.method === "GET") {
    const accept = req.headers.accept ?? "";
    const row = {
      id: MOCK_USER.id,
      display_name: "Tanishk Sinha",
      timezone: "Asia/Kolkata",
      cf_handle: null,
      cf_rating: null,
      cf_max_rating: null,
      cf_rank: null,
      cf_avatar: null,
      github_username: "tanishksinha",
      default_rating: 1200,
      upsolve_window: 300,
      upsolve_visible_cap: 10,
      upsolve_history_days: 90,
      include_virtual: false,
      show_trio_tags: false,
      cockpit_density: false,
      onboarding_done: true,
      last_active_at: "2026-12-14T00:00:00.000Z",
      created_at: "2026-11-18T00:00:00.000Z",
      updated_at: "2026-11-18T00:00:00.000Z",
    };

    if (accept.includes("application/vnd.pgrst.object+json")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(row));
      return;
    }

    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify([row]));
    return;
  }

  // PostgREST fallback for Phase 1 tables in Phase 0 foundation smoke
  if (url.pathname.startsWith("/rest/v1/")) {
    const accept = req.headers.accept ?? "";
    if (req.method === "GET") {
      if (accept.includes("application/vnd.pgrst.object+json")) {
        res.writeHead(406, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ code: "PGRST116", message: "0 rows" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end("[]");
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end("[]");
    return;
  }

  // Upstash REST mock fallback (EVAL / PIPELINE / MULTI)
  if (req.method === "POST") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify([{ result: [1, 30, Date.now() + 60_000] }]));
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "Not found", path: url.pathname }));
});

server.listen(PORT, "127.0.0.1", () => {
  process.stdout.write(`Mock backend listening on http://127.0.0.1:${String(PORT)}\n`);
});
