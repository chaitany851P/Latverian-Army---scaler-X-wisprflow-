import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { loadWorkspaceEnv } from "./env.js";

const DEFAULT_DB_URL =
  "postgresql://voicekhata:change_me_local_dev@localhost:5432/voicekhata";

export function getMigrationsFolder(): string {
  return fileURLToPath(new URL("../drizzle", import.meta.url));
}

export async function runMigrations(connectionString?: string): Promise<void> {
  loadWorkspaceEnv();
  const resolvedUrl = connectionString ?? process.env["DATABASE_URL"];
  if (!resolvedUrl && process.env["NODE_ENV"] === "production") {
    throw new Error("DATABASE_URL is required in production when running migrations.");
  }
  const pool = new Pool({
    connectionString: resolvedUrl ?? DEFAULT_DB_URL,
    max: 2,
    connectionTimeoutMillis: 10_000
  });
  try {
    const db = drizzle(pool);
    await migrate(db, { migrationsFolder: getMigrationsFolder() });
  } finally {
    await pool.end();
  }
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isDirectExecution) {
  await runMigrations();
  console.log("[voicekhata/db] Drizzle migrations applied cleanly.");
}
