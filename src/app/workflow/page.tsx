"use client";

import * as React from "react";
import { AlertCircle, CheckCircle2, Play, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

interface WorkflowPayload {
  steps: Array<{
    step: number;
    name: string;
    actor: "RULE" | "AI" | "HUMAN";
    description: string;
  }>;
  latestRun: {
    id: string;
    fetched_count: number;
    validated_count: number;
    flagged_count: number;
    deduplicated_count: number;
    summarized_count: number;
    sent_count: number;
  } | null;
  aiStatus: {
    hasGeminiKey: boolean;
    geminiModel: string;
    activeProviderName: string;
  };
  systemPrompt: string;
  testReport: {
    total: number;
    passed: number;
    failed: number;
    durationMs: number;
    rows: Array<{
      id: string;
      name: string;
      expected: string;
      actual: string;
      status: "PASS" | "FAIL";
    }>;
  };
}

export default function WorkflowAndTestsPage() {
  const [data, setData] = React.useState<WorkflowPayload | null>(null);
  const [runningTests, setRunningTests] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/workflow?includeTests=1", {
          cache: "no-store",
        });
        const json = await res.json();
        if (!active) return;
        if (!res.ok) throw new Error(json.error ?? "Failed to load workflow.");
        setData(json);
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : "Failed to load workflow deliverables."
        );
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleRunTests = async () => {
    setRunningTests(true);
    setError(null);
    try {
      const res = await fetch("/api/workflow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "run_tests" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Failed to run tests.");
      setData((prev) => (prev ? { ...prev, testReport: json.testReport } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to run tests.");
    } finally {
      setRunningTests(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">
          Workflow, Prompt &amp; Test Report
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Deliverables for Case Study 152: scheduled decision logic, grounded
          Gemini prompt, and automated test results.
        </p>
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

      {/* Deliverable 1: Scheduled Workflow & Decision Logic */}
      <Card>
        <CardHeader>
          <CardTitle>1. Scheduled Workflow &amp; Decision Logic</CardTitle>
          <CardDescription>
            Hourly node-cron trigger (equivalent to{" "}
            <code className="font-mono">/n8n/workflow.json</code> &amp;{" "}
            <code className="font-mono">/docs/workflow-and-rules.md</code>)
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {data?.latestRun ? (
            <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-center text-xs sm:grid-cols-6 dark:border-slate-800 dark:bg-slate-950">
              <div>
                <div className="text-slate-500">Fetched</div>
                <div className="text-base font-bold">
                  {data.latestRun.fetched_count}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Validated</div>
                <div className="text-base font-bold">
                  {data.latestRun.validated_count}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Flagged</div>
                <div className="text-base font-bold">
                  {data.latestRun.flagged_count}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Suppressed</div>
                <div className="text-base font-bold">
                  {data.latestRun.deduplicated_count}
                </div>
              </div>
              <div>
                <div className="text-slate-500">AI Summaries</div>
                <div className="text-base font-bold">
                  {data.latestRun.summarized_count}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Alerts Sent</div>
                <div className="text-base font-bold">
                  {data.latestRun.sent_count}
                </div>
              </div>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {data?.steps.map((s) => (
              <div
                key={s.step}
                className="flex items-start gap-2.5 rounded-lg border border-slate-200 p-2.5 text-sm dark:border-slate-800"
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-bold text-white dark:bg-slate-800">
                  {s.step}
                </span>
                <div>
                  <div className="flex items-center gap-2 font-medium">
                    <span>{s.name}</span>
                    <Badge className="border-slate-300 bg-slate-100 text-[10px] text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      {s.actor}
                    </Badge>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {s.description}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Deliverable 2: Concise, Data-Grounded Prompt */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>2. AI Prompt (/prompts/alert_summary.md)</CardTitle>
              <CardDescription>
                Grounded to single-SKU JSON; temperature 0.1; code validator
                blocks invented numbers or suppliers
              </CardDescription>
            </div>
            {data ? (
              <Badge className="border-sky-300 bg-sky-50 font-mono text-sky-900 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-200">
                {data.aiStatus.hasGeminiKey
                  ? `gemini-api (${data.aiStatus.geminiModel})`
                  : data.aiStatus.activeProviderName}
              </Badge>
            ) : null}
          </div>
        </CardHeader>
        <CardContent>
          <pre className="whitespace-pre-wrap rounded-lg border border-slate-200 bg-slate-50 p-3.5 font-mono text-xs leading-relaxed text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
            {data?.systemPrompt ?? "Loading prompt..."}
          </pre>
        </CardContent>
      </Card>

      {/* Deliverable 4: Test Report */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>
                3. Automated Test Report (
                {data
                  ? `${data.testReport.passed}/${data.testReport.total} PASS`
                  : "Loading..."}
                )
              </CardTitle>
              <CardDescription>
                Covers thresholds, edge cases, deduplication, AI grounding, and
                buyer approval controls
              </CardDescription>
            </div>
            <Button
              size="sm"
              onClick={handleRunTests}
              disabled={runningTests}
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{runningTests ? "Running..." : "Run Tests"}</span>
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {data?.testReport ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase text-slate-500 dark:border-slate-800">
                    <th className="py-2 pr-3">Test</th>
                    <th className="py-2 pr-3">Expected</th>
                    <th className="py-2 pr-3">Actual</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.testReport.rows.map((r) => (
                    <tr
                      key={r.id}
                      className="border-b border-slate-100 last:border-0 dark:border-slate-800/70"
                    >
                      <td className="py-2 pr-3 font-medium">{r.name}</td>
                      <td className="py-2 pr-3 text-xs text-slate-600 dark:text-slate-400">
                        {r.expected}
                      </td>
                      <td className="py-2 pr-3 text-xs">{r.actual}</td>
                      <td className="py-2">
                        <Badge
                          className={
                            r.status === "PASS"
                              ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                              : "border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300"
                          }
                        >
                          {r.status === "PASS" ? (
                            <CheckCircle2
                              className="h-3 w-3"
                              aria-hidden="true"
                            />
                          ) : (
                            <XCircle className="h-3 w-3" aria-hidden="true" />
                          )}
                          <span>{r.status}</span>
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
