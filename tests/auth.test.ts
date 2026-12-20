import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { betterAuth } from "better-auth";
import { getMigrations } from "better-auth/db/migration";

const directory = mkdtempSync(join(tmpdir(), "metusk-auth-test-"));
process.env.BETTER_AUTH_URL = "http://127.0.0.1:3000";
process.env.BETTER_AUTH_SECRET = randomBytes(48).toString("base64url");
process.env.AUTH_DATABASE_PATH = join(directory, "auth.sqlite");
delete process.env.DATABASE_URL;
const { authOptions, authDatabase } = await import("../lib/auth-config.ts");
const auth = betterAuth(authOptions);
const email = "test-admin@example.com";
const password = "test-only-correct-password-7824";

function request(path: string, body?: unknown, cookie = "", ip = "192.0.2.1", origin = "http://127.0.0.1:3000", requestOrigin = "http://127.0.0.1:3000") {
  return auth.handler(new Request(`${requestOrigin}/api/auth${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", Origin: origin, "X-Forwarded-For": ip, ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  }));
}

function cookies(response: Response) {
  return response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
}

before(async () => {
  await (await getMigrations(authOptions)).runMigrations();
  const setupAuth = betterAuth({
    ...authOptions,
    user: { ...authOptions.user, additionalFields: { role: { ...authOptions.user.additionalFields.role, defaultValue: "admin" } } },
    emailAndPassword: { ...authOptions.emailAndPassword, autoSignIn: false },
  });
  await setupAuth.api.signUpEmail({ body: { email, password, name: "Test Admin" } });
});

after(async () => {
  if (authDatabase instanceof DatabaseSync) authDatabase.close();
  else await authDatabase.end();
  rmSync(directory, { recursive: true, force: true });
});

test("new accounts await approval and cannot promote themselves; owner approval updates an existing session", async () => {
  const anonymous = await request("/get-session");
  assert.equal(await anonymous.json(), null);
  const signUp = await request("/sign-up/email", { email: "pending@example.com", password, name: "Pending Member" });
  assert.equal(signUp.status, 200);
  assert.equal((await signUp.json()).user.role, "pending");
  const cookie = cookies(signUp);
  const promote = await request("/update-user", { role: "admin" }, cookie);
  assert.equal(promote.status, 400);
  const session = await (await request("/get-session", undefined, cookie)).json();
  assert.equal(session.user.role, "pending");
  const { adapter } = await auth.$context;
  await adapter.update({ model: "user", where: [{ field: "id", value: session.user.id }], update: { role: "admin" } });
  assert.equal((await (await request("/get-session", undefined, cookie)).json()).user.role, "admin");
});

test("client-supplied admin roles on registration cannot grant admin access", async () => {
  const response = await request("/sign-up/email", { email: "forged-admin@example.com", password, name: "Forged Admin", role: "admin" }, "", "192.0.2.10");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).user.role, "pending");
  const { adapter } = await auth.$context;
  const user = await adapter.findOne<{ role: string }>({ model: "user", where: [{ field: "email", value: "forged-admin@example.com" }] });
  assert.equal(user?.role, "pending");
});

test("bad credentials return a generic error without disclosing whether an admin exists", async () => {
  const wrongPassword = await request("/sign-in/email", { email, password: "incorrect-password" }, "", "192.0.2.2");
  const unknownEmail = await request("/sign-in/email", { email: "unknown@example.com", password }, "", "192.0.2.3");
  assert.equal(wrongPassword.status, 401);
  assert.equal(unknownEmail.status, 401);
  assert.deepEqual(await wrongPassword.json(), await unknownEmail.json());
  assert.equal(wrongPassword.headers.get("set-cookie"), null);
});

test("registration enforces name limits on the server even when browser validation is bypassed", async () => {
  for (const name of [" ", "a", "a".repeat(101)]) {
    const response = await request("/sign-up/email", { email: "invalid-name@example.com", password, name }, "", "192.0.2.11");
    assert.equal(response.status, 400);
  }
  const { adapter } = await auth.$context;
  assert.equal(await adapter.findOne({ model: "user", where: [{ field: "email", value: "invalid-name@example.com" }] }), null);
});

test("valid login uses a hashed password and HttpOnly session, survives a new auth instance, and logout revokes it", async () => {
  const response = await request("/sign-in/email", { email, password, rememberMe: false }, "", "192.0.2.4");
  assert.equal(response.status, 200);
  const cookie = cookies(response);
  assert.match(response.headers.get("set-cookie")!, /HttpOnly/i);
  assert.match(response.headers.get("set-cookie")!, /SameSite=Lax/i);
  const sessionCookie = response.headers.getSetCookie().find((value) => value.startsWith("metusk-admin.session_token="))!;
  assert.ok(sessionCookie);
  assert.doesNotMatch(sessionCookie, /Max-Age=|Expires=/i);
  const session = await (await request("/get-session", undefined, cookie)).json();
  assert.equal(session.user.email, email);
  assert.equal(session.user.role, "admin");
  assert.ok(Date.parse(session.session.expiresAt) > Date.now());
  assert.ok(Date.parse(session.session.expiresAt) <= Date.now() + 8 * 60 * 60 * 1000);
  const freshInstance = betterAuth(authOptions);
  assert.equal((await freshInstance.api.getSession({ headers: new Headers({ Cookie: cookie }) }))?.user.email, email);
  assert.ok(authDatabase instanceof DatabaseSync);
  const account = authDatabase.prepare('SELECT password FROM "metusk_admin_account"').get()!;
  assert.equal(typeof account.password, "string");
  assert.notEqual(account.password, password);
  const logout = await request("/sign-out", {}, cookie);
  assert.equal(logout.status, 200);
  assert.equal(await (await request("/get-session", undefined, cookie)).json(), null);
});

test("Remember me creates a seven-day persistent session and a later unchecked login uses a browser-session cookie", async () => {
  const response = await request("/sign-in/email", { email, password, rememberMe: true }, "", "192.0.2.12");
  assert.equal(response.status, 200);
  const cookie = cookies(response);
  const sessionCookie = response.headers.getSetCookie().find((value) => value.startsWith("metusk-admin.session_token="))!;
  assert.match(sessionCookie, /Max-Age=604800/i);
  assert.match(sessionCookie, /HttpOnly/i);
  const session = await (await request("/get-session", undefined, cookie)).json();
  assert.equal(session.user.email, email);
  assert.ok(Math.abs(Date.parse(session.session.expiresAt) - Date.parse(session.session.createdAt) - 7 * 24 * 60 * 60 * 1000) < 1000);
  const freshInstance = betterAuth(authOptions);
  assert.equal((await freshInstance.api.getSession({ headers: new Headers({ Cookie: cookie }) }))?.user.email, email);
  const unchecked = await request("/sign-in/email", { email, password, rememberMe: false }, cookie, "192.0.2.13");
  assert.equal(unchecked.status, 200);
  const uncheckedCookie = unchecked.headers.getSetCookie().find((value) => value.startsWith("metusk-admin.session_token="))!;
  assert.doesNotMatch(uncheckedCookie, /Max-Age=|Expires=/i);
  const uncheckedSession = await (await request("/get-session", undefined, cookies(unchecked))).json();
  assert.ok(Math.abs(Date.parse(uncheckedSession.session.expiresAt) - Date.parse(uncheckedSession.session.createdAt) - 8 * 60 * 60 * 1000) < 1000);
  assert.equal((await request("/sign-out", {}, cookie)).status, 200);
  assert.equal(await (await request("/get-session", undefined, cookie)).json(), null);
});

test("local host aliases allow login, Remember me and logout on the configured port", async () => {
  for (const [index, origin] of ["http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000"].entries()) {
    const ip = `192.0.2.${20 + index}`;
    for (const rememberMe of [false, true]) {
      const response = await request("/sign-in/email", { email, password, rememberMe }, "", ip, origin, origin);
      assert.equal(response.status, 200, `${origin}, rememberMe=${rememberMe}`);
      const cookie = cookies(response);
      const sessionCookie = response.headers.getSetCookie().find((value) => value.startsWith("metusk-admin.session_token="))!;
      assert.ok(sessionCookie);
      if (rememberMe) assert.match(sessionCookie, /Max-Age=604800/i);
      else assert.doesNotMatch(sessionCookie, /Max-Age=|Expires=/i);
      const freshInstance = betterAuth(authOptions);
      const session = await freshInstance.api.getSession({ headers: new Headers({ Cookie: cookie }) });
      assert.equal(session?.user.email, email);
      const duration = (rememberMe ? 7 * 24 : 8) * 60 * 60 * 1000;
      assert.ok(Math.abs(session!.session.expiresAt.getTime() - session!.session.createdAt.getTime() - duration) < 1000);
      assert.equal((await request("/sign-out", {}, cookie, ip, origin, origin)).status, 200);
      assert.equal(await freshInstance.api.getSession({ headers: new Headers({ Cookie: cookie }) }), null);
    }
  }
});

test("forged and expired sessions never authorize access", async () => {
  const response = await request("/sign-in/email", { email, password }, "", "192.0.2.5");
  const cookie = cookies(response);
  assert.equal(await (await request("/get-session", undefined, `${cookie}forged`)).json(), null);
  const { token } = await response.json();
  assert.ok(authDatabase instanceof DatabaseSync);
  authDatabase.prepare('UPDATE "metusk_admin_session" SET "expiresAt" = ? WHERE token = ?').run(Date.now() - 1000, token);
  assert.equal(await (await request("/get-session", undefined, cookie)).json(), null);
});

test("cross-origin login and logout are blocked", async () => {
  const login = await request("/sign-in/email", { email, password }, "", "192.0.2.6", "https://attacker.example");
  assert.equal(login.status, 403);
  const validLogin = await request("/sign-in/email", { email, password }, "", "192.0.2.8");
  const cookie = cookies(validLogin);
  const logout = await request("/sign-out", {}, cookie, "192.0.2.6", "https://attacker.example");
  assert.equal(logout.status, 403);
  assert.equal((await (await request("/get-session", undefined, cookie)).json()).user.email, email);
  for (const origin of ["http://localhost:3001", "http://localhost.attacker.example:3000"]) {
    assert.equal((await request("/sign-in/email", { email, password }, "", "192.0.2.15", origin)).status, 403);
  }
});

test("login throttling is persisted and applies across auth instances", async () => {
  for (let attempt = 0; attempt < 5; attempt++) {
    const response = await request("/sign-in/email", { email, password: "wrong-password" }, "", "192.0.2.7");
    assert.equal(response.status, 401);
  }
  const restarted = betterAuth(authOptions);
  const blocked = await restarted.handler(new Request("http://127.0.0.1:3000/api/auth/sign-in/email", {
    method: "POST", headers: { "Content-Type": "application/json", Origin: "http://127.0.0.1:3000", "X-Forwarded-For": "192.0.2.7" }, body: JSON.stringify({ email, password }),
  }));
  assert.equal(blocked.status, 429);
});

test("configuration fails closed for missing secrets, insecure origins and ephemeral production storage", () => {
  const invalid = [
    { BETTER_AUTH_SECRET: "", expected: /BETTER_AUTH_SECRET/ },
    { BETTER_AUTH_URL: "http://admin.example.com", expected: /Use HTTPS/ },
    { NODE_ENV: "production", AUTH_DATABASE_PATH: "", expected: /Production requires/ },
  ] as const;
  for (const { expected, ...overrides } of invalid) {
    const result = spawnSync(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", "await import('./lib/auth-config.ts')"], {
      env: { ...process.env, ...overrides }, encoding: "utf8",
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, expected);
  }
  for (const baseURL of ["https://admin.example.com", "http://127.0.0.1:3000"]) {
    const production = spawnSync(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", "const {authOptions,authDatabase}=await import('./lib/auth-config.ts'); console.log(JSON.stringify({secure:authOptions.advanced.useSecureCookies,origins:authOptions.trustedOrigins})); authDatabase.close()"], {
      env: { ...process.env, NODE_ENV: "production", BETTER_AUTH_URL: baseURL }, encoding: "utf8",
    });
    assert.equal(production.status, 0, production.stderr);
    assert.deepEqual(JSON.parse(production.stdout), { secure: baseURL.startsWith("https:"), origins: [baseURL] });
  }
});
