export interface Config {
  port: number;
  dataDir: string;
  adminPassword: string;
  secureCookies: boolean;
  clientDir: string;
  /** Where the source code of the running version can be found. Shown in the app, as the AGPL asks. */
  sourceUrl: string;
  /** 0.14: the most calls one API key may make per hour to the training-minutes API. 0 = no limit. */
  apiLimitPerHour: number;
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
  // 0.14: off (0) until the admin sets a number.
  const limitText = (env.API_LIMIT_PER_HOUR ?? "").trim();
  if (limitText !== "" && !/^\d{1,6}$/.test(limitText)) {
    throw new Error("API_LIMIT_PER_HOUR must be a whole number, 0 or more (0 = no limit).");
  }
  const apiLimitPerHour = limitText === "" ? 0 : Number(limitText);
  return {
    port: Number(env.PORT ?? 3000),
    dataDir: env.DATA_DIR ?? "./data-local",
    adminPassword,
    secureCookies: (env.SECURE_COOKIES ?? "false").toLowerCase() === "true",
    clientDir: env.CLIENT_DIR ?? "./dist/client",
    sourceUrl,
    apiLimitPerHour,
  };
}
