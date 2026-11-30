import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

let loaded = false;

/**
 * Loads root `.env` variables into `process.env` without overriding variables
 * already provided by the shell, CI runner, or container runtime.
 */
export function loadWorkspaceEnv(): void {
  if (loaded) {
    return;
  }
  loaded = true;

  const searchDirs = [
    process.cwd(),
    path.resolve(process.cwd(), ".."),
    path.resolve(process.cwd(), "../..")
  ];

  for (const dir of searchDirs) {
    const envPath = path.join(dir, ".env");
    if (!existsSync(envPath)) {
      continue;
    }
    const raw = readFileSync(envPath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) {
        continue;
      }
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx <= 0) {
        continue;
      }
      const key = trimmed.slice(0, eqIdx).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
        continue;
      }
      if (process.env[key] !== undefined && process.env[key] !== "") {
        continue;
      }
      let value = trimmed.slice(eqIdx + 1).trim();
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1);
      }
      process.env[key] = value;
    }
    break;
  }
}
