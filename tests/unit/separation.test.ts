import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("Architectural Separation: Rules vs AI", () => {
  it("enforces zero AI imports in /src/lib/rules", () => {
    const content = fs.readFileSync(
      path.join(process.cwd(), "src", "lib", "rules.ts"),
      "utf-8"
    );
    expect(content).not.toMatch(/from\s+["'][^"']*\/ai/);
    expect(content).not.toMatch(/from\s+["']\.\/ai/);
  });

  it("enforces zero Rules imports in /src/lib/ai", () => {
    const content = fs.readFileSync(
      path.join(process.cwd(), "src", "lib", "ai.ts"),
      "utf-8"
    );
    expect(content).not.toMatch(/from\s+["'][^"']*\/rules/);
    expect(content).not.toMatch(/from\s+["']\.\/rules/);
  });
});
