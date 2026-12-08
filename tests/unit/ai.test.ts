import { afterEach, describe, expect, it, vi } from "vitest";
import {
  GeminiAiProvider,
  MockAiProvider,
  generateSafeAlertSummary,
  resolveAiProvider,
  validateAiOutput,
  type AiAlertInput,
  type AiProvider,
} from "@/lib/ai";

const BASE_REORDER_INPUT: AiAlertInput = {
  sku: "A101",
  product: "Cotton T-Shirt",
  data_status: "REORDER",
  current_stock: 40,
  reorder_point: 50,
  days_of_cover: 5,
  lead_time_days: 5,
  avg_daily_sales: 8,
  safety_stock: 10,
  suggested_qty: 200,
  supplier: "Pacific Apparel Co.",
  supplier_notes: "Standard 5-day transit",
  last_updated: "2026-12-06T12:00:00.000Z",
};

describe("AI Safety Layer & Providers", () => {
  it("13. AI null supplier -> output contains 'not available', no invented supplier", async () => {
    const input: AiAlertInput = {
      ...BASE_REORDER_INPUT,
      sku: "J015",
      product: "Stainless Tumbler",
      current_stock: 18,
      reorder_point: 34,
      days_of_cover: 3,
      lead_time_days: 4,
      avg_daily_sales: 6,
      suggested_qty: 162,
      supplier: null,
      supplier_notes: null,
    };

    const result = await generateSafeAlertSummary(input, {
      provider: new MockAiProvider(),
    });

    expect(result.aiRejected).toBe(false);
    expect(result.usedFallback).toBe(false);
    expect(result.summary.toLowerCase()).toContain("not available");
    expect(result.summary).toContain("162");
  });

  it("14. AI validator rejects output with an invented quantity and falls back after retry", async () => {
    const hallucinatingProvider: AiProvider = {
      name: "hallucinating-mock",
      async summarize() {
        return [
          "A101 (Cotton T-Shirt): stock 40 vs reorder threshold 50; suggested_qty 999.",
          "Impact: 5 days of cover vs 5 day lead time (REORDER).",
          "Supplier: Pacific Apparel Co. — Standard 5-day transit.",
          "Action needed: buyer approval required.",
        ].join("\n");
      },
    };

    const result = await generateSafeAlertSummary(BASE_REORDER_INPUT, {
      provider: hallucinatingProvider,
    });

    expect(result.aiRejected).toBe(true);
    expect(result.usedFallback).toBe(true);
    expect(result.attempts).toBe(2);
    expect(result.validationErrors.some((e) => e.includes("999"))).toBe(true);
    expect(result.summary).toContain("suggested_qty 200");
  });

  it("15. AI failure/timeout -> template fallback used", async () => {
    const failingProvider: AiProvider = {
      name: "timeout-mock",
      async summarize() {
        throw new Error("Request timed out after 10000ms");
      },
    };

    const result = await generateSafeAlertSummary(BASE_REORDER_INPUT, {
      provider: failingProvider,
    });

    expect(result.usedFallback).toBe(true);
    expect(result.aiRejected).toBe(false);
    expect(result.validationErrors[0]).toContain("timed out");
    expect(result.summary).toContain("A101 (Cotton T-Shirt)");
    expect(result.summary).toContain("suggested_qty 200");
  });

  it("rejects output exceeding 60 words", () => {
    const longText = Array.from({ length: 65 }, () => "word").join(" ");
    const check = validateAiOutput(longText, BASE_REORDER_INPUT);
    expect(check.valid).toBe(false);
    expect(check.wordCount).toBe(65);
    expect(check.errors.some((e) => e.includes("exceeds maximum of 60"))).toBe(
      true
    );
  });

  it("allows simple rounding of days_of_cover", () => {
    const input: AiAlertInput = {
      ...BASE_REORDER_INPUT,
      sku: "K126",
      product: "Yoga Mat",
      current_stock: 22,
      reorder_point: 40,
      days_of_cover: 4.4,
      lead_time_days: 6,
      avg_daily_sales: 5,
      suggested_qty: 120,
      supplier: "ZenFlex Imports",
      supplier_notes: "Experienced a 4-day customs delay on last shipment",
    };

    const roundedOutput = [
      "K126 (Yoga Mat): stock 22 vs reorder threshold 40; suggested_qty 120.",
      "Impact: ~4 days of cover vs 6 day lead time (REORDER).",
      "Supplier: ZenFlex Imports — Experienced a 4-day customs delay on last shipment.",
      "Action needed: buyer approval required.",
    ].join("\n");

    const check = validateAiOutput(roundedOutput, input);
    expect(check.valid).toBe(true);
  });

  it("retries once and accepts if second attempt is valid", async () => {
    let calls = 0;
    const flakyProvider: AiProvider = {
      name: "flaky-mock",
      async summarize() {
        calls += 1;
        if (calls === 1) {
          return "Invalid output with invented number 777";
        }
        return [
          "A101 (Cotton T-Shirt): stock 40 vs reorder threshold 50; suggested_qty 200.",
          "Impact: 5 days of cover vs 5 day lead time (REORDER).",
          "Supplier: Pacific Apparel Co.",
          "Action needed: buyer approval required.",
        ].join("\n");
      },
    };

    const result = await generateSafeAlertSummary(BASE_REORDER_INPUT, {
      provider: flakyProvider,
    });
    expect(calls).toBe(2);
    expect(result.aiRejected).toBe(false);
    expect(result.usedFallback).toBe(false);
  });

  it("uses GeminiAiProvider at temperature 0.1 when GEMINI_API_KEY is configured", async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    const prevModel = process.env.GEMINI_MODEL;
    const prevProvider = process.env.AI_PROVIDER;
    process.env.GEMINI_API_KEY = "test-gemini-key";
    process.env.GEMINI_MODEL = "gemini-3.5-flash-lite";
    process.env.AI_PROVIDER = "auto";

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: [
                      "A101 (Cotton T-Shirt): stock 40 vs reorder threshold 50; suggested_qty 200.",
                      "Impact: 5 days of cover vs 5 day lead time (REORDER).",
                      "Supplier: Pacific Apparel Co. — Standard 5-day transit.",
                      "Action needed: buyer approval required.",
                    ].join("\n"),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    try {
      const provider = resolveAiProvider("auto");
      expect(provider).toBeInstanceOf(GeminiAiProvider);
      const res = await generateSafeAlertSummary(BASE_REORDER_INPUT, {
        provider,
      });
      expect(res.provider).toBe("gemini-api");
      expect(res.aiRejected).toBe(false);
      expect(res.usedFallback).toBe(false);
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
      expect(url).toContain("gemini-3.5-flash-lite");
      const payload = JSON.parse(String(init.body));
      expect(payload.generationConfig.temperature).toBe(0.1);
    } finally {
      fetchSpy.mockRestore();
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
      if (prevModel === undefined) delete process.env.GEMINI_MODEL;
      else process.env.GEMINI_MODEL = prevModel;
      if (prevProvider === undefined) delete process.env.AI_PROVIDER;
      else process.env.AI_PROVIDER = prevProvider;
    }
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});
