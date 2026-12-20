import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Pool } from "pg";
import type { BetterAuthOptions } from "better-auth";
import { APIError } from "better-auth/api";

const secret = process.env.BETTER_AUTH_SECRET;
if (!secret || secret.length < 32) throw new Error("Set BETTER_AUTH_SECRET to a random secret of at least 32 characters. See .env.example.");
if (!process.env.BETTER_AUTH_URL) throw new Error("Set BETTER_AUTH_URL to the application's exact origin. See .env.example.");
const origin = new URL(process.env.BETTER_AUTH_URL);
if (origin.pathname !== "/" || origin.search || origin.hash || origin.username || origin.password) throw new Error("BETTER_AUTH_URL must be an origin without a path, query or credentials.");
if (origin.protocol !== "https:" && !(origin.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname))) throw new Error("Use HTTPS for BETTER_AUTH_URL. HTTP is only allowed on localhost.");
if (process.env.NODE_ENV === "production" && !process.env.DATABASE_URL && !process.env.AUTH_DATABASE_PATH) throw new Error("Production requires DATABASE_URL (PostgreSQL) or AUTH_DATABASE_PATH on a persistent disk.");

// The database is provisioned at runtime and must not be bundled into a deployment.
const sqlitePath = resolve(/* turbopackIgnore: true */ process.env.AUTH_DATABASE_PATH || ".data/auth.sqlite");
if (!process.env.DATABASE_URL) mkdirSync(dirname(sqlitePath), { recursive: true, mode: 0o700 });
export const authDatabase = process.env.DATABASE_URL
  ? new Pool({ connectionString: process.env.DATABASE_URL, max: 5 })
  : new DatabaseSync(sqlitePath);
if (authDatabase instanceof DatabaseSync) {
  authDatabase.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
}

export const authOptions = {
  appName: "Neha Admin",
  baseURL: origin.origin,
  secret,
  database: authDatabase,
  trustedOrigins: origin.protocol === "http:" && process.env.NODE_ENV !== "production"
    ? ["localhost", "127.0.0.1", "[::1]"].map((host) => `http://${host}${origin.port ? `:${origin.port}` : ""}`)
    : [origin.origin],
  emailAndPassword: { enabled: true, minPasswordLength: 12, maxPasswordLength: 128 },
  user: {
    modelName: "metusk_admin_user",
    additionalFields: { role: { type: "string", defaultValue: "pending", input: false } },
  },
  databaseHooks: {
    user: { create: { before: async (user) => {
      if (user.name.trim().length < 2 || user.name.length > 100 || user.email.length > 254) {
        throw new APIError("BAD_REQUEST", { message: "Use a user name of 2–100 characters and a valid email address." });
      }
    } } },
    session: { create: { before: async (session, context) => {
      if (context?.body?.rememberMe === false) {
        return { data: { ...session, expiresAt: new Date(Date.now() + 60 * 60 * 8 * 1000) } };
      }
    } } },
  },
  account: { modelName: "metusk_admin_account", accountLinking: { enabled: false } },
  verification: { modelName: "metusk_admin_verification" },
  session: {
    modelName: "metusk_admin_session",
    expiresIn: 60 * 60 * 24 * 7,
    disableSessionRefresh: true,
    cookieCache: { enabled: false },
  },
  rateLimit: {
    enabled: true,
    storage: "database",
    modelName: "metusk_admin_rate_limit",
    window: 60,
    max: 60,
    customRules: { "/sign-in/email": { window: 60, max: 5 }, "/sign-up/email": { window: 60, max: 3 } },
  },
  advanced: { useSecureCookies: origin.protocol === "https:", cookiePrefix: "metusk-admin" },
  telemetry: { enabled: false },
} satisfies BetterAuthOptions;
