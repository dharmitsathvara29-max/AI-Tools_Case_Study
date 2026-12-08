# Scheduled Workflow, Decision Logic & Prompt Design

**Core Principle — "Rules decide, AI explains."**
- Deterministic rules (`src/lib/rules.ts`) calculate thresholds, quantities, and status.
- AI (`src/lib/ai.ts`) summarizes exception SKUs only using `prompts/alert_summary.md`, verified in code by `validateAiOutput`.
- Buyers approve every reorder (`src/lib/workflow.ts`) before any Purchase Order is created.

---

## 1. 10-Step Workflow Pipeline

```mermaid
flowchart TD
    S1["1. Schedule Trigger [RULE]<br/>node-cron or Run Check Now"] --> S2["2. Fetch Inventory [RULE]<br/>SQLite / data/inventory.csv"]
    S2 --> S3["3. Validate Rows [RULE]<br/>Missing, negative, or stale checks"]
    S3 --> S4["4. Calculate Status [RULE]<br/>reorder_point, days_of_cover, suggested_qty"]
    S4 -->|"OK"| OK["No Alert (Excluded from AI)"]
    S4 -->|"Exception"| S5["5. Deduplicate [RULE]<br/>Suppress pending or <= 24h duplicates"]
    S5 -->|"New / Status Changed"| S6["6. AI Summary [AI]<br/>Gemini 3.5 Flash Lite + Safety Validator"]
    S6 --> S7["7. Notify [RULE]<br/>In-app Alert + Slack/Email Payload"]
    S7 -->|"DATA_ERROR / STALE_DATA"| DQ["Data Quality Warning (No PO)"]
    S7 -->|"REORDER / STOCKOUT_RISK"| S8["8. Approval Gate [HUMAN]<br/>Buyer Approve or Reject"]
    S8 -->|"Reject"| S9["9. Log Decision [RULE]<br/>Append-only audit_log"]
    S8 -->|"Approve"| S10["10. Issue PO [RULE]<br/>Idempotent Purchase Order + Audit Log"]
```

### n8n & Zapier Equivalents
- **n8n**: Importable workflow in [`/n8n/workflow.json`](../n8n/workflow.json) (`Schedule Trigger -> Google Sheets -> Code -> IF -> AI Summary Node -> Slack Send and Wait for Response -> Sheets Log`).
- **Zapier**: `Schedule by Zapier` -> `Google Sheets (Get Rows)` -> `Code by Zapier (Rules)` -> `Filter (status != OK)` -> `AI by Zapier (temperature 0.1)` -> `Slack (Approval)` -> `Google Sheets (Append Audit Log)`.

---

## 2. Deterministic Decision Logic (`src/lib/rules.ts`)

Thresholds in `/config/rules.config.json`: `STALE_HOURS = 48`, `DEDUPE_HOURS = 24`, `target_stock_days = 30`.

- `reorder_point = (avg_daily_sales * lead_time_days) + safety_stock`
- `days_of_cover = avg_daily_sales > 0 ? current_stock / avg_daily_sales : null`
- `suggested_qty = supplier reorder_qty ?? max(0, ceil(target_stock_days * avg_daily_sales - current_stock))`

Status precedence (first match wins):
1. `DATA_ERROR`: missing/negative stock, sales rate, or lead time (no impact estimate, no PO)
2. `STALE_DATA`: `last_updated` missing or `> 48h` old (no impact estimate, no PO)
3. `REORDER`: `current_stock <= reorder_point` (enters Buyer Approval Queue)
4. `STOCKOUT_RISK`: `days_of_cover < lead_time_days` (enters Buyer Approval Queue)
5. `OK`: healthy stock (no alert, never sent to AI)

---

## 3. Grounded AI Prompt & Safety Validator (`src/lib/ai.ts`)

- System prompt stored in [`/prompts/alert_summary.md`](../prompts/alert_summary.md) (`temperature: 0.1`, 4 lines, max 60 words, single-SKU JSON input only).
- `validateAiOutput` checks in code after every model response:
  1. Word count `<= 60`
  2. Every number exists in the input JSON (or rounded `days_of_cover`)
  3. `suggested_qty` matches the input exactly
  4. Supplier matches input (or `"not available"` when `null`)
  5. `DATA_ERROR` / `STALE_DATA` outputs explicitly state data is `"unreliable"`
- Retries once on failure, then falls back to `buildDeterministicSummary` so alerts never fail silently.
