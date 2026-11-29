import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseSandboxUtterance, type StorePreset, TransactionDraftSchema } from "@voicekhata/shared";

interface VoiceEvalCase {
  id: string;
  transcript: string;
  preset?: StorePreset;
  expectedIntent: "SALE" | "PURCHASE" | "EXPENSE" | "PAYMENT" | "QUERY" | "CORRECTION";
  expectedItemsCount: number;
  expectedSubtotalPaise?: number;
  expectedQuantityBase?: number;
  expectedCustomerCount?: number;
  expectedExpenseCategory?: "CASH_EXPENSE" | "OWNER_DRAW";
  expectedQueryId?: string;
  expectedNeedsConfirmation: boolean;
}

const sampleCasesPath = path.resolve(import.meta.dirname, "../voice-evals/sample-cases.json");
const sampleCases = JSON.parse(readFileSync(sampleCasesPath, "utf8")) as VoiceEvalCase[];

describe("Golden voice evaluation suite (tests/voice-evals/sample-cases.json)", () => {
  it("contains at least 20 multilingual & domain eval cases", () => {
    expect(sampleCases.length).toBeGreaterThanOrEqual(20);
  });

  for (const fixture of sampleCases) {
    it(`evaluates [${fixture.id}] accurately`, () => {
      const result = parseSandboxUtterance(fixture.transcript, fixture.preset ?? "kirana");
      expect(TransactionDraftSchema.safeParse(result.draft).success).toBe(true);
      expect(result.draft.intent).toBe(fixture.expectedIntent);
      expect(result.draft.items.length).toBe(fixture.expectedItemsCount);
      expect(result.draft.needsConfirmation).toBe(fixture.expectedNeedsConfirmation);

      if (fixture.expectedSubtotalPaise !== undefined) {
        expect(result.subtotalPaise).toBe(fixture.expectedSubtotalPaise);
      }
      if (fixture.expectedQuantityBase !== undefined) {
        expect(result.draft.items[0]?.quantityBase).toBe(fixture.expectedQuantityBase);
      }
      if (fixture.expectedCustomerCount !== undefined) {
        expect(result.candidateCustomers.length).toBe(fixture.expectedCustomerCount);
      }
      if (fixture.expectedExpenseCategory !== undefined) {
        expect(result.draft.expenseCategory).toBe(fixture.expectedExpenseCategory);
      }
      if (fixture.expectedQueryId !== undefined) {
        expect(result.draft.querySpec?.queryId).toBe(fixture.expectedQueryId);
      }
    });
  }
});
