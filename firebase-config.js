/* Firebase WEB config for browser / PWA push notifications.
   Firebase Console -> Project settings -> General -> "Your apps" -> Web app (</>) -> Config.
   Firebase Console -> Project settings -> Cloud Messaging -> "Web Push certificates" -> Generate key pair -> Key pair.
   These values are public identifiers (not secrets), so it is fine to keep them in the repo.
   Until every value below is filled, web push stays switched off and nothing changes in the app. */
export const FIREBASE_WEB = {
  apiKey: "AIzaSyA1NueBxuUaXEYudm418p-Pzl7n096Z21A",
  authDomain: "familytree-ed3f6.firebaseapp.com",
  projectId: "familytree-ed3f6",
  messagingSenderId: "364146746118",
  appId: "1:364146746118:web:1530f48afc3485b280b487"
};
export const VAPID_KEY = "BJnrJcc0n_UuVFF2umszD1g7QDRlXMQ1_EKKZaLIw8zTZcFggFJp9l_O09L3CrAoUyfZs_WnF9_eeRVw9_H3DDE";

export const webPushConfigured = () => Boolean(FIREBASE_WEB.apiKey && FIREBASE_WEB.messagingSenderId && FIREBASE_WEB.appId && VAPID_KEY);
