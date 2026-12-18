# Patch: WhatsApp login + no duplicate profile + captcha

Files changed: app.js, supabase.js, supabase/functions/whatsapp-otp/index.ts. New: supabase/phone-link-guard.sql

1. Supabase SQL Editor me `supabase/phone-link-guard.sql` run karo (ek baar).
2. `whatsapp-otp` function ko naye code se Deploy karo (secret sync ke baad).
3. app.js + supabase.js replace karke Vercel par deploy karo.

Kya badla
- WhatsApp login ab browser prompt() nahi, proper popup: number -> captcha (math) -> OTP -> verify, 30s resend timer.
- OTP login ke baad agar is verified number wala profile pehle se Google/email account par claimed hai, to seedha naya profile NAHI banta. Screen aati hai: "Wo mera hai" / "Ye mera nahi hai".
- Profile page par "Link WhatsApp login" button (Google se login ke baad): number verify karke account se jodta hai, fir OTP login usi profile par khulta hai.
- Captcha client-side math hai (casual spam rokne ke liye). Asli bot protection ke liye Supabase > Auth > Attack Protection me Cloudflare Turnstile on karo.
