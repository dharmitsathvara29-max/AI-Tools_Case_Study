import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  getDb,
  listInventoryItems,
  loadSampleInventoryRows,
  replaceInventoryItems,
  seedInventoryIfEmpty,
} from "@/lib/db";
import {
  evaluateInventoryBatch,
  loadRulesConfig,
  parseInventoryCsv,
} from "@/lib/rules";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const db = getDb();
    seedInventoryIfEmpty(db);
    const config = loadRulesConfig();
    const evaluated = evaluateInventoryBatch(listInventoryItems(db), config);

    const search = request.nextUrl.searchParams.get("search")?.trim().toLowerCase() ?? "";
    const statusFilter = request.nextUrl.searchParams.get("status")?.trim().toUpperCase() ?? "ALL";

    const items = evaluated.filter((item) => {
      const matchesStatus = statusFilter === "ALL" || item.status === statusFilter;
      const matchesSearch =
        !search ||
        item.sku.toLowerCase().includes(search) ||
        item.product.toLowerCase().includes(search) ||
        (item.supplier ?? "").toLowerCase().includes(search);
      return matchesStatus && matchesSearch;
    });

    return NextResponse.json({ items, totalCount: evaluated.length, config });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load inventory." },
      { status: 500 }
    );
  }
}

const InventoryActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("reset") }),
  z.object({ action: z.literal("upload"), csvText: z.string().min(1) }),
]);

export async function POST(request: NextRequest) {
  try {
    const parsed = InventoryActionSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid inventory action." },
        { status: 400 }
      );
    }

    const db = getDb();
    if (parsed.data.action === "reset") {
      const rows = loadSampleInventoryRows();
      const count = replaceInventoryItems(db, rows);
      return NextResponse.json({ count });
    }

    const csvResult = parseInventoryCsv(parsed.data.csvText);
    if (csvResult.errors.length > 0 && csvResult.rows.length === 0) {
      return NextResponse.json({ error: csvResult.errors.join(" ") }, { status: 400 });
    }
    const inserted = replaceInventoryItems(db, csvResult.rows);
    return NextResponse.json({ inserted, warnings: csvResult.errors });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to update inventory." },
      { status: 500 }
    );
  }
}
