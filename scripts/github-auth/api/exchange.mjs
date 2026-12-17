// Production only. The client secret stays here. GitHub enforces the one-use code and S256 binding.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

// Only this broker can mint renewal tickets. Never act as a general refresh endpoint.
const key = (secret) => hkdfSync("sha256", secret, "", "ion:github:refresh:v1", 32);
function seal(secret, token) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(secret), iv);
  const bytes = Buffer.concat([iv, c.update(token), c.final(), c.getAuthTag()]);
  return bytes.toString("base64url");
}
function grant(secret, { ticket, code, verifier }) {
  if (!ticket)
    return { code, code_verifier: verifier, redirect_uri: "http://127.0.0.1:49173/oauth/callback" };
  const b = Buffer.from(ticket, "base64url");
  if (b.toString("base64url") !== ticket) throw Error();
  const c = createDecipheriv("aes-256-gcm", key(secret), b.subarray(0, 12));
  c.setAuthTag(b.subarray(-16));
  return {
    grant_type: "refresh_token",
    refresh_token: Buffer.concat([c.update(b.subarray(12, -16)), c.final()]).toString(),
  };
}
let until = 0;
let remaining = 0;
export default async function exchange(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const fail = (status) => res.status(status).json({ error: "unavailable" });
  const error = invalid(req);
  if (error) return fail(error);

  const secret = process.env.ION_GITHUB_CLIENT_SECRET;
  if (!secret) return fail(503);
  if (Date.now() >= until) {
    until = Date.now() + 60000;
    remaining = 60;
  }
  if (--remaining < 0) {
    res.setHeader("Retry-After", "60");
    return fail(429);
  }
  let params;
  try {
    params = grant(secret, req.body);
  } catch {
    return fail(400);
  }
  try {
    const upstream = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: { accept: "application/json" },
      body: new URLSearchParams({
        client_id: "Iv23lihl5eDqvIPur13F",
        client_secret: secret,
        ...params,
      }),
    });
    if (upstream.status === 429) {
      res.setHeader("Retry-After", String(Number(upstream.headers.get("retry-after")) || 60));
      return fail(429);
    }
    if (!upstream.ok) return fail(502);
    return answer(await upstream.json(), res, fail, { secret, rotating: !!req.body.ticket });
  } catch {
    return fail(502);
  }
}
function invalid(req) {
  if (req.method !== "POST") return 405;
  if (req.headers.origin || req.headers["sec-fetch-site"]) return 403;
  if (req.headers["content-type"] !== "application/json" || Number(req.headers["content-length"]) > 1024)
    return 400;
  const { code, verifier, ticket } = req.body ?? {};
  if (typeof ticket === "string" && /^[-\w]{40,800}$/.test(ticket) && Object.keys(req.body).length === 1)
    return 0;
  if (
    typeof code !== "string" ||
    typeof verifier !== "string" ||
    !/^\w{16,128}$/.test(code) ||
    !/^[-\w]{43}$/.test(verifier) ||
    Object.keys(req.body).length !== 2
  )
    return 400;
  return 0;
}

const ttl = (n) => Number.isSafeInteger(n) && n > 0 && n <= 31536000;
function answer(body, res, fail, { secret, rotating }) {
  const { access_token, token_type, expires_in, refresh_token, refresh_token_expires_in } = body;
  if (typeof access_token !== "string" || !/^[-.\w]{1,512}$/.test(access_token) || token_type !== "bearer")
    return fail(400);
  if (expires_in !== undefined && !ttl(expires_in)) return fail(502);
  const renewable =
    ttl(refresh_token_expires_in) &&
    typeof refresh_token === "string" &&
    /^ghr_[-.\w]{1,512}$/.test(refresh_token) &&
    expires_in;
  if (renewable)
    return res.status(200).json({
      access_token,
      token_type,
      expires_in,
      ticket: seal(secret, refresh_token),
      refresh_token_expires_in,
    });
  if (rotating || refresh_token_expires_in !== undefined) return fail(502);
  return res
    .status(200)
    .json({ access_token, token_type, ...(Number.isSafeInteger(expires_in) ? { expires_in } : {}) });
}
