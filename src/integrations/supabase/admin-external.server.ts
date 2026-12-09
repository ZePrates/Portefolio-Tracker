// BYO external Supabase: admin client for the external project, used for
// privileged writes (daily snapshot, exposure cache). It must never target the
// managed Lovable Cloud database.
import { createClient } from "@supabase/supabase-js";
import type { Database } from "./types";
import { createSupabaseFetch } from "./fetch";

/**
 * Admin client for the external Supabase project. Reads the external secret key
 * from EXTERNAL_SUPABASE_SERVICE_KEY (never from the managed project's vars).
 * Returns null when the key is not configured yet, so callers can degrade
 * gracefully instead of writing to the wrong database.
 */
export function getExternalAdminClient() {
  const SUPABASE_URL = import.meta.env["VITE_SUPABASE_URL"];
  const SERVICE_KEY = process.env["EXTERNAL_SUPABASE_SERVICE_KEY"];

  if (!SUPABASE_URL || !SERVICE_KEY) {
    console.error(
      "[Supabase] Admin access to the external project unavailable: EXTERNAL_SUPABASE_SERVICE_KEY is not set. Skipping privileged write.",
    );
    return null;
  }

  return createClient<Database>(SUPABASE_URL, SERVICE_KEY, {
    global: {
      fetch: createSupabaseFetch(SERVICE_KEY),
    },
    auth: {
      storage: undefined,
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
