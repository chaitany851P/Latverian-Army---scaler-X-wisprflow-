import { describe, expect, it } from "vitest";
import { parseSandboxUtterance } from "./matcher.js";

describe("Counter language beyond the demo transcripts", () => {
  it.each([
    ["chawal 3 kg", 3000],
    ["500 grams rice", 500],
    ["rice 750g", 750],
    ["पाँच सौ ग्राम चावल", 500],
    ["three hundred gms rice", 300],
    ["one and a half kg rice", 1500],
    ["paanch sau pachas gram chawal", 550],
    ["mujhe 2 kilo chawal dena", 2000],
    ["2 kilo rice cash", 2000],
    ["साढ़े तीन किलो चावल", 3500],
    ["sava teen kilo chawal", 3250],
    ["paune teen kilo chawal", 2750],
    ["two kilos rice", 2000]
  ] as const)("prices %s in grams", (text, grams) => {
    const result = parseSandboxUtterance(text);
    expect(result.draft.items).toMatchObject([{ skuId: "SKU_BASMATI_RICE", quantityBase: grams }]);
    expect(result.subtotalPaise).toBe(grams * 9);
    expect(result.draft.ambiguousFields).toEqual([]);
  });

  it("keeps both Hindi quantities and the cash amount", () => {
    const result = parseSandboxUtterance("चीनी दो किलो और चावल आधा किलो, सौ रुपये cash");
    expect(result.draft.items.map(i => i.quantityBase)).toEqual([2000, 500]);
    expect(result.subtotalPaise).toBe(13300);
    expect(result.draft.paymentSplit.cashPaise).toBe(10000);
  });

  it("binds the final quantity in a delivery instruction to one product", () => {
    const result = parseSandboxUtterance("भैया चावल भी भेज देना आठ किलो");
    expect(result.draft.items).toMatchObject([{ skuId: "SKU_BASMATI_RICE", quantityBase: 8000 }]);
    expect(result.subtotalPaise).toBe(72000);
  });

  it("blocks an ambiguous order instead of charging for one unit", () => {
    const result = parseSandboxUtterance("चावल चीनी भेज देना तीन किलो");
    expect(result.draft.ambiguousFields).toContain("unresolvedItem");
  });

  it("does not offer a price inquiry as a completed sale", () => {
    const result = parseSandboxUtterance("दो किलो चावल का क्या भाव है");
    expect(result.draft.ambiguousFields).toContain("unresolvedItem");
  });

  it("keeps the spoken payment separate from the price per kilogram", () => {
    const result = parseSandboxUtterance("ढाई किलो चावल दो सौ रुपये कैश बाकी यूपीआई");
    expect(result.subtotalPaise).toBe(22500);
    expect(result.draft.paymentSplit).toEqual({cashPaise: 20000, upiPaise: 2500, udhaarPaise: 0});
  });

  it("does not accept a split without any sale items as a standalone settlement", () => {
    const result = parseSandboxUtterance("पचास रुपये कैश और बाकी उधार लिख लो");
    expect(result.draft.ambiguousFields).toContain("items");
  });

  it("keeps केश/कैश and UPI amounts out of the product price", () => {
    const result = parseSandboxUtterance("दो किलो आटा सौ रुपये कैश बाकी उधार");
    expect(result.draft.items).toMatchObject([{ skuId: "SKU_CHAKKI_ATTA", quantityBase: 2000 }]);
    expect(result.subtotalPaise).toBe(8400);
    expect(result.draft.paymentSplit).toMatchObject({ cashPaise: 10000, upiPaise: 0 });
    const split = parseSandboxUtterance("दो किलो चावल पचास रुपये कैश और बाकी यू पी आई");
    expect(split.subtotalPaise).toBe(18000);
    expect(split.draft.paymentSplit).toEqual({ cashPaise: 5000, upiPaise: 13000, udhaarPaise: 0 });
    const full = parseSandboxUtterance("एक किलो चीनी यूपीआई");
    expect(full.draft.paymentSplit).toEqual({ cashPaise: 0, upiPaise: 4400, udhaarPaise: 0 });
  });

  it("routes a spoken drawer question and respects the Hindi imperative कर दो", () => {
    expect(parseSandboxUtterance("आज गल्ले में कितना कैश है?").draft.querySpec?.queryId).toBe("EOD_CASH_SUMMARY");
    const draft = parseSandboxUtterance("मुझे दो किलो चावल चाहिए");
    expect(draft.subtotalPaise).toBe(18000);
    const corrected = parseSandboxUtterance("नहीं, चावल डेढ़ किलो कर दो।", "kirana", draft);
    expect(corrected.draft.items[0]?.quantityBase).toBe(1500);
    expect(corrected.subtotalPaise).toBe(13500);
  });

  it.each(["2 kg rice and half a kilo of sugar", "दो किलो चावल और आधा किलो चीनी",
    "दो किलो चावल और आदा किलो चीनी"])(
    "bills the example in the input field (%s)", text => {
      const result = parseSandboxUtterance(text);
      expect(result.draft.items.map(i => i.quantityBase)).toEqual([2000, 500]);
      expect(result.subtotalPaise).toBe(20200);
    }
  );

  it.each(["2 kg sugar aur 3 kg xyzabc", "2 kg sugar aur 3 xyzabc"])("flags partial order %s", (text) => {
    const result = parseSandboxUtterance(text);
    expect(result.draft.items).toHaveLength(1);
    expect(result.draft.ambiguousFields).toContain("unresolvedItem");
    expect(result.warnings.join(" ")).toContain("xyzabc");
  });

  it.each(["250ml milk", "half litre milk", "500g milk", "2 litres sugar"])(
    "does not silently substitute a whole pack or another unit for %s", (text) => {
      const result = parseSandboxUtterance(text);
      expect(result.draft.items).toHaveLength(0);
      expect(result.draft.ambiguousFields).toContain("unresolvedItem");
    }
  );
});
