import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import Finance from "@/components/admin/finance";
export const dynamic = "force-dynamic";
export default async function FinancePage() {
  const db = await createClient();
  const {
    data: { user },
  } = await db.auth.getUser();
  if (user?.app_metadata?.pocket_fuzz_site_admin !== true)
    redirect("/admin/login");
  const allowed = user.app_metadata.pocket_fuzz_finance === true;
  return (
    <main className="min-h-screen bg-stone-950 px-4 py-8 text-stone-100 sm:px-6">
      <div className="mx-auto max-w-[1500px]">
        <Link className="text-sm text-red-400" href="/admin/ledger">
          ← Band ledger
        </Link>
        <h1 className="my-5 text-4xl font-black uppercase">
          Finance dashboard
        </h1>
        {allowed ? (
          <Finance owner={user.id} />
        ) : (
          <p>Finance access is required. Contact your site administrator.</p>
        )}
      </div>
    </main>
  );
}
