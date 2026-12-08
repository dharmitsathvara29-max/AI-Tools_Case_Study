"use client";

import * as React from "react";
import { AlertCircle, Download, Lock, RefreshCw } from "lucide-react";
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
import { formatTimestamp } from "@/lib/utils";

interface AuditEntryDto {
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

export default function AuditLogPage() {
  const [entries, setEntries] = React.useState<AuditEntryDto[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const loadAudit = React.useCallback(async (withSpinner: boolean = true) => {
    if (withSpinner) setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/audit", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Failed to load audit log.");
      setEntries(json.entries);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load audit log.");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/audit", { cache: "no-store" });
        const json = await res.json();
        if (!active) return;
        if (!res.ok) throw new Error(json.error ?? "Failed to load audit log.");
        setEntries(json.entries);
      } catch (err) {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load audit log.");
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">
            Immutable Audit Log
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Append-only ledger of all buyer approvals, rejections, and purchase
            orders. No update or delete endpoints exist.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            onClick={() => void loadAudit(true)}
            disabled={loading}
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Refresh</span>
          </Button>
          <a
            href="/api/audit?format=csv"
            download="inventory-audit-log.csv"
            className="inline-flex h-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 dark:bg-sky-500 dark:text-slate-950 dark:hover:bg-sky-400"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>Export to CSV</span>
          </a>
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

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>Decision Trail ({entries.length})</CardTitle>
              <CardDescription>
                Every buyer action is recorded with timestamp and PO reference
              </CardDescription>
            </div>
            <Badge className="border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
              <Lock className="h-3 w-3" aria-hidden="true" />
              <span>Append-Only</span>
            </Badge>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="space-y-2 py-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="h-10 animate-pulse rounded bg-slate-100 dark:bg-slate-800"
                />
              ))}
            </div>
          ) : entries.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No audit entries recorded yet. Approve or reject an alert in the
              Approval Queue to create an immutable log entry.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <th className="py-3 pr-4 font-semibold">Alert ID</th>
                    <th className="py-3 pr-4 font-semibold">SKU</th>
                    <th className="py-3 pr-4 font-semibold">Status</th>
                    <th className="py-3 pr-4 font-semibold">Alert Date</th>
                    <th className="py-3 pr-4 font-semibold">Buyer Name</th>
                    <th className="py-3 pr-4 font-semibold">Decision</th>
                    <th className="py-3 pr-4 font-semibold">Timestamp</th>
                    <th className="py-3 pr-4 font-semibold">PO ID</th>
                    <th className="py-3 font-semibold">Comment</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.map((entry) => (
                    <tr
                      key={entry.id}
                      className="border-b border-slate-100 last:border-0 dark:border-slate-800/70"
                    >
                      <td className="py-3 pr-4 font-mono text-xs">
                        {entry.alert_id}
                      </td>
                      <td className="py-3 pr-4 font-mono font-semibold">
                        {entry.sku}
                      </td>
                      <td className="py-3 pr-4">
                        <StatusBadge status={entry.status} />
                      </td>
                      <td className="py-3 pr-4 text-xs">
                        {formatTimestamp(entry.alert_date)}
                      </td>
                      <td className="py-3 pr-4 font-medium">
                        {entry.buyer_name}
                      </td>
                      <td className="py-3 pr-4">
                        <Badge
                          className={
                            entry.decision === "approved"
                              ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                              : "border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                          }
                        >
                          {entry.decision}
                        </Badge>
                      </td>
                      <td className="py-3 pr-4 text-xs">
                        {formatTimestamp(entry.timestamp)}
                      </td>
                      <td className="py-3 pr-4 font-mono text-xs font-semibold">
                        {entry.po_id ?? "—"}
                      </td>
                      <td className="py-3 text-xs text-slate-600 dark:text-slate-400">
                        {entry.comment ?? "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
