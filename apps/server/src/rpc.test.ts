import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { hc } from "hono/client";
import { describe, expect, it } from "vitest";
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

    expect(client.api.$path()).toBe("/api");
    expect(client.api.$url().toString()).toBe("http://localhost/api");

    const response = await client.api.$get();
    const status: 404 = response.status;
    const body = await response.json();
    const errorCode: string = body.error;

    expect(status).toBe(404);
    expect(errorCode).toBe("NOT_FOUND");
  });

  it("PLT-001 AC5: SPA client imports AppType as type-only without runtime server imports", () => {
    const apiClientPath = fileURLToPath(
      new URL("../../web/src/lib/api.ts", import.meta.url),
    );
    const source = readFileSync(apiClientPath, "utf8");

    expect(source).toMatch(
      /import\s+type\s+\{\s*AppType\s*\}\s+from\s+['"]@tournaments\/server\/rpc['"]/,
    );
    expect(source).not.toMatch(
      /import\s+(?!type\b)[^;]*@tournaments\/server/,
    );
  });
});
