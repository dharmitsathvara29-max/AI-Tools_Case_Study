import { expect, test } from "@playwright/test";

test("17. Playwright E2E: run workflow -> open alert -> approve -> see audit entry", async ({
  page,
}) => {
  await page.goto("/");

  await expect(
    page.getByRole("heading", { name: "Inventory Reorder Alerts" })
  ).toBeVisible();

  // Step 1: Run check
  await page.getByRole("button", { name: "Run Check Now" }).click();
  await expect(page.getByRole("status")).toContainText("Check complete");

  // Step 2: Approve A101 right in the queue
  const a101Card = page.getByTestId("alert-card-A101");
  await expect(a101Card).toBeVisible();
  await expect(
    a101Card.getByText("AI-generated, verified by rules")
  ).toBeVisible();

  await a101Card.getByLabel(/Buyer Name/i).fill("E2E Buyer");
  await a101Card.getByLabel(/Comment/i).fill("Approved in Playwright E2E");
  await a101Card.getByRole("button", { name: /Approve PO/i }).click();

  await expect(page.getByRole("status")).toContainText(
    "Approved A101: Purchase Order PO-"
  );

  // Step 3: Verify Buyer Log entry
  await page.getByRole("link", { name: "Buyer Log", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Immutable Audit Log" })
  ).toBeVisible();

  const row = page.locator("tbody tr", { hasText: "A101" }).first();
  await expect(row).toContainText("E2E Buyer");
  await expect(row).toContainText("approved");
  await expect(row).toContainText("PO-");
});
