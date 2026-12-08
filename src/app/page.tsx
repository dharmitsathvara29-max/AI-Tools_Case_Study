"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Play,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { AiVerifiedBlock } from "@/components/ai-verified-block";
import { StatusBadge } from "@/components/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { formatTimestamp } from "@/lib/utils";

interface WorkflowStateDto {
  kpis: {
    totalSkus: number;
    REORDER: number;
    STOCKOUT_RISK: number;
    DATA_ERROR: number;
    STALE_DATA: number;
    OK: number;
    pendingApprovals: number;
    totalPurchaseOrders: number;
  };
  scheduler: {
    cronSchedule: string;
    lastRunAt: string | null;
  };
  aiStatus: {
    hasGeminiKey: boolean;
    geminiModel: string;
    activeProviderName: string;
  };
}

interface AlertDto {
  id: string;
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
  ai_summary: string;
  ai_provider: string;
  ai_rejected: boolean;
  ai_validation_error: string | null;
  validation_errors: string[];
  notification_payload: Record<string, unknown>;
  decision: "pending" | "approved" | "rejected" | "acknowledged";
  buyer_name: string | null;
  comment: string | null;
  decided_at: string | null;
  po_id: string | null;
  created_at: string;
}

export default function HomePage() {
  const [dashboard, setDashboard] = React.useState<WorkflowStateDto | null>(null);
  const [alerts, setAlerts] = React.useState<AlertDto[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [running, setRunning] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [buyerNames, setBuyerNames] = React.useState<Record<string, string>>({});
  const [comments, setComments] = React.useState<Record<string, string>>({});
  const [submittingId, setSubmittingId] = React.useState<string | null>(null);
  const [expandedNotify, setExpandedNotify] = React.useState<
    Record<string, boolean>
  >({});

  const refreshAll = React.useCallback(async (withSpinner: boolean = false) => {
    if (withSpinner) setLoading(true);
    try {
      const [wfRes, alertsRes] = await Promise.all([
        fetch("/api/workflow", { cache: "no-store" }),
        fetch("/api/alerts", { cache: "no-store" }),
      ]);
      const wfJson = await wfRes.json();
      const alertsJson = await alertsRes.json();
      if (!wfRes.ok) throw new Error(wfJson.error ?? "Failed to load workflow.");
      if (!alertsRes.ok) throw new Error(alertsJson.error ?? "Failed to load alerts.");
      setDashboard(wfJson);
      setAlerts(alertsJson.alerts);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load data.");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [wfRes, alertsRes] = await Promise.all([
          fetch("/api/workflow", { cache: "no-store" }),
          fetch("/api/alerts", { cache: "no-store" }),
        ]);
        const wfJson = await wfRes.json();
        const alertsJson = await alertsRes.json();
        if (!active) return;
        if (!wfRes.ok) {
          throw new Error(wfJson.error ?? "Failed to load workflow.");
        }
        if (!alertsRes.ok) {
          throw new Error(alertsJson.error ?? "Failed to load alerts.");
        }
        setDashboard(wfJson);
        setAlerts(alertsJson.alerts);
        setError(null);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load data.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleRunWorkflow = async () => {
    setRunning(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/workflow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "run" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Workflow run failed.");
      setNotice(
        `Check complete: ${json.run.flagged_count} exception(s) found, ${json.run.deduplicated_count} duplicate(s) suppressed, ${json.run.sent_count} new alert(s) created.`
      );
      await refreshAll(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Workflow run failed.");
    } finally {
      setRunning(false);
    }
  };

  const handleDecision = async (
    alertId: string,
    action: "approve" | "reject"
  ) => {
    const buyerName = (buyerNames[alertId] ?? "").trim();
    if (!buyerName) {
      setError("Please enter a Buyer Name before approving or rejecting.");
      return;
    }

    setSubmittingId(alertId);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          alertId,
          action,
          buyerName,
          comment: comments[alertId] ?? "",
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? `Failed to ${action} alert.`);

      if (action === "approve") {
        setNotice(
          `Approved ${json.alert.sku}: Purchase Order ${json.purchaseOrder.po_id} issued for ${json.purchaseOrder.qty} units.`
        );
      } else {
        setNotice(
          `Recorded ${json.alert.decision} for ${json.alert.sku} (no PO issued).`
        );
      }
      await refreshAll(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Decision failed.");
    } finally {
      setSubmittingId(null);
    }
  };

  const pendingApprovals = alerts.filter(
    (a) => a.alert_type === "approval_required" && a.decision === "pending"
  );
  const pendingWarnings = alerts.filter(
    (a) => a.alert_type === "data_quality_warning" && a.decision === "pending"
  );

  if (loading && !dashboard) {
    return (
      <div className="space-y-4">
        <div className="h-24 animate-pulse rounded-xl bg-slate-200 dark:bg-slate-800" />
        <div className="h-48 animate-pulse rounded-xl bg-slate-200 dark:bg-slate-800" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Run Trigger */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            Inventory Reorder Alerts
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Deterministic stock &amp; lead-time rules trigger alerts; Gemini AI
            summarizes impact; buyers approve before any PO is issued.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {dashboard ? (
            <Badge className="border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-200">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {dashboard.aiStatus.hasGeminiKey
                  ? `Gemini (${dashboard.aiStatus.geminiModel})`
                  : "Offline Mock AI"}
              </span>
            </Badge>
          ) : null}
          <Button onClick={handleRunWorkflow} disabled={running}>
            <Play className="h-4 w-4" aria-hidden="true" />
            <span>{running ? "Running Check..." : "Run Check Now"}</span>
          </Button>
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-800 dark:bg-red-950/60 dark:text-red-200"
        >
          <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      {notice ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
        >
          <span>{notice}</span>
          <Link href="/audit" className="font-semibold underline">
            View Buyer Log →
          </Link>
        </div>
      ) : null}

      {/* Simple 4-card Summary */}
      {dashboard ? (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Card>
            <CardHeader className="p-4 pb-2">
              <CardDescription>Total SKUs</CardDescription>
              <CardTitle className="text-2xl tabular-nums">
                {dashboard.kpis.totalSkus}
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 pt-0 text-xs text-slate-500 dark:text-slate-400">
              {dashboard.kpis.OK} healthy · {dashboard.kpis.totalPurchaseOrders}{" "}
              POs issued
            </CardContent>
          </Card>

          <Card className="border-red-200 dark:border-red-900/60">
            <CardHeader className="p-4 pb-2">
              <CardDescription>Low Stock / Risk</CardDescription>
              <CardTitle className="text-2xl text-red-600 tabular-nums dark:text-red-400">
                {dashboard.kpis.REORDER + dashboard.kpis.STOCKOUT_RISK}
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 pt-0 text-xs text-slate-500 dark:text-slate-400">
              {dashboard.kpis.REORDER} REORDER · {dashboard.kpis.STOCKOUT_RISK}{" "}
              STOCKOUT_RISK
            </CardContent>
          </Card>

          <Card className="border-yellow-200 dark:border-yellow-900/60">
            <CardHeader className="p-4 pb-2">
              <CardDescription>Data Edge Cases</CardDescription>
              <CardTitle className="text-2xl text-yellow-700 tabular-nums dark:text-yellow-400">
                {dashboard.kpis.DATA_ERROR + dashboard.kpis.STALE_DATA}
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 pt-0 text-xs text-slate-500 dark:text-slate-400">
              {dashboard.kpis.DATA_ERROR} missing/invalid ·{" "}
              {dashboard.kpis.STALE_DATA} stale
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="p-4 pb-2">
              <CardDescription className="flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Schedule</span>
              </CardDescription>
              <CardTitle className="text-sm font-semibold">
                Last: {formatTimestamp(dashboard.scheduler.lastRunAt)}
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 pt-0 text-xs text-slate-500 dark:text-slate-400">
              Cron: <code className="font-mono">{dashboard.scheduler.cronSchedule}</code>
            </CardContent>
          </Card>
        </div>
      ) : null}

      {/* Pending Buyer Approvals */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">
            Buyer Approval Queue ({pendingApprovals.length})
          </h2>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            No PO is issued without approval
          </span>
        </div>

        {alerts.length === 0 ? (
          <Card>
            <CardContent className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No alerts yet. Click <strong>Run Check Now</strong> to evaluate
              stock levels and generate AI alert summaries.
            </CardContent>
          </Card>
        ) : pendingApprovals.length === 0 ? (
          <Card>
            <CardContent className="py-6 text-sm text-slate-500 dark:text-slate-400">
              No pending reorder approvals. Check the <strong>Buyer Log</strong>{" "}
              tab for recorded decisions.
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4">
            {pendingApprovals.map((alert) => (
              <Card key={alert.id} data-testid={`alert-card-${alert.sku}`}>
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-base font-bold">
                        {alert.sku}
                      </span>
                      <span className="text-base font-semibold">
                        {alert.product}
                      </span>
                      <StatusBadge status={alert.status} />
                    </div>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      Supplier: {alert.supplier ?? "not available"}
                    </span>
                  </div>
                </CardHeader>

                <CardContent className="space-y-4">
                  <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-sm sm:grid-cols-4 dark:border-slate-800 dark:bg-slate-950/60">
                    <div>
                      <div className="text-xs text-slate-500">Current Stock</div>
                      <div className="font-mono font-semibold">
                        {alert.current_stock ?? "not available"}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">
                        Reorder Threshold
                      </div>
                      <div className="font-mono font-semibold">
                        {alert.reorder_point ?? "not available"}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">Days of Cover</div>
                      <div className="font-mono font-semibold">
                        {alert.days_of_cover ?? "not available"}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-slate-500">Suggested Qty</div>
                      <div className="font-mono font-semibold text-sky-700 dark:text-sky-400">
                        {alert.suggested_qty ?? "not available"}
                      </div>
                    </div>
                  </div>

                  <AiVerifiedBlock
                    summary={alert.ai_summary}
                    provider={alert.ai_provider}
                    usedFallback={alert.ai_provider.includes("fallback")}
                    aiRejected={alert.ai_rejected}
                    validationError={alert.ai_validation_error}
                  />

                  <div>
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedNotify((p) => ({
                          ...p,
                          [alert.id]: !p[alert.id],
                        }))
                      }
                      className="inline-flex items-center gap-1 text-xs font-medium text-sky-700 hover:underline dark:text-sky-400 cursor-pointer"
                    >
                      {expandedNotify[alert.id] ? (
                        <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronDown
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                      )}
                      <span>Notification Payload Preview (Slack / Email)</span>
                    </button>
                    {expandedNotify[alert.id] ? (
                      <pre className="mt-2 max-h-48 overflow-auto rounded-lg border border-slate-200 bg-slate-950 p-3 text-xs text-slate-100 dark:border-slate-800">
                        {JSON.stringify(alert.notification_payload, null, 2)}
                      </pre>
                    ) : null}
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor={`buyer-${alert.id}`}
                        className="mb-1 block text-xs font-medium"
                      >
                        Buyer Name <span className="text-red-500">*</span>
                      </label>
                      <Input
                        id={`buyer-${alert.id}`}
                        value={buyerNames[alert.id] ?? ""}
                        onChange={(e) =>
                          setBuyerNames((p) => ({
                            ...p,
                            [alert.id]: e.target.value,
                          }))
                        }
                        placeholder="e.g. Alex Rivera"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`comment-${alert.id}`}
                        className="mb-1 block text-xs font-medium"
                      >
                        Comment (optional)
                      </label>
                      <Input
                        id={`comment-${alert.id}`}
                        value={comments[alert.id] ?? ""}
                        onChange={(e) =>
                          setComments((p) => ({
                            ...p,
                            [alert.id]: e.target.value,
                          }))
                        }
                        placeholder="Optional note..."
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      variant="outline"
                      disabled={submittingId === alert.id}
                      onClick={() => handleDecision(alert.id, "reject")}
                    >
                      <XCircle
                        className="h-4 w-4 text-red-500"
                        aria-hidden="true"
                      />
                      <span>Reject (No PO)</span>
                    </Button>
                    <Button
                      variant="success"
                      disabled={submittingId === alert.id}
                      onClick={() => handleDecision(alert.id, "approve")}
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      <span>
                        {submittingId === alert.id
                          ? "Issuing..."
                          : `Approve PO (${alert.suggested_qty ?? 0} units)`}
                      </span>
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* Data Quality Edge Cases */}
      {pendingWarnings.length > 0 ? (
        <section className="space-y-4">
          <h2 className="text-lg font-semibold">
            Data Quality Warnings ({pendingWarnings.length})
          </h2>
          <div className="space-y-4">
            {pendingWarnings.map((alert) => (
              <Card key={alert.id} data-testid={`alert-card-${alert.sku}`}>
                <CardHeader className="pb-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-base font-bold">
                        {alert.sku}
                      </span>
                      <span className="text-base font-semibold">
                        {alert.product}
                      </span>
                      <StatusBadge status={alert.status} />
                    </div>
                    <Badge className="border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      No PO Eligible
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-3">
                  {alert.validation_errors?.length > 0 ? (
                    <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                      <strong>Rule check:</strong>{" "}
                      {alert.validation_errors.join("; ")}
                    </div>
                  ) : null}
                  <AiVerifiedBlock
                    summary={alert.ai_summary}
                    provider={alert.ai_provider}
                    usedFallback={alert.ai_provider.includes("fallback")}
                    aiRejected={alert.ai_rejected}
                    validationError={alert.ai_validation_error}
                  />

                  <div>
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedNotify((p) => ({
                          ...p,
                          [alert.id]: !p[alert.id],
                        }))
                      }
                      className="inline-flex items-center gap-1 text-xs font-medium text-sky-700 hover:underline dark:text-sky-400 cursor-pointer"
                    >
                      {expandedNotify[alert.id] ? (
                        <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronDown
                          className="h-3.5 w-3.5"
                          aria-hidden="true"
                        />
                      )}
                      <span>Notification Payload Preview (Slack / Email)</span>
                    </button>
                    {expandedNotify[alert.id] ? (
                      <pre className="mt-2 max-h-48 overflow-auto rounded-lg border border-slate-200 bg-slate-950 p-3 text-xs text-slate-100 dark:border-slate-800">
                        {JSON.stringify(alert.notification_payload, null, 2)}
                      </pre>
                    ) : null}
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                    <div className="flex-1">
                      <label
                        htmlFor={`buyer-${alert.id}`}
                        className="mb-1 block text-xs font-medium"
                      >
                        Reviewer Name <span className="text-red-500">*</span>
                      </label>
                      <Input
                        id={`buyer-${alert.id}`}
                        value={buyerNames[alert.id] ?? ""}
                        onChange={(e) =>
                          setBuyerNames((p) => ({
                            ...p,
                            [alert.id]: e.target.value,
                          }))
                        }
                        placeholder="Name to acknowledge warning..."
                      />
                    </div>
                    <Button
                      variant="outline"
                      disabled={submittingId === alert.id}
                      onClick={() => handleDecision(alert.id, "reject")}
                    >
                      Acknowledge Warning
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
