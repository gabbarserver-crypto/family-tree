// Username accounts.  actions:
//   signup {username,password}  -> new account (hidden email <username>@users.1infinity.online, pre-confirmed)
//   login  {username,password}  -> finds the account (new username account OR profiles.username) and returns a session
//   set    {username}           -> (needs the user's login token) sets profiles.username for an existing Google/WhatsApp/email account
//
// Deploy:  supabase functions deploy username-auth --no-verify-jwt
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const DOMAIN = "users.1infinity.online";
const URL_ = Deno.env.get("SUPABASE_URL")!;
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Content-Type": "application/json" };
const out = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: cors });
const USER_RE = /^[a-z0-9._]{3,24}$/;
const BAD_USER = "Username 3-24 akshar ka ho (a-z, 0-9, . ya _), aur usme kam se kam ek letter ho";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return out(405, { error: "POST only" });
  let b: { action?: string; username?: string; password?: string };
  try { b = await req.json(); } catch { return out(400, { error: "Bad request" }); }
  const action = b.action ?? "signup";
  const username = String(b.username ?? "").trim().toLowerCase();
  const password = String(b.password ?? "");
  if (!USER_RE.test(username) || !/[a-z]/.test(username)) return out(400, { error: BAD_USER });

  const admin = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  if (action === "signup") {
    if (password.length < 8 || password.length > 72) return out(400, { error: "Password 8 se 72 akshar ka rakho" });
    const taken = await admin.rpc("username_taken", { u: username });
    if (taken.data === true) return out(409, { error: "Ye username pehle se liya ja chuka hai. Doosra chuno." });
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
  }

  if (action === "login") {
    if (!password) return out(400, { error: "Password daalo" });
    const anon = createClient(URL_, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false } });
    const bad = () => out(401, { error: "Login ID ya password galat hai." });
    // 1) account made with "Create account" on the login page
    let r = await anon.auth.signInWithPassword({ email: `${username}@${DOMAIN}`, password });
    // 2) existing account that set a username in Profile
    if (r.error) {
      const { data: prof } = await admin.from("profiles").select("id").ilike("username", username).maybeSingle();
      if (!prof) return bad();
      const { data: u } = await admin.auth.admin.getUserById(prof.id);
      const usr = u?.user; if (!usr) return bad();
      r = usr.email ? await anon.auth.signInWithPassword({ email: usr.email, password })
        : usr.phone ? await anon.auth.signInWithPassword({ phone: usr.phone, password })
        : { data: null, error: { message: "no login id" } } as any;
      if (r.error) return bad();
    }
    const s = r.data!.session!;
    return out(200, { access_token: s.access_token, refresh_token: s.refresh_token });
  }

  if (action === "set") {
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: me, error: ue } = await admin.auth.getUser(token);
    if (ue || !me?.user) return out(401, { error: "Pehle login karo" });
    const { data: mine } = await admin.from("profiles").select("username").eq("id", me.user.id).maybeSingle();
    if (mine?.username && mine.username.toLowerCase() === username) return out(200, { ok: true });
    const taken = await admin.rpc("username_taken", { u: username });
    if (taken.data === true) return out(409, { error: "Ye username pehle se liya ja chuka hai. Doosra chuno." });
    const { error } = await admin.from("profiles").update({ username }).eq("id", me.user.id);
    if (error) { console.error("set username failed", error.message); return out(400, { error: /duplicate|unique/i.test(error.message) ? "Ye username pehle se liya ja chuka hai." : error.message }); }
    return out(200, { ok: true });
  }
  return out(400, { error: "Unknown action" });
});
