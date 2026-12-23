import { NextRequest, NextResponse } from "next/server";
import { ADMIN_REGISTER_CODES } from "@/lib/adminRegister";

const GATEWAY = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3000";
const CREATION_CODE = process.env.ADMIN_CREATION_CODE;

export async function POST(request: NextRequest) {
  if (!CREATION_CODE) {
    return NextResponse.json(
      { success: false, code: ADMIN_REGISTER_CODES.misconfigured, message: "SERVER_MISCONFIGURED" },
      { status: 500 },
    );
  }

  const body = await request.json().catch(() => ({}));
  const { name, email, secretCode } = body as Record<string, string>;

  if (!secretCode || secretCode !== CREATION_CODE) {
    return NextResponse.json(
      { success: false, code: ADMIN_REGISTER_CODES.invalidSecret, message: "INVALID_SECRET" },
      { status: 403 },
    );
  }

  if (!name?.trim() || !email?.trim()) {
    return NextResponse.json(
      { success: false, code: ADMIN_REGISTER_CODES.missingFields, message: "Name and email are required" /* i18n-ignore fallback, page shows code text */ },
      { status: 400 },
    );
  }

  const acceptLanguage = request.headers.get("accept-language");

  try {
    const res = await fetch(`${GATEWAY}/api/admin/create`, {
      method: "POST",
      // The gateway re-checks this code: calling it directly must not skip it.
      headers: {
        "Content-Type": "application/json",
        "x-admin-creation-code": secretCode,
        ...(acceptLanguage ? { "Accept-Language": acceptLanguage } : {}),
      },
      body: JSON.stringify({ name: name.trim(), email: email.trim() }),
    });
    const data = await res.json().catch(() => ({}));
    return NextResponse.json(data, { status: res.status });
  } catch {
    return NextResponse.json(
      { success: false, code: ADMIN_REGISTER_CODES.gatewayUnreachable, message: "GATEWAY_UNREACHABLE" },
      { status: 502 },
    );
  }
}
