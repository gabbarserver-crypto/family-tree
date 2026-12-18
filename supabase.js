import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY

export const supabaseConfigured = Boolean(url && publishableKey && !url.includes('YOUR_PROJECT_REF'))
export const supabase = supabaseConfigured ? createClient(url, publishableKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
}) : null

// Google blocks sign-in inside an app WebView (error 403 disallowed_useragent), so inside the Android app
// the login page is opened in the phone's real browser (Chrome Custom Tab) and comes back through this link.
export const NATIVE_REDIRECT = 'com.sharma.familytree://login-callback'
const isNative = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform())

async function signInWithProvider(provider, extra = {}) {
  if (!supabase) throw new Error('Supabase is not configured')
  if (isNative()) {
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider,
      options: { redirectTo: NATIVE_REDIRECT, skipBrowserRedirect: true, ...extra }
    })
    if (error) throw error
    const B = window.Capacitor.Plugins && window.Capacitor.Plugins.Browser
    if (B) await B.open({ url: data.url })
    else window.open(data.url, '_system')
    return
  }
  const { error } = await supabase.auth.signInWithOAuth({
    provider,
    options: { redirectTo: window.location.origin, ...extra }
  })
  if (error) throw error
}

export const signInWithGoogle = () => signInWithProvider('google')
export const signInWithFacebook = () => signInWithProvider('facebook', { scopes: 'public_profile,email' })

// Called when the app is re-opened by the com.sharma.familytree://login-callback link.
export async function handleNativeAuthUrl(url) {
  if (!supabase || !url || !url.startsWith(NATIVE_REDIRECT)) return false
  const q = new URLSearchParams((url.split('?')[1] || '').split('#')[0])
  const h = new URLSearchParams(url.split('#')[1] || '')
  const get = k => h.get(k) || q.get(k)
  const err = get('error_description') || get('error')
  if (err) throw new Error(err)
  const access_token = get('access_token'), refresh_token = get('refresh_token'), code = get('code')
  if (access_token && refresh_token) {
    const { error } = await supabase.auth.setSession({ access_token, refresh_token })
    if (error) throw error
  } else if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (error) throw error
  } else return false
  try { const B = window.Capacitor.Plugins && window.Capacitor.Plugins.Browser; if (B) await B.close() } catch (e) {}
  return true
}

export async function sendPhoneOtp(phone) {
  if (!supabase) throw new Error('Supabase is not configured')
  const { error } = await supabase.auth.signInWithOtp({ phone })
  if (error) throw error
}

export async function verifyPhoneOtp(phone, token) {
  if (!supabase) throw new Error('Supabase is not configured')
  const { data, error } = await supabase.auth.verifyOtp({ phone, token, type: 'sms' })
  if (error) throw error
  return data
}

// Link a phone number to the account you are ALREADY logged in with (Google/email),
// so that WhatsApp OTP login later opens the same profile instead of creating a new one.
export async function startPhoneLink(phone) {
  if (!supabase) throw new Error('Supabase is not configured')
  const { error } = await supabase.auth.updateUser({ phone })
  if (error) throw error
}

export async function verifyPhoneLink(phone, token) {
  if (!supabase) throw new Error('Supabase is not configured')
  const { data, error } = await supabase.auth.verifyOtp({ phone, token, type: 'phone_change' })
  if (error) throw error
  return data
}

// ---------- password logins (username / email / phone) ----------
// Username has no native Supabase support: it is stored as a hidden email  <username>@users.1infinity.online
export const USERNAME_DOMAIN = 'users.1infinity.online'
export const usernameToEmail = u => `${u}@${USERNAME_DOMAIN}`
export const isUsernameEmail = e => !!e && String(e).toLowerCase().endsWith('@' + USERNAME_DOMAIN)

async function usernameCall(body) {
  if (!supabase) throw new Error('Supabase is not configured')
  const { data, error } = await supabase.functions.invoke('username-auth', { body })
  if (error) {
    let msg = error.message
    try { const j = await error.context.json(); if (j?.error) msg = j.error } catch (e) {}
    throw new Error(msg)
  }
  if (data?.error) throw new Error(data.error)
  return data
}
export const signUpUsername = (username, password) => usernameCall({ action: 'signup', username, password })
export async function signInUsername(username, password) {
  const d = await usernameCall({ action: 'login', username, password })
  const { error } = await supabase.auth.setSession({ access_token: d.access_token, refresh_token: d.refresh_token })
  if (error) throw error
}
export const setUsername = username => usernameCall({ action: 'set', username })
export async function signInEmailPassword(email, password) {
  if (!supabase) throw new Error('Supabase is not configured')
  const { error } = await supabase.auth.signInWithPassword({ email, password })
  if (error) throw error
}
// returns true when the user is logged in at once, false when a confirmation mail was sent
export async function signUpEmailPassword(email, password) {
  if (!supabase) throw new Error('Supabase is not configured')
  const { data, error } = await supabase.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin } })
  if (error) throw error
  if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) throw new Error('already registered')
  return !!data?.session
}
export async function signInPhonePassword(phone, password) {
  if (!supabase) throw new Error('Supabase is not configured')
  const { error } = await supabase.auth.signInWithPassword({ phone, password })
  if (error) throw error
}
export async function setAccountPassword(password) {
  if (!supabase) throw new Error('Supabase is not configured')
  const { error } = await supabase.auth.updateUser({ password })
  if (error) throw error
}
