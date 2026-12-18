/* Browser / PWA push notifications through Firebase Cloud Messaging (web). The Android APK keeps using its own
   native push (see initNativePush in app.js); this file is skipped there. Firebase is loaded only when needed. */
import { FIREBASE_WEB, VAPID_KEY, webPushConfigured } from "./firebase-config.js";

export const webPushSupported = () =>
  webPushConfigured() && "serviceWorker" in navigator && "Notification" in window && "PushManager" in window &&
  !(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());

export const webPushPermission = () => ("Notification" in window ? Notification.permission : "unsupported");

let messaging = null;
async function getMsg() {
  if (messaging) return messaging;
  const [{ initializeApp, getApps }, { getMessaging, isSupported }] = await Promise.all([import("firebase/app"), import("firebase/messaging")]);
  if (!(await isSupported())) return null;
  messaging = getMessaging(getApps()[0] || initializeApp(FIREBASE_WEB));
  return messaging;
}

/* Returns this browser's FCM token (needs permission already granted). */
export async function getWebPushToken() {
  const m = await getMsg(); if (!m) return null;
  const { getToken } = await import("firebase/messaging");
  const reg = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  return (await getToken(m, { vapidKey: VAPID_KEY, serviceWorkerRegistration: reg })) || null;
}

/* Must be called from a tap/click. -> { status: "granted"|"denied"|"default"|"unsupported", token? } */
export async function requestWebPush() {
  if (!webPushSupported()) return { status: "unsupported" };
  const perm = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
  if (perm !== "granted") return { status: perm };
  const token = await getWebPushToken();
  return token ? { status: "granted", token } : { status: "unsupported" };
}
