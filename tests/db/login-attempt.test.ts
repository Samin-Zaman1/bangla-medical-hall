import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { all, createTestDb, one, resetDb, rpc, type TestDb } from "../helpers/db";

let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
});

beforeEach(async () => {
  await resetDb(db);
});

// Same limits the routes pass in (src/lib/auth/login-throttle.ts).
const MAX = 5;
const LOCKOUT_SECONDS = 300;

async function attempt(subject: string): Promise<boolean> {
  const [row] = await rpc<{ begin_login_attempt: boolean }>(db, "begin_login_attempt", {
    p_subject: subject,
    p_max_attempts: MAX,
    p_lockout_seconds: LOCKOUT_SECONDS,
  });
  return row.begin_login_attempt;
}

const clear = (subject: string) => rpc(db, "clear_login_attempts", { p_subject: subject });

async function attempts(subject: string, n: number): Promise<boolean[]> {
  const results: boolean[] = [];
  for (let i = 0; i < n; i++) results.push(await attempt(subject));
  return results;
}

describe("begin_login_attempt", () => {
  it("allows 5 attempts, then refuses until the lockout ends", async () => {
    expect(await attempts("staff:1", 7)).toEqual([true, true, true, true, true, false, false]);

    const row = await one<{ locked: boolean }>(
      db,
      `SELECT locked_until BETWEEN now() + interval '299 seconds' AND now() + interval '301 seconds' AS locked
       FROM login_attempt WHERE subject = 'staff:1'`,
    );
    expect(row.locked).toBe(true);
  });

  it("counts each subject separately", async () => {
    await attempts("staff:1", MAX);
    expect(await attempt("staff:1")).toBe(false);
    expect(await attempt("staff:2")).toBe(true);
    expect(await attempt("wholesaler:1")).toBe(true);
  });

  it("starts a fresh count once the lockout has expired", async () => {
    await attempts("staff:1", MAX);
    await db.exec(`UPDATE login_attempt SET locked_until = now() - interval '1 second'`);

    expect(await attempts("staff:1", MAX + 1)).toEqual([true, true, true, true, true, false]);
  });

  it("forgets old failures after a quiet spell as long as the lockout", async () => {
    await attempts("staff:1", MAX - 1);
    await db.exec(`UPDATE login_attempt SET last_attempt_at = now() - interval '301 seconds'`);

    // Without the reset, this would be attempt 5 and lock the account.
    await attempt("staff:1");
    const row = await one<{ attempts: number; locked_until: string | null }>(
      db,
      `SELECT attempts, locked_until FROM login_attempt WHERE subject = 'staff:1'`,
    );
    expect(row).toEqual({ attempts: 1, locked_until: null });
  });
});

describe("clear_login_attempts", () => {
  it("resets the count after a successful login", async () => {
    await attempts("staff:1", MAX - 1);
    await clear("staff:1");
    expect(await attempts("staff:1", MAX)).toEqual([true, true, true, true, true]);
  });

  it("only clears the given subject", async () => {
    await attempts("staff:1", MAX);
    await attempts("staff:2", MAX);
    await clear("staff:2");
    expect(await all(db, `SELECT subject FROM login_attempt`)).toEqual([{ subject: "staff:1" }]);
  });
});

describe("permissions", () => {
  it("lets service_role call both functions, and not the public anon key", async () => {
    const rows = await all<{ proname: string; service: boolean; anon: boolean; authenticated: boolean }>(
      db,
      `SELECT p.proname,
              has_function_privilege('service_role', p.oid, 'EXECUTE') AS service,
              has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname IN ('begin_login_attempt', 'clear_login_attempts')
       ORDER BY p.proname`,
    );
    expect(rows).toEqual([
      { proname: "begin_login_attempt", service: true, anon: false, authenticated: false },
      { proname: "clear_login_attempts", service: true, anon: false, authenticated: false },
    ]);
  });
});
