import { expect, test } from "@playwright/test";

test("a blocked laptop microphone leaves the sample editable", async ({ page }) => {
  await page.route("**/voice/availability", r => r.fulfill({json: {hindiHinglish: true}}));
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: async () => { throw new DOMException("Blocked", "NotAllowedError"); }
    });
    const Speech = class {
      onerror?: (event: {error: string}) => void;
      start() { this.onerror?.({error: "not-allowed"}); }
      stop() {}
    };
    Object.assign(window, { SpeechRecognition: Speech, webkitSpeechRecognition: Speech });
  });
  await page.goto("/");
  await page.getByRole("button", {name: "Speak order"}).click();
  await expect(page.getByText(/allow microphone access/i)).toBeVisible();
  await page.locator("#try-order").fill("2 kg rice");
  await expect(page.getByText("₹180.00", {exact:true})).toHaveCount(2);
});

test("untyped FLAC uploads keep their audio bytes and require review", async ({ page }) => {
  const shop = { id: "clip-shop", name: "Kirana", presetType: "kirana", defaultLocale: "en" };
  await page.addInitScript(shop => {
    localStorage.setItem("voicekhata_locale_v1", "en");
    localStorage.setItem("voicekhata_session_v1", JSON.stringify({
      token: "fixture", expiresAt: "2099-01-01", shop, user: { emailVerified: true }
    }));
  }, shop);
  const transcript = "दस किलो चावल";
  const bytes = Buffer.concat([Buffer.from("fLaC"), Buffer.alloc(512, 5)]);
  let payload = Buffer.alloc(0);
  await page.route("**/api/**", route => {
    const url = route.request().url();
    if (url.endsWith("/transcribe")) {
      payload = Buffer.from(route.request().postDataBuffer() ?? []);
      return route.fulfill({ json: {
        transcript, languageCode: "hi", provider: "local-faster-whisper",
        profile: "hindi-hinglish", needsReview: false
      } });
    }
    return route.fulfill({ json: url.endsWith("/bootstrap")
      ? { shop, products: [], customers: [], categories: [], register: null }
      : { hindiHinglish: true } });
  });
  await page.goto("/counter");
  await page.getByRole("combobox", { name: "Speech recognizer" }).selectOption("hindi-hinglish");
  await page.locator("input[type=file]").first().setInputFiles({
    name: "order.flac", mimeType: "application/octet-stream", buffer: bytes
  });
  await expect(page.getByRole("button", { name: "दस", exact: true })).toBeVisible();
  expect(payload.toString("latin1")).toMatch(/content-type: audio\/flac/i);
  expect(payload.includes(bytes)).toBe(true);
  await expect(page.getByRole("button", { name: "Save sale" })).toHaveCount(0);
});

test("extension markers are removed before the interactive sample bill hydrates", async ({page}) => {
  const warnings: string[] = [];
  page.on("console", message => {
    if (/hydrat|bis_skin_checked/i.test(message.text())) warnings.push(message.text());
  });
  page.on("pageerror", error => warnings.push(error.message));
  await page.addInitScript(() => {
    // Emulate an extension changing the DOM as the HTML parser creates it.
    const observer = new MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node instanceof HTMLDivElement) {
          node.setAttribute("bis_skin_checked", "1");
          performance.mark("marker-injected");
        }
      }
    });
    observer.observe(document, { childList:true, subtree:true });
    document.addEventListener("readystatechange", () => observer.disconnect(), { once:true });
  });
  await page.goto("/");
  expect(await page.evaluate(() => performance.getEntriesByName("marker-injected").length)).toBeGreaterThan(0);
  await expect(page.locator("[bis_skin_checked]")).toHaveCount(0);
  await page.getByRole("button", {name: "Hinglish"}).click();
  await expect(page.getByText("₹85.00", {exact:true})).toBeVisible();
  await page.locator("#try-order").fill("2 kg rice");
  await expect(page.getByText("₹180.00", {exact:true})).toHaveCount(2);
  expect(warnings).toEqual([]);
});

test("phone counter finds a non-frequent product and exposes all shop routes", async ({page}) => {
  const shop = {id:"demo-shop", name:"Kirana", presetType:"kirana", defaultLocale:"en"};
  await page.setViewportSize({width: 375, height: 812});
  await page.addInitScript(shop => {
    localStorage.setItem("voicekhata_locale_v1", "en");
    localStorage.setItem("voicekhata_session_v1", JSON.stringify({
      token:"fixture", expiresAt:"2099-01-01", shop, user:{emailVerified:true}
    }));
  }, shop);
  const products = Array.from({length: 15}, (_, i) => ({
    id: "item-" + i, canonicalName: i === 14 ? "Rice" : "Product " + i,
    skuCode: "test-" + i, aliases: i === 14 ? ["चावल"] : [], isFrequent: i < 12,
    skuType:"loose", baseUnit:"g", sellUnitName:"kg", sellUnitBaseQty:1000,
    sellPricePaise:9000, gstRateBps:0, availableQtyBase:5000, isActive:true
  }));
  await page.route("**/api/**", route => route.fulfill({
    json: route.request().url().endsWith("/bootstrap")
      ? {shop,products,customers:[],categories:[],register:null}
      : { hindiHinglish:true }
  }));
  await page.goto("/counter");
  const search = page.getByRole("searchbox");
  await search.fill("चावल");
  await page.getByRole("button",{name:/Rice/}).click();
  await expect(page.getByRole("button",{name:/Rice/})).toHaveAttribute("aria-pressed","true");
  await search.fill("unknown");
  await expect(page.getByText(/No matching products/)).toBeVisible();
  await search.fill("test-14");
  await expect(page.getByRole("button",{name:/Rice/})).toHaveCount(1);
  await page.getByRole("button",{name:"More",exact:true}).click();
  await expect(page.getByRole("dialog").getByRole("link")).toHaveCount(8);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(375);
});
