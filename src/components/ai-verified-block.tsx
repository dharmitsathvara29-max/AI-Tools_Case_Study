import { AlertTriangle, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";

interface AiVerifiedBlockProps {
  summary: string;
  provider?: string;
  usedFallback?: boolean;
  aiRejected?: boolean;
  validationError?: string | null;
}

export function AiVerifiedBlock({
  summary,
  provider,
  usedFallback,
  aiRejected,
  validationError,
}: AiVerifiedBlockProps) {
  return (
    <div className="rounded-lg border border-sky-200/80 bg-sky-50/50 p-3.5 dark:border-sky-900/60 dark:bg-sky-950/20">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <Badge className="border-sky-300 bg-sky-100 text-sky-900 dark:border-sky-800 dark:bg-sky-900/60 dark:text-sky-200">
          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
          <span>AI-generated, verified by rules</span>
        </Badge>
        <div className="flex flex-wrap items-center gap-1.5">
          {aiRejected ? (
            <Badge className="border-red-300 bg-red-100 text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-300">
              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
              <span>AI output rejected</span>
            </Badge>
          ) : null}
          {usedFallback ? (
            <Badge className="border-amber-300 bg-amber-100 text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300">
              <span>Template fallback</span>
            </Badge>
          ) : null}
          {provider ? (
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
              {provider}
            </span>
          ) : null}
        </div>
      </div>
      <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-slate-800 dark:text-slate-200">
        {summary}
      </pre>
      {validationError ? (
        <p className="mt-2 border-t border-sky-200/70 pt-1.5 text-xs text-amber-800 dark:border-sky-900/60 dark:text-amber-300">
          Validator note: {validationError}
        </p>
      ) : null}
    </div>
  );
}
