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
