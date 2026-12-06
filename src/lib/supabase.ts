// Supabase browser client - auth & database ke liye
// Apne naye project ka URL aur Anon Key .env.local me set karein
import { createClient as createSupabaseClient } from '@supabase/supabase-js'

const PLACEHOLDER_SUPABASE_URL = 'https://your-project.supabase.co'
const PLACEHOLDER_SUPABASE_ANON_KEY = 'your-supabase-anon-key'

const rawUrl = import.meta.env.VITE_SUPABASE_URL || PLACEHOLDER_SUPABASE_URL
const rawKey = import.meta.env.VITE_SUPABASE_ANON_KEY || PLACEHOLDER_SUPABASE_ANON_KEY

// URL sanitize karo: agar galti se /rest/v1 ya trailing slash laga ho toh strip kar do
function sanitizeUrl(url: string | undefined): string {
  if (!url || !url.startsWith('http')) return PLACEHOLDER_SUPABASE_URL
  return url
    .trim()
    .replace(/\/rest\/v1\/?$/, '')
    .replace(/\/auth\/v1\/?$/, '')
    .replace(/\/+$/, '')
}

const supabaseUrl = sanitizeUrl(rawUrl)
const supabaseAnonKey = rawKey?.trim() || PLACEHOLDER_SUPABASE_ANON_KEY

// Capture initial URL search/hash params before GoTrueClient clears window.location.hash
export const INITIAL_AUTH_CALLBACK_URL =
  typeof window !== 'undefined'
    ? {
        pathname: window.location.pathname,
        search: window.location.search,
        hash: window.location.hash,
      }
    : { pathname: '', search: '', hash: '' }

export const supabase = createSupabaseClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    detectSessionInUrl: true,
    persistSession: true,
    autoRefreshToken: true,
  },
})
