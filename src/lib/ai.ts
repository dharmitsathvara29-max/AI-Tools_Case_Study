import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

export const MAX_SUMMARY_WORDS = 60;
export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

export const AiAlertInputSchema = z.object({
  sku: z.string().min(1),
  product: z.string().min(1),
  data_status: z.enum(["DATA_ERROR", "STALE_DATA", "REORDER", "STOCKOUT_RISK"]),
  current_stock: z.number().finite().nullable(),
  reorder_point: z.number().finite().nullable(),
  days_of_cover: z.number().finite().nullable(),
  lead_time_days: z.number().finite().nullable(),
  avg_daily_sales: z.number().finite().nullable(),
  safety_stock: z.number().finite().nullable(),
  suggested_qty: z.number().finite().nullable(),
  supplier: z.string().nullable(),
  supplier_notes: z.string().nullable(),
  last_updated: z.string().nullable(),
});

export type AiAlertInput = z.infer<typeof AiAlertInputSchema>;

export interface AiValidationResult {
  valid: boolean;
  errors: string[];
  wordCount: number;
  extractedNumbers: number[];
}

export interface AiProvider {
  readonly name: string;
  summarize(systemPrompt: string, userMessage: string, input: AiAlertInput): Promise<string>;
}

export interface AiSummaryResult {
  summary: string;
  provider: string;
  usedFallback: boolean;
  aiRejected: boolean;
  validationErrors: string[];
  attempts: number;
}

const PROMPT_PATH = path.join(process.cwd(), "prompts", "alert_summary.md");

export function loadAlertPrompt(customPath: string = PROMPT_PATH): string {
  const raw = fs.readFileSync(/*turbopackIgnore: true*/ customPath, "utf-8");
  const marker = "\nUSER:\n";
  const idx = raw.indexOf(marker);
  const sys = idx === -1 ? raw : raw.slice(0, idx);
  return sys.replace(/^SYSTEM:\s*/i, "").trim();
}

export function extractNumbersFromText(text: string, sku?: string): number[] {
  let cleaned = text;
  if (sku?.trim()) {
    const escaped = sku.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    cleaned = cleaned.replace(new RegExp(escaped, "gi"), " ");
  }
  const numbers: number[] = [];
  for (const m of cleaned.matchAll(/(?:^|[^\w.])(-?\d+(?:\.\d+)?)/g)) {
    const num = Number(m[1]);
    if (Number.isFinite(num)) numbers.push(num);
  }
  return numbers;
}

/**
 * Code-level safety validator:
 * enforces <= 60 words, grounded numbers, exact suggested_qty, supplier match,
 * and unreliable-data warning on DATA_ERROR/STALE_DATA.
 */
export function validateAiOutput(output: string, input: AiAlertInput): AiValidationResult {
  const errors: string[] = [];
  const trimmed = output.trim();
  const wordCount = trimmed ? trimmed.split(/\s+/).length : 0;

  if (wordCount === 0) errors.push("AI output is empty.");
  if (wordCount > MAX_SUMMARY_WORDS) {
    errors.push(`Word count (${wordCount}) exceeds maximum of ${MAX_SUMMARY_WORDS} words.`);
  }

  const allowed = new Set<number>();
  for (const val of [
    input.current_stock,
    input.reorder_point,
    input.days_of_cover,
    input.lead_time_days,
    input.avg_daily_sales,
    input.safety_stock,
    input.suggested_qty,
  ]) {
    if (val !== null && Number.isFinite(val)) allowed.add(val);
  }
  if (input.days_of_cover !== null && Number.isFinite(input.days_of_cover)) {
    allowed.add(Math.round(input.days_of_cover));
    allowed.add(Math.floor(input.days_of_cover));
    allowed.add(Math.ceil(input.days_of_cover));
    allowed.add(Number(input.days_of_cover.toFixed(1)));
    allowed.add(Number(input.days_of_cover.toFixed(2)));
  }
  for (const field of [input.product, input.supplier, input.supplier_notes]) {
    if (field) {
      for (const n of extractNumbersFromText(field, input.sku)) allowed.add(n);
    }
  }

  const extractedNumbers = extractNumbersFromText(trimmed, input.sku);
  for (const num of extractedNumbers) {
    if (!allowed.has(num)) {
      errors.push(`Unverified number "${num}" in AI output is not grounded in input JSON.`);
    }
  }

  if (input.suggested_qty !== null) {
    if (!extractedNumbers.includes(input.suggested_qty)) {
      errors.push(`AI output missing exact suggested_qty (${input.suggested_qty}).`);
    }
    for (const m of trimmed.matchAll(/suggested_qty\s*[:=]?\s*(-?\d+(?:\.\d+)?)/gi)) {
      if (Number(m[1]) !== input.suggested_qty) {
        errors.push(`AI output suggested_qty (${m[1]}) does not match input (${input.suggested_qty}).`);
      }
    }
  } else {
    const fabricated = trimmed.match(/suggested_qty\s*[:=]?\s*(-?\d+(?:\.\d+)?)/i);
    if (fabricated) {
      errors.push(`AI output fabricated suggested_qty (${fabricated[1]}) when input is null.`);
    }
  }

  const lower = trimmed.toLowerCase();
  if (input.supplier?.trim()) {
    if (!lower.includes(input.supplier.trim().toLowerCase())) {
      errors.push(`AI output missing exact supplier name "${input.supplier}".`);
    }
  } else if (!lower.includes("not available")) {
    errors.push('Supplier is null, so AI output must contain "not available".');
  }

  if ((input.data_status === "DATA_ERROR" || input.data_status === "STALE_DATA") && !lower.includes("unreliable")) {
    errors.push(`Status is ${input.data_status}; output must state that data is unreliable.`);
  }

  return { valid: errors.length === 0, errors, wordCount, extractedNumbers };
}

export function buildDeterministicSummary(input: AiAlertInput): string {
  const stock = input.current_stock !== null ? String(input.current_stock) : "not available";
  const threshold = input.reorder_point !== null ? String(input.reorder_point) : "not available";
  const supplier = input.supplier?.trim() || "not available";
  const notes = input.supplier_notes?.trim() ? ` — ${input.supplier_notes.trim()}` : "";

  if (input.data_status === "DATA_ERROR" || input.data_status === "STALE_DATA") {
    return [
      `${input.sku} (${input.product}): stock ${stock} vs reorder threshold ${threshold}.`,
      `Data unreliable (${input.data_status}); operational impact and suggested_qty not available.`,
      `Supplier: ${supplier}${notes}.`,
      "Action needed: buyer approval required.",
    ].join("\n");
  }

  const cover = input.days_of_cover !== null ? `${input.days_of_cover} days of cover` : "days of cover not available";
  const lead = input.lead_time_days !== null ? `${input.lead_time_days} day lead time` : "lead time not available";
  const qty = input.suggested_qty !== null ? String(input.suggested_qty) : "not available";

  return [
    `${input.sku} (${input.product}): stock ${stock} vs reorder threshold ${threshold}; suggested_qty ${qty}.`,
    `Impact: ${cover} vs ${lead} (${input.data_status}).`,
    `Supplier: ${supplier}${notes}.`,
    "Action needed: buyer approval required.",
  ].join("\n");
}

export class MockAiProvider implements AiProvider {
  public readonly name = "deterministic-mock";
  async summarize(_sys: string, _user: string, input: AiAlertInput): Promise<string> {
    return buildDeterministicSummary(input);
  }
}

export class GeminiAiProvider implements AiProvider {
  public readonly name = "gemini-api";
  private readonly apiKey: string;
  private readonly model: string;

  constructor(
    apiKey: string,
    model: string = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL
  ) {
    this.apiKey = apiKey;
    this.model = model;
  }

  async summarize(systemPrompt: string, userMessage: string): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    const generationConfig: Record<string, unknown> = { temperature: 0.1, maxOutputTokens: 300 };
    if (this.model.startsWith("gemini-2.5")) {
      generationConfig.thinkingConfig = { thinkingBudget: 0 };
    }

    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: "user", parts: [{ text: userMessage }] }],
          generationConfig,
        }),
      });
      if (!res.ok) {
        const body = await res.text();
        throw new Error(`Gemini API HTTP ${res.status}: ${body.slice(0, 200)}`);
      }
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const raw = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("").trim();
      if (!raw) throw new Error("Gemini API returned empty content.");
      return raw.replace(/^```[a-zA-Z]*\n?/m, "").replace(/\n?```$/m, "").trim();
    } finally {
      clearTimeout(timer);
    }
  }
}

export function resolveAiProvider(mode: "auto" | "mock" = "auto"): AiProvider {
  const envMode = (process.env.AI_PROVIDER ?? "auto").toLowerCase();
  if (mode === "mock" || envMode === "mock") return new MockAiProvider();
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) return new GeminiAiProvider(geminiKey);
  return new MockAiProvider();
}

export function getAiRuntimeStatus() {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const geminiModel = process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const provider = resolveAiProvider("auto");
  return {
    hasGeminiKey: Boolean(geminiKey),
    geminiModel,
    activeProviderName: provider.name,
  };
}

export async function generateSafeAlertSummary(
  rawInput: AiAlertInput,
  options?: { provider?: AiProvider; promptPath?: string }
): Promise<AiSummaryResult> {
  const input = AiAlertInputSchema.parse(rawInput);
  const systemPrompt = loadAlertPrompt(options?.promptPath);
  const userMessage = JSON.stringify(input, null, 2);
  const provider = options?.provider ?? resolveAiProvider();

  const validationErrors: string[] = [];
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const output = await provider.summarize(systemPrompt, userMessage, input);
      const check = validateAiOutput(output, input);
      if (check.valid) {
        return {
          summary: output.trim(),
          provider: provider.name,
          usedFallback: false,
          aiRejected: false,
          validationErrors: [],
          attempts: attempt,
        };
      }
      validationErrors.push(...check.errors.map((e) => `Attempt ${attempt}: ${e}`));
    } catch (err) {
      validationErrors.push(
        `Attempt ${attempt} error: ${err instanceof Error ? err.message : String(err)}`
      );
      return {
        summary: buildDeterministicSummary(input),
        provider: `${provider.name} -> template-fallback`,
        usedFallback: true,
        aiRejected: false,
        validationErrors,
        attempts: attempt,
      };
    }
  }

  return {
    summary: buildDeterministicSummary(input),
    provider: `${provider.name} -> template-fallback`,
    usedFallback: true,
    aiRejected: true,
    validationErrors,
    attempts: 2,
  };
}
