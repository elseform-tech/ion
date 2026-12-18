import { test } from "node:test";
import assert from "node:assert/strict";
import exchange from "./api/exchange.mjs";
test("Ion only exchanges a bound grant with GitHub and strips provider extras", async (t) => {
  process.env.ION_GITHUB_CLIENT_SECRET = "fixture";
  const verifier = "v".repeat(43),
    code = "a".repeat(20);
  const res = {
    setHeader() {},
    status(s) {
      this.s = s;
      return this;
    },
    json(o) {
      this.data = o;
    },
  };
  const req = { method: "POST", headers: { "content-type": "application/json" }, body: { code, verifier } };
  const remote = t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, "https://github.com/login/oauth/access_token");
    assert.equal(init.redirect, "error");
    assert.equal(init.body.get("code_verifier"), verifier);
    assert.equal(init.body.get("redirect_uri"), "http://127.0.0.1:49173/oauth/callback");
    return Response.json({
      access_token: "fixture-access",
      refresh_token: "ignored",
      token_type: "bearer",
      expires_in: 30,
    });
  });
  await exchange({ ...req, body: { code } }, res);
  assert.equal(res.s, 400);
  await exchange({ ...req, body: { ...req.body, redirect_uri: "https://example.com" } }, res);
  assert.equal(res.s, 400);
  await exchange({ ...req, headers: { ...req.headers, origin: "https://example.com" } }, res);
  assert.equal(res.s, 403);
  assert.equal(remote.mock.callCount(), 0);
  await exchange(req, res);
  assert.equal(res.s, 200);
  assert.deepEqual(res.data, { access_token: "fixture-access", token_type: "bearer", expires_in: 30 });
});

// Dec 17: GitHub's grant expired after eight hours because the broker discarded renewal.
test("only sealed Ion grants rotate and GitHub's raw refresh token stays server-side", async (t) => {
  process.env.ION_GITHUB_CLIENT_SECRET = "fixture";
  const req = { method: "POST", headers: { "content-type": "application/json" } };
  let status,
    data,
    calls = 0;
  const res = {
    setHeader() {},
    status(s) {
      status = s;
      return this;
    },
    json(body) {
      data = body;
    },
  };
  const run = (body) => exchange({ ...req, body }, res);
  t.mock.method(globalThis, "fetch", async (url, { body }) => {
    assert.equal(url, "https://github.com/login/oauth/access_token");
    if (calls++) {
      assert.equal(body.get("grant_type"), "refresh_token");
      assert.equal(body.get("refresh_token"), "ghr_fixture1");
      assert.equal(body.has("code"), false);
    }
    return Response.json({
      access_token: "access" + calls,
      token_type: "bearer",
      expires_in: 28800,
      refresh_token: "ghr_fixture" + calls,
      refresh_token_expires_in: 15897600,
    });
  });
  const code = { code: "a".repeat(20), verifier: "v".repeat(43) };
  await run(code);
  const ticket = data.ticket;
  assert.ok(ticket);
  assert.ok(!JSON.stringify(data).includes("ghr_"));
  for (const body of [
    { ticket: "ghr_fixture1" },
    { ...code, ticket },
    { ticket: "X" + ticket.slice(1) + "a" },
  ]) {
    await run(body);
    assert.equal(status, 400);
  }
  assert.equal(calls, 1);
  await run({ ticket });
  assert.equal(status, 200);
  assert.equal(data.access_token, "access2");
  assert.notEqual(data.ticket, ticket);
  assert.equal(data.refresh_token_expires_in, 15897600);
  assert.equal(calls, 2);
});

test("denies browser, malformed and stale renewal requests without leaking provider values", async (t) => {
  process.env.ION_GITHUB_CLIENT_SECRET = "fixture";
  const req = {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: { code: "a".repeat(20), verifier: "b".repeat(43) },
  };
  let status, data;
  const headers = {};
  const res = {
    setHeader(k, v) {
      headers[k] = v;
    },
    status(s) {
      status = s;
      return this;
    },
    json(body) {
      data = body;
    },
  };
  let reply = {
    access_token: "test-access",
    token_type: "bearer",
    expires_in: 28800,
    refresh_token: "ghr_test-secret",
    refresh_token_expires_in: 15897600,
  };
  const remote = t.mock.method(globalThis, "fetch", async () => Response.json(reply));
  await exchange(req, res);
  const { ticket } = data;
  assert.equal(headers["Cache-Control"], "private, no-store");
  for (const bad of [
    { method: "GET" },
    { headers: { ...req.headers, origin: "https://example.com" } },
    { body: { ticket, code: req.body.code } },
    { body: { ticket: ticket.slice(0, -5) } },
  ]) {
    await exchange({ ...req, body: { ticket }, ...bad }, res);
    assert.ok(status >= 400);
    assert.deepEqual(data, { error: "unavailable" });
  }
  assert.equal(remote.mock.callCount(), 1);
  reply = { error: "bad_refresh_token", error_description: "private diagnostic" };
  await exchange({ ...req, body: { ticket } }, res);
  assert.equal(status, 400);
  assert.deepEqual(data, { error: "unavailable" });
});
