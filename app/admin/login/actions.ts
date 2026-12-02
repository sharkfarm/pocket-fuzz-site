"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export async function login(formData: FormData) {
  const mediaLogin = formData.get("next") === "media";
  const loginPath = mediaLogin ? "/admin/login?next=media&error=" : "/admin/login?error=";
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");

  if (!email || !password) {
    redirect(loginPath + encodeURIComponent("Email and password are required."));
  }

  const supabase = await createClient();

  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (error) {
    redirect(loginPath + encodeURIComponent(error.message));
  }

  revalidatePath("/", "layout");
  redirect(!mediaLogin && data.user?.app_metadata?.pocket_fuzz_site_admin === true ? "/admin/shows" : "/band/media");
}