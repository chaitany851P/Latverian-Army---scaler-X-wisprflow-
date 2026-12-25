// Run via tsx with an isolated local ASR service and no database connection.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import Fastify from "fastify";
import multipart from "@fastify/multipart";
import { registerVoiceRoutes } from "../../../apps/api/src/modules/voice/voice.routes.js";
import { buildGeneratedBill } from "../../../apps/web/src/lib/bill.js";
import type { SandboxParseResult } from "@voicekhata/shared";

const orders: Record<string, [string, number, number]> = {
  "02-1910": ["SKU_TOMATO", 1000, 4000],
  "02-3044": ["SKU_BASMATI_RICE", 10000, 90000]
};
const clips = ["02-1910", "02-3044", "02-2425", "02-3065", "02-3159", "04-0264", "04-0268", "04-4982"];

async function main() {
  const url = new URL(process.env.LOCAL_ASR_URL ?? "http://127.0.0.1:8012");
  if (!["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Use local ASR for bill tests");
  process.env.LOCAL_ASR_URL = url.origin;
  process.env.VOICE_ASR_PROVIDER = "local";
  const app = Fastify();
  await app.register(multipart);
  await registerVoiceRoutes(app, { dbHandle: null, geminiClient: null });
  try {
    for (const id of clips) {
      const audio = readFileSync(join(".cache/speech/extended/clips", id + ".flac"));
      const form = new FormData();
      form.append("mode", "hindi-hinglish");
      form.append("languageCode", "hi-IN");
      form.append("audio", new Blob([new Uint8Array(audio)], { type: "audio/flac" }), id + ".flac");
      const request = new Request("http://localhost", { method: "POST", body: form });
      const speech = await app.inject({
        method: "POST", url: "/api/v1/voice/transcribe",
        headers: { "content-type": request.headers.get("content-type")! },
        payload: Buffer.from(await request.arrayBuffer())
      });
      if (speech.statusCode !== 200) throw new Error(id + " " + speech.body);
      const response = await app.inject({
        method: "POST", url: "/api/v1/voice/parse",
        payload: { transcript: speech.json().transcript, preset: "mini_supermarket", languageCode: "hi-IN" }
      });
      if (response.statusCode !== 200) throw new Error(id + " " + response.body);
      const result = response.json<SandboxParseResult>();
      const {draft} = result;
      const expected = orders[id];
      const ready = draft.intent === "SALE" && draft.items.length > 0 && !draft.ambiguousFields.length;
      if (!ready) {
        console.log(id, expected ? "MISSED ORDER" : "correctly withheld");
        if (expected) process.exitCode = 1;
        continue;
      }
      const bill = buildGeneratedBill({ ...result, preset: "mini_supermarket" });
      const line = bill.items[0];
      const ok = expected && bill.items.length === 1 && line?.skuId === expected[0] &&
        line.quantityBase === expected[1] && line.lineTotalPaise === expected[2] &&
        bill.totalPayablePaise === expected[2] && bill.cashPaidPaise === expected[2] &&
        !bill.upiPaidPaise && !bill.changeReturnPaise && !bill.netRemainingPaise;
      console.log(id, ok ? "PASS" : "WRONG BILL", bill.plainTextReceipt);
      if (!ok) process.exitCode = 1;
    }
  } finally {
    await app.close();
  }
}
void main();
