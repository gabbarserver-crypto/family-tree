# Scheduled & activity push notifications

Kya milega (**Android APK** aur ab **Chrome / PWA (Add to Home Screen)** dono par):

| Kab | Kya aata hai |
|---|---|
| Koi wall par post kare | Family ke baaki members ko "X ne post kiya" |
| Koi aapki post par comment kare | Post ke author ko push |
| Roz 08:00 IST | Aaj / kal ka **janmadin** aur **shaadi ki saalgirah** (birthday wale ko "Janmadin mubarak") |
| Har Ravivaar 09:00 IST | Profile adhoori ho to *"Profile 40% complete, baaki: Photo, Mobile…"*; poori ho aur tree chhota ho (<10 log) to *"Apna parivaar badhayein"*; warna *"Is hafte parivaar mein N nayi post"* |
| Har Somvaar 08:00 IST | *"Is hafte ka rashifal"* (sirf jinki DOB + birth time bhari hai) |

Har type user apni marzi se band kar sakta hai: `select set_push_pref('weekly', false);`
(kinds: `posts`, `birthdays`, `weekly`, `horoscope`).

## Setup (ek baar)
1. `ANDROID_APK_SETUP.md` ka **section B** pehle poora karein (push chalu hona chahiye).
2. Supabase → Database → Extensions → **pg_cron** enable karein.
3. SQL editor mein `supabase/supabase-scheduled-push.sql` run karein.
4. Test (asli push jayega, jinke phone register hain unhe):
   ```sql
   select public.push_birthdays();
   select public.push_weekly_nudge();
   select public.push_weekly_horoscope();
   ```
5. Band karna ho: `select cron.unschedule('ft-weekly-nudge');`

## Chrome / PWA (Web Push) setup
Code taiyaar hai, bas Firebase ki 3 values chahiye. Sab **Firebase Console -> project `familytree-ed3f6`** mein milti hain.

1. **Project settings -> General -> Your apps -> Add app -> Web (`</>`)** -> naam do -> Register.
   Jo `firebaseConfig` dikhe usme se `apiKey`, `messagingSenderId`, `appId` copy karein.
2. **Project settings -> Cloud Messaging -> Web Push certificates -> Generate key pair**. Jo lambi key aaye wo `VAPID_KEY` hai.
3. `firebase-config.js` kholein aur 4 khaali jagah (`apiKey`, `messagingSenderId`, `appId`, `VAPID_KEY`) bharein. (Ye public values hain, repo mein rakhna theek hai.)
4. Edge Function dobara deploy karein (ab ye web tokens bhi samajhta hai):
   `supabase functions deploy send-push --no-verify-jwt`
   (CLI nahi hai to Dashboard -> Edge Functions -> send-push -> code replace -> Deploy.)
   Iske liye `FIREBASE_SERVICE_ACCOUNT`, `PUSH_KEY` secrets aur 2 `vault.create_secret` lines pehle se ho chuki honi chahiye (`ANDROID_APK_SETUP.md` section B).
5. Site dobara deploy karein (GitHub par push -> Vercel build; `firebase` package apne aap install hoga).
6. Chrome mein site kholein -> login -> upar **🔔** dabayein -> **"Notifications chalu karein"** -> Allow.
7. Check: `select count(*) from public.device_tokens;` ab `1` aana chahiye. Phir `select public.push_weekly_nudge();` chalayein.

iPhone par: Safari mein site kholein -> Share -> **Add to Home Screen** -> wahan se app kholkar upar wala step 6 karein (iOS 16.4+).

## Limits
- Web push tabhi chalega jab `firebase-config.js` poora bhara ho; warna app mein kuch nahi badalta aur button bhi nahi dikhta.
- Browser band ho tab bhi notification aata hai, lekin Chrome / phone ki battery-saver settings kabhi roak sakti hain.
- Wall post push sirf `person_wall_posts` par hai (jo Wall tab use karta hai).
- Timing IST maani gayi hai. Scheduler UTC mein chalta hai, SQL mein conversion kiya hua hai.
