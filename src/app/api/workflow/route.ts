import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAiRuntimeStatus, loadAlertPrompt } from "@/lib/ai";
import {
  getDb,
  listAlerts,
  listInventoryItems,
  listPurchaseOrders,
  listWorkflowRuns,
  seedInventoryIfEmpty,
} from "@/lib/db";
import { evaluateInventoryBatch, loadRulesConfig } from "@/lib/rules";
import { getLatestTestReport, runUnitTestSuite } from "@/lib/test-runner";
import {
  PIPELINE_STEPS,
  ensureCronSchedulerStarted,
  runInventoryWorkflow,
} from "@/lib/workflow";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const db = getDb();
    seedInventoryIfEmpty(db);
    const config = loadRulesConfig();
    const scheduler = ensureCronSchedulerStarted();
    const evaluated = evaluateInventoryBatch(listInventoryItems(db), config);

    const counts = { REORDER: 0, STOCKOUT_RISK: 0, DATA_ERROR: 0, STALE_DATA: 0, OK: 0 };
    for (const item of evaluated) counts[item.status] += 1;

    const alerts = listAlerts(db);
    const runs = listWorkflowRuns(db, 10);
    const purchaseOrders = listPurchaseOrders(db);
    const includeTests = request.nextUrl.searchParams.get("includeTests") === "1";
    const testReport = includeTests ? await getLatestTestReport() : null;

    return NextResponse.json({
      kpis: {
        totalSkus: evaluated.length,
        ...counts,
        pendingApprovals: alerts.filter((a) => a.alert_type === "approval_required" && a.decision === "pending").length,
        totalPurchaseOrders: purchaseOrders.length,
      },
      steps: PIPELINE_STEPS,
      latestRun: runs[0] ?? null,
      runs,
      scheduler,
      config,
      aiStatus: getAiRuntimeStatus(),
      systemPrompt: loadAlertPrompt(),
      testReport,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load workflow state." },
      { status: 500 }
    );
  }
}

const WorkflowPostSchema = z
  .object({
    action: z.enum(["run", "run_tests"]).optional(),
  })
  .optional();

export async function POST(request: NextRequest) {
  try {
    let body: unknown = undefined;
    const text = await request.text();
    if (text.trim()) body = JSON.parse(text);

    const parsed = WorkflowPostSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid workflow request." }, { status: 400 });
    }

    if (parsed.data?.action === "run_tests") {
      const testReport = await runUnitTestSuite();
      return NextResponse.json({ testReport });
    }

    const result = await runInventoryWorkflow(getDb(), { triggerType: "manual" });
    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Workflow action failed." },
      { status: 500 }
    );
  }
}
