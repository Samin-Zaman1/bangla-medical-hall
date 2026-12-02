import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { verifyPassword } from "@/lib/auth/password";
import {
  clearSessionCookieOptions,
  createSessionToken,
  getSession,
  sessionCookieOptions,
} from "@/lib/auth/session";
import { beginLoginAttempt, clearLoginAttempts, type LoginSubject } from "@/lib/auth/login-throttle";
import { getSupabaseAdmin } from "@/lib/supabase/server";

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json({ user: session });
}

export async function POST(request: Request) {
  let body: { userId?: number; pin?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const userId = body.userId;
  const pin = body.pin?.trim();

  if (!userId || !pin) {
    return NextResponse.json(
      { error: "User and PIN are required" },
      { status: 400 },
    );
  }

  const supabase = getSupabaseAdmin();
  const { data: user, error: userError } = await supabase
    .from("app_user")
    .select("id, branch_id, name, role, pin_hash")
    .eq("id", userId)
    .maybeSingle();

  if (userError || !user || user.branch_id === null) {
    // Don't track lockout state for nonexistent users — userId is attacker-controlled and
    // unbounded, so keying login_attempt rows on it here would let an attacker grow the table
    // without limit just by sending distinct fake ids. Real userIds are a small, bounded set.
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }

  const subject: LoginSubject = `staff:${user.id}`;
  let allowed: boolean;
  try {
    allowed = await beginLoginAttempt(subject);
  } catch {
    // Fail closed: without the counter there is no brute-force limit on a 4-digit PIN.
    return NextResponse.json({ error: "Sign-in is temporarily unavailable" }, { status: 503 });
  }
  if (!allowed) {
    return NextResponse.json(
      { error: "Too many failed attempts. Try again in a few minutes." },
      { status: 429 },
    );
  }

  const valid = await verifyPassword(pin, user.pin_hash);
  if (!valid) {
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }

  await clearLoginAttempts(subject);

  const sessionUser = {
    id: user.id,
    branchId: user.branch_id,
    name: user.name,
    role: user.role,
  };

  const token = await createSessionToken(sessionUser);
  const cookieStore = await cookies();
  cookieStore.set(sessionCookieOptions(token));

  return NextResponse.json({ user: sessionUser });
}

export async function DELETE() {
  const cookieStore = await cookies();
  cookieStore.set(clearSessionCookieOptions());
  return NextResponse.json({ ok: true });
}
