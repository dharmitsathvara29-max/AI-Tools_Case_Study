import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

export type InventoryStatus =
  | "DATA_ERROR"
  | "STALE_DATA"
  | "REORDER"
  | "STOCKOUT_RISK"
  | "OK";

export type AlertType = "approval_required" | "data_quality_warning";

export interface RulesConfig {
  STALE_HOURS: number;
  DEDUPE_HOURS: number;
  target_stock_days: number;
  cron_schedule: string;
}

export const DEFAULT_RULES_CONFIG: RulesConfig = {
  STALE_HOURS: 48,
  DEDUPE_HOURS: 24,
  target_stock_days: 30,
  cron_schedule: "0 * * * *",
};

export interface RawInventoryRow {
  sku: string;
  product: string;
  current_stock: number | null;
  avg_daily_sales: number | null;
  lead_time_days: number | null;
  safety_stock: number | null;
  reorder_qty: number | null;
  supplier: string | null;
  supplier_notes: string | null;
  last_updated: string | null;
}

export interface EvaluatedInventoryRow extends RawInventoryRow {
  reorder_point: number | null;
  days_of_cover: number | null;
  suggested_qty: number | null;
  status: InventoryStatus;
  alert_type: AlertType | null;
  validation_errors: string[];
  is_exception: boolean;
}

export const RulesConfigSchema = z.object({
  STALE_HOURS: z.number().finite().positive().max(8760),
  DEDUPE_HOURS: z.number().finite().nonnegative().max(8760),
  target_stock_days: z.number().finite().positive().max(365),
  cron_schedule: z.string().min(5).max(100),
});

export function loadRulesConfig(
  customPath: string = path.join(process.cwd(), "config", "rules.config.json")
): RulesConfig {
  try {
    if (!fs.existsSync(/*turbopackIgnore: true*/ customPath)) {
      return { ...DEFAULT_RULES_CONFIG };
    }
    const raw = JSON.parse(
      fs.readFileSync(/*turbopackIgnore: true*/ customPath, "utf-8")
    );
    const parsed = RulesConfigSchema.safeParse(raw);
    return parsed.success ? parsed.data : { ...DEFAULT_RULES_CONFIG };
  } catch {
    return { ...DEFAULT_RULES_CONFIG };
  }
}

/** reorder_point = (avg_daily_sales * lead_time_days) + safety_stock */
export function computeReorderPoint(
  avgDailySales: number,
  leadTimeDays: number,
  safetyStock: number
): number {
  return Math.round((avgDailySales * leadTimeDays + safetyStock) * 100) / 100;
}

/** days_of_cover = current_stock / avg_daily_sales (null if sales <= 0) */
export function computeDaysOfCover(
  currentStock: number,
  avgDailySales: number
): number | null {
  if (!Number.isFinite(currentStock) || !Number.isFinite(avgDailySales) || avgDailySales <= 0) {
    return null;
  }
  return Math.round((currentStock / avgDailySales) * 100) / 100;
}

/** suggested_qty = fixed supplier reorder_qty or ceil(target_stock_days * sales - stock) */
export function computeSuggestedQty(params: {
  currentStock: number;
  avgDailySales: number;
  reorderQty: number | null;
  targetStockDays: number;
}): number {
  const { currentStock, avgDailySales, reorderQty, targetStockDays } = params;
  if (reorderQty !== null && Number.isFinite(reorderQty) && reorderQty > 0) {
    return Math.ceil(reorderQty);
  }
  return Math.max(0, Math.ceil(targetStockDays * avgDailySales - currentStock));
}

export function validateInventoryRow(
  row: RawInventoryRow,
  staleHours: number,
  now: Date = new Date()
): { dataErrors: string[]; staleError: string | null } {
  const dataErrors: string[] = [];

  if (!row.sku?.trim()) dataErrors.push("Missing SKU");
  if (!row.product?.trim()) dataErrors.push("Missing product name");

  if (row.current_stock === null || !Number.isFinite(row.current_stock)) {
    dataErrors.push("current_stock is missing or invalid");
  } else if (row.current_stock < 0) {
    dataErrors.push(`current_stock cannot be negative (${row.current_stock})`);
  }

  if (row.avg_daily_sales === null || !Number.isFinite(row.avg_daily_sales)) {
    dataErrors.push("avg_daily_sales is missing or invalid");
  } else if (row.avg_daily_sales < 0) {
    dataErrors.push(`avg_daily_sales cannot be negative (${row.avg_daily_sales})`);
  }

  if (row.lead_time_days === null || !Number.isFinite(row.lead_time_days)) {
    dataErrors.push("lead_time_days is missing or invalid");
  } else if (row.lead_time_days < 0) {
    dataErrors.push(`lead_time_days cannot be negative (${row.lead_time_days})`);
  }

  if (row.safety_stock !== null && !Number.isFinite(row.safety_stock)) {
    dataErrors.push("safety_stock is invalid");
  }
  if (row.reorder_qty !== null && (!Number.isFinite(row.reorder_qty) || row.reorder_qty < 0)) {
    dataErrors.push("reorder_qty must be a non-negative number");
  }

  let staleError: string | null = null;
  if (!row.last_updated?.trim()) {
    staleError = "last_updated timestamp is missing";
  } else {
    const parsedMs = Date.parse(row.last_updated);
    if (Number.isNaN(parsedMs)) {
      staleError = `last_updated timestamp is invalid (${row.last_updated})`;
    } else {
      const ageHours = (now.getTime() - parsedMs) / 3_600_000;
      if (ageHours > staleHours) {
        staleError = `last_updated is ${Math.round(ageHours * 10) / 10}h old (exceeds ${staleHours}h threshold)`;
      }
    }
  }

  return { dataErrors, staleError };
}

/**
 * Deterministic status precedence (first match wins):
 * DATA_ERROR -> STALE_DATA -> REORDER -> STOCKOUT_RISK -> OK
 */
export function evaluateSkuStatus(
  row: RawInventoryRow,
  config: Pick<RulesConfig, "STALE_HOURS" | "target_stock_days"> = DEFAULT_RULES_CONFIG,
  now: Date = new Date()
): EvaluatedInventoryRow {
  const { dataErrors, staleError } = validateInventoryRow(row, config.STALE_HOURS, now);

  const hasValidRates =
    row.avg_daily_sales !== null &&
    Number.isFinite(row.avg_daily_sales) &&
    row.avg_daily_sales >= 0 &&
    row.lead_time_days !== null &&
    Number.isFinite(row.lead_time_days) &&
    row.lead_time_days >= 0;

  const safety = row.safety_stock !== null && Number.isFinite(row.safety_stock) ? row.safety_stock : 0;
  const reorderPoint = hasValidRates
    ? computeReorderPoint(row.avg_daily_sales as number, row.lead_time_days as number, safety)
    : null;

  const hasValidStock =
    row.current_stock !== null && Number.isFinite(row.current_stock) && row.current_stock >= 0;

  const rawCover =
    hasValidStock && hasValidRates
      ? computeDaysOfCover(row.current_stock as number, row.avg_daily_sales as number)
      : null;

  let status: InventoryStatus = "OK";
  let alertType: AlertType | null = null;
  let suggestedQty: number | null = null;
  let daysOfCover: number | null = rawCover;
  const validationErrors = [...dataErrors];

  if (dataErrors.length > 0) {
    status = "DATA_ERROR";
    alertType = "data_quality_warning";
    daysOfCover = null;
  } else if (staleError !== null) {
    status = "STALE_DATA";
    alertType = "data_quality_warning";
    validationErrors.push(staleError);
    daysOfCover = null;
  } else if (reorderPoint !== null && (row.current_stock as number) <= reorderPoint) {
    status = "REORDER";
    alertType = "approval_required";
    suggestedQty = computeSuggestedQty({
      currentStock: row.current_stock as number,
      avgDailySales: row.avg_daily_sales as number,
      reorderQty: row.reorder_qty,
      targetStockDays: config.target_stock_days,
    });
  } else if (daysOfCover !== null && daysOfCover < (row.lead_time_days as number)) {
    status = "STOCKOUT_RISK";
    alertType = "approval_required";
    suggestedQty = computeSuggestedQty({
      currentStock: row.current_stock as number,
      avgDailySales: row.avg_daily_sales as number,
      reorderQty: row.reorder_qty,
      targetStockDays: config.target_stock_days,
    });
  }

  return {
    ...row,
    reorder_point: reorderPoint,
    days_of_cover: daysOfCover,
    suggested_qty: suggestedQty,
    status,
    alert_type: alertType,
    validation_errors: validationErrors,
    is_exception: status !== "OK",
  };
}

export function evaluateInventoryBatch(
  rows: RawInventoryRow[],
  config: Pick<RulesConfig, "STALE_HOURS" | "target_stock_days"> = DEFAULT_RULES_CONFIG,
  now: Date = new Date()
): EvaluatedInventoryRow[] {
  return rows.map((row) => evaluateSkuStatus(row, config, now));
}

export const REQUIRED_CSV_COLUMNS = [
  "sku",
  "product",
  "current_stock",
  "avg_daily_sales",
  "lead_time_days",
  "safety_stock",
  "reorder_qty",
  "supplier",
  "supplier_notes",
  "last_updated",
] as const;

function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      fields.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

function parseNullableNumber(val: string | undefined): number | null {
  const trimmed = val?.trim() ?? "";
  if (!trimmed || trimmed.toLowerCase() === "null" || trimmed.toLowerCase() === "nan") {
    return null;
  }
  const num = Number(trimmed);
  return Number.isFinite(num) ? num : Number.NaN;
}

function parseNullableString(val: string | undefined): string | null {
  const trimmed = val?.trim() ?? "";
  return !trimmed || trimmed.toLowerCase() === "null" ? null : trimmed;
}

export function parseInventoryCsv(csvText: string): {
  rows: RawInventoryRow[];
  errors: string[];
} {
  const lines = csvText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .filter((l) => l.trim().length > 0);

  if (lines.length < 2) {
    return { rows: [], errors: ["CSV must contain a header row and at least one data row."] };
  }

  const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase());
  const missing = REQUIRED_CSV_COLUMNS.filter((c) => !headers.includes(c));
  if (missing.length > 0) {
    return { rows: [], errors: [`Missing required CSV columns: ${missing.join(", ")}`] };
  }

  const idx = Object.fromEntries(headers.map((h, i) => [h, i])) as Record<string, number>;
  const rows: RawInventoryRow[] = [];
  const errors: string[] = [];

  for (let i = 1; i < lines.length; i += 1) {
    const cells = parseCsvLine(lines[i]);
    const sku = cells[idx.sku]?.trim() ?? "";
    const product = cells[idx.product]?.trim() ?? "";
    if (!sku || !product) {
      errors.push(`Row ${i + 1}: missing sku or product.`);
      continue;
    }
    rows.push({
      sku,
      product,
      current_stock: parseNullableNumber(cells[idx.current_stock]),
      avg_daily_sales: parseNullableNumber(cells[idx.avg_daily_sales]),
      lead_time_days: parseNullableNumber(cells[idx.lead_time_days]),
      safety_stock: parseNullableNumber(cells[idx.safety_stock]),
      reorder_qty: parseNullableNumber(cells[idx.reorder_qty]),
      supplier: parseNullableString(cells[idx.supplier]),
      supplier_notes: parseNullableString(cells[idx.supplier_notes]),
      last_updated: parseNullableString(cells[idx.last_updated]),
    });
  }

  return { rows, errors };
}
