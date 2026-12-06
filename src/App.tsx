import { useEffect, useState } from 'react'
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import StudentSignup from '@/pages/student/Signup'
import StudentLogin from '@/pages/student/Login'
import StudentDashboard from '@/pages/student/Dashboard'
import AdminLogin from '@/pages/admin/Login'
import AdminDashboard from '@/pages/admin/Dashboard'
import AuthCallback from '@/pages/AuthCallback'
import ForgotPassword from '@/pages/ForgotPassword'
import ResetPassword from '@/pages/ResetPassword'
import ProtectedRoute from '@/components/ProtectedRoute'
import { SnowfallOverlay } from '@/components/ui/snowfall-overlay'

function GlobalSnowfall() {
  const { pathname } = useLocation()
  const [quizPlaying, setQuizPlaying] = useState<boolean>(() => {
    if (typeof document === 'undefined') return false
    return document.body.dataset.quizPlaying === 'true' || Boolean(document.fullscreenElement)
  })

  useEffect(() => {
    const onQuizState = (e: Event) => {
      const custom = e as CustomEvent<boolean>
      setQuizPlaying(Boolean(custom.detail) || Boolean(document.fullscreenElement))
    }
    const onFullscreenChange = () => {
      setQuizPlaying(
        document.body.dataset.quizPlaying === 'true' || Boolean(document.fullscreenElement)
      )
    }

    window.addEventListener('skillflow-quiz-state', onQuizState)
    document.addEventListener('fullscreenchange', onFullscreenChange)
    return () => {
      window.removeEventListener('skillflow-quiz-state', onQuizState)
      document.removeEventListener('fullscreenchange', onFullscreenChange)
    }
  }, [])

  if (quizPlaying) return null

  const isLightPage =
    pathname.startsWith('/student/dashboard') ||
    pathname.startsWith('/admin/dashboard')

  return (
    <SnowfallOverlay
      variant={isLightPage ? 'light' : 'dark'}
      className="fixed inset-0 z-30"
    />
  )
}

function App() {
  return (
    <BrowserRouter>
      <GlobalSnowfall />
      <Routes>
        {/* Direct Quiz Login Entry */}
        <Route path="/" element={<StudentLogin />} />

        {/* OAuth callback route */}
        <Route path="/auth/callback" element={<AuthCallback />} />

        {/* Forgot & Reset password */}
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />

        {/* Student auth routes */}
        <Route path="/student/signup" element={<StudentSignup />} />
        <Route path="/student/login" element={<StudentLogin />} />
        <Route
          path="/student/dashboard"
          element={
            <ProtectedRoute requiredRole="student" redirectTo="/student/login">
              <StudentDashboard />
            </ProtectedRoute>
          }
        />

        {/* Admin auth routes */}
        <Route path="/admin/login" element={<AdminLogin />} />
        <Route
          path="/admin/dashboard"
          element={
            <ProtectedRoute requiredRole="admin" redirectTo="/admin/login">
              <AdminDashboard />
            </ProtectedRoute>
          }
        />

        {/* Fallback to quiz login */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}

export default App
