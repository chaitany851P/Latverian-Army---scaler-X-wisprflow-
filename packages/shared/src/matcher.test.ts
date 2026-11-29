import { describe, expect, it } from "vitest";
import { fuzzyMatchSkus, parseSandboxUtterance } from "./matcher.js";

describe("Multilingual Hinglish & Indic parser + Fuse.js matcher", () => {
  it("parses Hindi Devanagari utterance with spoken inline price and khata udhaar", () => {
    const res = parseSandboxUtterance("रमेश भाई के खाते में 2 किलो खान 20 रुपए किलो", "kirana");

    expect(res.draft.intent).toBe("SALE");
    expect(res.draft.items[0]?.skuId).toBe("SKU_SUGAR");
    expect(res.draft.items[0]?.quantityBase).toBe(2000);
    expect(res.draft.items[0]?.unitPricePaise).toBe(2000); // overridden ₹20/kg
    expect(res.subtotalPaise).toBe(4000); // ₹40.00
    expect(res.draft.paymentSplit.udhaarPaise).toBe(4000);
    expect(res.draft.ambiguousFields).toContain("customerId");
  });

  it("parses Gujarati, Punjabi, Tamil, Telugu, and Malayalam scripts uniformly", () => {
    const gu = parseSandboxUtterance("રમેશ 2 કિલો ખાંડ 20 રૂપિયા કિલો", "kirana");
    expect(gu.draft.items[0]?.skuId).toBe("SKU_SUGAR");
    expect(gu.subtotalPaise).toBe(4000);

    const guChana = parseSandboxUtterance("રમેશભાઈ ના ખાતામાં બે કિલો ચણા દાળ", "kirana");
    expect(guChana.draft.items[0]?.skuId).toBe("SKU_CHANA_DAL");
    expect(guChana.draft.items[0]?.quantityBase).toBe(2000);
    expect(guChana.subtotalPaise).toBe(19200);
    expect(guChana.draft.paymentSplit.udhaarPaise).toBe(19200);
    expect(guChana.draft.paymentSplit.cashPaise).toBe(0);

    const ta = parseSandboxUtterance("ரமேஷ் 2 கிலோ அரிசி", "kirana");
    expect(ta.draft.items[0]?.skuId).toBe("SKU_BASMATI_RICE");
    expect(ta.subtotalPaise).toBe(18000);

    const te = parseSandboxUtterance("రమేష్ 2 కిలో బియ్యం", "kirana");
    expect(te.draft.items[0]?.skuId).toBe("SKU_BASMATI_RICE");

    const ml = parseSandboxUtterance("രമേശ് 2 കിലോ അരി", "kirana");
    expect(ml.draft.items[0]?.skuId).toBe("SKU_BASMATI_RICE");
  });

  it("parses code-mixed Latin sale with split payment and ambiguous Ramesh candidates", () => {
    const res = parseSandboxUtterance(
      "Ramesh ko 2 kilo chawal, 1 litre doodh, 100 rupaye jama, baaki mahine ke end mein",
      "kirana"
    );

    expect(res.draft.intent).toBe("SALE");
    expect(res.draft.items.length).toBeGreaterThanOrEqual(2);
    expect(res.draft.paymentSplit.cashPaise).toBe(10000);
    expect(res.draft.paymentSplit.udhaarPaise).toBe(13400);
    expect(res.draft.ambiguousFields).toContain("customerId");
    expect(res.candidateCustomers.length).toBe(2);
  });

  it("normalizes Indian quantity terms like pao and dedh", () => {
    const res = parseSandboxUtterance("dedh kilo chawal aur pao toor dal", "kirana");
    expect(res.draft.items[0]?.quantityBase).toBe(1500);
    expect(res.draft.items[1]?.quantityBase).toBe(250);
  });

  it("parses petty cash (chhota kharcha) and correction intents", () => {
    const expense = parseSandboxUtterance("200 rupaye chai aur transport kharcha");
    expect(expense.draft.intent).toBe("EXPENSE");
    expect(expense.draft.paymentSplit.cashPaise).toBe(20000);

    const correction = parseSandboxUtterance("Nahi 2 nahi 1 kilo");
    expect(correction.draft.intent).toBe("CORRECTION");
  });

  it("defaults walk-in sales without credit keywords to cash and rejects unrelated fuzzy noise", () => {
    const cashSale = parseSandboxUtterance("2 kilo chawal", "kirana");
    expect(cashSale.draft.paymentSplit.cashPaise).toBe(18000);
    expect(cashSale.draft.paymentSplit.udhaarPaise).toBe(0);

    const unknown = parseSandboxUtterance("2 kilo zzzunknown", "kirana");
    expect(unknown.draft.items.length).toBe(0);
    expect(unknown.draft.ambiguousFields).toContain("items");

    const tea = parseSandboxUtterance("1 pack chai patti", "kirana");
    expect(tea.draft.intent).toBe("SALE");
    expect(tea.draft.items[0]?.skuId).toBe("SKU_TEA");

    const guSplit = parseSandboxUtterance("રમેશ 2 કિલો ચણા દાળ 100 રૂપિયા આપ્યા બાકી ખાતામાં", "kirana");
    expect(guSplit.draft.paymentSplit.cashPaise).toBe(10000);
    expect(guSplit.draft.paymentSplit.udhaarPaise).toBe(9200);

    const paymentOnly = parseSandboxUtterance("રમેશ ના 200 જમા", "kirana");
    expect(paymentOnly.draft.intent).toBe("PAYMENT");
    expect(paymentOnly.draft.paymentSplit.cashPaise).toBe(20000);
  });

  it("handles empty transcript gracefully without throwing", () => {
    const empty = parseSandboxUtterance("   ");
    expect(empty.draft.ambiguousFields).toContain("empty_transcript");
    expect(empty.warnings.length).toBeGreaterThan(0);
  });

  it("matches regional SKU spelling variants via Fuse.js", () => {
    const matches = fuzzyMatchSkus("kanda", "produce");
    expect(matches[0]?.skuId).toBe("SKU_ONION");
  });

  it("patches active cart quantity and removes items on CORRECTION instead of wiping cart", () => {
    const base = parseSandboxUtterance("रमेश भाई के खाते में 2 किलो खान 20 रुपए किलो", "kirana");
    const qtyPatched = parseSandboxUtterance("Nahi 2 nahi 1 kilo", "kirana", base);

    expect(qtyPatched.draft.intent).toBe("CORRECTION");
    expect(qtyPatched.draft.items.length).toBe(1);
    expect(qtyPatched.draft.items[0]?.skuId).toBe("SKU_SUGAR");
    expect(qtyPatched.draft.items[0]?.quantityBase).toBe(1000);
    expect(qtyPatched.subtotalPaise).toBe(2000);
    expect(qtyPatched.draft.paymentSplit.udhaarPaise).toBe(2000);
    expect(qtyPatched.englishSummary).toContain("Corrected Bill");

    const multi = parseSandboxUtterance("Ramesh ko 2 kilo chawal, 1 litre doodh, 100 rupaye jama", "kirana");
    const removedMilk = parseSandboxUtterance("doodh hatao", "kirana", multi);
    expect(removedMilk.draft.items.length).toBe(1);
    expect(removedMilk.draft.items[0]?.skuId).toBe("SKU_BASMATI_RICE");
    expect(removedMilk.subtotalPaise).toBe(18000);
    expect(removedMilk.draft.paymentSplit.cashPaise).toBe(10000);
    expect(removedMilk.draft.paymentSplit.udhaarPaise).toBe(8000);

    const gramEdit = parseSandboxUtterance("nahi 500 gram", "kirana", removedMilk);
    expect(gramEdit.draft.items[0]?.quantityBase).toBe(500);
    expect(gramEdit.subtotalPaise).toBe(4500);
    expect(gramEdit.draft.paymentSplit.cashPaise).toBe(4500);
    expect(gramEdit.draft.paymentSplit.udhaarPaise).toBe(0);
  });

  it("captures unnumbered items after 'aur' and normalizes spoken numbers above 5", () => {
    const pair = parseSandboxUtterance("2 kilo chawal aur doodh", "kirana");
    expect(pair.draft.items.length).toBe(2);
    expect(pair.draft.items[0]?.skuId).toBe("SKU_BASMATI_RICE");
    expect(pair.draft.items[0]?.quantityBase).toBe(2000);
    expect(pair.draft.items[1]?.skuId).toBe("SKU_AMUL_MILK_1L");
    expect(pair.draft.items[1]?.quantityBase).toBe(1);
    expect(pair.subtotalPaise).toBe(23400);

    const tenKg = parseSandboxUtterance("दस किलो चावल", "kirana");
    expect(tenKg.draft.items[0]?.skuId).toBe("SKU_BASMATI_RICE");
    expect(tenKg.draft.items[0]?.quantityBase).toBe(10000);
    expect(tenKg.subtotalPaise).toBe(90000);

    const sixPacks = parseSandboxUtterance("chhe pack maggi", "kirana");
    expect(sixPacks.draft.items[0]?.skuId).toBe("SKU_MAGGI_SMALL");
    expect(sixPacks.draft.items[0]?.quantityBase).toBe(6);
    expect(sixPacks.subtotalPaise).toBe(9000);
  });

  it("rejects zero/negative quantities cleanly and preserves customer warnings across CORRECTION", () => {
    const zeroQty = parseSandboxUtterance("0 kilo chawal", "kirana");
    expect(zeroQty.draft.items.length).toBe(0);
    expect(zeroQty.draft.ambiguousFields).toContain("items");

    const negQty = parseSandboxUtterance("-5 kilo chawal", "kirana");
    expect(negQty.draft.items.length).toBe(0);

    const base = parseSandboxUtterance("रमेश भाई के खाते में 2 किलो खान 20 रुपए किलो", "kirana");
    const corrected = parseSandboxUtterance("Nahi 2 nahi 1 kilo", "kirana", base);
    expect(corrected.warnings.some((w) => w.startsWith("Multiple customers matched"))).toBe(true);
    expect(corrected.draft.underlyingIntent).toBe("SALE");
  });

  it("scales gram-unit loose sales properly and avoids matching 'ram' inside 'gram'", () => {
    const res = parseSandboxUtterance("500 gram chawal", "kirana");
    expect(res.draft.intent).toBe("SALE");
    expect(res.draft.items[0]?.skuId).toBe("SKU_BASMATI_RICE");
    expect(res.draft.items[0]?.quantityBase).toBe(500);
    expect(res.draft.items[0]?.lineTotalPaise).toBe(4500);
    expect(res.subtotalPaise).toBe(4500);
    expect(res.candidateCustomers.length).toBe(0);
    expect(res.draft.customerId).toBeUndefined();
    expect(res.draft.paymentSplit.cashPaise).toBe(4500);
  });

  it("parses PURCHASE bulk restocks, OWNER_DRAW, and preserves underlyingIntent in CORRECTION", () => {
    const restock = parseSandboxUtterance("2 bori chawal aaya", "kirana");
    expect(restock.draft.intent).toBe("PURCHASE");
    expect(restock.draft.items[0]?.skuId).toBe("SKU_BASMATI_RICE");
    expect(restock.draft.items[0]?.quantityBase).toBe(100000);

    const patchedRestock = parseSandboxUtterance("Nahi 1 bori chawal", "kirana", restock);
    expect(patchedRestock.draft.intent).toBe("CORRECTION");
    expect(patchedRestock.draft.underlyingIntent).toBe("PURCHASE");

    const ownerDraw = parseSandboxUtterance("Ghar ke liye 500 rupaye nikala", "kirana");
    expect(ownerDraw.draft.intent).toBe("EXPENSE");
    expect(ownerDraw.draft.expenseCategory).toBe("OWNER_DRAW");
    expect(ownerDraw.draft.paymentSplit.cashPaise).toBe(50000);
    expect(ownerDraw.subtotalPaise).toBe(50000);
  });

  it("detects all five Bol ke Poocho QUERY intents and hands-free voiceAction commands", () => {
    const eod = parseSandboxUtterance("Aaj galla mein kitna cash hona chahiye?", "kirana");
    expect(eod.draft.intent).toBe("QUERY");
    expect(eod.draft.querySpec?.queryId).toBe("EOD_CASH_SUMMARY");

    const custBal = parseSandboxUtterance("Ramesh ka kitna baaki hai?", "kirana");
    expect(custBal.draft.intent).toBe("QUERY");
    expect(custBal.draft.querySpec?.queryId).toBe("CUSTOMER_BALANCE");

    const expiry = parseSandboxUtterance("Kaunsa maal expire hone wala hai?", "kirana");
    expect(expiry.draft.intent).toBe("QUERY");
    expect(expiry.draft.querySpec?.queryId).toBe("EXPIRY_AT_RISK");

    const deadStock = parseSandboxUtterance("Kaunsa saaman nahi bik raha?", "kirana");
    expect(deadStock.draft.intent).toBe("QUERY");
    expect(deadStock.draft.querySpec?.queryId).toBe("DEAD_STOCK_CAPITAL");

    const margin = parseSandboxUtterance("Chawal kitne ka padta hai?", "kirana");
    expect(margin.draft.intent).toBe("QUERY");
    expect(margin.draft.querySpec?.queryId).toBe("COST_MARGIN_WHISPER");

    const activeSale = parseSandboxUtterance("2 kilo chawal", "kirana");
    const holdCmd = parseSandboxUtterance("Iska hold karo naya bill", "kirana", activeSale);
    expect(holdCmd.draft.voiceAction).toBe("HOLD_NEW_CART");

    const confirmCmd = parseSandboxUtterance("Haan confirm", "kirana", activeSale);
    expect(confirmCmd.draft.voiceAction).toBe("CONFIRM_DRAFT");
  });

  it("supports custom shop catalog & customer injection plus Bengali and Kannada scripts", () => {
    const customRes = parseSandboxUtterance("Anita ko 3 pack masala", "kirana", undefined, {
      catalog: [
        {
          skuId: "SKU_CUSTOM_MASALA",
          canonicalName: "Special Garam Masala",
          aliases: ["masala", "garam masala"],
          presets: ["kirana"],
          skuType: "packed",
          unitLabel: "pack",
          baseMultiplier: 1,
          sellPricePaise: 5500,
          gstPercent: 5,
          isMrpInclusive: true
        }
      ],
      customers: [
        {
          customerId: "CUST_ANITA",
          displayName: "Anita Verma",
          aliases: ["anita"],
          previousBalancePaise: 12000,
          riskTier: "GREEN"
        }
      ]
    });
    expect(customRes.draft.items[0]?.skuId).toBe("SKU_CUSTOM_MASALA");
    expect(customRes.subtotalPaise).toBe(16500);
    expect(customRes.draft.customerId).toBe("CUST_ANITA");

    const bn = parseSandboxUtterance("রমেশ 2 কেজি চাল", "kirana");
    expect(bn.draft.items[0]?.skuId).toBe("SKU_BASMATI_RICE");
    expect(bn.subtotalPaise).toBe(18000);

    const kn = parseSandboxUtterance("ರಮೇಶ್ 2 ಕೆಜಿ ಅಕ್ಕಿ", "kirana");
    expect(kn.draft.items[0]?.skuId).toBe("SKU_BASMATI_RICE");
    expect(kn.subtotalPaise).toBe(18000);
  });
});
