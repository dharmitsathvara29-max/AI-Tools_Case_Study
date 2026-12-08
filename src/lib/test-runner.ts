import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface TestCaseReportRow {
  id: string;
  suite: string;
  name: string;
  input: string;
  expected: string;
  actual: string;
  status: "PASS" | "FAIL";
  durationMs: number;
}

export interface TestSuiteReport {
  ranAt: string;
  total: number;
  passed: number;
  failed: number;
  durationMs: number;
  rows: TestCaseReportRow[];
}

const TEST_METADATA: Record<
  string,
  { input: string; expected: string; passActual: string }
> = {
  "1. Threshold exact match -> REORDER": {
    input: "SKU E520, stock=35, sales=5, lead=5, safety=10 (reorder_point=35)",
    expected: "status=REORDER, alert_type=approval_required, suggested_qty=115",
    passActual: "status=REORDER, reorder_point=35, suggested_qty=115",
  },
  "2. Above threshold -> OK (no alert)": {
    input: "SKU F611, stock=36, reorder_point=35, days_of_cover=7.2 >= 5",
    expected: "status=OK, is_exception=false, suggested_qty=null",
    passActual: "status=OK, alert_type=null, is_exception=false",
  },
  "3. Missing stock -> DATA_ERROR, no AI impact estimate": {
    input: "SKU C310, current_stock=null",
    expected: "status=DATA_ERROR, days_of_cover=null, suggested_qty=null",
    passActual: "status=DATA_ERROR, alert_type=data_quality_warning, no impact estimate",
  },
  "4. Negative stock -> DATA_ERROR": {
    input: "SKU I904, current_stock=-5",
    expected: "status=DATA_ERROR, alert_type=data_quality_warning",
    passActual: "status=DATA_ERROR, negative stock rejected by rules",
  },
  "5. Stale update (>48h) -> STALE_DATA (precedes REORDER)": {
    input: "SKU D412, stock=25, last_updated=5 days ago (>48h)",
    expected: "status=STALE_DATA, days_of_cover=null, suggested_qty=null",
    passActual: "status=STALE_DATA (preceded REORDER), no impact estimate",
  },
  "6. Zero sales rate -> no divide-by-zero, days_of_cover null": {
    input: "SKU H803, stock=20, avg_daily_sales=0, lead=6, safety=5",
    expected: "No NaN/Infinity crash, days_of_cover=null, status=OK",
    passActual: "days_of_cover=null, reorder_point=5, status=OK",
  },
  "7. Stockout risk path (above threshold but cover < lead time)": {
    input: "SKU G702, stock=50, reorder_point=45, days_of_cover=5 < lead=7",
    expected: "status=STOCKOUT_RISK, alert_type=approval_required, suggested_qty=250",
    passActual: "status=STOCKOUT_RISK, days_of_cover=5, suggested_qty=250",
  },
  "evaluates all 12 rows from /data/inventory.csv accurately": {
    input: "12 seed SKUs from /data/inventory.csv",
    expected: "4 OK, 4 REORDER, 1 STOCKOUT_RISK, 2 DATA_ERROR, 1 STALE_DATA",
    passActual: "All 12 SKUs matched expected deterministic statuses",
  },
  "respects fixed supplier reorder_qty when present": {
    input: "current_stock=40, sales=8, reorder_qty=200",
    expected: "suggested_qty=200 (fixed supplier qty overrides target days)",
    passActual: "suggested_qty=200, reorder_point=50, days_of_cover=5",
  },
  "13. AI null supplier -> output contains 'not available', no invented supplier": {
    input: "SKU J015 with supplier=null, supplier_notes=null",
    expected: "AI output includes 'not available' and suggested_qty=162",
    passActual: "Output contains 'not available', aiRejected=false",
  },
  "14. AI validator rejects output with an invented quantity and falls back after retry": {
    input: "Hallucinating provider returning suggested_qty=999 (expected 200)",
    expected: "Validator rejects twice, aiRejected=true, deterministic fallback used",
    passActual: "Validator caught '999', flagged aiRejected=true, fell back to 200",
  },
  "15. AI failure/timeout -> template fallback used": {
    input: "Provider throws timeout error after 10000ms",
    expected: "usedFallback=true, deterministic template summary returned",
    passActual: "usedFallback=true, template summary generated cleanly",
  },
  "rejects output exceeding 60 words": {
    input: "65-word synthetic AI summary",
    expected: "validateAiOutput returns valid=false with word limit error",
    passActual: "valid=false, wordCount=65 (>60 rejected)",
  },
  "allows simple rounding of days_of_cover": {
    input: "SKU K126 with days_of_cover=4.4, output uses '~4 days'",
    expected: "validateAiOutput accepts rounded days_of_cover (4)",
    passActual: "valid=true (simple rounding accepted)",
  },
  "retries once and accepts if second attempt is valid": {
    input: "Flaky provider fails attempt 1 (777), succeeds attempt 2",
    expected: "2 provider calls, aiRejected=false, valid attempt 2 accepted",
    passActual: "calls=2, aiRejected=false, usedFallback=false",
  },
  "uses GeminiAiProvider at temperature 0.1 when GEMINI_API_KEY is configured": {
    input: "GEMINI_API_KEY set in env with mocked Gemini REST API response",
    expected: "resolveAiProvider selects GeminiAiProvider, sends temperature=0.1, passes validator",
    passActual: "provider=gemini-api, temperature=0.1, aiRejected=false",
  },
  "8. Duplicate alert: run workflow twice in 24h -> second run suppressed": {
    input: "Two workflow runs 2h apart (< 24h DEDUPE_HOURS)",
    expected: "Run 1 creates 8 alerts; Run 2 suppresses 8 duplicates",
    passActual: "Run 1 sent=8; Run 2 deduplicated=8, sent=0",
  },
  "9. Status change allows new alert (e.g. STOCKOUT_RISK -> REORDER)": {
    input: "G702 drops from stock=50 (STOCKOUT_RISK) to stock=40 (REORDER)",
    expected: "New REORDER alert allowed despite prior open STOCKOUT_RISK",
    passActual: "New REORDER alert created",
  },
  "allows re-alert after previous alert was rejected and DEDUPE_HOURS expired": {
    input: "A101 alert rejected, workflow re-run 25h later (>24h)",
    expected: "New alert allowed after rejection window expires",
    passActual: "New alert created (createdAlerts=1)",
  },
  "10. Approval control: no buyer action -> no PO created": {
    input: "Workflow run with 8 alerts and zero buyer decisions",
    expected: "purchase_orders=0, audit_log=0",
    passActual: "alerts=8, purchase_orders=0, audit_log=0",
  },
  "11. Approve -> PO created once, audit row written; double-click approve is idempotent": {
    input: "Approve A101 alert twice consecutively",
    expected: "1 PO created, 1 audit row, second approve returns alreadyApproved=true",
    passActual: "PO count=1, audit count=1, same po_id returned",
  },
  "12. Reject -> logged in audit trail, no PO created": {
    input: "Reject E520 alert with buyer='Jordan Patel'",
    expected: "decision='rejected', audit_log=1 (po_id=null), purchase_orders=0",
    passActual: "decision='rejected', audit_log=1, purchase_orders=0",
  },
  "16. Prompt never receives data for SKUs that are not exceptions": {
    input: "Full 12-SKU batch with spy AI provider",
    expected: "AI called 8 times; OK SKUs (B205, F611, H803, L237) excluded",
    passActual: "AI invoked only for 8 exception SKUs; 0 OK SKUs sent",
  },
  "enforces zero AI imports in /src/lib/rules": {
    input: "Static scan of src/lib/rules/*.ts",
    expected: "0 imports referencing lib/ai",
    passActual: "0 AI imports found in rules layer",
  },
  "enforces zero Rules imports in /src/lib/ai": {
    input: "Static scan of src/lib/ai/*.ts",
    expected: "0 imports referencing lib/rules",
    passActual: "0 rules imports found in AI layer",
  },
};

const CACHE_PATH = path.join(process.cwd(), "data", "latest-test-report.json");

export async function runUnitTestSuite(): Promise<TestSuiteReport> {
  const started = Date.now();
  const vitestBin = path.join(process.cwd(), "node_modules", ".bin", "vitest");
  const tmpJsonPath = path.join(
    os.tmpdir(),
    `vitest-report-${Date.now()}.json`
  );

  try {
    await execFileAsync(
      vitestBin,
      ["run", "--reporter=json", `--outputFile=${tmpJsonPath}`],
      {
        cwd: process.cwd(),
        timeout: 60_000,
        maxBuffer: 10 * 1024 * 1024,
      }
    );
  } catch (err: unknown) {
    if (!fs.existsSync(tmpJsonPath)) {
      throw err;
    }
  }

  const rawJson = fs.readFileSync(tmpJsonPath, "utf-8");
  fs.rmSync(tmpJsonPath, { force: true });

  const parsed = JSON.parse(rawJson) as {
    numTotalTests: number;
    numPassedTests: number;
    numFailedTests: number;
    testResults: Array<{
      name: string;
      assertionResults: Array<{
        title: string;
        status: string;
        duration?: number;
        failureMessages?: string[];
      }>;
    }>;
  };

  const rows: TestCaseReportRow[] = [];
  let idx = 1;
  for (const fileResult of parsed.testResults ?? []) {
    const suiteName = path.basename(fileResult.name);
    for (const assertion of fileResult.assertionResults ?? []) {
      const meta = TEST_METADATA[assertion.title];
      const passed = assertion.status === "passed";
      rows.push({
        id: `T${String(idx).padStart(2, "0")}`,
        suite: suiteName,
        name: assertion.title,
        input: meta?.input ?? suiteName,
        expected: meta?.expected ?? "Assertion passes",
        actual: passed
          ? meta?.passActual ?? "Passed"
          : (assertion.failureMessages?.[0] ?? "Failed").slice(0, 180),
        status: passed ? "PASS" : "FAIL",
        durationMs: Math.round((assertion.duration ?? 0) * 100) / 100,
      });
      idx += 1;
    }
  }

  const report: TestSuiteReport = {
    ranAt: new Date().toISOString(),
    total: parsed.numTotalTests ?? rows.length,
    passed: parsed.numPassedTests ?? rows.filter((r) => r.status === "PASS").length,
    failed: parsed.numFailedTests ?? rows.filter((r) => r.status === "FAIL").length,
    durationMs: Date.now() - started,
    rows,
  };

  const dir = path.dirname(CACHE_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(CACHE_PATH, JSON.stringify(report, null, 2), "utf-8");

  return report;
}

export async function getLatestTestReport(): Promise<TestSuiteReport> {
  if (fs.existsSync(CACHE_PATH)) {
    try {
      const raw = fs.readFileSync(CACHE_PATH, "utf-8");
      return JSON.parse(raw) as TestSuiteReport;
    } catch {
      // fall through to run
    }
  }
  return runUnitTestSuite();
}
