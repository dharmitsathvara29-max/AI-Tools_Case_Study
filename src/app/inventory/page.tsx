"use client";

import * as React from "react";
import { AlertCircle, RotateCcw, Search, Upload } from "lucide-react";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

interface InventoryRowDto {
  sku: string;
  product: string;
  current_stock: number | null;
  avg_daily_sales: number | null;
  lead_time_days: number | null;
  safety_stock: number | null;
  reorder_qty: number | null;
  supplier: string | null;
  supplier_notes: string | null;
  last_updated: string | null;
  reorder_point: number | null;
  days_of_cover: number | null;
  suggested_qty: number | null;
  status: string;
  validation_errors: string[];
}

export default function InventoryPage() {
  const [items, setItems] = React.useState<InventoryRowDto[]>([]);
  const [targetStockDays, setTargetStockDays] = React.useState(30);
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("ALL");
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const loadInventory = React.useCallback(
    async (withSpinner: boolean = true) => {
      if (withSpinner) setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (search.trim()) params.set("search", search.trim());
        if (statusFilter !== "ALL") params.set("status", statusFilter);
        const res = await fetch(`/api/inventory?${params.toString()}`, {
          cache: "no-store",
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error ?? "Failed to load inventory.");
        setItems(json.items);
        if (json.config?.target_stock_days) {
          setTargetStockDays(json.config.target_stock_days);
        }
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Failed to load inventory."
        );
      } finally {
        setLoading(false);
      }
    },
    [search, statusFilter]
  );

  React.useEffect(() => {
    let active = true;
    (async () => {
      try {
        const params = new URLSearchParams();
        if (search.trim()) params.set("search", search.trim());
        if (statusFilter !== "ALL") params.set("status", statusFilter);
        const res = await fetch(`/api/inventory?${params.toString()}`, {
          cache: "no-store",
        });
        const json = await res.json();
        if (!active) return;
        if (!res.ok) throw new Error(json.error ?? "Failed to load inventory.");
        setItems(json.items);
        if (json.config?.target_stock_days) {
          setTargetStockDays(json.config.target_stock_days);
        }
        setError(null);
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof Error ? err.message : "Failed to load inventory."
        );
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [search, statusFilter]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setNotice(null);
    try {
      const csvText = await file.text();
      const res = await fetch("/api/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "upload", csvText }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "CSV upload failed.");
      setNotice(`Uploaded ${json.inserted} SKU rows from ${file.name}.`);
      await loadInventory();
    } catch (err) {
      setError(err instanceof Error ? err.message : "CSV upload failed.");
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleReset = async () => {
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/inventory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Reset failed.");
      setNotice(`Reset dataset to ${json.count} sample SKUs.`);
      await loadInventory();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Reset failed.");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Inventory SKUs</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Explicit rules:{" "}
            <code className="font-mono text-xs">
              reorder_point = (avg_daily_sales × lead_time_days) + safety_stock
            </code>{" "}
            ·{" "}
            <code className="font-mono text-xs">
              days_of_cover = current_stock / avg_daily_sales
            </code>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            onChange={handleFileUpload}
            className="sr-only"
            id="csv-upload-input"
          />
          <Button
            variant="outline"
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            <span>Upload CSV</span>
          </Button>
          <Button variant="secondary" onClick={handleReset}>
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            <span>Reset Sample Data</span>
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
          className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
        >
          {notice}
        </div>
      ) : null}

      <Card>
        <CardHeader className="pb-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle>Evaluated Catalog ({items.length})</CardTitle>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative w-full sm:w-64">
                <Search
                  className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400"
                  aria-hidden="true"
                />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search SKU, product, supplier..."
                  aria-label="Search inventory"
                  className="pl-8"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter by status"
                className="h-9 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option value="ALL">All Statuses</option>
                <option value="REORDER">REORDER</option>
                <option value="STOCKOUT_RISK">STOCKOUT_RISK</option>
                <option value="DATA_ERROR">DATA_ERROR</option>
                <option value="STALE_DATA">STALE_DATA</option>
                <option value="OK">OK</option>
              </select>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="space-y-2 py-4">
              {Array.from({ length: 5 }).map((_, i) => (
                <div
                  key={i}
                  className="h-10 animate-pulse rounded bg-slate-100 dark:bg-slate-800"
                />
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No SKUs match your search/filter criteria.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <th className="py-3 pr-4 font-semibold">SKU</th>
                    <th className="py-3 pr-4 font-semibold">Product</th>
                    <th className="py-3 pr-4 font-semibold">Stock</th>
                    <th className="py-3 pr-4 font-semibold">Sales/d</th>
                    <th className="py-3 pr-4 font-semibold">Lead (d)</th>
                    <th className="py-3 pr-4 font-semibold">Reorder Pt</th>
                    <th className="py-3 pr-4 font-semibold">Cover (d)</th>
                    <th className="py-3 pr-4 font-semibold">Suggested Qty</th>
                    <th className="py-3 pr-4 font-semibold">Supplier</th>
                    <th className="py-3 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr
                      key={item.sku}
                      className="border-b border-slate-100 last:border-0 hover:bg-slate-50/70 dark:border-slate-800/70 dark:hover:bg-slate-800/30"
                    >
                      <td className="py-3 pr-4 font-mono font-semibold">
                        {item.sku}
                      </td>
                      <td className="py-3 pr-4">
                        <div className="font-medium">{item.product}</div>
                        {item.validation_errors.length > 0 ? (
                          <div className="text-xs text-red-600 dark:text-red-400">
                            {item.validation_errors[0]}
                          </div>
                        ) : null}
                      </td>
                      <td className="py-3 pr-4 font-mono tabular-nums">
                        {item.current_stock !== null ? (
                          item.current_stock
                        ) : (
                          <span className="text-slate-400">null</span>
                        )}
                      </td>
                      <td className="py-3 pr-4 font-mono tabular-nums">
                        {item.avg_daily_sales ?? "—"}
                      </td>
                      <td className="py-3 pr-4 font-mono tabular-nums">
                        {item.lead_time_days ?? "—"}
                      </td>
                      <td
                        className="py-3 pr-4 font-mono tabular-nums"
                        title={`Formula: (${item.avg_daily_sales ?? 0} * ${item.lead_time_days ?? 0}) + ${item.safety_stock ?? 0}`}
                      >
                        {item.reorder_point ?? "—"}
                      </td>
                      <td
                        className="py-3 pr-4 font-mono tabular-nums"
                        title="Formula: avg_daily_sales > 0 ? current_stock / avg_daily_sales : null"
                      >
                        {item.days_of_cover ?? "null"}
                      </td>
                      <td
                        className="py-3 pr-4 font-mono tabular-nums"
                        title={
                          item.reorder_qty
                            ? `Fixed supplier reorder_qty (${item.reorder_qty})`
                            : `max(0, ceil(${targetStockDays} * ${item.avg_daily_sales ?? 0} - ${item.current_stock ?? 0}))`
                        }
                      >
                        {item.suggested_qty ?? "—"}
                      </td>
                      <td className="py-3 pr-4 text-xs">
                        {item.supplier ?? (
                          <span className="italic text-slate-400">
                            not available
                          </span>
                        )}
                      </td>
                      <td className="py-3">
                        <StatusBadge status={item.status} />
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
