import { Badge } from "@/components/ui/badge";

const STATUS_STYLES: Record<string, string> = {
  REORDER:
    "border-red-300 bg-red-50 text-red-800 dark:border-red-800/70 dark:bg-red-950/60 dark:text-red-300",
  STOCKOUT_RISK:
    "border-orange-300 bg-orange-50 text-orange-800 dark:border-orange-800/70 dark:bg-orange-950/60 dark:text-orange-300",
  STALE_DATA:
    "border-yellow-300 bg-yellow-50 text-yellow-800 dark:border-yellow-700/70 dark:bg-yellow-950/60 dark:text-yellow-300",
  DATA_ERROR:
    "border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300",
  OK:
    "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300",
};

const DOT_STYLES: Record<string, string> = {
  REORDER: "bg-red-500",
  STOCKOUT_RISK: "bg-orange-500",
  STALE_DATA: "bg-yellow-500",
  DATA_ERROR: "bg-slate-500",
  OK: "bg-emerald-500",
};

export function StatusBadge({ status }: { status: string }) {
  const style = STATUS_STYLES[status] ?? STATUS_STYLES.DATA_ERROR;
  const dot = DOT_STYLES[status] ?? DOT_STYLES.DATA_ERROR;

  return (
    <Badge className={style}>
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden="true" />
      <span>{status}</span>
    </Badge>
  );
}
