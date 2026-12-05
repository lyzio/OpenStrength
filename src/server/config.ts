export interface Config {
  port: number;
  dataDir: string;
  adminPassword: string;
  secureCookies: boolean;
  clientDir: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const adminPassword = env.ADMIN_PASSWORD ?? "";
  if (adminPassword.length < 8) {
    throw new Error("ADMIN_PASSWORD must be set (at least 8 characters). Put it in the .env file.");
  }
  return {
    port: Number(env.PORT ?? 3000),
    dataDir: env.DATA_DIR ?? "./data-local",
    adminPassword,
    secureCookies: (env.SECURE_COOKIES ?? "false").toLowerCase() === "true",
    clientDir: env.CLIENT_DIR ?? "./dist/client",
  };
}
