import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDb, listAlerts, listPurchaseOrders } from "@/lib/db";
import { issuePurchaseOrder, rejectAlert } from "@/lib/workflow";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = getDb();
    return NextResponse.json({
      alerts: listAlerts(db),
      purchaseOrders: listPurchaseOrders(db),
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load alerts." },
      { status: 500 }
    );
  }
}

const AlertDecisionSchema = z.object({
  alertId: z.string().min(1),
  action: z.enum(["approve", "reject"]),
  buyerName: z.string().trim().min(1, "Buyer name is required."),
  comment: z.string().max(500).optional(),
});

export async function POST(request: NextRequest) {
  try {
    const parsed = AlertDecisionSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid decision payload." },
        { status: 400 }
      );
    }

    const db = getDb();
    if (parsed.data.action === "approve") {
      const result = issuePurchaseOrder(
        {
          alertId: parsed.data.alertId,
          buyerName: parsed.data.buyerName,
          comment: parsed.data.comment,
        },
        db
      );
      return NextResponse.json(result);
    }

    const result = rejectAlert(
      {
        alertId: parsed.data.alertId,
        buyerName: parsed.data.buyerName,
        comment: parsed.data.comment,
      },
      db
    );
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Decision failed.";
    return NextResponse.json({ error: message }, { status: message.includes("not found") ? 404 : 400 });
  }
}
