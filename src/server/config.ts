export interface Config {
  port: number;
  dataDir: string;
  adminPassword: string;
  secureCookies: boolean;
  clientDir: string;
  /** Where the source code of the running version can be found. Shown in the app, as the AGPL asks. */
  sourceUrl: string;
}

/** The upstream repository. Someone who runs a changed copy sets SOURCE_URL to where their changed source is offered. */
export const DEFAULT_SOURCE_URL = "https://github.com/lyzio/OpenStrength";

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const adminPassword = env.ADMIN_PASSWORD ?? "";
  if (adminPassword.length < 8) {
    throw new Error("ADMIN_PASSWORD must be set (at least 8 characters). Put it in the .env file.");
  }
  const sourceUrl = (env.SOURCE_URL ?? "").trim() || DEFAULT_SOURCE_URL;
  if (!/^https?:\/\/\S+$/.test(sourceUrl)) throw new Error("SOURCE_URL must be a web address starting with http:// or https://.");
  return {
    port: Number(env.PORT ?? 3000),
    dataDir: env.DATA_DIR ?? "./data-local",
    adminPassword,
    secureCookies: (env.SECURE_COOKIES ?? "false").toLowerCase() === "true",
    clientDir: env.CLIENT_DIR ?? "./dist/client",
    sourceUrl,
  };
}
