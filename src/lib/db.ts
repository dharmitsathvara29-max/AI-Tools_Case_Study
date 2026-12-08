import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { parseInventoryCsv, type RawInventoryRow } from "./rules";

const DEFAULT_DB_PATH = path.join(process.cwd(), "data", "inventory.db");
const SAMPLE_CSV_PATH = path.join(process.cwd(), "data", "inventory.csv");

declare global {
  var __inventoryDb: Database.Database | undefined;
}

export interface WorkflowRunRecord {
  id: string;
  trigger_type: "manual" | "cron";
  started_at: string;
  completed_at: string;
  fetched_count: number;
  validated_count: number;
  flagged_count: number;
  deduplicated_count: number;
  summarized_count: number;
  sent_count: number;
  suppressed_skus: string[];
}

export interface AlertRecord {
  id: string;
  run_id: string;
  sku: string;
  product: string;
  status: "DATA_ERROR" | "STALE_DATA" | "REORDER" | "STOCKOUT_RISK";
  alert_type: "approval_required" | "data_quality_warning";
  current_stock: number | null;
  reorder_point: number | null;
  days_of_cover: number | null;
  lead_time_days: number | null;
  suggested_qty: number | null;
  supplier: string | null;
  validation_errors: string[];
  ai_summary: string;
  ai_provider: string;
  ai_rejected: boolean;
  ai_validation_error: string | null;
  notification_payload: Record<string, unknown>;
  decision: "pending" | "approved" | "rejected" | "acknowledged";
  buyer_name: string | null;
  comment: string | null;
  decided_at: string | null;
  po_id: string | null;
  created_at: string;
}

export interface PurchaseOrderRecord {
  po_id: string;
  alert_id: string;
  sku: string;
  product: string;
  qty: number;
  supplier: string | null;
  buyer_name: string;
  created_at: string;
}

export interface AuditLogRecord {
  id: string;
  alert_id: string;
  sku: string;
  status: string;
  alert_date: string;
  buyer_name: string;
  decision: string;
  comment: string | null;
  timestamp: string;
  po_id: string | null;
}

export function createDatabase(dbPath: string = DEFAULT_DB_PATH): Database.Database {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma("journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS inventory_items (
      sku TEXT PRIMARY KEY,
      product TEXT NOT NULL,
      current_stock REAL,
      avg_daily_sales REAL,
      lead_time_days REAL,
      safety_stock REAL,
      reorder_qty REAL,
      supplier TEXT,
      supplier_notes TEXT,
      last_updated TEXT
    );
    CREATE TABLE IF NOT EXISTS workflow_runs (
      id TEXT PRIMARY KEY,
      trigger_type TEXT NOT NULL,
      started_at TEXT NOT NULL,
      completed_at TEXT NOT NULL,
      fetched_count INTEGER NOT NULL,
      validated_count INTEGER NOT NULL,
      flagged_count INTEGER NOT NULL,
      deduplicated_count INTEGER NOT NULL,
      summarized_count INTEGER NOT NULL,
      sent_count INTEGER NOT NULL,
      suppressed_skus_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS alerts (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      sku TEXT NOT NULL,
      product TEXT NOT NULL,
      status TEXT NOT NULL,
      alert_type TEXT NOT NULL,
      current_stock REAL,
      reorder_point REAL,
      days_of_cover REAL,
      lead_time_days REAL,
      suggested_qty REAL,
      supplier TEXT,
      validation_errors_json TEXT NOT NULL,
      ai_summary TEXT NOT NULL,
      ai_provider TEXT NOT NULL,
      ai_rejected INTEGER NOT NULL DEFAULT 0,
      ai_validation_error TEXT,
      notification_payload_json TEXT NOT NULL,
      decision TEXT NOT NULL DEFAULT 'pending',
      buyer_name TEXT,
      comment TEXT,
      decided_at TEXT,
      po_id TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_alerts_sku_status ON alerts (sku, status);
    CREATE TABLE IF NOT EXISTS purchase_orders (
      po_id TEXT PRIMARY KEY,
      alert_id TEXT NOT NULL UNIQUE,
      sku TEXT NOT NULL,
      product TEXT NOT NULL,
      qty REAL NOT NULL,
      supplier TEXT,
      buyer_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY,
      alert_id TEXT NOT NULL,
      sku TEXT NOT NULL,
      status TEXT NOT NULL,
      alert_date TEXT NOT NULL,
      buyer_name TEXT NOT NULL,
      decision TEXT NOT NULL,
      comment TEXT,
      timestamp TEXT NOT NULL,
      po_id TEXT
    );
  `);
  return db;
}

export function getDb(): Database.Database {
  if (!global.__inventoryDb) {
    global.__inventoryDb = createDatabase(
      process.env.DATABASE_PATH?.trim() || DEFAULT_DB_PATH
    );
  }
  return global.__inventoryDb;
}

export function loadSampleInventoryRows(now: Date = new Date()): RawInventoryRow[] {
  const csv = fs.readFileSync(/*turbopackIgnore: true*/ SAMPLE_CSV_PATH, "utf-8");
  return parseInventoryCsv(csv).rows.map((row, idx) => {
    const hoursAgo = row.sku === "D412" ? 120 : (idx % 6) + 1;
    return {
      ...row,
      last_updated: new Date(now.getTime() - hoursAgo * 3_600_000).toISOString(),
    };
  });
}

export function replaceInventoryItems(db: Database.Database, rows: RawInventoryRow[]): number {
  const insert = db.prepare(`
    INSERT INTO inventory_items (
      sku, product, current_stock, avg_daily_sales, lead_time_days,
      safety_stock, reorder_qty, supplier, supplier_notes, last_updated
    ) VALUES (
      @sku, @product, @current_stock, @avg_daily_sales, @lead_time_days,
      @safety_stock, @reorder_qty, @supplier, @supplier_notes, @last_updated
    )
  `);
  const tx = db.transaction((items: RawInventoryRow[]) => {
    db.prepare("DELETE FROM inventory_items").run();
    for (const item of items) {
      insert.run({
        sku: item.sku,
        product: item.product,
        current_stock: item.current_stock !== null && Number.isFinite(item.current_stock) ? item.current_stock : null,
        avg_daily_sales: item.avg_daily_sales !== null && Number.isFinite(item.avg_daily_sales) ? item.avg_daily_sales : null,
        lead_time_days: item.lead_time_days !== null && Number.isFinite(item.lead_time_days) ? item.lead_time_days : null,
        safety_stock: item.safety_stock !== null && Number.isFinite(item.safety_stock) ? item.safety_stock : null,
        reorder_qty: item.reorder_qty !== null && Number.isFinite(item.reorder_qty) ? item.reorder_qty : null,
        supplier: item.supplier,
        supplier_notes: item.supplier_notes,
        last_updated: item.last_updated,
      });
    }
    return items.length;
  });
  return tx(rows);
}

export function seedInventoryIfEmpty(db: Database.Database, now: Date = new Date()): boolean {
  const { count } = db.prepare("SELECT COUNT(*) as count FROM inventory_items").get() as { count: number };
  if (count > 0) return false;
  replaceInventoryItems(db, loadSampleInventoryRows(now));
  return true;
}

export function listInventoryItems(db: Database.Database): RawInventoryRow[] {
  return db.prepare("SELECT * FROM inventory_items ORDER BY sku ASC").all() as RawInventoryRow[];
}

interface DbAlertRow {
  id: string;
  run_id: string;
  sku: string;
  product: string;
  status: AlertRecord["status"];
  alert_type: AlertRecord["alert_type"];
  current_stock: number | null;
  reorder_point: number | null;
  days_of_cover: number | null;
  lead_time_days: number | null;
  suggested_qty: number | null;
  supplier: string | null;
  validation_errors_json: string;
  ai_summary: string;
  ai_provider: string;
  ai_rejected: number;
  ai_validation_error: string | null;
  notification_payload_json: string;
  decision: AlertRecord["decision"];
  buyer_name: string | null;
  comment: string | null;
  decided_at: string | null;
  po_id: string | null;
  created_at: string;
}

function mapAlert(row: DbAlertRow): AlertRecord {
  return {
    ...row,
    validation_errors: JSON.parse(row.validation_errors_json) as string[],
    ai_rejected: Boolean(row.ai_rejected),
    notification_payload: JSON.parse(row.notification_payload_json) as Record<string, unknown>,
  };
}

export function listAlerts(db: Database.Database): AlertRecord[] {
  const rows = db.prepare("SELECT * FROM alerts ORDER BY created_at DESC, sku ASC").all() as DbAlertRow[];
  return rows.map(mapAlert);
}

export function getAlertById(db: Database.Database, id: string): AlertRecord | null {
  const row = db.prepare("SELECT * FROM alerts WHERE id = ?").get(id) as DbAlertRow | undefined;
  return row ? mapAlert(row) : null;
}

export function listWorkflowRuns(db: Database.Database, limit: number = 10): WorkflowRunRecord[] {
  const rows = db.prepare("SELECT * FROM workflow_runs ORDER BY started_at DESC LIMIT ?").all(limit) as Array<
    Omit<WorkflowRunRecord, "suppressed_skus"> & { suppressed_skus_json: string }
  >;
  return rows.map((r) => ({ ...r, suppressed_skus: JSON.parse(r.suppressed_skus_json) as string[] }));
}

export function listPurchaseOrders(db: Database.Database): PurchaseOrderRecord[] {
  return db.prepare("SELECT * FROM purchase_orders ORDER BY created_at DESC").all() as PurchaseOrderRecord[];
}

export function listAuditLog(db: Database.Database): AuditLogRecord[] {
  return db.prepare("SELECT * FROM audit_log ORDER BY timestamp DESC, id DESC").all() as AuditLogRecord[];
}
