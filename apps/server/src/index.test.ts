import { describe, expect, it } from "vitest";
import * as server from "./index";

describe("PLT-009 AC1: @tournaments/server Vitest setup", () => {
  it("PLT-009 AC1: runs tests in apps/server", () => {
    expect(server).toBeDefined();
  });
});
