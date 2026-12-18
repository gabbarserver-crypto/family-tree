// Creates a username + password account. Username is stored as a hidden email  <username>@users.1infinity.online
// (already confirmed, so no mail is needed). After this the app logs in with signInWithPassword.
//
// Deploy:  supabase functions deploy username-auth --no-verify-jwt
// (SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const DOMAIN = "users.1infinity.online";
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Content-Type": "application/json" };
const out = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: cors });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return out(405, { error: "POST only" });
  let b: { username?: string; password?: string };
  try { b = await req.json(); } catch { return out(400, { error: "Bad request" }); }
  const username = String(b.username ?? "").trim().toLowerCase();
  const password = String(b.password ?? "");
  if (!/^[a-z0-9._]{3,24}$/.test(username)) return out(400, { error: "Username 3-24 akshar ka ho: a-z, 0-9, . ya _" });
  if (password.length < 8 || password.length > 72) return out(400, { error: "Password 8 se 72 akshar ka rakho" });

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { error } = await admin.auth.admin.createUser({
    email: `${username}@${DOMAIN}`, password, email_confirm: true,
    user_metadata: { username, full_name: username },
  });
  if (error) {
    if (/already|registered|exists/i.test(error.message)) return out(409, { error: "Ye username pehle se liya ja chuka hai. Doosra chuno." });
    console.error("createUser failed", error.message);
    return out(400, { error: error.message });
  }
  return out(200, { ok: true });
});
