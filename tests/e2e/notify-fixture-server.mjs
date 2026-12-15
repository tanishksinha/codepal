import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const PORT = Number(process.env.NOTIFY_FIXTURE_PORT ?? "54397");
const FIXTURES_ROOT = path.resolve(import.meta.dirname, "../fixtures");

function loadJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES_ROOT, relPath), "utf8"));
}

const tgOkFixture = loadJson("telegram/sendMessage.ok.json");
const resendOkFixture = loadJson("resend/emails.ok.json");

let deliveries = {
  telegram: [],
  discord: [],
  resend: [],
  webpush: [],
};

let failStatus = {
  telegram: 0,
  discord: 0,
  resend: 0,
  webpush: 0,
};

function readRawBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
  });
}

function parseJsonSafe(buf) {
  try {
    const text = buf.toString("utf8");
    return text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${String(PORT)}`);

  if (url.pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (url.pathname === "/__control/reset" && req.method === "POST") {
    deliveries = { telegram: [], discord: [], resend: [], webpush: [] };
    failStatus = { telegram: 0, discord: 0, resend: 0, webpush: 0 };
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (url.pathname === "/__control/fail" && req.method === "POST") {
    const body = parseJsonSafe(await readRawBody(req));
    if (body.provider in failStatus) {
      failStatus[body.provider] = Number(body.status ?? 0);
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ failStatus }));
    return;
  }

  if (url.pathname === "/__control/deliveries" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(deliveries));
    return;
  }

  // Telegram Bot API: POST /bot<token>/sendMessage
  if (/^\/bot[^/]+\/sendMessage$/.test(url.pathname) && req.method === "POST") {
    const body = parseJsonSafe(await readRawBody(req));
    if (failStatus.telegram > 0) {
      res.writeHead(failStatus.telegram, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: false,
          error_code: failStatus.telegram,
          description: "Simulated Telegram failure",
        }),
      );
      return;
    }
    deliveries.telegram.push({ receivedAt: Date.now(), body });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(tgOkFixture));
    return;
  }

  // Discord Webhook: POST /api/webhooks/<id>/<token>
  if (/^\/api\/webhooks\/\d+\/[^/]+$/.test(url.pathname) && req.method === "POST") {
    const body = parseJsonSafe(await readRawBody(req));
    if (failStatus.discord > 0) {
      res.writeHead(failStatus.discord, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ message: "Simulated Discord failure" }));
      return;
    }
    deliveries.discord.push({ receivedAt: Date.now(), body });
    res.writeHead(204);
    res.end();
    return;
  }

  // Resend API: POST /emails
  if (url.pathname === "/emails" && req.method === "POST") {
    const body = parseJsonSafe(await readRawBody(req));
    if (failStatus.resend > 0) {
      res.writeHead(failStatus.resend, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          statusCode: failStatus.resend,
          name: "simulated_error",
          message: "Simulated Resend failure",
        }),
      );
      return;
    }
    deliveries.resend.push({
      receivedAt: Date.now(),
      auth: req.headers.authorization ?? null,
      body,
    });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(resendOkFixture));
    return;
  }

  // Web Push endpoint: POST /webpush/<id>
  if (url.pathname.startsWith("/webpush/") && req.method === "POST") {
    const raw = await readRawBody(req);
    if (failStatus.webpush > 0) {
      res.writeHead(failStatus.webpush, { "Content-Type": "text/plain" });
      res.end("Simulated Web Push failure");
      return;
    }
    deliveries.webpush.push({
      receivedAt: Date.now(),
      path: url.pathname,
      hasVapidAuth: Boolean(req.headers.authorization),
      encryptedBytes: raw.byteLength,
    });
    res.writeHead(201);
    res.end();
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "Not found" }));
});

server.listen(PORT, "127.0.0.1", () => {
  process.stdout.write(`Notify fixture server listening on http://127.0.0.1:${String(PORT)}\n`);
});
