# Case Study 152: Inventory Reorder Alert with AI Explanation

> **Core Principle — "Rules decide, AI explains."**
> Deterministic rules calculate reorder thresholds and order quantities. Gemini AI summarizes exceptions using only the provided JSON data, and purchase orders are issued **only** after explicit human buyer approval.

---

## Project Structure (Simple & Modular)

```text
├── config/rules.config.json   # Thresholds (STALE_HOURS=48, DEDUPE_HOURS=24, target_stock_days=30)
├── data/inventory.csv         # 12 sample SKUs covering all edge cases
├── prompts/alert_summary.md   # Grounded 4-line system prompt
├── n8n/workflow.json          # Importable n8n workflow
├── docs/
│   ├── workflow-and-rules.md  # Workflow, decision formulas, Zapier guide, & AI safety rules
│   ├── sample-alerts.md       # Real Gemini-generated alert outputs
│   └── test-report.md         # Automated test report (thresholds, duplicates, approvals)
└── src/
    ├── lib/
    │   ├── rules.ts           # Pure deterministic rules & CSV parser (no AI imports)
    │   ├── ai.ts              # Gemini / Mock summarizer & code safety validator (no rules imports)
    │   ├── db.ts              # SQLite persistence & sample seeding
    │   └── workflow.ts        # 10-step workflow, deduplication, cron & PO approval gate
    └── app/
        ├── page.tsx           # Alerts & Buyer Approval Queue
        ├── inventory/page.tsx # SKU table, calculated thresholds & CSV upload
        ├── audit/page.tsx     # Immutable Buyer Action Log + CSV export
        └── workflow/page.tsx  # Workflow steps, prompt & live test report
```

---

## Quick Start

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Configure Gemini API Key (optional — works offline without it)**
   Copy `.env.example` to `.env.local` and set `GEMINI_API_KEY`:
   ```env
   GEMINI_API_KEY=your_key_here
   GEMINI_MODEL=gemini-3.5-flash-lite
   AI_PROVIDER=auto
   ```
   If no API key is set, the app automatically uses `MockAiProvider` offline.

3. **Run the app**
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000` and click **Run Check Now**.

4. **Run tests**
   ```bash
   npm test       # Vitest unit & integration suite
   npm run test:e2e  # Playwright end-to-end approval test
   ```
