import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { parseArgs } from "node:util";
import nextEnv from "@next/env";
import { betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";

nextEnv.loadEnvConfig(process.cwd());
const { values } = parseArgs({ options: {
  local: { type: "boolean" }, reset: { type: "boolean" }, "migrate-only": { type: "boolean" },
  approve: { type: "boolean" }, email: { type: "string" },
} });
const local = values.local;
const reset = values.reset;
const migrateOnly = values["migrate-only"];

if (local) {
  if (process.env.NODE_ENV === "production" || process.env.DATABASE_URL) throw new Error("--local is only for a local development database.");
  const defaults = {
    BETTER_AUTH_URL: "http://127.0.0.1:3000",
    BETTER_AUTH_SECRET: randomBytes(48).toString("base64url"),
    AUTH_DATABASE_PATH: resolve(".data/auth.sqlite"),
  };
  const additions = Object.entries(defaults).filter(([key]) => !process.env[key]);
  if (additions.length) {
    const existing = existsSync(".env.local") ? readFileSync(".env.local", "utf8") : "";
    writeFileSync(".env.local", `${existing}\n${additions.map(([key, value]) => `${key}=${JSON.stringify(value)}`).join("\n")}\n`, { mode: 0o600 });
    for (const [key, value] of additions) process.env[key] = value;
  }
}

const { authOptions, authDatabase } = await import("../lib/auth-config.ts");
try {
  const { runMigrations } = await getMigrations(authOptions);
  await runMigrations();
  if (migrateOnly) {
    console.log("Authentication database migrations complete.");
  } else {
    let email = values.email?.trim().toLowerCase() || "admin@metusk.com";
    let name = "Neha Admin";
    let password = randomBytes(24).toString("base64url");
    if (values.approve && !values.email) throw new Error("Supply the account email: npm run auth:approve -- --email person@example.com");
    if (!local && !values.approve) {
      if (!process.stdin.isTTY) throw new Error("Run this command in a terminal to enter admin credentials securely.");
      const questions = createInterface({ input: process.stdin, output: process.stdout });
      email = (await questions.question("Admin email: ")).trim().toLowerCase();
      if (!reset) name = (await questions.question("Admin name [Neha Admin]: ")).trim() || name;
      questions.close();
      const muted = new Writable({ write(_chunk, _encoding, done) { done(); } });
      const secrets = createInterface({ input: process.stdin, output: muted, terminal: true });
      try {
        process.stdout.write("Password (12–128 characters; input hidden): ");
        password = await secrets.question("");
        process.stdout.write("\nConfirm password: ");
        if (password !== await secrets.question("")) throw new Error("Passwords do not match. No account was changed.");
        process.stdout.write("\n");
      } finally {
        secrets.close();
      }
    }
    let resetToken = "";
    const setupAuth = betterAuth({
      ...authOptions,
      user: { ...authOptions.user, additionalFields: { role: { ...authOptions.user.additionalFields.role, defaultValue: "admin" } } },
      emailAndPassword: {
        ...authOptions.emailAndPassword!,
        disableSignUp: false,
        autoSignIn: false,
        revokeSessionsOnPasswordReset: true,
        sendResetPassword: async ({ token }) => { resetToken = token; },
      },
    });
    if (values.approve) {
      const { adapter } = await setupAuth.$context;
      const user = await adapter.findOne<{ id: string }>({ model: "user", where: [{ field: "email", value: email }] });
      if (!user) throw new Error("No account exists with that email. No account was changed.");
      await adapter.update({ model: "user", where: [{ field: "id", value: user.id }], update: { role: "admin", updatedAt: new Date() } });
      console.log("Administrator access approved.");
    } else if (reset) {
      await setupAuth.api.requestPasswordReset({ body: { email } });
      if (!resetToken) throw new Error("No administrator exists with that email. No account was changed.");
      await setupAuth.api.resetPassword({ body: { token: resetToken, newPassword: password } });
      console.log("Administrator password reset; existing sessions revoked.");
    } else {
      await setupAuth.api.signUpEmail({ body: { email, name, password } });
      if (local) {
        mkdirSync(".openai/local", { recursive: true, mode: 0o700 });
        writeFileSync(".openai/local/admin-login.txt", `LOCAL DEVELOPMENT ONLY\nURL: ${authOptions.baseURL}/auth/sign-in-simple/\nEmail: ${email}\nPassword: ${password}\n\nKeep this file private. Production administrators must be created separately.\n`, { mode: 0o600 });
        console.log("Local administrator created. Credentials saved privately in .openai/local/admin-login.txt (Git ignored).");
      } else {
        console.log("Administrator created. New public accounts require owner approval.");
      }
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "Authentication setup failed.");
  process.exitCode = 1;
} finally {
  if (authDatabase instanceof DatabaseSync) authDatabase.close();
  else await authDatabase.end();
}
