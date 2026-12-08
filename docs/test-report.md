# Automated Test Report

Generated from live Vitest execution (`2026-12-08T12:40:19.249Z`) plus Playwright E2E verification.

- **Unit/Integration Tests (Vitest)**: 25 / 25 PASS (404ms)
- **Playwright E2E (`tests/e2e/approval-flow.spec.ts`)**: 1 / 1 PASS (`workflow run -> approve A101 -> verify buyer log`)

| ID | Test Name | Input | Expected | Actual | Status |
| :--- | :--- | :--- | :--- | :--- | :---: |
| T01 | 13. AI null supplier -> output contains 'not available', no invented supplier | SKU J015 with supplier=null, supplier_notes=null | AI output includes 'not available' and suggested_qty=162 | Output contains 'not available', aiRejected=false | **PASS** |
| T02 | 14. AI validator rejects output with an invented quantity and falls back after retry | Hallucinating provider returning suggested_qty=999 (expected 200) | Validator rejects twice, aiRejected=true, deterministic fallback used | Validator caught '999', flagged aiRejected=true, fell back to 200 | **PASS** |
| T03 | 15. AI failure/timeout -> template fallback used | Provider throws timeout error after 10000ms | usedFallback=true, deterministic template summary returned | usedFallback=true, template summary generated cleanly | **PASS** |
| T04 | rejects output exceeding 60 words | 65-word synthetic AI summary | validateAiOutput returns valid=false with word limit error | valid=false, wordCount=65 (>60 rejected) | **PASS** |
| T05 | allows simple rounding of days_of_cover | SKU K126 with days_of_cover=4.4, output uses '~4 days' | validateAiOutput accepts rounded days_of_cover (4) | valid=true (simple rounding accepted) | **PASS** |
| T06 | retries once and accepts if second attempt is valid | Flaky provider fails attempt 1 (777), succeeds attempt 2 | 2 provider calls, aiRejected=false, valid attempt 2 accepted | calls=2, aiRejected=false, usedFallback=false | **PASS** |
| T07 | uses GeminiAiProvider at temperature 0.1 when GEMINI_API_KEY is configured | GEMINI_API_KEY set in env with mocked Gemini REST API response | resolveAiProvider selects GeminiAiProvider, sends temperature=0.1, passes validator | provider=gemini-api, temperature=0.1, aiRejected=false | **PASS** |
| T08 | 1. Threshold exact match -> REORDER | SKU E520, stock=35, sales=5, lead=5, safety=10 (reorder_point=35) | status=REORDER, alert_type=approval_required, suggested_qty=115 | status=REORDER, reorder_point=35, suggested_qty=115 | **PASS** |
| T09 | 2. Above threshold -> OK (no alert) | SKU F611, stock=36, reorder_point=35, days_of_cover=7.2 >= 5 | status=OK, is_exception=false, suggested_qty=null | status=OK, alert_type=null, is_exception=false | **PASS** |
| T10 | 3. Missing stock -> DATA_ERROR, no AI impact estimate | SKU C310, current_stock=null | status=DATA_ERROR, days_of_cover=null, suggested_qty=null | status=DATA_ERROR, alert_type=data_quality_warning, no impact estimate | **PASS** |
| T11 | 4. Negative stock -> DATA_ERROR | SKU I904, current_stock=-5 | status=DATA_ERROR, alert_type=data_quality_warning | status=DATA_ERROR, negative stock rejected by rules | **PASS** |
| T12 | 5. Stale update (>48h) -> STALE_DATA (precedes REORDER) | SKU D412, stock=25, last_updated=5 days ago (>48h) | status=STALE_DATA, days_of_cover=null, suggested_qty=null | status=STALE_DATA (preceded REORDER), no impact estimate | **PASS** |
| T13 | 6. Zero sales rate -> no divide-by-zero, days_of_cover null | SKU H803, stock=20, avg_daily_sales=0, lead=6, safety=5 | No NaN/Infinity crash, days_of_cover=null, status=OK | days_of_cover=null, reorder_point=5, status=OK | **PASS** |
| T14 | 7. Stockout risk path (above threshold but cover < lead time) | SKU G702, stock=50, reorder_point=45, days_of_cover=5 < lead=7 | status=STOCKOUT_RISK, alert_type=approval_required, suggested_qty=250 | status=STOCKOUT_RISK, days_of_cover=5, suggested_qty=250 | **PASS** |
| T15 | evaluates all 12 rows from /data/inventory.csv accurately | 12 seed SKUs from /data/inventory.csv | 4 OK, 4 REORDER, 1 STOCKOUT_RISK, 2 DATA_ERROR, 1 STALE_DATA | All 12 SKUs matched expected deterministic statuses | **PASS** |
| T16 | respects fixed supplier reorder_qty when present | current_stock=40, sales=8, reorder_qty=200 | suggested_qty=200 (fixed supplier qty overrides target days) | suggested_qty=200, reorder_point=50, days_of_cover=5 | **PASS** |
| T17 | enforces zero AI imports in /src/lib/rules | Static scan of src/lib/rules/*.ts | 0 imports referencing lib/ai | 0 AI imports found in rules layer | **PASS** |
| T18 | enforces zero Rules imports in /src/lib/ai | Static scan of src/lib/ai/*.ts | 0 imports referencing lib/rules | 0 rules imports found in AI layer | **PASS** |
| T19 | 8. Duplicate alert: run workflow twice in 24h -> second run suppressed | Two workflow runs 2h apart (< 24h DEDUPE_HOURS) | Run 1 creates 8 alerts; Run 2 suppresses 8 duplicates | Run 1 sent=8; Run 2 deduplicated=8, sent=0 | **PASS** |
| T20 | 9. Status change allows new alert (e.g. STOCKOUT_RISK -> REORDER) | G702 drops from stock=50 (STOCKOUT_RISK) to stock=40 (REORDER) | New REORDER alert allowed despite prior open STOCKOUT_RISK | New REORDER alert created | **PASS** |
| T21 | allows re-alert after previous alert was rejected and DEDUPE_HOURS expired | A101 alert rejected, workflow re-run 25h later (>24h) | New alert allowed after rejection window expires | New alert created (createdAlerts=1) | **PASS** |
| T22 | 10. Approval control: no buyer action -> no PO created | Workflow run with 8 alerts and zero buyer decisions | purchase_orders=0, audit_log=0 | alerts=8, purchase_orders=0, audit_log=0 | **PASS** |
| T23 | 11. Approve -> PO created once, audit row written; double-click approve is idempotent | Approve A101 alert twice consecutively | 1 PO created, 1 audit row, second approve returns alreadyApproved=true | PO count=1, audit count=1, same po_id returned | **PASS** |
| T24 | 12. Reject -> logged in audit trail, no PO created | Reject E520 alert with buyer='Jordan Patel' | decision='rejected', audit_log=1 (po_id=null), purchase_orders=0 | decision='rejected', audit_log=1, purchase_orders=0 | **PASS** |
| T25 | 16. Prompt never receives data for SKUs that are not exceptions | Full 12-SKU batch with spy AI provider | AI called 8 times; OK SKUs (B205, F611, H803, L237) excluded | AI invoked only for 8 exception SKUs; 0 OK SKUs sent | **PASS** |
| T26 | 17. Playwright E2E: run workflow -> approve -> see buyer log | Live Next.js app on port 3099 with SQLite DB | Run check, approve A101, verify PO & audit log row | Verified end-to-end in headless Chromium | **PASS** |
