import { S3Client } from "@aws-sdk/client-s3";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export async function getMediaAccess() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { status: 401 as const };

  const db = createAdminClient();
  const { data, error } = await db.from("media_members")
    .select("role").eq("user_id", user.id).maybeSingle();
  if (error) throw error;
  if (!data) return { status: 403 as const };

  return {
    status: 200 as const, db, userId: user.id, role: data.role,
    isSiteAdmin: user.app_metadata?.pocket_fuzz_site_admin === true,
  };
}

export function getMediaStorage() {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME } = process.env;
  if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME) {
    throw new Error("Missing private media storage configuration.");
  }

  const client = new S3Client({
    endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    region: "auto",
    forcePathStyle: true,
    requestChecksumCalculation: "WHEN_REQUIRED",
    credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
  });
  return { client, bucket: R2_BUCKET_NAME };
}
