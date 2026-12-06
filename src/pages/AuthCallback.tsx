import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase, INITIAL_AUTH_CALLBACK_URL } from '@/lib/supabase'
import { isAdminEmail } from '@/lib/constants'
import { Loader2, User } from 'lucide-react'

export default function AuthCallback() {
  const navigate = useNavigate()
  const [error, setError] = useState<string>('')
  const [needsProfile, setNeedsProfile] = useState(false)
  const [pendingUser, setPendingUser] = useState<{ id: string; email: string; role: string } | null>(null)
  const [nameInput, setNameInput] = useState('')
  const [ageInput, setAgeInput] = useState('')
  const [collegeInput, setCollegeInput] = useState('')
  const [savingProfile, setSavingProfile] = useState(false)

  useEffect(() => {
    let isMounted = true
    let handled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let subscription: { unsubscribe: () => void } | undefined

    const clearTimer = () => {
      if (timer) {
        clearTimeout(timer)
        timer = undefined
      }
    }

    const redirectWithError = (message: string) => {
      if (!isMounted) return
      setError(message)
      setTimeout(() => {
        if (isMounted) {
          navigate('/student/login?error=' + encodeURIComponent(message), { replace: true })
        }
      }, 1500)
    }

    const handleUserSession = async (sessionUser: any) => {
      if (handled || !isMounted) return
      handled = true
      clearTimer()
      subscription?.unsubscribe()

      try {
        const userId = sessionUser.id
        const userEmail = sessionUser.email || ''
        const defaultRole = isAdminEmail(userEmail) ? 'admin' : 'student'

        // 1. Fetch profile to check existing role, name, age & college
        const { data: profile, error: profileErr } = await supabase
          .from('profiles')
          .select('id, role, name, age, college')
          .eq('id', userId)
          .maybeSingle()

        if (profileErr) {
          console.warn('Profile fetch warning:', profileErr.message)
        }

        const resolvedRole = profile?.role || defaultRole

        // 2. If new student (including Google login) or profile fields are missing, ask for Name, Age & College
        const isMissingStudentDetails =
          resolvedRole !== 'admin' &&
          (!profile || !profile.name?.trim() || !profile.age || !profile.college?.trim())

        if (isMissingStudentDetails) {
          if (!isMounted) return
          setPendingUser({ id: userId, email: userEmail, role: resolvedRole })
          setNameInput(profile?.name?.trim() || sessionUser.user_metadata?.full_name || sessionUser.user_metadata?.name || '')
          setAgeInput(profile?.age ? String(profile.age) : '')
          setCollegeInput(profile?.college?.trim() || '')
          setNeedsProfile(true)
          return
        }

        if (!isMounted) return

        // 3. Returning user with complete profile -> direct redirect
        if (resolvedRole === 'admin') {
          navigate('/admin/dashboard', { replace: true })
        } else {
          navigate('/student/dashboard', { replace: true })
        }
      } catch (err: any) {
        console.error('Callback error:', err)
        redirectWithError(err?.message || 'Authentication processing failed.')
      }
    }

    const processSession = async () => {
      try {
        // Surface any OAuth provider error returned in query or hash (live or captured at boot)
        const searchParams = new URLSearchParams(
          window.location.search || INITIAL_AUTH_CALLBACK_URL.search
        )
        const hashStr = (window.location.hash || INITIAL_AUTH_CALLBACK_URL.hash).replace(/^#/, '')
        const hashParams = new URLSearchParams(hashStr)

        const oauthErrorDesc =
          searchParams.get('error_description') ||
          hashParams.get('error_description') ||
          searchParams.get('error') ||
          hashParams.get('error')

        if (oauthErrorDesc) {
          redirectWithError(oauthErrorDesc)
          return
        }

        // Listen for auth state changes first so we don't miss the callback event
        const authListener = supabase.auth.onAuthStateChange(async (_event, newSession) => {
          if (newSession?.user && isMounted && !handled) {
            await handleUserSession(newSession.user)
          }
        })
        subscription = authListener.data.subscription

        const code = searchParams.get('code')
        const accessToken = hashParams.get('access_token')
        const refreshToken = hashParams.get('refresh_token')

        const { data: { session }, error: sessionError } = await supabase.auth.getSession()

        if (sessionError) {
          throw sessionError
        }

        if (session?.user) {
          await handleUserSession(session.user)
          return
        }

        // Fallback 1: explicit PKCE exchange if code is present
        if (code && !handled) {
          const { data: exchangeData, error: exchangeError } = await supabase.auth.exchangeCodeForSession(code)
          if (exchangeData?.session?.user && !handled) {
            await handleUserSession(exchangeData.session.user)
            return
          }
          if (exchangeError && !handled) {
            const { data: retrySession } = await supabase.auth.getSession()
            if (retrySession.session?.user) {
              await handleUserSession(retrySession.session.user)
              return
            }
            if (!handled) {
              throw exchangeError
            }
          }
        }

        // Fallback 2: explicit setSession if implicit tokens were present in initial hash
        if (accessToken && refreshToken && !handled) {
          const { data: setData, error: setErr } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          })
          if (setData?.session?.user && !handled) {
            await handleUserSession(setData.session.user)
            return
          }
          if (setErr && !handled) {
            throw setErr
          }
        }

        // If callback loaded with neither code nor tokens, fail fast with clear reason
        if (!code && !accessToken && !handled) {
          redirectWithError(
            'No OAuth code or token returned to /auth/callback. Check Supabase Redirect URLs & Google OAuth settings.'
          )
          return
        }

        timer = setTimeout(() => {
          if (isMounted && !handled) {
            subscription?.unsubscribe()
            redirectWithError('Authentication timed out while verifying session. Please try again.')
          }
        }, 8000)
      } catch (err: any) {
        redirectWithError(err?.message || 'Authentication failed.')
      }
    }

    processSession()

    return () => {
      isMounted = false
      clearTimer()
      subscription?.unsubscribe()
    }
  }, [navigate])

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!pendingUser) return
    const trimmedName = nameInput.trim()
    const parsedAge = Number(ageInput)
    const trimmedCollege = collegeInput.trim()

    if (!trimmedName) {
      setError('Please enter your name to continue.')
      return
    }
    if (!Number.isInteger(parsedAge) || parsedAge < 10 || parsedAge > 100) {
      setError('Please enter a valid age (10 - 100).')
      return
    }
    if (!trimmedCollege) {
      setError('Please enter your college name to continue.')
      return
    }

    setError('')
    setSavingProfile(true)
    try {
      const { error: upsertErr } = await supabase.from('profiles').upsert(
        {
          id: pendingUser.id,
          email: pendingUser.email,
          name: trimmedName,
          age: parsedAge,
          college: trimmedCollege,
          role: pendingUser.role,
        },
        { onConflict: 'id' }
      )
      if (upsertErr) throw upsertErr

      await supabase.auth.updateUser({
        data: {
          name: trimmedName,
          full_name: trimmedName,
          age: parsedAge,
          college: trimmedCollege,
        },
      })

      if (pendingUser.role === 'admin') {
        navigate('/admin/dashboard', { replace: true })
      } else {
        navigate('/student/dashboard', { replace: true })
      }
    } catch (err: any) {
      setSavingProfile(false)
      setError(err?.message || 'Failed to save your details. Please try again.')
    }
  }

  if (needsProfile) {
    return (
      <div className="min-h-screen bg-white text-[#0A0A0A] flex flex-col items-center justify-center p-4 font-sans">
        <div className="w-full max-w-md rounded-3xl p-6 sm:p-8 bg-[#439775]/20 flex flex-col gap-5">
          <div className="flex flex-col items-start gap-2">
            <span className="-rotate-2 px-4 py-1 rounded-full bg-[#0A0A0A]/90 text-white text-xs font-semibold inline-flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-[#36D399]" />
              Complete Profile
            </span>
            <h1 className="text-2xl sm:text-3xl font-bold text-[#0A0A0A] mt-1">
              Tell us about yourself
            </h1>
            <p className="text-xs sm:text-sm text-[#222222]/70 font-medium">
              Enter your name, age, and college. Your name will be displayed on your dashboard and leaderboard.
            </p>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-[#FF0F67]/15 text-[#FF0F67] text-xs font-semibold">
              {error}
            </div>
          )}

          <form onSubmit={handleSaveProfile} className="flex flex-col gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#0A0A0A] mb-1">Full Name</label>
              <input
                type="text"
                value={nameInput}
                onChange={e => setNameInput(e.target.value)}
                placeholder="Enter your full name"
                required
                autoFocus
                className="w-full bg-white rounded-xl px-4 py-3 text-sm text-[#0A0A0A] placeholder-[#222222]/40 outline-none focus:ring-2 focus:ring-[#439775] font-medium"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#0A0A0A] mb-1">Age</label>
              <input
                type="number"
                min={10}
                max={100}
                value={ageInput}
                onChange={e => setAgeInput(e.target.value)}
                placeholder="Enter your age"
                required
                className="w-full bg-white rounded-xl px-4 py-3 text-sm text-[#0A0A0A] placeholder-[#222222]/40 outline-none focus:ring-2 focus:ring-[#439775] font-medium"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#0A0A0A] mb-1">College</label>
              <input
                type="text"
                value={collegeInput}
                onChange={e => setCollegeInput(e.target.value)}
                placeholder="Enter your college name"
                required
                className="w-full bg-white rounded-xl px-4 py-3 text-sm text-[#0A0A0A] placeholder-[#222222]/40 outline-none focus:ring-2 focus:ring-[#439775] font-medium"
              />
            </div>
            <button
              type="submit"
              disabled={savingProfile || !nameInput.trim() || !ageInput.trim() || !collegeInput.trim()}
              className="w-full py-3.5 mt-1 rounded-full font-semibold text-sm bg-[#0A0A0A]/90 hover:bg-[#0A0A0A] text-white cursor-pointer disabled:opacity-40 transition-colors"
            >
              {savingProfile ? 'Saving...' : 'Continue to Dashboard'}
            </button>
          </form>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-white text-[#0A0A0A] flex flex-col items-center justify-center gap-3 p-4 select-none">
      <Loader2 className="w-8 h-8 text-[#439775] animate-spin" />
      <p className="text-sm font-medium text-[#222222]/70">Signing you in...</p>
      {error && (
        <div className="mt-2 text-xs text-[#FF0F67] bg-[#FF0F67]/15 px-4 py-2.5 rounded-xl font-semibold">
          {error}
        </div>
      )}
    </div>
  )
}
