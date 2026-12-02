import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function POST(request: Request) {
  const supabase = await createClient();

  const form = await request.formData().catch(() => null);
  await supabase.auth.signOut();

  return NextResponse.redirect(
    new URL(form?.get("next") === "media" ? "/admin/login?next=media" : "/admin/login", request.url),
    {
      status: 303,
    }
  );
}