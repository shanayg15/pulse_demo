import { existsSync } from "node:fs";

export function loadLocalEnv(path = ".env.local") {
  if (!existsSync(path)) return;
  const explicitEnvironment = { ...process.env };
  process.loadEnvFile(path);
  Object.assign(process.env, explicitEnvironment);
}
