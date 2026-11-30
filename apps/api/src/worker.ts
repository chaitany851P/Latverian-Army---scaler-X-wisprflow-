import { createDb, loadWorkspaceEnv, shops, withShopTx, withSystemScope } from "@voicekhata/db";
import { eq } from "drizzle-orm";
import { PgBoss } from "pg-boss";
import { computeShopBusinessDate } from "./lib/shop-math.js";
import {
  generateDailyCopilotForShop,
  prepareEodSnapshotForShop
} from "./modules/copilot/copilot-generator.js";

loadWorkspaceEnv();

const QUEUE_COPILOT_DAILY = "copilot.daily.generate";
const QUEUE_COPILOT_EOD = "copilot.eod.snapshot";

const connectionString =
  process.env["DATABASE_URL"] ??
  "postgresql://voicekhata:change_me_local_dev@localhost:5432/voicekhata";

const dbHandle = createDb(connectionString);
const boss = new PgBoss(connectionString);

boss.on("error", (err: unknown) => {
  console.error("[worker] pg-boss error", err);
});

async function listOnboardedShopIds(): Promise<string[]> {
  return withSystemScope(dbHandle.db, async (tx) => {
    const rows = await tx
      .select({ id: shops.id })
      .from(shops)
      .where(eq(shops.isOnboarded, true));
    return rows.map((row) => row.id);
  });
}

async function runDailyCopilotJob(): Promise<void> {
  const shopIds = await listOnboardedShopIds();
  let totalGenerated = 0;

  for (const shopId of shopIds) {
    try {
      const count = await withShopTx(dbHandle.db, shopId, async (tx) => {
        const runDate = await computeShopBusinessDate(tx, shopId);
        return generateDailyCopilotForShop(tx, shopId, runDate);
      });
      totalGenerated += count;
    } catch (err) {
      console.error(`[worker] daily copilot failed for shop ${shopId}`, err);
    }
  }

  console.info(
    `[worker] ${QUEUE_COPILOT_DAILY} completed across ${shopIds.length} shop(s), inserted ${totalGenerated} action(s)`
  );
}

async function runEodSnapshotJob(): Promise<void> {
  const shopIds = await listOnboardedShopIds();

  for (const shopId of shopIds) {
    try {
      await withShopTx(dbHandle.db, shopId, async (tx) => {
        const businessDate = await computeShopBusinessDate(tx, shopId);
        await prepareEodSnapshotForShop(tx, shopId, businessDate);
      });
    } catch (err) {
      console.error(`[worker] eod snapshot failed for shop ${shopId}`, err);
    }
  }

  console.info(`[worker] ${QUEUE_COPILOT_EOD} completed across ${shopIds.length} shop(s)`);
}

async function start(): Promise<void> {
  await boss.start();

  await boss.createQueue(QUEUE_COPILOT_DAILY);
  await boss.createQueue(QUEUE_COPILOT_EOD);

  await boss.work(QUEUE_COPILOT_DAILY, async () => {
    await runDailyCopilotJob();
  });

  await boss.work(QUEUE_COPILOT_EOD, async () => {
    await runEodSnapshotJob();
  });

  // 07:00 IST = 01:30 UTC; 21:30 IST = 16:00 UTC
  await boss.schedule(QUEUE_COPILOT_DAILY, "30 1 * * *", {}, { tz: "UTC" });
  await boss.schedule(QUEUE_COPILOT_EOD, "0 16 * * *", {}, { tz: "UTC" });

  console.info(
    "[worker] pg-boss started; scheduled 07:00 IST (copilot.daily.generate) and 21:30 IST (copilot.eod.snapshot)"
  );
}

async function stop(signal: string): Promise<void> {
  console.info(`[worker] received ${signal}, draining queue`);
  await boss.stop();
  await dbHandle.pool.end();
  process.exit(0);
}

process.on("SIGINT", () => void stop("SIGINT"));
process.on("SIGTERM", () => void stop("SIGTERM"));

await start();
