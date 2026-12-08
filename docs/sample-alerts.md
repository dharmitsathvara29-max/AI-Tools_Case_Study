# Sample Generated Alerts

Real alert outputs generated from `/data/inventory.csv` using deterministic rules + live Gemini (`gemini-3.5-flash-lite`, `temperature: 0.1`) verified by `validateAiOutput`.

## A101 — Cotton T-Shirt (`REORDER`)

- **Provider**: `gemini-api (gemini-3.5-flash-lite)` | **Alert Type**: `approval_required` | **Suggested Qty**: `200` | **Validator**: `PASS` (35 words)

```text
SKU A101, Cotton T-Shirt, stock 40 vs threshold 50, suggested qty 200.
Operational impact: 5 days of cover with 5-day lead time.
Supplier context: Pacific Apparel Co., Standard 5-day transit.
Action needed: buyer approval required.
```

## G702 — Wireless Mouse (`STOCKOUT_RISK`)

- **Provider**: `gemini-api (gemini-3.5-flash-lite)` | **Alert Type**: `approval_required` | **Suggested Qty**: `250` | **Validator**: `PASS` (41 words)

```text
SKU G702 Wireless Mouse: stock 50 vs threshold 45, suggested qty 250.
Operational impact: Days of cover (5) are less than lead time (7).
Supplier context: TechPeripherals Inc. Notes: Negative safety buffer configured during seasonal transition.
Action needed: buyer approval required.
```

## C310 — Phone Case (`DATA_ERROR`)

- **Provider**: `gemini-api (gemini-3.5-flash-lite)` | **Alert Type**: `data_quality_warning` | **Suggested Qty**: `null` | **Validator**: `PASS` (34 words)

```text
SKU C310, Phone Case: current stock not available vs threshold 55.
Operational impact: data is unreliable, days of cover not available.
Supplier context: CaseCraft Ltd., notes: Cycle count pending.
Action needed: buyer approval required.
```

## D412 — Notebook (`STALE_DATA`)

- **Provider**: `gemini-api (gemini-3.5-flash-lite) -> template-fallback` | **Alert Type**: `data_quality_warning` | **Suggested Qty**: `null` | **Validator**: `PASS` (30 words)

```text
D412 (Notebook): stock 25 vs reorder threshold 30.
Data unreliable (STALE_DATA); operational impact and suggested_qty not available.
Supplier: PaperMill Goods — Minimum order 50 units.
Action needed: buyer approval required.
```

## J015 — Stainless Tumbler (`REORDER`)

- **Provider**: `gemini-api (gemini-3.5-flash-lite) -> template-fallback` | **Alert Type**: `approval_required` | **Suggested Qty**: `162` | **Validator**: `PASS` (30 words)

```text
J015 (Stainless Tumbler): stock 18 vs reorder threshold 34; suggested_qty 162.
Impact: 3 days of cover vs 4 day lead time (REORDER).
Supplier: not available.
Action needed: buyer approval required.
```

## K126 — Yoga Mat (`REORDER`)

- **Provider**: `gemini-api (gemini-3.5-flash-lite) -> template-fallback` | **Alert Type**: `approval_required` | **Suggested Qty**: `120` | **Validator**: `PASS` (39 words)

```text
K126 (Yoga Mat): stock 22 vs reorder threshold 40; suggested_qty 120.
Impact: 4.4 days of cover vs 6 day lead time (REORDER).
Supplier: ZenFlex Imports — Experienced a 4-day customs delay on last shipment.
Action needed: buyer approval required.
```
