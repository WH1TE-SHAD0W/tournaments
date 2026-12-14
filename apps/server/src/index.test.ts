import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";

describe("PLT-009 AC1: @tournaments/server Vitest setup", () => {
  it("PLT-009 AC1: runs tests in apps/server", () => {
    expect(createApp).toBeTypeOf("function");
  });
});
