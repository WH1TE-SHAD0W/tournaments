import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { hc } from "hono/client";
import { createApp } from "./app.js";
import type { AppType } from "./rpc.js";

describe("RPC AppType export (PLT-001)", () => {
  it("PLT-001 AC5: hc<AppType> infers chained API routes and executes typed requests", async () => {
    const app = createApp({ staticDir: "__nonexistent__" });
    const client = hc<AppType>("http://localhost", {
      fetch: (
        input: Parameters<typeof fetch>[0],
        init?: Parameters<typeof fetch>[1],
      ) => Promise.resolve(app.request(input, init)),
    });

    assert.equal(client.api.$path(), "/api");
    assert.equal(client.api.$url().toString(), "http://localhost/api");

    const response = await client.api.$get();
    const status: 404 = response.status;
    const body = await response.json();
    const errorCode: string = body.error;

    assert.equal(status, 404);
    assert.equal(errorCode, "NOT_FOUND");
  });

  it("PLT-001 AC5: SPA client imports AppType as type-only without runtime server imports", () => {
    const apiClientPath = fileURLToPath(
      new URL("../../web/src/lib/api.ts", import.meta.url),
    );
    const source = readFileSync(apiClientPath, "utf8");

    assert.match(
      source,
      /import\s+type\s+\{\s*AppType\s*\}\s+from\s+['"]@tournaments\/server\/rpc['"]/,
    );
    assert.doesNotMatch(
      source,
      /import\s+(?!type\b)[^;]*@tournaments\/server/,
    );
  });
});
