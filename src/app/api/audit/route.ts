import { NextRequest, NextResponse } from "next/server";
import { getDb, listAuditLog } from "@/lib/db";

export const dynamic = "force-dynamic";

function csvCell(value: string | null | undefined): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  return str.includes(",") || str.includes('"') || str.includes("\n")
    ? `"${str.replace(/"/g, '""')}"`
    : str;
}

// Append-only audit log: exposes GET only (no update or delete endpoints).
export async function GET(request: NextRequest) {
  try {
    const entries = listAuditLog(getDb());

    if (request.nextUrl.searchParams.get("format") === "csv") {
      const header = "alert_id,sku,status,alert_date,buyer_name,decision,comment,timestamp,po_id";
      const lines = entries.map((e) =>
        [
          csvCell(e.alert_id),
          csvCell(e.sku),
          csvCell(e.status),
          csvCell(e.alert_date),
          csvCell(e.buyer_name),
          csvCell(e.decision),
          csvCell(e.comment),
          csvCell(e.timestamp),
          csvCell(e.po_id),
        ].join(",")
      );
      return new NextResponse([header, ...lines].join("\n") + "\n", {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": 'attachment; filename="inventory-audit-log.csv"',
        },
      });
    }

    return NextResponse.json({ entries });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load audit log." },
      { status: 500 }
    );
  }
}
