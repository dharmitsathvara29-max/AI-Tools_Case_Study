import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_RULES_CONFIG,
  computeDaysOfCover,
  computeReorderPoint,
  computeSuggestedQty,
  evaluateInventoryBatch,
  evaluateSkuStatus,
  parseInventoryCsv,
  type RawInventoryRow,
} from "@/lib/rules";

const NOW = new Date("2026-12-06T14:00:00.000Z");

function makeRow(overrides: Partial<RawInventoryRow> = {}): RawInventoryRow {
  return {
    sku: "T100",
    product: "Test Item",
    current_stock: 100,
    avg_daily_sales: 5,
    lead_time_days: 5,
    safety_stock: 10,
    reorder_qty: null,
    supplier: "Acme Supply",
    supplier_notes: "On schedule",
    last_updated: "2026-12-06T12:00:00.000Z",
    ...overrides,
  };
}

describe("Deterministic Inventory Rules Engine", () => {
  it("1. Threshold exact match -> REORDER", () => {
    // reorder_point = (5 * 5) + 10 = 35
    const row = makeRow({ sku: "E520", current_stock: 35 });
    const res = evaluateSkuStatus(row, DEFAULT_RULES_CONFIG, NOW);
    expect(res.reorder_point).toBe(35);
    expect(res.status).toBe("REORDER");
    expect(res.alert_type).toBe("approval_required");
    expect(res.is_exception).toBe(true);
    expect(res.suggested_qty).toBe(115); // ceil(30*5 - 35) = 115
  });

  it("2. Above threshold -> OK (no alert)", () => {
    const row = makeRow({ sku: "F611", current_stock: 36 });
    const res = evaluateSkuStatus(row, DEFAULT_RULES_CONFIG, NOW);
    expect(res.reorder_point).toBe(35);
    expect(res.days_of_cover).toBe(7.2);
    expect(res.status).toBe("OK");
    expect(res.alert_type).toBeNull();
    expect(res.is_exception).toBe(false);
    expect(res.suggested_qty).toBeNull();
  });

  it("3. Missing stock -> DATA_ERROR, no AI impact estimate", () => {
    const row = makeRow({ sku: "C310", current_stock: null });
    const res = evaluateSkuStatus(row, DEFAULT_RULES_CONFIG, NOW);
    expect(res.status).toBe("DATA_ERROR");
    expect(res.alert_type).toBe("data_quality_warning");
    expect(res.days_of_cover).toBeNull();
    expect(res.suggested_qty).toBeNull();
    expect(res.is_exception).toBe(true);
  });

  it("4. Negative stock -> DATA_ERROR", () => {
    const row = makeRow({ sku: "I904", current_stock: -5 });
    const res = evaluateSkuStatus(row, DEFAULT_RULES_CONFIG, NOW);
    expect(res.status).toBe("DATA_ERROR");
    expect(res.alert_type).toBe("data_quality_warning");
    expect(res.days_of_cover).toBeNull();
    expect(res.suggested_qty).toBeNull();
  });

  it("5. Stale update (>48h) -> STALE_DATA (precedes REORDER)", () => {
    const row = makeRow({
      sku: "D412",
      current_stock: 25,
      avg_daily_sales: 4,
      lead_time_days: 5,
      safety_stock: 10,
      last_updated: "2026-12-01T12:00:00.000Z", // 5 days old
    });
    const res = evaluateSkuStatus(row, DEFAULT_RULES_CONFIG, NOW);
    expect(res.status).toBe("STALE_DATA");
    expect(res.alert_type).toBe("data_quality_warning");
    expect(res.days_of_cover).toBeNull();
    expect(res.suggested_qty).toBeNull();
  });

  it("6. Zero sales rate -> no divide-by-zero, days_of_cover null", () => {
    const row = makeRow({
      sku: "H803",
      current_stock: 20,
      avg_daily_sales: 0,
      lead_time_days: 6,
      safety_stock: 5,
    });
    const res = evaluateSkuStatus(row, DEFAULT_RULES_CONFIG, NOW);
    expect(res.days_of_cover).toBeNull();
    expect(res.reorder_point).toBe(5);
    expect(res.status).toBe("OK");
  });

  it("7. Stockout risk path (above threshold but cover < lead time)", () => {
    // reorder_point = (10 * 7) + (-25) = 45; current_stock = 50 > 45; days_of_cover = 5 < 7
    const row = makeRow({
      sku: "G702",
      current_stock: 50,
      avg_daily_sales: 10,
      lead_time_days: 7,
      safety_stock: -25,
    });
    const res = evaluateSkuStatus(row, DEFAULT_RULES_CONFIG, NOW);
    expect(res.reorder_point).toBe(45);
    expect(res.days_of_cover).toBe(5);
    expect(res.status).toBe("STOCKOUT_RISK");
    expect(res.alert_type).toBe("approval_required");
    expect(res.suggested_qty).toBe(250);
  });

  it("evaluates all 12 rows from /data/inventory.csv accurately", () => {
    const csvPath = path.join(process.cwd(), "data", "inventory.csv");
    const csv = fs.readFileSync(csvPath, "utf-8");
    const parsed = parseInventoryCsv(csv);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows).toHaveLength(12);

    const evaluated = evaluateInventoryBatch(
      parsed.rows,
      DEFAULT_RULES_CONFIG,
      NOW
    );
    const bySku = Object.fromEntries(evaluated.map((r) => [r.sku, r.status]));

    expect(bySku).toEqual({
      A101: "REORDER",
      B205: "OK",
      C310: "DATA_ERROR",
      D412: "STALE_DATA",
      E520: "REORDER",
      F611: "OK",
      G702: "STOCKOUT_RISK",
      H803: "OK",
      I904: "DATA_ERROR",
      J015: "REORDER",
      K126: "REORDER",
      L237: "OK",
    });
  });

  it("respects fixed supplier reorder_qty when present", () => {
    expect(
      computeSuggestedQty({
        currentStock: 40,
        avgDailySales: 8,
        reorderQty: 200,
        targetStockDays: 30,
      })
    ).toBe(200);
    expect(computeReorderPoint(8, 5, 10)).toBe(50);
    expect(computeDaysOfCover(40, 8)).toBe(5);
  });
});
