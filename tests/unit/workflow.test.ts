import { beforeEach, describe, expect, it, vi } from "vitest";
import type Database from "better-sqlite3";
import type { AiAlertInput, AiProvider } from "@/lib/ai";
import {
  createDatabase,
  listAlerts,
  listAuditLog,
  listPurchaseOrders,
  replaceInventoryItems,
} from "@/lib/db";
import { DEFAULT_RULES_CONFIG, type RawInventoryRow } from "@/lib/rules";
import {
  issuePurchaseOrder,
  rejectAlert,
  runInventoryWorkflow,
} from "@/lib/workflow";

function makeDbWithSample(): Database.Database {
  const db = createDatabase(":memory:");
  return db;
}

describe("10-Step Workflow, Deduplication & Approval Gate", () => {
  let db: Database.Database;

  beforeEach(() => {
    db = makeDbWithSample();
  });

  it("8. Duplicate alert: run workflow twice in 24h -> second run suppressed", async () => {
    const t1 = new Date("2026-12-06T12:00:00.000Z");
    const first = await runInventoryWorkflow(db, {
      triggerType: "manual",
      now: t1,
      config: DEFAULT_RULES_CONFIG,
    });

    // 12 sample SKUs: 4 OK (B205, F611, H803, L237), 8 exceptions
    expect(first.run.fetched_count).toBe(12);
    expect(first.run.flagged_count).toBe(8);
    expect(first.run.deduplicated_count).toBe(0);
    expect(first.run.sent_count).toBe(8);
    expect(first.createdAlerts).toHaveLength(8);

    // Run again 2 hours later (within 24h window)
    const t2 = new Date("2026-12-06T14:00:00.000Z");
    const second = await runInventoryWorkflow(db, {
      triggerType: "cron",
      now: t2,
      config: DEFAULT_RULES_CONFIG,
    });

    expect(second.run.flagged_count).toBe(8);
    expect(second.run.deduplicated_count).toBe(8);
    expect(second.run.sent_count).toBe(0);
    expect(second.createdAlerts).toHaveLength(0);
    expect(second.suppressedDuplicates.every((d) => d.reason === "suppressed_duplicate")).toBe(true);
  });

  it("9. Status change allows new alert (e.g. STOCKOUT_RISK -> REORDER)", async () => {
    const t1 = new Date("2026-12-06T12:00:00.000Z");
    const rowStockout: RawInventoryRow = {
      sku: "G702",
      product: "Wireless Mouse",
      current_stock: 50,
      avg_daily_sales: 10,
      lead_time_days: 7,
      safety_stock: -25,
      reorder_qty: null,
      supplier: "TechPeripherals Inc.",
      supplier_notes: null,
      last_updated: "2026-12-06T11:00:00.000Z",
    };
    replaceInventoryItems(db, [rowStockout]);

    const first = await runInventoryWorkflow(db, { now: t1 });
    expect(first.createdAlerts).toHaveLength(1);
    expect(first.createdAlerts[0].status).toBe("STOCKOUT_RISK");

    // Stock drops to 40 <= reorder_point 45 -> status changes to REORDER
    replaceInventoryItems(db, [{ ...rowStockout, current_stock: 40 }]);
    const t2 = new Date("2026-12-06T13:00:00.000Z");
    const second = await runInventoryWorkflow(db, { now: t2 });

    expect(second.createdAlerts).toHaveLength(1);
    expect(second.createdAlerts[0].status).toBe("REORDER");
  });

  it("allows re-alert after previous alert was rejected and DEDUPE_HOURS expired", async () => {
    const t1 = new Date("2026-12-06T12:00:00.000Z");
    const row: RawInventoryRow = {
      sku: "A101",
      product: "Cotton T-Shirt",
      current_stock: 40,
      avg_daily_sales: 8,
      lead_time_days: 5,
      safety_stock: 10,
      reorder_qty: 200,
      supplier: "Pacific Apparel Co.",
      supplier_notes: null,
      last_updated: "2026-12-06T11:00:00.000Z",
    };
    replaceInventoryItems(db, [row]);

    const first = await runInventoryWorkflow(db, { now: t1 });
    const alertId = first.createdAlerts[0].id;
    rejectAlert({ alertId, buyerName: "Maya Lin", comment: "Hold" }, db);

    // 25 hours later (> 24h DEDUPE_HOURS)
    const t2 = new Date(t1.getTime() + 25 * 60 * 60 * 1000);
    replaceInventoryItems(db, [
      { ...row, last_updated: new Date(t2.getTime() - 3600000).toISOString() },
    ]);
    const second = await runInventoryWorkflow(db, { now: t2 });
    expect(second.createdAlerts).toHaveLength(1);
  });

  it("10. Approval control: no buyer action -> no PO created", async () => {
    await runInventoryWorkflow(db, { now: new Date("2026-12-06T12:00:00.000Z") });
    expect(listAlerts(db).length).toBe(8);
    expect(listPurchaseOrders(db)).toHaveLength(0);
    expect(listAuditLog(db)).toHaveLength(0);
  });

  it("11. Approve -> PO created once, audit row written; double-click approve is idempotent", async () => {
    const res = await runInventoryWorkflow(db, {
      now: new Date("2026-12-06T12:00:00.000Z"),
    });
    const reorderAlert = res.createdAlerts.find((a) => a.sku === "A101")!;
    expect(reorderAlert).toBeDefined();

    const firstApprove = issuePurchaseOrder(
      { alertId: reorderAlert.id, buyerName: "Alex Rivera", comment: "Approved" },
      db
    );
    expect(firstApprove.alreadyApproved).toBe(false);
    expect(firstApprove.purchaseOrder.sku).toBe("A101");
    expect(firstApprove.purchaseOrder.qty).toBe(200);

    // Second approve call (simulating double-click)
    const secondApprove = issuePurchaseOrder(
      { alertId: reorderAlert.id, buyerName: "Alex Rivera", comment: "Approved" },
      db
    );
    expect(secondApprove.alreadyApproved).toBe(true);
    expect(secondApprove.purchaseOrder.po_id).toBe(
      firstApprove.purchaseOrder.po_id
    );

    expect(listPurchaseOrders(db)).toHaveLength(1);
    expect(listAuditLog(db)).toHaveLength(1);
    expect(listAuditLog(db)[0].po_id).toBe(firstApprove.purchaseOrder.po_id);
  });

  it("12. Reject -> logged in audit trail, no PO created", async () => {
    const res = await runInventoryWorkflow(db, {
      now: new Date("2026-12-06T12:00:00.000Z"),
    });
    const reorderAlert = res.createdAlerts.find((a) => a.sku === "E520")!;

    const rejected = rejectAlert(
      {
        alertId: reorderAlert.id,
        buyerName: "Jordan Patel",
        comment: "Overstock in regional warehouse",
      },
      db
    );

    expect(rejected.alert.decision).toBe("rejected");
    expect(listPurchaseOrders(db)).toHaveLength(0);
    const audit = listAuditLog(db);
    expect(audit).toHaveLength(1);
    expect(audit[0].sku).toBe("E520");
    expect(audit[0].decision).toBe("rejected");
    expect(audit[0].po_id).toBeNull();
  });

  it("16. Prompt never receives data for SKUs that are not exceptions", async () => {
    const seenSkus: string[] = [];
    const spyProvider: AiProvider = {
      name: "spy-mock",
      async summarize(_sys, _user, input: AiAlertInput) {
        seenSkus.push(input.sku);
        const supplier = input.supplier ?? "not available";
        if (input.data_status === "DATA_ERROR" || input.data_status === "STALE_DATA") {
          return `${input.sku} (${input.product}): stock ${input.current_stock ?? "not available"} vs reorder threshold ${input.reorder_point ?? "not available"}.\nData unreliable (${input.data_status}).\nSupplier: ${supplier}.\nAction needed: buyer approval required.`;
        }
        return `${input.sku} (${input.product}): stock ${input.current_stock} vs reorder threshold ${input.reorder_point}; suggested_qty ${input.suggested_qty}.\nImpact: ${input.days_of_cover} days of cover vs ${input.lead_time_days} day lead time.\nSupplier: ${supplier}.\nAction needed: buyer approval required.`;
      },
    };
    const spy = vi.spyOn(spyProvider, "summarize");

    await runInventoryWorkflow(db, {
      now: new Date("2026-12-06T12:00:00.000Z"),
      aiProvider: spyProvider,
    });

    expect(spy).toHaveBeenCalledTimes(8);
    // OK SKUs in sample dataset: B205, F611, H803, L237
    expect(seenSkus).not.toContain("B205");
    expect(seenSkus).not.toContain("F611");
    expect(seenSkus).not.toContain("H803");
    expect(seenSkus).not.toContain("L237");
    expect(seenSkus.sort()).toEqual([
      "A101",
      "C310",
      "D412",
      "E520",
      "G702",
      "I904",
      "J015",
      "K126",
    ]);
  });
});
