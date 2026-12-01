import { beforeAll, describe, expect, it } from "vitest";
import { DELETE, GET, POST } from "@/app/api/auth/route";
import { GET as listUsers } from "@/app/api/auth/users/route";
import { SESSION_COOKIE } from "@/lib/auth/constants";
import { hashPassword } from "@/lib/auth/password";
import { verifySessionToken } from "@/lib/auth/session";
import { STAFF, signInAs } from "../../helpers/auth";
import { getSetCookie } from "../../helpers/cookies";
import { post, readJson } from "../../helpers/http";
import { type MockResult, mockSupabase, pgError } from "../../helpers/supabase-mock";

let pinHash: string;

beforeAll(async () => {
  pinHash = await hashPassword("2468");
});

function userRow(id: number, overrides: Record<string, unknown> = {}) {
  return { id, branch_id: 1, name: "Rina", role: "staff", pin_hash: pinHash, ...overrides };
}

const login = async (body: unknown) => readJson(await POST(post("/api/auth", body)));

/**
 * A user row plus the database's answer to "may this attempt go ahead?". The counting itself is
 * SQL (016_login_attempt.sql) and is tested against a real Postgres in tests/db/login-attempt.test.ts.
 */
function mockLogin(row: Record<string, unknown> | null, allowed: boolean | MockResult = true) {
  const sb = mockSupabase();
  sb.onTable("app_user", { data: row });
  sb.onRpc("begin_login_attempt", typeof allowed === "boolean" ? { data: allowed } : allowed);
  return sb;
}

describe("POST /api/auth (PIN login)", () => {
  it("signs in with the right PIN and sets an httpOnly session cookie", async () => {
    mockLogin(userRow(10));

    const res = await login({ userId: 10, pin: " 2468 " });

    expect(res).toEqual({ status: 200, body: { user: { id: 10, branchId: 1, name: "Rina", role: "staff" } } });
    const cookie = getSetCookie(SESSION_COOKIE);
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: "lax" });
    expect(await verifySessionToken(cookie!.value)).toEqual({ id: 10, branchId: 1, name: "Rina", role: "staff" });
  });

  it("rejects a wrong PIN without setting a cookie", async () => {
    mockLogin(userRow(11));
    expect(await login({ userId: 11, pin: "0000" })).toEqual({ status: 401, body: { error: "Invalid credentials" } });
    expect(getSetCookie(SESSION_COOKIE)).toBeUndefined();
  });

  it("gives the same answer for an unknown user as for a wrong PIN", async () => {
    const sb = mockLogin(null);
    expect(await login({ userId: 404, pin: "2468" })).toEqual({ status: 401, body: { error: "Invalid credentials" } });
    // No lockout row for ids that don't exist, or an attacker could grow the table at will.
    expect(sb.rpcCalls("begin_login_attempt")).toEqual([]);
  });

  it("refuses users without a branch (cannot build a session)", async () => {
    mockLogin(userRow(12, { branch_id: null }));
    expect((await login({ userId: 12, pin: "2468" })).status).toBe(401);
  });

  it("treats a lookup error as invalid credentials, not a 500 that leaks details", async () => {
    mockSupabase().onTable("app_user", pgError("relation app_user does not exist"));
    expect(await login({ userId: 13, pin: "2468" })).toEqual({ status: 401, body: { error: "Invalid credentials" } });
  });

  it.each([
    ["malformed JSON", "{"],
    ["no PIN", { userId: 1 }],
    ["a blank PIN", { userId: 1, pin: "   " }],
    ["no user", { pin: "2468" }],
  ])("400s on %s", async (_label, body) => {
    expect((await login(body)).status).toBe(400);
  });

  it("claims an attempt for this user before checking the PIN", async () => {
    const sb = mockLogin(userRow(20));
    await login({ userId: 20, pin: "0000" });
    expect(sb.rpcCalls("begin_login_attempt")).toEqual([
      { p_subject: "staff:20", p_max_attempts: 5, p_lockout_seconds: 300 },
    ]);
  });

  it("429s while locked out — even for the right PIN — and never signs in", async () => {
    const sb = mockLogin(userRow(21), false);
    expect(await login({ userId: 21, pin: "2468" })).toEqual({
      status: 429,
      body: { error: "Too many failed attempts. Try again in a few minutes." },
    });
    expect(getSetCookie(SESSION_COOKIE)).toBeUndefined();
    expect(sb.rpcCalls("clear_login_attempts")).toEqual([]);
  });

  it("clears the count after a successful login, but not after a failed one", async () => {
    let sb = mockLogin(userRow(22));
    await login({ userId: 22, pin: "0000" });
    expect(sb.rpcCalls("clear_login_attempts")).toEqual([]);

    sb = mockLogin(userRow(22));
    await login({ userId: 22, pin: "2468" });
    expect(sb.rpcCalls("clear_login_attempts")).toEqual([{ p_subject: "staff:22" }]);
  });

  it("fails closed (503, no session) when the attempt counter is unreachable", async () => {
    mockLogin(userRow(23), pgError("connection refused"));
    expect(await login({ userId: 23, pin: "2468" })).toEqual({
      status: 503,
      body: { error: "Sign-in is temporarily unavailable" },
    });
    expect(getSetCookie(SESSION_COOKIE)).toBeUndefined();
  });
});

describe("GET /api/auth", () => {
  it("returns the current user", async () => {
    await signInAs(STAFF);
    expect(await readJson(await GET())).toEqual({ status: 200, body: { user: STAFF } });
  });

  it("401s when signed out", async () => {
    expect((await GET()).status).toBe(401);
  });
});

describe("DELETE /api/auth (logout)", () => {
  it("clears the session cookie", async () => {
    await signInAs(STAFF);
    expect((await DELETE()).status).toBe(200);
    expect(getSetCookie(SESSION_COOKIE)).toMatchObject({ value: "", maxAge: 0 });
  });
});

describe("GET /api/auth/users (login picker)", () => {
  it("lists only id, name and role — never PIN hashes", async () => {
    const sb = mockSupabase();
    sb.onTable("app_user", { data: [{ id: 1, name: "Owner", role: "owner" }] });

    expect(await readJson(await listUsers())).toEqual({
      status: 200,
      body: { users: [{ id: 1, name: "Owner", role: "owner" }] },
    });
    const select = sb.tableCalls("app_user")[0].chain.find((c) => c.method === "select");
    expect(select?.args[0]).toBe("id, name, role");
  });
});
