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

  // Navigate to dedicated Voice Q&A (/qa) route, verify answer + Privacy Veil toggle + preset switch
  await desktopNav.getByRole("link", { name: /बोल के पूछो/ }).click();
  await expect(page).toHaveURL(/\/qa$/);
  await expect(page.getByRole("button", { name: /^छिपाएं$/ })).toBeVisible();
  await page.getByRole("button", { name: /^छिपाएं$/ }).click();
  await expect(page.getByText("₹ ••••").first()).toBeVisible();
  await page.getByRole("button", { name: /गोपनीय उत्तर दिखाएं/ }).click();
  await expect(page.getByText("₹ ••••")).toHaveCount(0);
  await page.getByRole("button", { name: /ग्राहक का बाकी उधार/ }).click();
  await expect(page.getByText(/Ramesh/i).first()).toBeVisible();

  // Navigate across dedicated App Router pages
  await desktopNav.getByRole("link", { name: /खाता/ }).click();
  await expect(page).toHaveURL(/\/khata$/);
  await expect(page.getByText(/क्रम: ज़्यादा से कम बाकी उधार/)).toBeVisible();
  await expect(page.getByText(/₹2450\.00/).first()).toBeVisible();

  await desktopNav.getByRole("link", { name: /स्टॉक/ }).click();
  await expect(page).toHaveURL(/\/inventory$/);

  const voiceStockInput = page.getByLabel(/बोलकर स्टॉक जोड़ें/);
  await voiceStockInput.fill("2 bori basmati rice 1800");
  await voiceStockInput.press("Enter");
  await expect(page.getByRole("button", { name: /स्टॉक में जोड़ें/ })).toBeVisible();
  await page.getByRole("button", { name: /स्टॉक में जोड़ें/ }).click();
  await expect(page.getByText(/Restocked in Sandbox/)).toBeVisible();

  await expect(page.getByText(/दुकान के सभी आइटम और MRP/)).toBeVisible();
  await page.getByRole("button", { name: /MRP बदलें/ }).first().click();
  const mrpEditInput = page.getByRole("spinbutton").first();
  await mrpEditInput.fill("99");
  await mrpEditInput.press("Enter");
  await expect(page.getByText(/₹99\.00/).first()).toBeVisible();

  await desktopNav.getByRole("link", { name: /गल्ला/ }).click();
  await expect(page).toHaveURL(/\/galla$/);

  await desktopNav.getByRole("link", { name: /कोपायलट/ }).click();
  await expect(page).toHaveURL(/\/copilot$/);
  await expect(page.getByText(/क्लियरेंस छूट/).first()).toBeVisible();

  await desktopNav.getByRole("link", { name: /काउंटर/ }).click();
  await expect(page).toHaveURL(/\/$/);

  // Switch to English and verify Enter-to-parse + bill generation dialog flow
  await page.getByLabel("App and voice language").selectOption("en");
  await expect(page.getByText(/Draft Card/)).toBeVisible();

  const counterTranscript = page.getByLabel("Voice or typed transcript");
  await counterTranscript.fill("2 kilo basmati rice");
  await counterTranscript.press("Enter");
  await expect(page.getByText(/Basmati Rice/).first()).toBeVisible();

  await page.getByRole("button", { name: /Generate Bill/ }).click();
  await expect(page.getByText(/Retail Bill/)).toBeVisible();
  await page.getByRole("button", { name: /Close/ }).click();
});
