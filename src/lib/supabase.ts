import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string

if (!supabaseUrl || !supabaseAnonKey) {
  console.error('❌ .env 파일에 VITE_SUPABASE_URL과 VITE_SUPABASE_ANON_KEY를 설정해주세요')
}

// Vercel Preview can point the guest Edge Functions at separately deployed
// copies (guest-share-preview, guest-consent-preview) so new server code can be
// tried without touching production functions. Only '' or '-preview' is honored.
// Either set VITE_GUEST_FUNCTION_SUFFIX=-preview for Preview builds, or rely on
// Vercel's system variables: only Preview builds of the branch below switch.
// Production builds (VITE_VERCEL_ENV=production) never use the preview copies.
const PREVIEW_FUNCTION_BRANCH = 'feat/guest-self-registration'
const guestFunctionSuffix = import.meta.env.VITE_GUEST_FUNCTION_SUFFIX === '-preview'
  || (import.meta.env.VITE_VERCEL_ENV === 'preview'
    && import.meta.env.VITE_VERCEL_GIT_COMMIT_REF === PREVIEW_FUNCTION_BRANCH)
  ? '-preview' : ''
export const guestFn = (name: 'guest-share' | 'guest-consent' | 'guest-portal') => {
  // This branch changes only the portal; keep the existing browse/consent functions.
  const portalPreview = name === 'guest-portal' && import.meta.env.VITE_VERCEL_ENV === 'preview'
    && import.meta.env.VITE_VERCEL_GIT_COMMIT_REF === 'feat/introducer-access-management'
  const followupPreview = name === 'guest-share' && import.meta.env.VITE_VERCEL_ENV === 'preview'
    && import.meta.env.VITE_VERCEL_GIT_COMMIT_REF === 'feat/guest-followup'
  return name + (followupPreview ? '-followup-preview' : portalPreview ? '-preview' : guestFunctionSuffix)
}

export const supabase = createClient(
  supabaseUrl ?? 'https://placeholder.supabase.co',
  supabaseAnonKey ?? 'placeholder'
)