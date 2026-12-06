import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { CosmicStarfield, GlassInput } from '@/components/ui/space-login'
import { ArrowLeft, Loader2, KeyRound, CheckCircle2, AlertCircle, Eye, EyeOff } from 'lucide-react'

export default function ResetPassword() {
  const navigate = useNavigate()
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [ready, setReady] = useState(false)
  const [checkingSession, setCheckingSession] = useState(true)
  const [loading, setLoading] = useState(false)
  const [success, setSuccess] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let mounted = true

    const checkSession = async () => {
      const { data: { session } } = await supabase.auth.getSession()
      if (!mounted) return
      if (session) {
        setReady(true)
      }
      setCheckingSession(false)
    }

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return
      if (event === 'PASSWORD_RECOVERY' || event === 'SIGNED_IN' || session) {
        setReady(true)
        setCheckingSession(false)
      }
    })

    checkSession()

    return () => {
      mounted = false
      subscription.unsubscribe()
    }
  }, [])

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (loading) return
    setError('')

    if (password.length < 6) {
      setError('Password must be at least 6 characters.')
      return
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.')
      return
    }

    setLoading(true)
    try {
      const { error: updateErr } = await supabase.auth.updateUser({ password })
      if (updateErr) throw updateErr
      setSuccess(true)
      setTimeout(() => {
        navigate('/student/login', { replace: true })
      }, 1800)
    } catch (err: any) {
      setError(err?.message || 'Failed to update password. Please request a new reset link.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="relative min-h-screen w-full bg-[#03060f] text-white flex flex-col items-center justify-center px-4 py-10 select-none overflow-x-hidden">
      <CosmicStarfield />

      <div className="relative z-10 w-full max-w-[420px] rounded-[32px] p-8 md:p-10 border border-white/10 bg-[#070d1a]/80 backdrop-blur-2xl shadow-2xl">
        <Link
          to="/student/login"
          className="inline-flex items-center gap-2 text-xs font-medium text-neutral-400 hover:text-white transition-colors mb-6"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Login
        </Link>

        <div className="flex flex-col gap-2 mb-6">
          <div className="w-12 h-12 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-400 mb-2">
            <KeyRound className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold font-['Space_Grotesk'] text-white">Set New Password</h1>
          <p className="text-xs text-neutral-400 leading-relaxed">
            Enter a new password for your NEET Preparation account.
          </p>
        </div>

        {error && (
          <div className="mb-5 flex items-center gap-2.5 p-3.5 rounded-xl text-xs bg-red-500/10 border border-red-500/20 text-red-400">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {checkingSession ? (
          <div className="flex flex-col items-center justify-center py-8 gap-3 text-neutral-400 text-xs">
            <Loader2 className="w-6 h-6 animate-spin text-indigo-400" />
            <span>Verifying reset link...</span>
          </div>
        ) : success ? (
          <div className="flex flex-col items-center text-center gap-3 p-6 rounded-2xl bg-emerald-500/10 border border-emerald-500/20">
            <CheckCircle2 className="w-10 h-10 text-emerald-400" />
            <h3 className="text-base font-bold text-white">Password Updated</h3>
            <p className="text-xs text-neutral-300">
              Your password has been changed. Redirecting to login...
            </p>
          </div>
        ) : !ready ? (
          <div className="flex flex-col items-center text-center gap-3 p-6 rounded-2xl bg-red-500/10 border border-red-500/20">
            <AlertCircle className="w-9 h-9 text-red-400" />
            <h3 className="text-sm font-bold text-white">Invalid or Expired Link</h3>
            <p className="text-xs text-neutral-300">
              This password reset link is invalid or expired. Request a fresh link to continue.
            </p>
            <Link
              to="/forgot-password"
              className="mt-1 text-xs font-semibold text-indigo-400 hover:underline"
            >
              Request New Reset Link
            </Link>
          </div>
        ) : (
          <form onSubmit={handleUpdatePassword} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-neutral-400">
                New Password
              </label>
              <GlassInput
                type={showPassword ? 'text' : 'password'}
                placeholder="At least 6 characters"
                value={password}
                onChange={e => setPassword(e.target.value)}
                required
                rightElement={
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="p-1 text-neutral-400 hover:text-neutral-200 focus:outline-none"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                }
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-[11px] font-bold uppercase tracking-wider text-neutral-400">
                Confirm New Password
              </label>
              <GlassInput
                type={showConfirm ? 'text' : 'password'}
                placeholder="Re-enter password"
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                required
                rightElement={
                  <button
                    type="button"
                    onClick={() => setShowConfirm(!showConfirm)}
                    aria-label={showConfirm ? 'Hide password' : 'Show password'}
                    className="p-1 text-neutral-400 hover:text-neutral-200 focus:outline-none"
                  >
                    {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                }
              />
            </div>

            <button
              type="submit"
              disabled={loading || !password || !confirmPassword}
              className="mt-2 w-full py-3.5 rounded-xl font-bold text-sm bg-gradient-to-r from-indigo-600 to-purple-600 text-white hover:opacity-90 active:scale-98 transition-all cursor-pointer shadow-lg shadow-indigo-600/30 disabled:opacity-40"
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin mx-auto" /> : 'Update Password'}
            </button>
          </form>
        )}
      </div>
    </div>
  )
}
