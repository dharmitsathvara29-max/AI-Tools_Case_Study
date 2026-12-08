import crypto from "node:crypto";
import type Database from "better-sqlite3";
import cron, { type ScheduledTask } from "node-cron";
import { generateSafeAlertSummary, type AiAlertInput, type AiProvider } from "./ai";
import {
  getAlertById,
  getDb,
  listInventoryItems,
  listWorkflowRuns,
  seedInventoryIfEmpty,
  type AlertRecord,
  type AuditLogRecord,
  type PurchaseOrderRecord,
  type WorkflowRunRecord,
} from "./db";
import {
  evaluateInventoryBatch,
  loadRulesConfig,
  type EvaluatedInventoryRow,
  type RulesConfig,
} from "./rules";

export const PIPELINE_STEPS = [
  { step: 1, name: "Schedule trigger", actor: "RULE", description: "Hourly node-cron trigger or manual Run Check Now" },
  { step: 2, name: "Fetch inventory", actor: "RULE", description: "Load SKU catalog from SQLite (seeded from CSV)" },
  { step: 3, name: "Validate each row", actor: "RULE", description: "Check missing/negative numbers and stale timestamps" },
  { step: 4, name: "Calculate status", actor: "RULE", description: "Compute reorder_point, days_of_cover, suggested_qty" },
  { step: 5, name: "Deduplicate alerts", actor: "RULE", description: "Suppress open pending or within-24h duplicate alerts" },
  { step: 6, name: "AI summary", actor: "AI", description: "Summarize exception SKUs only via /prompts/alert_summary.md" },
  { step: 7, name: "Notify", actor: "RULE", description: "Save in-app alert + Slack/email payload preview" },
  { step: 8, name: "Approval gate", actor: "HUMAN", description: "Buyer approves or rejects before any PO is issued" },
  { step: 9, name: "Log decision", actor: "RULE", description: "Write immutable entry to append-only audit_log" },
  { step: 10, name: "Issue PO", actor: "RULE", description: "Create idempotent purchase order ONLY after approval" },
] as const;

export function deduplicateAlerts(
  flaggedRows: EvaluatedInventoryRow[],
  db: Database.Database,
  config: RulesConfig,
  now: Date = new Date()
) {
  const existingStmt = db.prepare(
    "SELECT id, decision, created_at FROM alerts WHERE sku = ? AND status = ? ORDER BY created_at DESC LIMIT 1"
  );
  const toAlert: EvaluatedInventoryRow[] = [];
  const suppressedDuplicates: Array<{ sku: string; status: string; reason: string }> = [];

  for (const row of flaggedRows) {
    const existing = existingStmt.get(row.sku, row.status) as
      | { id: string; decision: string; created_at: string }
      | undefined;

    if (!existing) {
      toAlert.push(row);
      continue;
    }

    const ageHours = (now.getTime() - Date.parse(existing.created_at)) / 3_600_000;
    if (existing.decision === "pending" || (Number.isFinite(ageHours) && ageHours <= config.DEDUPE_HOURS)) {
      suppressedDuplicates.push({ sku: row.sku, status: row.status, reason: "suppressed_duplicate" });
      continue;
    }

    toAlert.push(row);
  }

  return { toAlert, suppressedDuplicates };
}

export async function summarizeExceptions(
  candidates: EvaluatedInventoryRow[],
  options?: { provider?: AiProvider; promptPath?: string }
) {
  const exceptions = candidates.filter((r) => r.is_exception && r.status !== "OK");
  return Promise.all(
    exceptions.map(async (row) => {
      const input: AiAlertInput = {
        sku: row.sku,
        product: row.product,
        data_status: row.status as AiAlertInput["data_status"],
        current_stock: row.current_stock,
        reorder_point: row.reorder_point,
        days_of_cover: row.days_of_cover,
        lead_time_days: row.lead_time_days,
        avg_daily_sales: row.avg_daily_sales,
        safety_stock: row.safety_stock,
        suggested_qty: row.suggested_qty,
        supplier: row.supplier,
        supplier_notes: row.supplier_notes,
        last_updated: row.last_updated,
      };
      const aiResult = await generateSafeAlertSummary(input, options);
      return { row, aiResult };
    })
  );
}

function buildNotificationPayload(alertId: string, row: EvaluatedInventoryRow, aiSummary: string) {
  const isApproval = row.alert_type === "approval_required";
  return {
    channel: isApproval ? "#inventory-buyers" : "#inventory-data-ops",
    alert_id: alertId,
    status: row.status,
    slack_message: `[${row.status}] ${row.sku} — ${row.product}\n${aiSummary}`,
    email_subject: `[Inventory ${row.status}] ${row.sku} - ${row.product}`,
  };
}

export async function runInventoryWorkflow(
  db: Database.Database,
  options?: {
    triggerType?: "manual" | "cron";
    now?: Date;
    config?: RulesConfig;
    aiProvider?: AiProvider;
    promptPath?: string;
  }
): Promise<{
  run: WorkflowRunRecord;
  createdAlerts: AlertRecord[];
  suppressedDuplicates: Array<{ sku: string; status: string; reason: string }>;
}> {
  const now = options?.now ?? new Date();
  const config = options?.config ?? loadRulesConfig();
  const triggerType = options?.triggerType ?? "manual";
  const runId = `RUN-${now.toISOString().slice(0, 10).replace(/-/g, "")}-${crypto.randomUUID().slice(0, 8)}`;

  seedInventoryIfEmpty(db, now);
  const rawRows = listInventoryItems(db);
  const evaluated = evaluateInventoryBatch(rawRows, config, now);
  const flagged = evaluated.filter((r) => r.is_exception);
  const { toAlert, suppressedDuplicates } = deduplicateAlerts(flagged, db, config, now);
  const summarized = await summarizeExceptions(toAlert, {
    provider: options?.aiProvider,
    promptPath: options?.promptPath,
  });

  const completedAt = new Date().toISOString();
  const createdAlerts: AlertRecord[] = [];

  const insertAlert = db.prepare(`
    INSERT INTO alerts (
      id, run_id, sku, product, status, alert_type, current_stock, reorder_point,
      days_of_cover, lead_time_days, suggested_qty, supplier, validation_errors_json,
      ai_summary, ai_provider, ai_rejected, ai_validation_error, notification_payload_json,
      decision, created_at
    ) VALUES (
      @id, @run_id, @sku, @product, @status, @alert_type, @current_stock, @reorder_point,
      @days_of_cover, @lead_time_days, @suggested_qty, @supplier, @validation_errors_json,
      @ai_summary, @ai_provider, @ai_rejected, @ai_validation_error, @notification_payload_json,
      'pending', @created_at
    )
  `);

  const insertRun = db.prepare(`
    INSERT INTO workflow_runs (
      id, trigger_type, started_at, completed_at, fetched_count, validated_count,
      flagged_count, deduplicated_count, summarized_count, sent_count, suppressed_skus_json
    ) VALUES (
      @id, @trigger_type, @started_at, @completed_at, @fetched_count, @validated_count,
      @flagged_count, @deduplicated_count, @summarized_count, @sent_count, @suppressed_skus_json
    )
  `);

  const suppressedSkus = suppressedDuplicates.map((d) => `${d.sku}:${d.status} (${d.reason})`);

  db.transaction(() => {
    for (const { row, aiResult } of summarized) {
      const alertId = `ALT-${now.toISOString().slice(0, 10).replace(/-/g, "")}-${crypto.randomUUID().slice(0, 8)}`;
      insertAlert.run({
        id: alertId,
        run_id: runId,
        sku: row.sku,
        product: row.product,
        status: row.status,
        alert_type: row.alert_type ?? "data_quality_warning",
        current_stock: row.current_stock,
        reorder_point: row.reorder_point,
        days_of_cover: row.days_of_cover,
        lead_time_days: row.lead_time_days,
        suggested_qty: row.suggested_qty,
        supplier: row.supplier,
        validation_errors_json: JSON.stringify(row.validation_errors),
        ai_summary: aiResult.summary,
        ai_provider: aiResult.provider,
        ai_rejected: aiResult.aiRejected ? 1 : 0,
        ai_validation_error: aiResult.validationErrors.length ? aiResult.validationErrors.join(" | ") : null,
        notification_payload_json: JSON.stringify(buildNotificationPayload(alertId, row, aiResult.summary)),
        created_at: now.toISOString(),
      });
      const saved = getAlertById(db, alertId);
      if (saved) createdAlerts.push(saved);
    }

    insertRun.run({
      id: runId,
      trigger_type: triggerType,
      started_at: now.toISOString(),
      completed_at: completedAt,
      fetched_count: rawRows.length,
      validated_count: rawRows.length,
      flagged_count: flagged.length,
      deduplicated_count: suppressedDuplicates.length,
      summarized_count: summarized.length,
      sent_count: createdAlerts.length,
      suppressed_skus_json: JSON.stringify(suppressedSkus),
    });
  })();

  const run: WorkflowRunRecord = {
    id: runId,
    trigger_type: triggerType,
    started_at: now.toISOString(),
    completed_at: completedAt,
    fetched_count: rawRows.length,
    validated_count: rawRows.length,
    flagged_count: flagged.length,
    deduplicated_count: suppressedDuplicates.length,
    summarized_count: summarized.length,
    sent_count: createdAlerts.length,
    suppressed_skus: suppressedSkus,
  };

  return { run, createdAlerts, suppressedDuplicates };
}

function appendAuditEntry(
  db: Database.Database,
  params: {
    alert: AlertRecord;
    buyerName: string;
    decision: "approved" | "rejected" | "acknowledged";
    comment?: string | null;
    poId?: string | null;
    now: Date;
  }
): AuditLogRecord {
  const id = `AUD-${params.now.toISOString().slice(0, 10).replace(/-/g, "")}-${crypto.randomUUID().slice(0, 8)}`;
  const timestamp = params.now.toISOString();
  db.prepare(`
    INSERT INTO audit_log (id, alert_id, sku, status, alert_date, buyer_name, decision, comment, timestamp, po_id)
    VALUES (@id, @alert_id, @sku, @status, @alert_date, @buyer_name, @decision, @comment, @timestamp, @po_id)
  `).run({
    id,
    alert_id: params.alert.id,
    sku: params.alert.sku,
    status: params.alert.status,
    alert_date: params.alert.created_at,
    buyer_name: params.buyerName,
    decision: params.decision,
    comment: params.comment?.trim() || null,
    timestamp,
    po_id: params.poId ?? null,
  });

  return {
    id,
    alert_id: params.alert.id,
    sku: params.alert.sku,
    status: params.alert.status,
    alert_date: params.alert.created_at,
    buyer_name: params.buyerName,
    decision: params.decision,
    comment: params.comment?.trim() || null,
    timestamp,
    po_id: params.poId ?? null,
  };
}

export function issuePurchaseOrder(
  params: { alertId: string; buyerName: string; comment?: string | null; now?: Date },
  db: Database.Database
): { alert: AlertRecord; purchaseOrder: PurchaseOrderRecord; alreadyApproved: boolean } {
  const cleanBuyer = params.buyerName.trim();
  if (!cleanBuyer) throw new Error("Buyer name is required to approve a purchase order.");

  return db.transaction(() => {
    const alert = getAlertById(db, params.alertId);
    if (!alert) throw new Error(`Alert "${params.alertId}" not found.`);
    if (alert.alert_type !== "approval_required") {
      throw new Error(`Alert "${alert.id}" (${alert.status}) is a data quality warning and cannot generate a PO.`);
    }

    if (alert.decision === "approved" && alert.po_id) {
      const existingPo = db.prepare("SELECT * FROM purchase_orders WHERE po_id = ?").get(alert.po_id) as
        | PurchaseOrderRecord
        | undefined;
      if (existingPo) return { alert, purchaseOrder: existingPo, alreadyApproved: true };
    }
    if (alert.decision === "rejected") {
      throw new Error(`Alert "${alert.id}" was already rejected.`);
    }

    const now = params.now ?? new Date();
    const poId = `PO-${now.toISOString().slice(0, 10).replace(/-/g, "")}-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
    const decidedAt = now.toISOString();

    db.prepare(`
      INSERT INTO purchase_orders (po_id, alert_id, sku, product, qty, supplier, buyer_name, created_at)
      VALUES (@po_id, @alert_id, @sku, @product, @qty, @supplier, @buyer_name, @created_at)
    `).run({
      po_id: poId,
      alert_id: alert.id,
      sku: alert.sku,
      product: alert.product,
      qty: alert.suggested_qty ?? 0,
      supplier: alert.supplier,
      buyer_name: cleanBuyer,
      created_at: decidedAt,
    });

    db.prepare(
      "UPDATE alerts SET decision = 'approved', buyer_name = ?, comment = ?, decided_at = ?, po_id = ? WHERE id = ?"
    ).run(cleanBuyer, params.comment?.trim() || null, decidedAt, poId, alert.id);

    appendAuditEntry(db, {
      alert,
      buyerName: cleanBuyer,
      decision: "approved",
      comment: params.comment,
      poId,
      now,
    });

    const purchaseOrder = db.prepare("SELECT * FROM purchase_orders WHERE po_id = ?").get(poId) as PurchaseOrderRecord;
    return { alert: getAlertById(db, alert.id)!, purchaseOrder, alreadyApproved: false };
  })();
}

export function rejectAlert(
  params: { alertId: string; buyerName: string; comment?: string | null; now?: Date },
  db: Database.Database
): { alert: AlertRecord; audit: AuditLogRecord; alreadyDecided: boolean } {
  const cleanBuyer = params.buyerName.trim();
  if (!cleanBuyer) throw new Error("Buyer name is required to reject an alert.");

  return db.transaction(() => {
    const alert = getAlertById(db, params.alertId);
    if (!alert) throw new Error(`Alert "${params.alertId}" not found.`);
    if (alert.decision === "approved") {
      throw new Error(`Alert "${alert.id}" was already approved and cannot be rejected.`);
    }
    if (alert.decision === "rejected" || alert.decision === "acknowledged") {
      const existingAudit = db
        .prepare("SELECT * FROM audit_log WHERE alert_id = ? ORDER BY timestamp DESC LIMIT 1")
        .get(alert.id) as AuditLogRecord;
      return { alert, audit: existingAudit, alreadyDecided: true };
    }

    const now = params.now ?? new Date();
    const decision = alert.alert_type === "approval_required" ? "rejected" : "acknowledged";

    db.prepare(
      "UPDATE alerts SET decision = ?, buyer_name = ?, comment = ?, decided_at = ? WHERE id = ?"
    ).run(decision, cleanBuyer, params.comment?.trim() || null, now.toISOString(), alert.id);

    const audit = appendAuditEntry(db, {
      alert,
      buyerName: cleanBuyer,
      decision,
      comment: params.comment,
      poId: null,
      now,
    });

    return { alert: getAlertById(db, alert.id)!, audit, alreadyDecided: false };
  })();
}

declare global {
  var __inventoryCronTask: ScheduledTask | undefined;
}

export function ensureCronSchedulerStarted() {
  const config = loadRulesConfig();
  const expr = cron.validate(config.cron_schedule) ? config.cron_schedule : "0 * * * *";

  if (!global.__inventoryCronTask) {
    global.__inventoryCronTask = cron.schedule(expr, async () => {
      try {
        await runInventoryWorkflow(getDb(), { triggerType: "cron" });
      } catch (err) {
        console.error("[scheduler] cron workflow error:", err);
      }
    });
  }

  const latest = listWorkflowRuns(getDb(), 1)[0] ?? null;
  return {
    cronSchedule: expr,
    lastRunAt: latest?.completed_at ?? null,
  };
}
