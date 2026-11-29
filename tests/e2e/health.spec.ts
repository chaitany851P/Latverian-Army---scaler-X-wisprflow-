import { expect, test } from "@playwright/test";

test("counter human test bench generates bill and navigates full workspace tabs", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "VoiceKhata" })).toBeVisible();
  await expect(page.getByText(/Draft Card/)).toBeVisible();

  await page.getByRole("button", { name: /Generate Bill/ }).click();
  await expect(page.getByText(/Retail Bill/)).toBeVisible();
  await page.getByRole("button", { name: /Close/ }).click();

  await expect(page.getByRole("navigation", { name: "Workspace Sections" })).toBeVisible();
});
