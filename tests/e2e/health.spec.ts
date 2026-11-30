import { expect, test } from "@playwright/test";

test("counter human test bench generates bill and navigates full workspace routes", async ({
  page
}) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "VoiceKhata" })).toBeVisible();

  const desktopNav = page.getByRole("navigation", { name: "Workspace Sections" });
  await expect(desktopNav).toBeVisible();

  // Default Hindi locale renders localized Counter card before switching languages
  await expect(page.getByText(/ड्राफ्ट कार्ड/)).toBeVisible();

  // Navigate to dedicated Voice Q&A (/qa) route and verify Privacy Veil reveal + query execution
  await desktopNav.getByRole("link", { name: /बोल के पूछो/ }).click();
  await expect(page).toHaveURL(/\/qa$/);
  await expect(page.getByText("₹ ••••")).toBeVisible();
  await page.getByRole("button", { name: /गोपनीय उत्तर दिखाएं/ }).click();
  await expect(page.getByText("₹ ••••")).toHaveCount(0);

  // Navigate across dedicated App Router pages
  await desktopNav.getByRole("link", { name: /खाता/ }).click();
  await expect(page).toHaveURL(/\/khata$/);

  await desktopNav.getByRole("link", { name: /स्टॉक/ }).click();
  await expect(page).toHaveURL(/\/inventory$/);

  await desktopNav.getByRole("link", { name: /गल्ला/ }).click();
  await expect(page).toHaveURL(/\/galla$/);

  await desktopNav.getByRole("link", { name: /कोपायलट/ }).click();
  await expect(page).toHaveURL(/\/copilot$/);

  await desktopNav.getByRole("link", { name: /काउंटर/ }).click();
  await expect(page).toHaveURL(/\/$/);

  // Switch to English and verify bill generation dialog flow
  await page.getByLabel("App and voice language").selectOption("en");
  await expect(page.getByText(/Draft Card/)).toBeVisible();

  await page.getByRole("button", { name: /Generate Bill/ }).click();
  await expect(page.getByText(/Retail Bill/)).toBeVisible();
  await page.getByRole("button", { name: /Close/ }).click();
});
