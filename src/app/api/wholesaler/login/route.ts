import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { verifyPassword } from "@/lib/auth/password";
import {
  clearSessionCookieOptions,
  createSessionToken,
  getSession,
  sessionCookieOptions,
} from "@/lib/auth/wholesaler/session";
import { beginLoginAttempt, clearLoginAttempts, type LoginSubject } from "@/lib/auth/login-throttle";
import { getSupabaseAdmin } from "@/lib/supabase/server";

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json({ wholesaler: session });
}

export async function POST(request: Request) {
  let body: { email?: unknown; password?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const email = String(body.email ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");

  if (!email || !password) {
    return NextResponse.json({ error: "Email and password are required" }, { status: 400 });
  }

  const supabase = getSupabaseAdmin();
  const { data: wholesaler, error: lookupError } = await supabase
    .from("wholesaler")
    .select("id, shop_name, email, password_hash")
    .eq("email", email)
    .maybeSingle();

  if (lookupError || !wholesaler) {
    // Same reasoning as staff login: don't key lockout state on attacker-controlled email
    // for accounts that don't exist — only track it once we have a real, bounded id.
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }

  const subject: LoginSubject = `wholesaler:${wholesaler.id}`;
  let allowed: boolean;
  try {
    allowed = await beginLoginAttempt(subject);
  } catch {
    // Fail closed: without the counter there is no brute-force limit.
    return NextResponse.json({ error: "Sign-in is temporarily unavailable" }, { status: 503 });
  }
  if (!allowed) {
    return NextResponse.json(
      { error: "Too many failed attempts. Try again in a few minutes." },
      { status: 429 },
    );
  }

  const valid = await verifyPassword(password, wholesaler.password_hash);
  if (!valid) {
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }

  await clearLoginAttempts(subject);

  const sessionUser = { id: wholesaler.id, shopName: wholesaler.shop_name, email: wholesaler.email };
  const token = await createSessionToken(sessionUser);
  const cookieStore = await cookies();
  cookieStore.set(sessionCookieOptions(token));

  return NextResponse.json({ wholesaler: sessionUser });
}

export async function DELETE() {
  const cookieStore = await cookies();
  cookieStore.set(clearSessionCookieOptions());
  return NextResponse.json({ ok: true });
}
