import { useEffect, useState, useRef, useCallback } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { useNavigate } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { isAdminEmail } from '@/lib/constants'
import {
  startQuizAttempt,
  submitQuizAttemptDelayed,
  getAttemptResult,
  getWeeklyLeaderboard,
  getMyWeeklyRank,
  type WeeklyRankedStudent,
} from '@/lib/quiz-backend'
import { 
  Home, Zap, MessageSquare, Trophy, 
  CheckCircle2, XCircle, Loader2, Sparkles, LogOut, 
  Mail, Shield, ChevronRight, User, Clock, AlertCircle, Phone,
  Flag, RotateCcw, LayoutGrid, FileText, Send
} from 'lucide-react'
import BottomNavBar, { type NavItem } from '@/components/ui/bottom-nav-bar'
import { AlertCard } from '@/components/ui/card-8'
import { ColorfulBentoGrid } from '@/components/ui/colorful-bento-grid'
import { CommunityMessageCard } from '@/components/CommunityMessageCard'
import {
  fetchCommunityMessages,
  sendCommunityMessage,
  deleteCommunityMessage,
  formatCommunitySenderLabel,
  fetchCommunityReactions,
  toggleCommunityReaction,
  applyOptimisticReaction,
  getCommunityLastSeen,
  setCommunityLastSeen,
  getUnreadCommunityMessages,
  type CommunityMessageRecord,
  type ReactionsByMessage,
} from '@/lib/community'

type TabId = 'home' | 'quiz' | 'community' | 'rewards' | 'settings'

interface QuizReviewItem {
  id: string
  question_text: string
  options: string[]
  selected_option: number | null
  correct_option: number
  is_correct: boolean
}

interface QuizResultData {
  delayed?: boolean
  revealMessage?: string
  score: number
  total: number
  wrong: number
  unanswered: number
  autoSubmitted?: boolean
  autoSubmitReason?: string
  review: QuizReviewItem[]
}

interface Quiz {
  id: string
  title: string
  duration_minutes?: number
  created_at: string
  isToday?: boolean
  attempted?: boolean
  attemptId?: string | null
  attemptCount?: number
  allowedAttempts?: number
  remainingAttempts?: number
  bestScore?: number | null
  resultRevealed?: boolean
  score?: number | null
}

interface Question {
  id: string
  question_text: string
  options: string[]
  correct_option: number
}

type CommunityMsg = CommunityMessageRecord

export default function StudentDashboard() {
  const navigate = useNavigate()
  const [activeTabIdx, setActiveTabIdx] = useState(0)
  const [profile, setProfile] = useState<any>(null)
  const [loading, setLoading] = useState(true)
  const [showWelcome, setShowWelcome] = useState(false)
  const [needsProfileCompletion, setNeedsProfileCompletion] = useState(false)
  const [onboardingName, setOnboardingName] = useState('')
  const [onboardingAge, setOnboardingAge] = useState('')
  const [onboardingCollege, setOnboardingCollege] = useState('')
  const [onboardingError, setOnboardingError] = useState('')
  const [savingOnboarding, setSavingOnboarding] = useState(false)

  // Weekly Leaderboard
  const [leaderboard, setLeaderboard] = useState<{
    weeklyWinners: WeeklyRankedStudent[]
    myRank: number | null
    myScore: number
  } | null>(null)

  // Quiz State
  const [quizzes, setQuizzes] = useState<Quiz[]>([])
  const [quizNotice, setQuizNotice] = useState<string>('')
  const [activeQuiz, setActiveQuiz] = useState<Quiz | null>(null)
  const [questions, setQuestions] = useState<Question[]>([])
  const [currentQ, setCurrentQ] = useState(0)
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, number>>({})
  const [visitedQuestions, setVisitedQuestions] = useState<Set<string>>(new Set())
  const [markedForReview, setMarkedForReview] = useState<Set<string>>(new Set())
  const [showSubmitModal, setShowSubmitModal] = useState(false)
  const [showMobilePalette, setShowMobilePalette] = useState(false)
  const [quizScreen, setQuizScreen] = useState<'list' | 'quiz' | 'result'>('list')
  const [quizResult, setQuizResult] = useState<QuizResultData | null>(null)
  const [submittingQuiz, setSubmittingQuiz] = useState(false)
  const [timeLeft, setTimeLeft] = useState<number>(0)
  const submittingRef = useRef(false)
  const quizStartedAtRef = useRef<number>(0)

  const showNotice = useCallback((msg: string) => {
    setQuizNotice(msg)
    setTimeout(() => setQuizNotice(''), 4000)
  }, [])

  // Community
  const [communityMessages, setCommunityMessages] = useState<CommunityMsg[]>([])
  const [communityDraft, setCommunityDraft] = useState('')
  const [sendingCommunityMsg, setSendingCommunityMsg] = useState(false)
  const [communityError, setCommunityError] = useState('')
  const [deletingCommunityMsgId, setDeletingCommunityMsgId] = useState<string | null>(null)
  const [reactionsMap, setReactionsMap] = useState<ReactionsByMessage>({})
  const [unreadCount, setUnreadCount] = useState(0)
  const [newlyOpenedMsgIds, setNewlyOpenedMsgIds] = useState<Set<string>>(new Set())
  const [liveCommunityToast, setLiveCommunityToast] = useState<number>(0)
  const prevLatestMsgIdRef = useRef<string | null>(null)

  // Settings
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false)

  // Custom navigation items requested: Home, Quiz, Community, Rewards, Profile
  const navItems: (NavItem & { tabId: TabId })[] = [
    { label: 'Home', icon: Home, tabId: 'home' },
    { label: 'Quiz', icon: Zap, tabId: 'quiz' },
    { label: 'Community', icon: MessageSquare, tabId: 'community', badge: unreadCount },
    { label: 'Rewards', icon: Trophy, tabId: 'rewards' },
    { label: 'Profile', icon: User, tabId: 'settings' },
  ]

  const currentTab = navItems[activeTabIdx]?.tabId || 'home'

  const mapQuizList = useCallback(
    (qzList: any[] | null, attempts: any[] | null, grants: any[] | null, studentId: string): Quiz[] => {
      const attemptsByQuiz = new Map<string, any[]>()
      for (const a of attempts || []) {
        const list = attemptsByQuiz.get(a.quiz_id) || []
        list.push(a)
        attemptsByQuiz.set(a.quiz_id, list)
      }

      const grantMap = new Map((grants || []).map(g => [g.quiz_id, g]))

      return (qzList || []).map(q => {
        const quizAttempts = attemptsByQuiz.get(q.id) || []
        const latestAttempt = quizAttempts[0]
        const usedCount = quizAttempts.length
        const grant = grantMap.get(q.id)
        const extraAttempts = Number(grant?.extra_attempts ?? 0)
        const allowedAttempts = 1 + Math.max(0, extraAttempts)
        const lastResetMs = grant?.last_reset_at ? new Date(grant.last_reset_at).getTime() : 0

        const localStartedAt = Number(localStorage.getItem(`quiz_started_at_${q.id}_${studentId}`) || 0)
        const legacyLocalStarted = localStorage.getItem(`quiz_started_${q.id}_${studentId}`) === 'true'
        let localStartedCount = Number(localStorage.getItem(`quiz_started_count_${q.id}_${studentId}`) || 0)
        if (localStartedCount === 0 && legacyLocalStarted) {
          localStartedCount = 1
        }

        if (lastResetMs > 0 && lastResetMs > localStartedAt) {
          localStorage.removeItem(`quiz_started_${q.id}_${studentId}`)
          localStorage.removeItem(`quiz_started_count_${q.id}_${studentId}`)
          localStorage.removeItem(`quiz_started_at_${q.id}_${studentId}`)
          localStartedCount = usedCount
        }

        const effectiveUsed = Math.max(usedCount, localStartedCount)
        const remainingAttempts = Math.max(0, allowedAttempts - effectiveUsed)
        const bestScore =
          quizAttempts.length > 0
            ? Math.max(...quizAttempts.map(a => Number(a.score ?? 0)))
            : null

        return {
          ...q,
          isToday: true,
          attempted: remainingAttempts <= 0,
          attemptId: latestAttempt?.id ?? null,
          attemptCount: usedCount,
          allowedAttempts,
          remainingAttempts,
          bestScore,
          resultRevealed: Boolean(latestAttempt),
          score: latestAttempt?.score ?? null,
        }
      })
    },
    []
  )

  useEffect(() => {
    const init = async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) {
        const guestProf = {
          id: 'guest',
          email: 'guest@local',
          name: 'Guest Student',
          role: 'student',
          total_score: 0,
          has_seen_welcome: true,
        }
        setProfile(guestProf)
        setNeedsProfileCompletion(false)
        setShowWelcome(false)

        const [weeklyTop3, qzRes, initialMsgs] = await Promise.all([
          getWeeklyLeaderboard().catch(() => []),
          supabase
            .from('quizzes')
            .select('id, title, duration_minutes, created_at')
            .eq('is_active', true)
            .order('created_at', { ascending: false }),
          fetchCommunityMessages(50, 'guest', guestProf.name, 'student').catch(() => []),
        ])

        setLeaderboard({
          weeklyWinners: weeklyTop3,
          myRank: null,
          myScore: 0,
        })
        setQuizzes(mapQuizList(qzRes.data, [], [], 'guest'))
        setCommunityMessages(initialMsgs)
        if (initialMsgs.length > 0) {
          prevLatestMsgIdRef.current = initialMsgs[0].id
          const reactRes = await fetchCommunityReactions(
            initialMsgs.map(m => m.id),
            'guest',
            guestProf.name
          ).catch(() => ({ map: {} }))
          setReactionsMap(reactRes.map)
        }
        setLoading(false)
        return
      }

      // If user is admin email, redirect to admin dashboard immediately
      if (isAdminEmail(user.email)) {
        navigate('/admin/dashboard', { replace: true })
        return
      }

      const { data: prof } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .maybeSingle()

      if (prof?.role === 'admin') {
        navigate('/admin/dashboard', { replace: true })
        return
      }

      const currentProf = prof
        ? { ...prof, phone: prof.phone || user.user_metadata?.phone || '' }
        : { id: user.id, email: user.email, name: '', phone: user.user_metadata?.phone || '', role: 'student', total_score: 0 }
      setProfile(currentProf)

      if (!prof || !prof.name?.trim() || !prof.age || !prof.college?.trim()) {
        setOnboardingName(prof?.name?.trim() && prof.name.trim() !== 'Student' ? prof.name.trim() : '')
        setOnboardingAge(prof?.age ? String(prof.age) : '')
        setOnboardingCollege(prof?.college?.trim() || '')
        setNeedsProfileCompletion(true)
      }

      // Check both database AND local storage so it NEVER repeats for this user
      const localSeen = localStorage.getItem(`has_seen_welcome_${user.id}`) === 'true'
      if (!currentProf.has_seen_welcome && !localSeen) {
        setShowWelcome(true)
      } else {
        setShowWelcome(false)
      }

      // Fetch weekly leaderboard + quizzes + attempts + extra grants + messages
      const [weeklyTop3, myWeekly, qzRes, attemptsRes, grantsRes, initialMsgs] = await Promise.all([
        getWeeklyLeaderboard().catch(() => []),
        getMyWeeklyRank(user.id).catch(() => null),
        supabase
          .from('quizzes')
          .select('id, title, duration_minutes, created_at')
          .eq('is_active', true)
          .order('created_at', { ascending: false }),
        supabase
          .from('attempts')
          .select('id, quiz_id, score, result_revealed, created_at')
          .eq('student_id', user.id)
          .order('created_at', { ascending: false }),
        supabase
          .from('quiz_attempt_grants')
          .select('quiz_id, extra_attempts, last_reset_at')
          .eq('student_id', user.id),
        fetchCommunityMessages(50, user.id, currentProf.name, currentProf.role).catch(() => []),
      ])

      setLeaderboard({
        weeklyWinners: weeklyTop3,
        myRank: myWeekly?.rank ?? null,
        myScore: myWeekly?.weekly_score ?? currentProf.total_score ?? 0,
      })

      setQuizzes(mapQuizList(qzRes.data, attemptsRes.data, grantsRes.error ? [] : grantsRes.data, user.id))
      setCommunityMessages(initialMsgs)

      if (initialMsgs.length > 0) {
        prevLatestMsgIdRef.current = initialMsgs[0].id
        const lastSeen = getCommunityLastSeen(user.id)
        const unread = getUnreadCommunityMessages(initialMsgs, lastSeen, user.id)
        setUnreadCount(unread.length)
        const reactRes = await fetchCommunityReactions(
          initialMsgs.map(m => m.id),
          user.id,
          currentProf.name
        )
        setReactionsMap(reactRes.map)
      }
      setLoading(false)
    }

    init()
  }, [navigate, mapQuizList])

  const refreshLeaderboard = useCallback(async (studentId: string) => {
    const [weeklyTop3, myWeekly] = await Promise.all([
      getWeeklyLeaderboard().catch(() => []),
      studentId === 'guest' ? Promise.resolve(null) : getMyWeeklyRank(studentId).catch(() => null),
    ])
    setLeaderboard({
      weeklyWinners: weeklyTop3,
      myRank: myWeekly?.rank ?? null,
      myScore: myWeekly?.weekly_score ?? 0,
    })
  }, [])

  const refreshQuizzes = useCallback(async (studentId: string) => {
    const [{ data: qzList }, { data: attempts }, grantsRes] = await Promise.all([
      supabase
        .from('quizzes')
        .select('id, title, duration_minutes, created_at')
        .eq('is_active', true)
        .order('created_at', { ascending: false }),
      studentId === 'guest'
        ? Promise.resolve({ data: [] as any[] })
        : supabase
            .from('attempts')
            .select('id, quiz_id, score, result_revealed, created_at')
            .eq('student_id', studentId)
            .order('created_at', { ascending: false }),
      studentId === 'guest'
        ? Promise.resolve({ data: [] as any[], error: null })
        : supabase
            .from('quiz_attempt_grants')
            .select('quiz_id, extra_attempts, last_reset_at')
            .eq('student_id', studentId),
    ])

    setQuizzes(mapQuizList(qzList, attempts, grantsRes.error ? [] : grantsRes.data, studentId))
  }, [mapQuizList])

  const refreshCommunity = useCallback(async (studentId: string, activeTab: TabId) => {
    const list = await fetchCommunityMessages(50, studentId, profile?.name, profile?.role).catch(() => [])
    setCommunityMessages(list)

    if (list.length > 0) {
      const latest = list[0]
      const reactRes = await fetchCommunityReactions(
        list.map(m => m.id),
        studentId,
        profile?.name
      )
      setReactionsMap(reactRes.map)

      if (activeTab === 'community') {
        setCommunityLastSeen(studentId, latest.created_at)
        setUnreadCount(0)
      } else {
        const lastSeen = getCommunityLastSeen(studentId)
        const unread = getUnreadCommunityMessages(list, lastSeen, studentId)
        setUnreadCount(unread.length)

        if (prevLatestMsgIdRef.current && prevLatestMsgIdRef.current !== latest.id && unread.length > 0) {
          setLiveCommunityToast(unread.length)
          setTimeout(() => setLiveCommunityToast(0), 5000)
        }
      }
      prevLatestMsgIdRef.current = latest.id
    } else {
      setUnreadCount(0)
    }
  }, [profile?.name, profile?.role])

  const handleSendCommunityMessage = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!communityDraft.trim()) return
    if (!profile?.id || profile.id === 'guest') {
      setCommunityError('Sign in to send messages in Community.')
      return
    }
    setSendingCommunityMsg(true)
    setCommunityError('')
    try {
      const inserted = await sendCommunityMessage(
        profile.id,
        communityDraft,
        profile.name,
        profile.role || 'student'
      )
      setCommunityDraft('')
      setCommunityMessages(prev => [inserted, ...prev.filter(m => m.id !== inserted.id)])
      setCommunityLastSeen(profile.id, inserted.created_at)
      prevLatestMsgIdRef.current = inserted.id
    } catch (err: any) {
      setCommunityError(
        err?.message || 'Failed to send message. Make sure supabase_two_way_community.sql is applied.'
      )
    } finally {
      setSendingCommunityMsg(false)
    }
  }

  const handleDeleteOwnCommunityMessage = async (msgId: string) => {
    setDeletingCommunityMsgId(msgId)
    setCommunityError('')
    try {
      await deleteCommunityMessage(msgId)
      setCommunityMessages(prev => prev.filter(m => m.id !== msgId))
    } catch (err: any) {
      setCommunityError(err?.message || 'Failed to delete message.')
    } finally {
      setDeletingCommunityMsgId(null)
    }
  }

  const handleToggleReaction = useCallback(
    async (messageId: string, emoji: string, currentlyReacted: boolean) => {
      if (!profile?.id || profile.id === 'guest') {
        showNotice('Sign in to react to community messages.')
        return
      }
      setReactionsMap(prev =>
        applyOptimisticReaction(prev, messageId, emoji, currentlyReacted, profile.id, profile.name)
      )
      await toggleCommunityReaction(messageId, profile.id, emoji, currentlyReacted, profile.name)
    },
    [profile?.id, profile?.name, showNotice]
  )

  // Refresh quizzes/schedule or leaderboard when switching tabs, plus 30s poll for quiz window
  useEffect(() => {
    if (!profile?.id) return
    if (currentTab === 'quiz' && quizScreen === 'list') {
      refreshQuizzes(profile.id)
      const intervalId = setInterval(() => {
        refreshQuizzes(profile.id)
      }, 30000)
      return () => clearInterval(intervalId)
    } else if (currentTab === 'home') {
      refreshLeaderboard(profile.id)
    }
  }, [currentTab, quizScreen, profile?.id, refreshQuizzes, refreshLeaderboard])

  // Clear IG unread badge when opening Community tab & mark newly arrived messages
  useEffect(() => {
    if (!profile?.id) return
    if (currentTab === 'community') {
      setLiveCommunityToast(0)
      const lastSeen = getCommunityLastSeen(profile.id)
      const unread = getUnreadCommunityMessages(communityMessages, lastSeen, profile.id)
      if (unread.length > 0) {
        setNewlyOpenedMsgIds(new Set(unread.map(m => m.id)))
      }
      if (communityMessages.length > 0) {
        setCommunityLastSeen(profile.id, communityMessages[0].created_at)
      }
      setUnreadCount(0)
      refreshCommunity(profile.id, 'community')
    } else {
      setNewlyOpenedMsgIds(new Set())
    }
  }, [currentTab, profile?.id])

  // Real-time subscriptions for quizzes, profile scores, community broadcasts, and reactions
  useEffect(() => {
    if (!profile?.id) return
    const quizChannel = supabase
      .channel('quizzes-realtime-feed')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'quizzes' },
        () => {
          refreshQuizzes(profile.id)
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'quiz_attempt_grants', filter: `student_id=eq.${profile.id}` },
        () => {
          refreshQuizzes(profile.id)
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'attempts', filter: `student_id=eq.${profile.id}` },
        () => {
          refreshQuizzes(profile.id)
        }
      )
      .subscribe()

    const leaderboardChannel = supabase
      .channel('leaderboard-realtime-feed')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'profiles' },
        () => {
          refreshLeaderboard(profile.id)
        }
      )
      .subscribe()

    const communityChannel = supabase
      .channel('community-realtime-feed')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'community_messages' },
        () => {
          refreshCommunity(profile.id, currentTab)
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'community_reactions' },
        () => {
          refreshCommunity(profile.id, currentTab)
        }
      )
      .subscribe()

    const pollInterval = setInterval(() => {
      refreshCommunity(profile.id, currentTab)
    }, 25000)

    return () => {
      supabase.removeChannel(quizChannel)
      supabase.removeChannel(leaderboardChannel)
      supabase.removeChannel(communityChannel)
      clearInterval(pollInterval)
    }
  }, [profile?.id, currentTab, refreshQuizzes, refreshLeaderboard, refreshCommunity])

  const handleCloseWelcome = async () => {
    setShowWelcome(false)
    if (profile?.id && profile.id !== 'guest') {
      localStorage.setItem(`has_seen_welcome_${profile.id}`, 'true')
      await supabase.from('profiles').update({ has_seen_welcome: true }).eq('id', profile.id)
      setProfile((prev: any) => ({ ...prev, has_seen_welcome: true }))
    }
  }

  const handleOpenRevealedResult = async (quiz: Quiz) => {
    if (!quiz.attemptId) return
    try {
      const res = await getAttemptResult(quiz.attemptId)
      let reviewItems: QuizReviewItem[] = []
      let scoreVal = quiz.score ?? 0
      let totalVal = 0

      if (res.available && res.review) {
        reviewItems = res.review.map(r => ({
          id: r.id,
          question_text: r.question_text,
          options: r.options,
          selected_option: r.selected_option,
          correct_option: r.correct_option,
          is_correct: r.selected_option === r.correct_option,
        }))
        scoreVal = res.score ?? reviewItems.filter(r => r.is_correct).length
        totalVal = res.total_questions ?? reviewItems.length
      } else {
        // Immediate fallback if DB RPC still holds delayed reveal
        const [{ data: attemptRow }, { data: qs }] = await Promise.all([
          supabase.from('attempts').select('score, answers').eq('id', quiz.attemptId).maybeSingle(),
          supabase.from('questions').select('id, question_text, options, correct_option').eq('quiz_id', quiz.id),
        ])
        const ansMap: Record<string, number> = (attemptRow?.answers as Record<string, number>) || {}
        reviewItems = (qs || []).map((q: any) => {
          const sel = ansMap[q.id] ?? null
          return {
            id: q.id,
            question_text: q.question_text,
            options: Array.isArray(q.options) ? q.options : [],
            selected_option: sel,
            correct_option: q.correct_option,
            is_correct: sel !== null && sel === q.correct_option,
          }
        })
        scoreVal = attemptRow?.score ?? reviewItems.filter(r => r.is_correct).length
        totalVal = reviewItems.length
      }

      const wrongCount = reviewItems.filter(r => r.selected_option !== null && !r.is_correct).length
      const skippedCount = reviewItems.filter(r => r.selected_option === null).length

      setActiveQuiz(quiz)
      setQuizResult({
        delayed: false,
        score: scoreVal,
        total: totalVal,
        wrong: wrongCount,
        unanswered: skippedCount,
        review: reviewItems,
      })
      setQuizScreen('result')
    } catch (err: any) {
      showNotice(err?.message || 'Unable to load result yet.')
    }
  }

  const handleStartQuiz = async (quiz: Quiz) => {
    if (!profile?.id) return

    if (quiz.attempted) {
      if (quiz.attemptId) {
        await handleOpenRevealedResult(quiz)
      } else {
        showNotice('You have already attempted this test.')
      }
      return
    }

    // Open 24/7 anytime: allow any active test regardless of date/time window
    try {
      let remainingSeconds = (quiz.duration_minutes || 8) * 60
      let serverUsedCount = quiz.attemptCount ?? 0
      if (profile.id !== 'guest') {
        const startRes = await startQuizAttempt(quiz.id).catch(() => null)
        if (startRes && !startRes.allowed) {
          const reasonLower = (startRes.reason || '').toLowerCase()
          const isWindowOrDateBlock =
            reasonLower.includes('window') ||
            reasonLower.includes('expired') ||
            reasonLower.includes('previous') ||
            reasonLower.includes('today')
          if (!isWindowOrDateBlock) {
            showNotice(startRes.reason || 'Unable to start test.')
            refreshQuizzes(profile.id)
            return
          }
        } else {
          if (typeof startRes?.used_attempts === 'number') {
            serverUsedCount = startRes.used_attempts
          }
          if (startRes?.remaining_seconds) {
            remainingSeconds = startRes.remaining_seconds
          }
        }
      }

      const { data: qs } = await supabase
        .from('questions')
        .select('id, question_text, options, correct_option')
        .eq('quiz_id', quiz.id)

      if (!qs || qs.length === 0) {
        showNotice('No questions found for this test.')
        return
      }

      // Lock current attempt immediately on this device so refresh/back cannot restart
      const currentLocalCount = Number(localStorage.getItem(`quiz_started_count_${quiz.id}_${profile.id}`) || 0)
      const nextLocalCount = Math.max(serverUsedCount, currentLocalCount) + 1
      localStorage.setItem(`quiz_started_count_${quiz.id}_${profile.id}`, String(nextLocalCount))
      localStorage.setItem(`quiz_started_at_${quiz.id}_${profile.id}`, String(Date.now()))
      localStorage.setItem(`quiz_started_${quiz.id}_${profile.id}`, 'true')
      submittingRef.current = false
      quizStartedAtRef.current = Date.now()
      setActiveQuiz(quiz)
      setQuestions(qs)
      setSelectedAnswers({})
      setVisitedQuestions(new Set([qs[0].id]))
      setMarkedForReview(new Set())
      setShowSubmitModal(false)
      setShowMobilePalette(false)
      setCurrentQ(0)
      setTimeLeft(remainingSeconds)
      setQuizScreen('quiz')

      // Push history state to catch browser back button & enter fullscreen
      window.history.pushState({ inQuiz: true }, '')
      if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
        document.documentElement.requestFullscreen().catch(() => {})
      }
    } catch (err: any) {
      showNotice(err?.message || 'Unable to start test right now.')
    }
  }

  const handleSubmitAttempt = useCallback(async (isAutoSubmit = false, autoReason?: string) => {
    if (!activeQuiz || !profile?.id || submittingRef.current) return
    submittingRef.current = true
    setShowSubmitModal(false)
    setSubmittingQuiz(true)

    // Exit fullscreen cleanly if active
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {})
    }

    const buildLocalReview = (): QuizReviewItem[] =>
      questions.map(q => {
        const selected = selectedAnswers[q.id] ?? null
        return {
          id: q.id,
          question_text: q.question_text,
          options: q.options,
          selected_option: selected,
          correct_option: q.correct_option,
          is_correct: selected !== null && selected === q.correct_option,
        }
      })

    try {
      if (profile.id === 'guest') {
        const reviewItems = buildLocalReview()
        const scoreVal = reviewItems.filter(r => r.is_correct).length
        const wrongCount = reviewItems.filter(r => r.selected_option !== null && !r.is_correct).length
        const skippedCount = reviewItems.filter(r => r.selected_option === null).length

        setSubmittingQuiz(false)
        setQuizzes(prev =>
          prev.map(q =>
            q.id === activeQuiz.id
              ? { ...q, attempted: true, resultRevealed: true, score: scoreVal }
              : q
          )
        )
        setQuizResult({
          delayed: false,
          score: scoreVal,
          total: questions.length,
          wrong: wrongCount,
          unanswered: skippedCount,
          autoSubmitted: isAutoSubmit,
          autoSubmitReason: autoReason,
          review: reviewItems,
        })
        setQuizScreen('result')
        return
      }

      const submitRes = await submitQuizAttemptDelayed(activeQuiz.id, selectedAnswers)
      const resultRes = await getAttemptResult(submitRes.attempt_id).catch(() => null)

      const reviewItems: QuizReviewItem[] =
        resultRes?.available && resultRes.review
          ? resultRes.review.map(r => ({
              id: r.id,
              question_text: r.question_text,
              options: r.options,
              selected_option: r.selected_option,
              correct_option: r.correct_option,
              is_correct: r.selected_option === r.correct_option,
            }))
          : buildLocalReview()

      const scoreVal =
        resultRes?.available && typeof resultRes.score === 'number'
          ? resultRes.score
          : reviewItems.filter(r => r.is_correct).length
      const wrongCount = reviewItems.filter(r => r.selected_option !== null && !r.is_correct).length
      const skippedCount = reviewItems.filter(r => r.selected_option === null).length

      setSubmittingQuiz(false)
      setQuizzes(prev =>
        prev.map(q => {
          if (q.id !== activeQuiz.id) return q
          const nextAttemptCount = (q.attemptCount ?? 0) + 1
          const allowed = q.allowedAttempts ?? 1
          const nextRemaining = Math.max(0, allowed - nextAttemptCount)
          const prevBest = q.bestScore ?? 0
          return {
            ...q,
            attempted: nextRemaining <= 0,
            attemptId: submitRes.attempt_id,
            attemptCount: nextAttemptCount,
            remainingAttempts: nextRemaining,
            bestScore: q.bestScore !== null && q.bestScore !== undefined ? Math.max(prevBest, scoreVal) : scoreVal,
            resultRevealed: true,
            score: scoreVal,
          }
        })
      )

      setQuizResult({
        delayed: false,
        score: scoreVal,
        total: resultRes?.total_questions ?? questions.length,
        wrong: wrongCount,
        unanswered: skippedCount,
        autoSubmitted: isAutoSubmit,
        autoSubmitReason: autoReason,
        review: reviewItems,
      })
      const scoreGain = Math.max(0, scoreVal - (activeQuiz.bestScore ?? 0))
      setProfile((prev: any) => ({ ...prev, total_score: (prev.total_score || 0) + scoreGain }))
      supabase
        .from('profiles')
        .select('total_score')
        .eq('id', profile.id)
        .maybeSingle()
        .then(({ data }) => {
          if (data && typeof data.total_score === 'number') {
            setProfile((prev: any) => (prev ? { ...prev, total_score: data.total_score } : prev))
          }
        })
      refreshQuizzes(profile.id)
      refreshLeaderboard(profile.id)
      setQuizScreen('result')
    } catch (err: any) {
      setSubmittingQuiz(false)
      submittingRef.current = false
      showNotice(err?.message || 'Submission failed.')
    }
  }, [activeQuiz, profile?.id, questions, selectedAnswers, refreshQuizzes, refreshLeaderboard, showNotice])

  // Anti-cheat listeners while quiz is active: Tab switch, Fullscreen exit, Browser Back
  useEffect(() => {
    if (quizScreen !== 'quiz') return

    const onVisibilityChange = () => {
      if (document.hidden && !submittingRef.current) {
        handleSubmitAttempt(true, 'Auto-submitted because you switched tabs or minimized the window.')
      }
    }

    const onFullscreenChange = () => {
      if (
        !document.fullscreenElement &&
        Date.now() - quizStartedAtRef.current > 1200 &&
        !submittingRef.current
      ) {
        handleSubmitAttempt(true, 'Auto-submitted because fullscreen mode was exited.')
      }
    }

    const onPopState = () => {
      if (!submittingRef.current) {
        handleSubmitAttempt(true, 'Auto-submitted because you navigated back.')
      }
    }

    document.addEventListener('visibilitychange', onVisibilityChange)
    document.addEventListener('fullscreenchange', onFullscreenChange)
    window.addEventListener('popstate', onPopState)

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      document.removeEventListener('fullscreenchange', onFullscreenChange)
      window.removeEventListener('popstate', onPopState)
    }
  }, [quizScreen, handleSubmitAttempt])

  // Countdown timer effect for active quiz
  useEffect(() => {
    if (quizScreen !== 'quiz' || questions.length === 0) return

    if (timeLeft <= 0) {
      if (!submittingRef.current) {
        handleSubmitAttempt(true)
      }
      return
    }

    const timerId = setInterval(() => {
      setTimeLeft(prev => (prev <= 1 ? 0 : prev - 1))
    }, 1000)

    return () => clearInterval(timerId)
  }, [quizScreen, questions.length, timeLeft, handleSubmitAttempt])

  // Notify global snowfall to stay hidden while actively playing a quiz
  useEffect(() => {
    const isPlayingQuiz = currentTab === 'quiz' && quizScreen === 'quiz'
    document.body.dataset.quizPlaying = isPlayingQuiz ? 'true' : 'false'
    window.dispatchEvent(new CustomEvent('skillflow-quiz-state', { detail: isPlayingQuiz }))
    return () => {
      document.body.dataset.quizPlaying = 'false'
      window.dispatchEvent(new CustomEvent('skillflow-quiz-state', { detail: false }))
    }
  }, [currentTab, quizScreen])

  const formatTimer = (seconds: number) => {
    const mins = Math.floor(seconds / 60)
    const secs = seconds % 60
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
  }

  const handleLogout = async () => {
    await supabase.auth.signOut()
    navigate('/student/login')
  }

  const handleSaveOnboarding = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!profile) return
    const trimmedName = onboardingName.trim()
    const parsedAge = Number(onboardingAge)
    const trimmedCollege = onboardingCollege.trim()

    if (!trimmedName) {
      setOnboardingError('Please enter your name.')
      return
    }
    if (!Number.isInteger(parsedAge) || parsedAge < 10 || parsedAge > 100) {
      setOnboardingError('Please enter a valid age (10 - 100).')
      return
    }
    if (!trimmedCollege) {
      setOnboardingError('Please enter your college name.')
      return
    }

    setOnboardingError('')
    setSavingOnboarding(true)
    try {
      const { error: upsertErr } = await supabase.from('profiles').upsert(
        {
          id: profile.id,
          email: profile.email,
          name: trimmedName,
          age: parsedAge,
          college: trimmedCollege,
          ...(profile.phone ? { phone: profile.phone } : {}),
          role: profile.role || 'student',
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

      setProfile((prev: any) => ({
        ...prev,
        name: trimmedName,
        age: parsedAge,
        college: trimmedCollege,
      }))
      setNeedsProfileCompletion(false)
    } catch (err: any) {
      setOnboardingError(err?.message || 'Failed to save your details. Please try again.')
    } finally {
      setSavingOnboarding(false)
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#03060f] text-white flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-8 h-8 text-indigo-500 animate-spin" />
        <p className="text-xs text-neutral-400 font-mono">Loading Cosmic Dashboard...</p>
      </div>
    )
  }

  if (needsProfileCompletion) {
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

          {onboardingError && (
            <div className="p-3 rounded-xl bg-[#FF0F67]/15 text-[#FF0F67] text-xs font-semibold">
              {onboardingError}
            </div>
          )}

          <form onSubmit={handleSaveOnboarding} className="flex flex-col gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#0A0A0A] mb-1">Full Name</label>
              <input
                type="text"
                value={onboardingName}
                onChange={e => setOnboardingName(e.target.value)}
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
                value={onboardingAge}
                onChange={e => setOnboardingAge(e.target.value)}
                placeholder="Enter your age"
                required
                className="w-full bg-white rounded-xl px-4 py-3 text-sm text-[#0A0A0A] placeholder-[#222222]/40 outline-none focus:ring-2 focus:ring-[#439775] font-medium"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#0A0A0A] mb-1">College</label>
              <input
                type="text"
                value={onboardingCollege}
                onChange={e => setOnboardingCollege(e.target.value)}
                placeholder="Enter your college name"
                required
                className="w-full bg-white rounded-xl px-4 py-3 text-sm text-[#0A0A0A] placeholder-[#222222]/40 outline-none focus:ring-2 focus:ring-[#439775] font-medium"
              />
            </div>
            <button
              type="submit"
              disabled={savingOnboarding || !onboardingName.trim() || !onboardingAge.trim() || !onboardingCollege.trim()}
              className="w-full py-3.5 mt-1 rounded-full font-semibold text-sm bg-[#0A0A0A]/90 hover:bg-[#0A0A0A] text-white cursor-pointer disabled:opacity-40 transition-colors"
            >
              {savingOnboarding ? 'Saving...' : 'Continue to Dashboard'}
            </button>
          </form>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-white text-[#0A0A0A] flex flex-col font-sans select-none overflow-x-hidden">

      {/* 1. Welcome AlertCard Modal */}
      <AnimatePresence>
        {showWelcome && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-5 bg-black/80 backdrop-blur-md">
            <AlertCard
              isVisible={showWelcome}
              title="Welcome to NEET Preparation"
              description="Attempt NEET mock tests anytime (24/7), earn Rs rewards and climb the real-time leaderboard."
              buttonText="Let's Go"
              onButtonClick={handleCloseWelcome}
              onDismiss={handleCloseWelcome}
              icon={<Sparkles className="h-6 w-6 text-indigo-400" />}
            />
          </div>
        )}
      </AnimatePresence>

      {/* 2. Top Header Bar (Desktop) */}
      <header className="hidden md:flex w-full border-b border-[#0A0A0A]/10 bg-white/90 backdrop-blur-xl sticky top-0 z-40 px-8 py-3 items-center justify-between gap-2">
        <div className="w-24 shrink-0" aria-hidden="true" />

        {/* Desktop Dynamic Slide Pill Navbar in Header */}
        <div className="flex items-center">
          <BottomNavBar
            items={navItems}
            activeIndex={activeTabIdx}
            onChange={setActiveTabIdx}
          />
        </div>

        {/* Quick Logout Button */}
        <button
          onClick={handleLogout}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#FF0F67]/15 hover:bg-[#FF0F67]/25 text-[#FF0F67] text-xs font-semibold transition-all cursor-pointer shrink-0"
        >
          <LogOut className="w-3.5 h-3.5" /> Logout
        </button>
      </header>

      {/* Floating Instagram-style Broadcast Notification Banner */}
      <AnimatePresence>
        {liveCommunityToast > 0 && currentTab !== 'community' && (
          <motion.button
            type="button"
            initial={{ opacity: 0, y: -24, scale: 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -20, scale: 0.92 }}
            whileTap={{ scale: 0.96 }}
            onClick={() => {
              setLiveCommunityToast(0)
              setActiveTabIdx(2)
            }}
            className="fixed top-4 md:top-20 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-full bg-[#0A0A0A] text-white shadow-xl flex items-center gap-2.5 text-xs font-semibold cursor-pointer border border-white/10"
          >
            <span className="w-5 h-5 rounded-full bg-[#FF3040] text-white text-[10px] font-bold flex items-center justify-center shrink-0">
              {liveCommunityToast > 9 ? '9+' : liveCommunityToast}
            </span>
            <span>
              {liveCommunityToast === 1
                ? '1 new community message — Tap to view'
                : `${liveCommunityToast} new community messages — Tap to view`}
            </span>
          </motion.button>
        )}
      </AnimatePresence>

      {/* 3. Main Content: Mobile responsive, Desktop wide */}
      <main className="relative z-10 flex-1 w-full max-w-lg md:max-w-5xl lg:max-w-6xl mx-auto px-3 sm:px-4 md:px-8 py-4 sm:py-6 pb-24 md:pb-12">
        <AnimatePresence mode="wait">
          
          {/* TAB 1: HOME */}
          {currentTab === 'home' && (
            <motion.div
              key="home"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="flex flex-col gap-6"
            >
              <ColorfulBentoGrid
                userName={profile?.name || profile?.email?.split('@')[0] || 'Student'}
                totalScore={profile?.total_score ?? 0}
                myRank={leaderboard?.myRank ?? null}
                weeklyWinners={leaderboard?.weeklyWinners || []}
                playedCount={quizzes.filter(q => (q.attemptCount ?? 0) > 0 || q.attempted).length}
                totalQuizzes={quizzes.length}
                availableCount={quizzes.filter(q => !q.attempted).length}
                currentUserId={profile?.id}
                onOpenQuizzes={() => setActiveTabIdx(1)}
              />
            </motion.div>
          )}

          {/* TAB 2: QUIZ */}
          {currentTab === 'quiz' && (
            <motion.div
              key="quiz"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="flex flex-col gap-5 max-w-3xl mx-auto"
            >
              {quizScreen === 'list' && (
                <>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="text-2xl sm:text-3xl font-semibold text-[#0A0A0A]">NEET Mock Test Papers</h2>
                      <p className="text-xs md:text-sm text-[#222222]/60 mt-1">
                        Attempt any active NEET test anytime (no closing window) • +4 / -1 Marking • Instant Result
                      </p>
                    </div>
                    <span className="px-4 py-1.5 rounded-full text-xs font-semibold w-fit inline-flex items-center gap-1.5 bg-[#439775]/20 text-[#439775]">
                      <Clock className="w-3.5 h-3.5" />
                      Open 24/7 • Attempt Anytime
                    </span>
                  </div>

                  {quizNotice && (
                    <div className="p-4 rounded-xl bg-[#FF0F67]/15 text-[#0A0A0A] text-xs sm:text-sm font-semibold flex items-center gap-2.5">
                      <AlertCircle className="w-4 h-4 text-[#FF0F67] shrink-0" />
                      <span>{quizNotice}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {quizzes.map((q, idx) => {
                      const pastelBgs = ['bg-[#439775]/20', 'bg-[#454ADE]/20', 'bg-[#FFF07C]/25', 'bg-[#FF0F67]/20']
                      const hoverTilts = ['hover:rotate-1', 'hover:-rotate-1', 'hover:rotate-2', 'hover:-rotate-2']
                      const canPlay = !q.attempted
                      const hasPriorAttempt = (q.attemptCount ?? 0) > 0

                      let badgeText = `${q.duration_minutes || 8} min • NEET CBT`
                      let subtitleText = 'Open anytime • Tap to start NEET Paper'
                      if (canPlay && hasPriorAttempt) {
                        badgeText = `Attempt ${(q.attemptCount ?? 0) + 1}/${q.allowedAttempts ?? 1} Open`
                        subtitleText = `Extra attempt granted (${q.remainingAttempts} left) • Best: ${q.bestScore ?? 0} Rs`
                      } else if (q.attempted) {
                        const displayScore = q.bestScore ?? q.score
                        badgeText = displayScore !== null && displayScore !== undefined ? `Earned: ${displayScore} Rs` : 'Submitted'
                        subtitleText = 'Already attempted • Tap to view NEET scorecard & solution'
                      }

                      return (
                        <div
                          key={q.id}
                          onClick={() => handleStartQuiz(q)}
                          className={`rounded-xl p-5 flex flex-col justify-between gap-4 transition-all duration-200 ease-in-out ${
                            canPlay
                              ? `${pastelBgs[idx % pastelBgs.length]} ${hoverTilts[idx % hoverTilts.length]} hover:scale-[1.03] hover:shadow-[-6px_6px_32px_8px_rgba(192,192,192,0.25)] cursor-pointer`
                              : q.attempted && q.attemptId
                              ? 'bg-[#f0f0f0] hover:bg-[#e8e8e8] cursor-pointer'
                              : 'bg-[#f0f0f0] opacity-75 cursor-not-allowed'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="-rotate-2 px-3.5 py-1 rounded-full bg-[#0A0A0A]/90 text-white text-xs font-semibold inline-flex items-center gap-1.5">
                              {q.attempted ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-[#36D399]" />
                              ) : (
                                <FileText className="w-3.5 h-3.5 text-[#FFF07C]" />
                              )}
                              {badgeText}
                            </span>
                            {(canPlay || (q.attempted && q.attemptId)) && (
                              <ChevronRight className="w-5 h-5 text-[#0A0A0A]" />
                            )}
                          </div>
                          <div>
                            <h4 className="text-lg font-bold text-[#0A0A0A]">{q.title}</h4>
                            <p className="text-xs mt-1 text-[#222222]/70 font-medium">{subtitleText}</p>
                            {canPlay && hasPriorAttempt && q.attemptId && (
                              <button
                                type="button"
                                onClick={e => {
                                  e.stopPropagation()
                                  handleOpenRevealedResult(q)
                                }}
                                className="mt-2.5 inline-flex items-center gap-1 px-3 py-1 rounded-full bg-white/85 hover:bg-white text-[#0A0A0A] text-[11px] font-semibold cursor-pointer transition-colors"
                              >
                                View Previous Scorecard
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                    {quizzes.length === 0 && (
                      <div className="sm:col-span-2 text-center py-12 rounded-xl bg-[#f0f0f0] text-[#222222]/60 text-sm font-medium">
                        No NEET tests published yet. Check back soon!
                      </div>
                    )}
                  </div>
                </>
              )}

              {quizScreen === 'quiz' && questions.length > 0 && (() => {
                const currentQuestion = questions[currentQ]
                const goToQuestion = (nextIdx: number) => {
                  const targetQ = questions[nextIdx]
                  if (targetQ) {
                    setVisitedQuestions(prev => {
                      const next = new Set(prev)
                      next.add(targetQ.id)
                      return next
                    })
                  }
                  setCurrentQ(nextIdx)
                  setShowMobilePalette(false)
                }

                const answeredCount = questions.filter(qItem => selectedAnswers[qItem.id] !== undefined).length
                const markedCount = questions.filter(qItem => markedForReview.has(qItem.id)).length
                const notAnsweredCount = questions.filter(
                  qItem => visitedQuestions.has(qItem.id) && selectedAnswers[qItem.id] === undefined && !markedForReview.has(qItem.id)
                ).length
                const notVisitedCount = questions.filter(
                  qItem => !visitedQuestions.has(qItem.id) && selectedAnswers[qItem.id] === undefined && !markedForReview.has(qItem.id)
                ).length

                const handleSaveAndNext = () => {
                  if (currentQ < questions.length - 1) {
                    goToQuestion(currentQ + 1)
                  } else {
                    setShowSubmitModal(true)
                  }
                }

                const handleClearResponse = () => {
                  setSelectedAnswers(prev => {
                    const next = { ...prev }
                    delete next[currentQuestion.id]
                    return next
                  })
                }

                const handleMarkForReviewAndNext = () => {
                  setMarkedForReview(prev => {
                    const next = new Set(prev)
                    next.add(currentQuestion.id)
                    return next
                  })
                  if (currentQ < questions.length - 1) {
                    goToQuestion(currentQ + 1)
                  }
                }

                const renderPaletteBody = () => (
                  <div className="flex flex-col gap-4">
                    {/* NTA NEET Legend */}
                    <div className="grid grid-cols-2 gap-2 text-[11px] font-semibold">
                      <div className="flex items-center gap-2 bg-[#439775]/10 px-2.5 py-1.5 rounded-lg">
                        <span className="w-5 h-5 rounded-md bg-[#439775] text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                          {answeredCount}
                        </span>
                        <span className="text-[#0A0A0A]">Answered</span>
                      </div>
                      <div className="flex items-center gap-2 bg-[#FF0F67]/10 px-2.5 py-1.5 rounded-lg">
                        <span className="w-5 h-5 rounded-md bg-[#FF0F67] text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                          {notAnsweredCount}
                        </span>
                        <span className="text-[#0A0A0A]">Not Answered</span>
                      </div>
                      <div className="flex items-center gap-2 bg-[#f0f0f0] px-2.5 py-1.5 rounded-lg">
                        <span className="w-5 h-5 rounded-md bg-white border border-[#0A0A0A]/20 text-[#0A0A0A] text-[10px] font-bold flex items-center justify-center shrink-0">
                          {notVisitedCount}
                        </span>
                        <span className="text-[#0A0A0A]">Not Visited</span>
                      </div>
                      <div className="flex items-center gap-2 bg-[#454ADE]/10 px-2.5 py-1.5 rounded-lg">
                        <span className="w-5 h-5 rounded-md bg-[#454ADE] text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                          {markedCount}
                        </span>
                        <span className="text-[#0A0A0A]">For Review</span>
                      </div>
                    </div>

                    {/* Question Number Grid */}
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-wider text-[#222222]/60 mb-2">
                        Question Palette ({questions.length} Qs)
                      </p>
                      <div className="grid grid-cols-5 gap-2 max-h-[340px] overflow-y-auto pr-1">
                        {questions.map((qItem, idx) => {
                          const isAnswered = selectedAnswers[qItem.id] !== undefined
                          const isMarked = markedForReview.has(qItem.id)
                          const isVisited = visitedQuestions.has(qItem.id)
                          const isCurrent = idx === currentQ

                          let paletteCls = 'bg-white border border-[#0A0A0A]/20 text-[#0A0A0A] hover:bg-[#f5f5f5]'
                          if (isMarked) {
                            paletteCls = 'bg-[#454ADE] text-white border border-[#454ADE]'
                          } else if (isAnswered) {
                            paletteCls = 'bg-[#439775] text-white border border-[#439775]'
                          } else if (isVisited) {
                            paletteCls = 'bg-[#FF0F67] text-white border border-[#FF0F67]'
                          }

                          return (
                            <button
                              key={qItem.id}
                              type="button"
                              onClick={() => goToQuestion(idx)}
                              className={`relative h-9 rounded-lg text-xs font-bold transition-all cursor-pointer ${paletteCls} ${
                                isCurrent ? 'ring-2 ring-[#0A0A0A] ring-offset-2' : ''
                              }`}
                            >
                              {idx + 1}
                              {isMarked && isAnswered && (
                                <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-[#36D399] border-2 border-white" />
                              )}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowSubmitModal(true)}
                      disabled={submittingQuiz}
                      className="w-full py-3 rounded-xl font-bold text-xs sm:text-sm bg-[#0A0A0A] hover:bg-[#1f1f1f] text-white cursor-pointer transition-colors disabled:opacity-40"
                    >
                      {submittingQuiz ? 'Submitting Paper...' : 'Submit NEET Paper'}
                    </button>
                  </div>
                )

                return (
                <div
                  onContextMenu={e => e.preventDefault()}
                  onCopy={e => e.preventDefault()}
                  className="fixed inset-0 z-50 bg-[#f6f7fb] flex flex-col select-none overflow-hidden"
                >
                  {/* NTA NEET Exam Top Bar */}
                  <header className="w-full bg-[#0F172A] text-white px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shadow-md shrink-0">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="px-2.5 py-1 rounded-md bg-[#10B981] text-[#042f2e] text-[10px] sm:text-xs font-extrabold uppercase tracking-wider shrink-0">
                        NEET CBT
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm sm:text-base font-bold truncate">{activeQuiz?.title}</p>
                        <p className="text-[11px] text-slate-300 truncate">
                          Candidate: {profile?.name || 'Student'} • Marking: <span className="text-emerald-400 font-semibold">+4</span> / <span className="text-rose-400 font-semibold">-1</span>
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setShowMobilePalette(v => !v)}
                        className="lg:hidden inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold cursor-pointer"
                      >
                        <LayoutGrid className="w-3.5 h-3.5" />
                        Palette ({answeredCount}/{questions.length})
                      </button>

                      <div
                        className={`px-3.5 py-1.5 rounded-lg flex items-center gap-2 font-mono text-sm font-bold ${
                          timeLeft <= 60
                            ? 'bg-rose-600 text-white animate-pulse'
                            : 'bg-white/10 text-white border border-white/15'
                        }`}
                      >
                        <Clock className="w-4 h-4 text-emerald-400" />
                        <span>{formatTimer(timeLeft)}</span>
                      </div>

                      <button
                        type="button"
                        onClick={() => setShowSubmitModal(true)}
                        disabled={submittingQuiz}
                        className="hidden sm:inline-flex px-4 py-1.5 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#042f2e] text-xs font-extrabold cursor-pointer transition-colors"
                      >
                        Submit Exam
                      </button>
                    </div>
                  </header>

                  {/* Anti-Cheat Strip */}
                  <div className="bg-amber-50 border-b border-amber-200 px-4 py-1.5 text-[11px] font-semibold text-amber-900 text-center shrink-0">
                    NEET Exam Mode Active — Do not switch tabs, exit fullscreen, or press Back (auto-submits immediately)
                  </div>

                  {/* Mobile Collapsible Question Palette Drawer */}
                  {showMobilePalette && (
                    <div className="lg:hidden bg-white border-b border-slate-200 p-4 shadow-sm overflow-y-auto max-h-[55vh] shrink-0">
                      {renderPaletteBody()}
                    </div>
                  )}

                  {/* Main 2-Column NTA NEET CBT Split */}
                  <div className="flex-1 overflow-y-auto">
                    <div className="max-w-6xl mx-auto p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                      {/* Left: Question Paper Card */}
                      <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200 shadow-xs flex flex-col overflow-hidden">
                        {/* Question Header */}
                        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="px-3 py-1 rounded-md bg-[#0F172A] text-white text-xs font-bold">
                              Question No. {currentQ + 1}
                            </span>
                            <span className="text-xs font-semibold text-slate-500">
                              of {questions.length} • Single Choice MCQ
                            </span>
                          </div>
                          <div className="flex items-center gap-2 text-[11px] font-bold">
                            {markedForReview.has(currentQuestion.id) && (
                              <span className="px-2.5 py-0.5 rounded-full bg-[#454ADE]/15 text-[#454ADE]">
                                Marked for Review
                              </span>
                            )}
                            <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                              +4 / -1 Marks
                            </span>
                          </div>
                        </div>

                        {/* Question Body */}
                        <div className="p-5 sm:p-6 flex flex-col gap-5">
                          <div className="text-base sm:text-[17px] font-semibold text-slate-900 leading-relaxed whitespace-pre-line">
                            {currentQuestion.question_text}
                          </div>

                          {/* Options A, B, C, D */}
                          <div className="flex flex-col gap-3">
                            {currentQuestion.options.map((opt, i) => {
                              const selected = selectedAnswers[currentQuestion.id] === i
                              return (
                                <button
                                  key={i}
                                  type="button"
                                  onClick={() =>
                                    setSelectedAnswers(prev => ({
                                      ...prev,
                                      [currentQuestion.id]: i,
                                    }))
                                  }
                                  className={`w-full p-4 rounded-xl text-left text-sm sm:text-base flex items-center gap-3.5 border transition-all cursor-pointer ${
                                    selected
                                      ? 'bg-[#439775]/12 border-[#439775] text-slate-900 ring-1 ring-[#439775]'
                                      : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-800'
                                  }`}
                                >
                                  <span
                                    className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs shrink-0 border ${
                                      selected
                                        ? 'bg-[#439775] border-[#439775] text-white'
                                        : 'bg-white border-slate-300 text-slate-700'
                                    }`}
                                  >
                                    {String.fromCharCode(65 + i)}
                                  </span>
                                  <span className="flex-1 font-medium whitespace-pre-line">{opt}</span>
                                  {selected && <CheckCircle2 className="w-5 h-5 text-[#439775] shrink-0" />}
                                </button>
                              )
                            })}
                          </div>
                        </div>

                        {/* NTA Action Footer */}
                        <div className="px-5 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => goToQuestion(Math.max(0, currentQ - 1))}
                              disabled={currentQ === 0}
                              className="px-4 py-2.5 rounded-xl font-semibold text-xs sm:text-sm bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 disabled:opacity-40 cursor-pointer transition-colors"
                            >
                              Previous
                            </button>

                            <button
                              type="button"
                              onClick={handleClearResponse}
                              disabled={selectedAnswers[currentQuestion.id] === undefined}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl font-semibold text-xs sm:text-sm bg-white border border-slate-300 hover:bg-rose-50 hover:border-rose-300 text-slate-700 hover:text-rose-700 disabled:opacity-40 cursor-pointer transition-colors"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              Clear Response
                            </button>

                            <button
                              type="button"
                              onClick={handleMarkForReviewAndNext}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl font-semibold text-xs sm:text-sm bg-[#454ADE]/15 hover:bg-[#454ADE]/25 text-[#454ADE] cursor-pointer transition-colors"
                            >
                              <Flag className="w-3.5 h-3.5" />
                              Mark for Review &amp; Next
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={handleSaveAndNext}
                            disabled={submittingQuiz}
                            className="px-5 py-2.5 rounded-xl font-bold text-xs sm:text-sm bg-[#439775] hover:opacity-95 text-white cursor-pointer transition-opacity ml-auto"
                          >
                            {currentQ < questions.length - 1 ? 'Save & Next →' : 'Review & Submit'}
                          </button>
                        </div>
                      </div>

                      {/* Right: Desktop Question Palette Sidebar */}
                      <aside className="hidden lg:block lg:col-span-4 bg-white rounded-2xl border border-slate-200 p-5 shadow-xs sticky top-4">
                        {renderPaletteBody()}
                      </aside>
                    </div>
                  </div>

                  {/* Submit Exam Summary Modal */}
                  {showSubmitModal && (
                    <div className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
                      <div className="w-full max-w-md bg-white rounded-2xl p-6 shadow-2xl border border-slate-200 flex flex-col gap-4">
                        <div>
                          <h3 className="text-lg font-bold text-slate-900">Submit NEET Exam Paper?</h3>
                          <p className="text-xs text-slate-500 mt-1">
                            Review your question summary before final submission.
                          </p>
                        </div>

                        <div className="grid grid-cols-2 gap-2.5 text-xs font-semibold">
                          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex justify-between">
                            <span className="text-slate-600">Total Questions</span>
                            <span className="font-bold text-slate-900">{questions.length}</span>
                          </div>
                          <div className="p-3 rounded-xl bg-[#439775]/10 border border-[#439775]/30 flex justify-between">
                            <span className="text-[#2c6e53]">Answered</span>
                            <span className="font-bold text-[#2c6e53]">{answeredCount}</span>
                          </div>
                          <div className="p-3 rounded-xl bg-[#FF0F67]/10 border border-[#FF0F67]/30 flex justify-between">
                            <span className="text-[#FF0F67]">Not Answered</span>
                            <span className="font-bold text-[#FF0F67]">{notAnsweredCount}</span>
                          </div>
                          <div className="p-3 rounded-xl bg-[#454ADE]/10 border border-[#454ADE]/30 flex justify-between">
                            <span className="text-[#454ADE]">Marked Review</span>
                            <span className="font-bold text-[#454ADE]">{markedCount}</span>
                          </div>
                        </div>

                        <div className="flex gap-2.5 pt-1">
                          <button
                            type="button"
                            onClick={() => setShowSubmitModal(false)}
                            className="flex-1 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs sm:text-sm font-semibold cursor-pointer"
                          >
                            Back to Paper
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSubmitAttempt(false)}
                            disabled={submittingQuiz}
                            className="flex-1 py-2.5 rounded-xl bg-[#439775] hover:opacity-95 text-white text-xs sm:text-sm font-bold cursor-pointer disabled:opacity-50"
                          >
                            {submittingQuiz ? 'Submitting...' : 'Confirm Submit'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
                )
              })()}

              {quizScreen === 'result' && quizResult && (() => {
                const neetMarks = quizResult.score * 4 - quizResult.wrong
                const maxNeetMarks = quizResult.total * 4
                return (
                <div className="py-4 flex flex-col gap-6">
                  <>
                    {/* Top NEET Scorecard Summary Card */}
                    <div className="rounded-xl p-6 md:p-8 bg-[#439775]/20 text-center flex flex-col items-center gap-4">
                      <div className="px-4 py-1.5 rounded-full bg-[#0A0A0A]/90 text-white text-xs font-bold uppercase tracking-wider">
                        NEET Paper Scorecard
                      </div>
                      <div className="w-28 h-28 rounded-full bg-white flex flex-col items-center justify-center shadow-sm">
                        <span className="text-2xl font-extrabold text-[#0A0A0A] leading-none">
                          {neetMarks}
                        </span>
                        <span className="text-[11px] font-bold text-[#222222]/60 mt-1">
                          out of {maxNeetMarks}
                        </span>
                      </div>
                      <div>
                        <h3 className="text-2xl md:text-3xl font-bold text-[#0A0A0A]">
                          {quizResult.autoSubmitted ? 'Test Auto-Submitted!' : 'NEET Test Completed!'}
                        </h3>
                        {quizResult.autoSubmitReason && (
                          <p className="text-xs font-semibold text-[#FF0F67] mt-1">{quizResult.autoSubmitReason}</p>
                        )}
                        <p className="text-sm md:text-base text-[#222222]/80 mt-1 font-semibold">
                          Accuracy: <span className="text-[#0A0A0A]">{quizResult.total > 0 ? Math.round((quizResult.score / quizResult.total) * 100) : 0}%</span> • Reward Earned: <span className="text-[#439775] font-bold">+{quizResult.score} Rs</span>
                        </p>
                      </div>

                      {/* Correct / Wrong / Skipped Badges */}
                      <div className="grid grid-cols-3 gap-2.5 w-full max-w-md mt-1">
                        <div className="rounded-xl p-3 bg-white/80">
                          <span className="text-[11px] uppercase font-bold text-[#439775] block">Correct (+4)</span>
                          <span className="text-lg font-extrabold text-[#0A0A0A]">{quizResult.score}</span>
                        </div>
                        <div className="rounded-xl p-3 bg-white/80">
                          <span className="text-[11px] uppercase font-bold text-[#FF0F67] block">Wrong (-1)</span>
                          <span className="text-lg font-extrabold text-[#0A0A0A]">{quizResult.wrong}</span>
                        </div>
                        <div className="rounded-xl p-3 bg-white/80">
                          <span className="text-[11px] uppercase font-bold text-[#222222]/60 block">Skipped (0)</span>
                          <span className="text-lg font-extrabold text-[#0A0A0A]">{quizResult.unanswered}</span>
                        </div>
                      </div>

                      <button
                        onClick={() => setQuizScreen('list')}
                        className="w-full max-w-xs py-3.5 rounded-full font-semibold text-sm bg-[#0A0A0A]/90 hover:bg-[#0A0A0A] text-white cursor-pointer mt-2"
                      >
                        Back to NEET Papers
                      </button>
                    </div>

                    {/* Question-by-Question Review */}
                    <div className="flex flex-col gap-3">
                      <h4 className="text-sm font-bold uppercase tracking-wider text-[#222222]/60">
                        Detailed Paper Answer Key ({quizResult.review.length} Questions)
                      </h4>

                      {quizResult.review.map((item, idx) => (
                        <div
                          key={item.id}
                          className={`rounded-xl p-5 flex flex-col gap-3 ${
                            item.is_correct ? 'bg-[#439775]/15' : 'bg-[#FF0F67]/15'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <p className="text-sm md:text-base font-semibold text-[#0A0A0A] leading-snug whitespace-pre-line">
                              <span className="text-[#222222]/60 font-bold mr-2">Q{idx + 1}.</span>
                              {item.question_text}
                            </p>
                            {item.is_correct ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white text-[#439775] text-[11px] font-bold shrink-0">
                                <CheckCircle2 className="w-3.5 h-3.5" /> +4 Marks
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white text-[#FF0F67] text-[11px] font-bold shrink-0">
                                <XCircle className="w-3.5 h-3.5" /> {item.selected_option === null ? '0 (Skipped)' : '-1 (Wrong)'}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-col gap-2">
                            {item.options.map((opt, optIdx) => {
                              const isSelected = item.selected_option === optIdx
                              const isCorrectOpt = item.correct_option === optIdx

                              let styleClass = 'bg-white/70 text-[#222222]/80'
                              let tag: string | null = null

                              if (isCorrectOpt) {
                                styleClass = 'bg-[#439775]/25 ring-1 ring-[#439775] text-[#0A0A0A] font-semibold'
                                tag = isSelected ? 'Your Answer (Correct)' : 'Correct Answer'
                              } else if (isSelected && !item.is_correct) {
                                styleClass = 'bg-[#FF0F67]/20 ring-1 ring-[#FF0F67] text-[#0A0A0A] font-semibold'
                                tag = 'Your Answer (Wrong)'
                              }

                              return (
                                <div
                                  key={optIdx}
                                  className={`px-3.5 py-2.5 rounded-xl text-xs md:text-sm flex items-center justify-between gap-2 ${styleClass}`}
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <span className="font-bold shrink-0">{String.fromCharCode(65 + optIdx)}.</span>
                                    <span className="truncate">{opt}</span>
                                  </div>
                                  {tag && (
                                    <span className={`text-[10px] font-bold uppercase tracking-wider shrink-0 ${
                                      isCorrectOpt ? 'text-[#439775]' : 'text-[#FF0F67]'
                                    }`}>
                                      {tag}
                                    </span>
                                  )}
                                </div>
                              )
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                </div>
                )
              })()}
            </motion.div>
          )}

          {/* TAB 3: COMMUNITY */}
          {currentTab === 'community' && (
            <motion.div
              key="community"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="flex flex-col gap-5 max-w-3xl mx-auto"
            >
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-2xl sm:text-3xl font-semibold text-[#0A0A0A]">Community Chat</h2>
                  <p className="text-xs md:text-sm text-[#222222]/60 mt-1">Message Admin &amp; students directly — ask doubts, share links &amp; react</p>
                </div>
                {communityMessages.length > 0 && (
                  <span className="px-3 py-1 rounded-full bg-[#0A0A0A]/90 text-white text-[11px] font-bold shrink-0">
                    {communityMessages.length} Post{communityMessages.length === 1 ? '' : 's'}
                  </span>
                )}
              </div>

              {profile?.id && profile.id !== 'guest' ? (
                <form
                  onSubmit={handleSendCommunityMessage}
                  className="rounded-2xl p-4 bg-[#454ADE]/12 border border-[#454ADE]/20 flex flex-col gap-3"
                >
                  <textarea
                    rows={2}
                    value={communityDraft}
                    onChange={e => setCommunityDraft(e.target.value)}
                    onKeyDown={e => {
                      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && communityDraft.trim() && !sendingCommunityMsg) {
                        e.preventDefault()
                        handleSendCommunityMessage(e as any)
                      }
                    }}
                    placeholder="Write a message to Admin & Community..."
                    className="w-full bg-white rounded-xl p-3.5 text-sm text-[#0A0A0A] placeholder-[#222222]/40 outline-none focus:ring-2 focus:ring-[#454ADE] resize-none"
                  />
                  {communityError && (
                    <p className="text-xs font-semibold text-[#FF0F67]">{communityError}</p>
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[#222222]/55 font-medium">
                      Posting as {profile?.name || 'Student'}
                    </span>
                    <button
                      type="submit"
                      disabled={sendingCommunityMsg || !communityDraft.trim()}
                      className="inline-flex items-center gap-2 px-5 py-2 rounded-full font-semibold text-xs bg-[#0A0A0A]/90 hover:bg-[#0A0A0A] text-white cursor-pointer disabled:opacity-40 transition-colors"
                    >
                      {sendingCommunityMsg ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                      {sendingCommunityMsg ? 'Sending...' : 'Send Message'}
                    </button>
                  </div>
                </form>
              ) : (
                <div className="rounded-xl px-4 py-3 bg-[#f0f0f0] text-xs font-medium text-[#222222]/70">
                  Sign in as a student to send messages in Community.
                </div>
              )}

              <div className="flex flex-col gap-4">
                {communityMessages.map((m, idx) => {
                  const bgs = ['bg-[#454ADE]/15', 'bg-[#439775]/15', 'bg-[#FFF07C]/25', 'bg-[#f0f0f0]']
                  const isOwn = Boolean(profile?.id && m.sender_id === profile.id)
                  return (
                    <CommunityMessageCard
                      key={m.id}
                      id={m.id}
                      message={m.message}
                      createdAt={m.created_at}
                      bgClass={bgs[idx % bgs.length]}
                      senderLabel={formatCommunitySenderLabel(m, profile?.id)}
                      senderRole={m.sender_role}
                      isSelf={isOwn}
                      isNew={newlyOpenedMsgIds.has(m.id)}
                      reactions={reactionsMap[m.id] || []}
                      canReact={Boolean(profile?.id)}
                      onToggleReaction={handleToggleReaction}
                      onDelete={isOwn ? handleDeleteOwnCommunityMessage : undefined}
                      deleting={deletingCommunityMsgId === m.id}
                    />
                  )
                })}
                {communityMessages.length === 0 && (
                  <div className="text-center py-12 rounded-xl bg-[#f0f0f0] text-[#222222]/60 text-sm font-medium">
                    No messages yet. Start the conversation!
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {/* TAB 4: REWARDS */}
          {currentTab === 'rewards' && (
            <motion.div
              key="rewards"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="flex flex-col gap-5 max-w-3xl mx-auto"
            >
              <div>
                <h2 className="text-2xl sm:text-3xl font-semibold text-[#0A0A0A]">Earned Badges &amp; Rewards</h2>
                <p className="text-xs md:text-sm text-[#222222]/60 mt-1">Unlock badges &amp; rewards as your earnings increase</p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="rounded-xl p-6 bg-[#FFF07C]/25 hover:scale-105 hover:rotate-2 hover:shadow-[-6px_6px_32px_8px_rgba(192,192,192,0.25)] transition-all duration-200 ease-in-out flex flex-col justify-between gap-4 min-h-[200px]">
                  <div className="flex items-center justify-between">
                    <span className="-rotate-2 px-4 py-1 rounded-full bg-[#0A0A0A]/90 text-white text-xs font-semibold">
                      {leaderboard?.myRank && leaderboard.myRank <= 3 ? 'Unlocked' : 'In Progress'}
                    </span>
                    <Trophy className="w-6 h-6 text-[#0A0A0A] rotate-12" />
                  </div>
                  <div>
                    <h4 className="text-xl font-bold text-[#0A0A0A]">NEET Champion</h4>
                    <p className="text-xs text-[#222222]/70 mt-1 font-medium">Reach Top 3 on the global leaderboard</p>
                  </div>
                </div>

                <div className="rounded-xl p-6 bg-[#439775]/20 hover:scale-105 hover:-rotate-2 hover:shadow-[-6px_6px_32px_8px_rgba(192,192,192,0.25)] transition-all duration-200 ease-in-out flex flex-col justify-between gap-4 min-h-[200px]">
                  <div className="flex items-center justify-between">
                    <span className="rotate-2 px-4 py-1 rounded-full bg-[#0A0A0A]/90 text-white text-xs font-semibold">
                      Stay Tuned
                    </span>
                    <Sparkles className="w-6 h-6 text-[#439775] -rotate-12" />
                  </div>
                  <div>
                    <h4 className="text-xl font-bold text-[#0A0A0A]">Coming Soon</h4>
                    <p className="text-xs text-[#222222]/70 mt-1 font-medium">New rewards and milestones will be available soon</p>
                  </div>
                </div>
              </div>
            </motion.div>
          )}

          {/* TAB 5: PROFILE / SETTINGS */}
          {currentTab === 'settings' && (
            <motion.div
              key="settings"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="flex flex-col gap-5 max-w-xl mx-auto"
            >
              <div>
                <h2 className="text-2xl sm:text-3xl font-semibold text-[#0A0A0A]">Student Profile</h2>
                <p className="text-xs md:text-sm text-[#222222]/60 mt-1">Your student session details</p>
              </div>

              <div className="rounded-xl p-6 bg-[#454ADE]/15 hover:scale-[1.01] hover:rotate-1 hover:shadow-[-6px_6px_32px_8px_rgba(192,192,192,0.25)] transition-all duration-200 ease-in-out flex flex-col gap-4">
                <div className="flex items-center gap-4">
                  <div className="w-14 h-14 rounded-2xl bg-[#0A0A0A]/90 text-white flex items-center justify-center font-bold text-xl">
                    {(profile?.name || 'S')[0].toUpperCase()}
                  </div>
                  <div>
                    <h4 className="text-lg font-bold text-[#0A0A0A]">{profile?.name || 'NEET Preparation Student'}</h4>
                    <span className="-rotate-2 inline-block mt-1 text-[10px] font-bold uppercase tracking-wider text-white bg-[#454ADE] px-3 py-0.5 rounded-full">
                      {profile?.role || 'student'}
                    </span>
                  </div>
                </div>

                <div className="border-t border-[#0A0A0A]/10 pt-4 flex flex-col gap-3 text-xs md:text-sm text-[#0A0A0A] font-medium">
                  <div className="flex items-center gap-2.5">
                    <Mail className="w-4 h-4 text-[#454ADE]" />
                    <span>{profile?.email}</span>
                  </div>
                  {profile?.phone && (
                    <div className="flex items-center gap-2.5">
                      <Phone className="w-4 h-4 text-[#439775]" />
                      <span>{profile.phone}</span>
                    </div>
                  )}
                  {profile?.age && (
                    <div className="flex items-center gap-2.5">
                      <User className="w-4 h-4 text-[#454ADE]" />
                      <span>Age: {profile.age}</span>
                    </div>
                  )}
                  {profile?.college && (
                    <div className="flex items-center gap-2.5">
                      <Sparkles className="w-4 h-4 text-[#439775]" />
                      <span>College: {profile.college}</span>
                    </div>
                  )}
                  <div className="flex items-center gap-2.5">
                    <Shield className="w-4 h-4 text-[#439775]" />
                    <span>Verified Student Account</span>
                  </div>
                </div>
              </div>

              {/* Logout */}
              <div className="pt-1">
                {!showLogoutConfirm ? (
                  <button
                    onClick={() => setShowLogoutConfirm(true)}
                    className="w-full py-3.5 rounded-full font-semibold text-sm bg-[#FF0F67]/15 hover:bg-[#FF0F67]/25 text-[#0A0A0A] flex items-center justify-center gap-2 cursor-pointer transition-all duration-200"
                  >
                    <LogOut className="w-4 h-4 text-[#FF0F67]" /> Logout from Session
                  </button>
                ) : (
                  <div className="p-5 rounded-xl bg-[#FF0F67]/15 text-center flex flex-col gap-3">
                    <p className="text-xs md:text-sm font-medium text-[#0A0A0A]">Are you sure you want to log out?</p>
                    <div className="flex gap-2">
                      <button
                        onClick={() => setShowLogoutConfirm(false)}
                        className="flex-1 py-2.5 rounded-full bg-white text-[#0A0A0A] text-xs font-semibold cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={handleLogout}
                        className="flex-1 py-2.5 rounded-full bg-[#FF0F67] text-white text-xs font-bold cursor-pointer"
                      >
                        Confirm Logout
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          )}

        </AnimatePresence>
      </main>

      {/* 4. Floating Pill Bottom Navigation (Phone par dikhega, slide width expansion animation ke saath) */}
      <div className="md:hidden">
        <BottomNavBar
          items={navItems}
          activeIndex={activeTabIdx}
          onChange={setActiveTabIdx}
          stickyBottom={true}
        />
      </div>

    </div>
  )
}
