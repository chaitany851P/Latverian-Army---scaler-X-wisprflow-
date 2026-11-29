import { readFileSync } from "node:fs";
import path from "node:path";
import { parseSandboxUtterance, type StorePreset } from "@voicekhata/shared";

interface EvalCase {
  id: string;
  transcript: string;
  preset?: StorePreset;
  expectedIntent: string;
  expectedItemsCount: number;
  expectedSubtotalPaise?: number;
  expectedQueryId?: string;
  expectedExpenseCategory?: string;
  expectedQuantityBase?: number;
  expectedCustomerCount?: number;
}

const casesPath = path.resolve(import.meta.dirname, "../tests/voice-evals/sample-cases.json");
const cases = JSON.parse(readFileSync(casesPath, "utf8")) as EvalCase[];

let passed = 0;
const failures: Array<{ id: string; reason: string }> = [];

for (const c of cases) {
  const res = parseSandboxUtterance(c.transcript, c.preset ?? "kirana");
  const checks: Array<[boolean, string]> = [
    [res.draft.intent === c.expectedIntent, `intent ${res.draft.intent} != ${c.expectedIntent}`],
    [res.draft.items.length === c.expectedItemsCount, `items ${res.draft.items.length} != ${c.expectedItemsCount}`],
    [
      c.expectedSubtotalPaise === undefined || res.subtotalPaise === c.expectedSubtotalPaise,
      `subtotal ${res.subtotalPaise} != ${c.expectedSubtotalPaise}`
    ],
    [
      c.expectedQueryId === undefined || res.draft.querySpec?.queryId === c.expectedQueryId,
      `queryId ${res.draft.querySpec?.queryId} != ${c.expectedQueryId}`
    ],
    [
      c.expectedExpenseCategory === undefined || res.draft.expenseCategory === c.expectedExpenseCategory,
      `expenseCategory ${res.draft.expenseCategory} != ${c.expectedExpenseCategory}`
    ],
    [
      c.expectedQuantityBase === undefined || res.draft.items[0]?.quantityBase === c.expectedQuantityBase,
      `qtyBase ${res.draft.items[0]?.quantityBase} != ${c.expectedQuantityBase}`
    ],
    [
      c.expectedCustomerCount === undefined || res.candidateCustomers.length === c.expectedCustomerCount,
      `customers ${res.candidateCustomers.length} != ${c.expectedCustomerCount}`
    ]
  ];

  const bad = checks.find(([ok]) => !ok);
  if (bad) {
    failures.push({ id: c.id, reason: bad[1] });
  } else {
    passed += 1;
  }
}

console.log(`Voice Eval Accuracy: ${passed}/${cases.length} passed (${((passed / cases.length) * 100).toFixed(1)}%)`);
if (failures.length > 0) {
  console.error("Failures:", failures);
  process.exit(1);
}
