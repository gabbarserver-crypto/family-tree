# Patch: login options + logout "Signing you in..." fix

Files: app.js, supabase.js, style.css, NEW supabase/functions/username-auth/index.ts

1. Deploy:  supabase functions deploy username-auth --no-verify-jwt
2. Supabase > Authentication > Providers > Email: "Enable Email provider" ON.
   Phone provider ON (already, for WhatsApp OTP). "Confirm email" can stay ON (Gmail signup sends a link; username accounts are pre-confirmed).
3. app.js + supabase.js + style.css replace karke Vercel deploy.

Login page: Google | WhatsApp OTP | tabs Username / Email / Phone + password (Username & Email me "Create account").
Phone + password: pehle WhatsApp OTP se login -> Profile -> "Set password". Phir phone+password chalega.
Profile me "Set password" button: Google / WhatsApp accounts ke liye bhi password set ho jata hai.

## Update: single login box + Set username
- Login box: Username / Email / Phone ek hi box me (phone number = phone, @ = email, baaki = username).
- Profile me "Set password" aur "Set username" (purane Google/WhatsApp accounts ke liye).
- SQL Editor me chalao (ek baar): supabase/username-column.sql
- Deploy:  supabase functions deploy username-auth --no-verify-jwt --yes
