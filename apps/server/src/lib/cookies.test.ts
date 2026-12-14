import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Hono } from "hono";
import {
  clearAppCookie,
  getAppCookie,
  getCookie,
  getCookieOptions,
  SECURE_COOKIE_ATTRIBUTES,
  setAppCookie,
} from "./cookies.js";

describe("cookies helper (PLT-003 AC2)", () => {
  it("PLT-003 AC2: SECURE_COOKIE_ATTRIBUTES defines HttpOnly, Secure, SameSite=Lax, and root path", () => {
    assert.deepEqual(SECURE_COOKIE_ATTRIBUTES, {
      httpOnly: true,
      secure: true,
      sameSite: "Lax",
      path: "/",
    });
  });

  it("PLT-003 AC2: getCookieOptions enforces HttpOnly, Secure, and SameSite=Lax even if caller attempts to weaken them", () => {
    const defaults = getCookieOptions();
    assert.equal(defaults.httpOnly, true);
    assert.equal(defaults.secure, true);
    assert.equal(defaults.sameSite, "Lax");
    assert.equal(defaults.path, "/");

    const overridden = getCookieOptions({
      httpOnly: false,
      secure: false,
      sameSite: "None",
      maxAge: 3600,
      path: "/api/referee",
    });
    assert.equal(overridden.httpOnly, true);
    assert.equal(overridden.secure, true);
    assert.equal(overridden.sameSite, "Lax");
    assert.equal(overridden.maxAge, 3600);
    assert.equal(overridden.path, "/api/referee");

    const undefinedPath = getCookieOptions({ path: undefined });
    assert.equal(undefinedPath.path, "/");
  });

  it("PLT-003 AC2: setAppCookie emits Set-Cookie header with HttpOnly, Secure, and SameSite=Lax", async () => {
    const app = new Hono();
    app.post("/set", (c) => {
      setAppCookie(c, "referee_session", "synthetic-token-value", {
        maxAge: 3600,
      });
      return c.json({ ok: true });
    });

    const res = await app.request("https://localhost/set", { method: "POST" });
    assert.equal(res.status, 200);

    const setCookieHeader = res.headers.get("set-cookie") ?? "";
    const parts = setCookieHeader.split(";").map((part) => part.trim());

    assert.ok(parts.includes("referee_session=synthetic-token-value"));
    assert.ok(parts.includes("Max-Age=3600"));
    assert.ok(parts.includes("Path=/"));
    assert.ok(parts.includes("HttpOnly"));
    assert.ok(parts.includes("Secure"));
    assert.ok(parts.includes("SameSite=Lax"));
  });

  it("PLT-003 AC2: setAppCookie cannot be weakened by unsafe caller overrides", async () => {
    const app = new Hono();
    app.post("/set-unsafe", (c) => {
      setAppCookie(c, "admin_session", "synthetic-admin-token", {
        httpOnly: false,
        secure: false,
        sameSite: "None",
        path: "/api/admin",
      });
      return c.json({ ok: true });
    });

    const res = await app.request("https://localhost/set-unsafe", {
      method: "POST",
    });
    assert.equal(res.status, 200);

    const setCookieHeader = res.headers.get("set-cookie") ?? "";
    const parts = setCookieHeader.split(";").map((part) => part.trim());

    assert.ok(parts.includes("admin_session=synthetic-admin-token"));
    assert.ok(parts.includes("Path=/api/admin"));
    assert.ok(parts.includes("HttpOnly"));
    assert.ok(parts.includes("Secure"));
    assert.ok(parts.includes("SameSite=Lax"));
    assert.ok(!parts.includes("SameSite=None"));
  });

  it("PLT-003 AC2: clearAppCookie expires the cookie while keeping HttpOnly, Secure, and SameSite=Lax", async () => {
    const app = new Hono();
    app.post("/clear", (c) => {
      const previous = clearAppCookie(c, "referee_session");
      return c.json({ previous });
    });

    const res = await app.request("https://localhost/clear", {
      method: "POST",
      headers: {
        Cookie: "referee_session=synthetic-token-value",
      },
    });
    assert.equal(res.status, 200);

    const body = (await res.json()) as { previous?: string };
    assert.equal(body.previous, "synthetic-token-value");

    const setCookieHeader = res.headers.get("set-cookie") ?? "";
    const parts = setCookieHeader.split(";").map((part) => part.trim());

    assert.ok(parts.includes("referee_session="));
    assert.ok(parts.includes("Max-Age=0"));
    assert.ok(parts.includes("Path=/"));
    assert.ok(parts.includes("HttpOnly"));
    assert.ok(parts.includes("Secure"));
    assert.ok(parts.includes("SameSite=Lax"));
  });

  it("PLT-003 AC2: getCookie and getAppCookie read cookies from incoming requests", async () => {
    const app = new Hono();
    app.get("/read", (c) => {
      return c.json({
        viaAppCookie: getAppCookie(c, "referee_session"),
        viaHonoCookie: getCookie(c, "referee_session"),
      });
    });

    const res = await app.request("https://localhost/read", {
      headers: {
        Cookie: "referee_session=synthetic-token-value",
      },
    });
    assert.equal(res.status, 200);

    const body = (await res.json()) as {
      viaAppCookie?: string;
      viaHonoCookie?: string;
    };
    assert.equal(body.viaAppCookie, "synthetic-token-value");
    assert.equal(body.viaHonoCookie, "synthetic-token-value");
  });
});
