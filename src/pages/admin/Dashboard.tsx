import { useEffect, useState, useCallback } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { useNavigate } from 'react-router-dom'
import { supabase } from '@/lib/supabase'
import { getLeaderboard, type RankedStudent } from '@/lib/leaderboard'
import {
  awardBonusPoints,
  getAllStudentsWithScores,
  deleteStudentAccount,
  regradeQuizAttempts,
  type StudentWithScores,
} from '@/lib/quiz-backend'
import { 
  Home, Zap, MessageSquare, Settings, Users, 
  UserPlus, LogOut, Loader2, CheckCircle2, AlertCircle,
  Plus, Trash2, Clock, Trophy, ChevronDown, ChevronUp,
  Sparkles, ClipboardPaste, Check, RotateCcw, Search, X, GraduationCap
} from 'lucide-react'
import { parsePastedQuestions, parseAnswerKeyText, type ParsedQuestion } from '@/lib/question-parser'
import { CommunityMessageCard } from '@/components/CommunityMessageCard'
import { AdminStudentModal } from '@/components/AdminStudentModal'
import {
  fetchCommunityMessages,
  sendCommunityMessage,
  deleteCommunityMessage,
  formatCommunitySenderLabel,
  fetchCommunityReactions,
  toggleCommunityReaction,
  applyOptimisticReaction,
  type CommunityMessageRecord,
  type ReactionsByMessage,
} from '@/lib/community'
import BottomNavBar, { type NavItem } from '@/components/ui/bottom-nav-bar'

type AdminTab = 'overview' | 'quizzes' | 'broadcast' | 'users' | 'settings'

interface QuestionDraft {
  question_text: string
  options: [string, string, string, string]
  correct_option: number | null
}

const createEmptyQuestion = (): QuestionDraft => ({
  question_text: '',
  options: ['', '', '', ''],
  correct_option: null,
})

const SAMPLE_PASTE_TEXT = `1. Which hook is used for side effects in React?
A) useState
B) useEffect
C) useMemo
D) useRef

2. What does HTTP stand for?
A) HyperText Transfer Protocol   B) High Text Transfer Protocol
C) Hyperlink Text Process        D) Hyper Tool Transfer Path`

export default function AdminDashboard() {
  const navigate = useNavigate()
  const [activeTabIdx, setActiveTabIdx] = useState(0)
  const [profile, setProfile] = useState<any>(null)
  const [loading, setLoading] = useState(true)

  // Stats
  const [stats, setStats] = useState({ students: 0, quizzes: 0 })
  const [leaderboard, setLeaderboard] = useState<RankedStudent[]>([])
  const [allRanked, setAllRanked] = useState<RankedStudent[]>([])
  const [showAllLeaderboard, setShowAllLeaderboard] = useState(false)

  // Quiz Creator Form
  const [qTitle, setQTitle] = useState('')
  const [durationMinutes, setDurationMinutes] = useState<number>(8)
  const [questionList, setQuestionList] = useState<QuestionDraft[]>([createEmptyQuestion()])
  const [creatingQuiz, setCreatingQuiz] = useState(false)

  // Smart Bulk Paste & Auto-Align
  const [rawPasteText, setRawPasteText] = useState('')
  const [bulkAnswerKeyText, setBulkAnswerKeyText] = useState('')
  const [parsedPreview, setParsedPreview] = useState<ParsedQuestion[]>([])

  // Existing Quizzes & Answer Key Editor
  const [existingQuizzes, setExistingQuizzes] = useState<Array<{ id: string; title: string; is_active: boolean; created_at: string }>>([])
  const [loadingExistingQuizzes, setLoadingExistingQuizzes] = useState(false)
  const [editingQuizId, setEditingQuizId] = useState<string | null>(null)
  const [editingQuestions, setEditingQuestions] = useState<Array<{
    id: string
    question_text: string
    options: string[]
    correct_option: number
    original_correct: number
  }>>([])
  const [loadingEditQuestions, setLoadingEditQuestions] = useState(false)
  const [savingRegrade, setSavingRegrade] = useState(false)
  const [confirmDeleteQuizId, setConfirmDeleteQuizId] = useState<string | null>(null)
  const [deletingQuizId, setDeletingQuizId] = useState<string | null>(null)

  // Community Chat & Broadcast
  const [broadcastMsg, setBroadcastMsg] = useState('')
  const [broadcasting, setBroadcasting] = useState(false)
  const [recentMsgs, setRecentMsgs] = useState<CommunityMessageRecord[]>([])
  const [broadcastReactions, setBroadcastReactions] = useState<ReactionsByMessage>({})
  const [reactionsFallback, setReactionsFallback] = useState(false)
  const [deletingMsgId, setDeletingMsgId] = useState<string | null>(null)

  // User Management Quick Actions & All Students Bonus Points
  const [targetEmail, setTargetEmail] = useState('')
  const [userActionLoading, setUserActionLoading] = useState(false)
  const [allStudents, setAllStudents] = useState<StudentWithScores[]>([])
  const [loadingStudents, setLoadingStudents] = useState(false)
  const [awardingId, setAwardingId] = useState<string | null>(null)
  const [rankedSearch, setRankedSearch] = useState('')
  const [studentSearch, setStudentSearch] = useState('')
  const [confirmDeleteStudentId, setConfirmDeleteStudentId] = useState<string | null>(null)
  const [deletingStudentId, setDeletingStudentId] = useState<string | null>(null)
  const [selectedStudent, setSelectedStudent] = useState<StudentWithScores | null>(null)
  const [customBonusMap, setCustomBonusMap] = useState<Record<string, { points: string; reason: string }>>({})
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  const navItems: (NavItem & { tabId: AdminTab })[] = [
    { label: 'Overview', icon: Home, tabId: 'overview' },
    { label: 'Quizzes', icon: Zap, tabId: 'quizzes' },
    { label: 'Community', icon: MessageSquare, tabId: 'broadcast' },
    { label: 'Users', icon: Users, tabId: 'users' },
    { label: 'Settings', icon: Settings, tabId: 'settings' },
  ]

  const currentTab = navItems[activeTabIdx]?.tabId || 'overview'

  const showToast = useCallback((type: 'success' | 'error', text: string) => {
    setToast({ type, text })
    setTimeout(() => setToast(null), 3500)
  }, [])

  useEffect(() => {
    const init = async () => {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) {
        navigate('/admin/login')
        return
      }

      const { data: prof } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .maybeSingle()

      setProfile(prof || { id: user.id, email: user.email, name: 'Admin', role: 'admin' })

      // Fetch Stats & Leaderboard
      const [{ count: studentCount }, { count: quizCount }, lbData, msgsList] = await Promise.all([
        supabase.from('profiles').select('*', { count: 'exact', head: true }).eq('role', 'student'),
        supabase.from('quizzes').select('*', { count: 'exact', head: true }),
        getLeaderboard(),
        fetchCommunityMessages(50, user.id, prof?.name || 'Admin', 'admin').catch(() => []),
      ])

      setStats({ students: studentCount || 0, quizzes: quizCount || 0 })
      setLeaderboard(lbData.top3)
      setAllRanked(lbData.allRanked)
      setRecentMsgs(msgsList)
      if (msgsList.length > 0) {
        const reactRes = await fetchCommunityReactions(
          msgsList.map(m => m.id),
          user.id,
          prof?.name || 'Admin'
        )
        setBroadcastReactions(reactRes.map)
        setReactionsFallback(reactRes.usingFallback)
      }

      setLoading(false)
    }

    init()
  }, [navigate])

  const refreshAdminLeaderboard = useCallback(async () => {
    const [{ count: studentCount }, lbData] = await Promise.all([
      supabase.from('profiles').select('*', { count: 'exact', head: true }).eq('role', 'student'),
      getLeaderboard(),
    ])
    setStats(prev => ({ ...prev, students: studentCount ?? prev.students }))
    setLeaderboard(lbData.top3)
    setAllRanked(lbData.allRanked)
  }, [])

  const loadAllStudents = useCallback(async () => {
    setLoadingStudents(true)
    try {
      const list = await getAllStudentsWithScores()
      setAllStudents(list)
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to load students list.')
    } finally {
      setLoadingStudents(false)
    }
  }, [showToast])

  const handleOpenRankedStudent = useCallback(async (ranked: RankedStudent) => {
    const existing = allStudents.find(s => s.id === ranked.id)
    if (existing) {
      setSelectedStudent(existing)
      return
    }
    setSelectedStudent({
      id: ranked.id,
      name: ranked.name || 'Student',
      email: '',
      total_score: ranked.total_score,
      bonus_total: 0,
      claimed_reasons: [],
    })
    try {
      const list = await getAllStudentsWithScores()
      setAllStudents(list)
      const matched = list.find(s => s.id === ranked.id)
      if (matched) setSelectedStudent(matched)
    } catch {
      // Fallback modal state already populated
    }
  }, [allStudents])

  const handleAwardBonus = async (student: StudentWithScores, pts: number, reasonText: string) => {
    if (!pts || pts <= 0) return showToast('error', 'Rs amount must be greater than 0.')
    const cleanReason = reasonText.trim() || 'Bonus Rs'
    setAwardingId(student.id)
    try {
      const res = await awardBonusPoints(student.id, pts, cleanReason)
      showToast('success', `Awarded +${pts} Rs to ${student.name} (${cleanReason}). New balance: ${res.new_total_score} Rs`)
      setCustomBonusMap(prev => ({ ...prev, [student.id]: { points: '', reason: '' } }))
      await Promise.all([loadAllStudents(), refreshAdminLeaderboard()])
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to award bonus Rs.')
    } finally {
      setAwardingId(null)
    }
  }

  const refreshBroadcastReactions = useCallback(async (msgIds: string[], userId?: string, userName?: string) => {
    if (msgIds.length === 0) return
    const reactRes = await fetchCommunityReactions(msgIds, userId, userName)
    setBroadcastReactions(reactRes.map)
    setReactionsFallback(reactRes.usingFallback)
  }, [])

  const refreshAdminCommunity = useCallback(async () => {
    const msgsList = await fetchCommunityMessages(50, profile?.id, profile?.name || 'Admin', 'admin').catch(() => [])
    setRecentMsgs(msgsList)
    if (msgsList.length > 0) {
      await refreshBroadcastReactions(msgsList.map(m => m.id), profile?.id, profile?.name || 'Admin')
    }
  }, [profile?.id, profile?.name, refreshBroadcastReactions])

  const loadExistingQuizzes = useCallback(async () => {
    setLoadingExistingQuizzes(true)
    try {
      const { data, error } = await supabase
        .from('quizzes')
        .select('id, title, is_active, created_at')
        .order('created_at', { ascending: false })
        .limit(50)
      if (error) throw error
      setExistingQuizzes(data || [])
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to load existing quizzes.')
    } finally {
      setLoadingExistingQuizzes(false)
    }
  }, [showToast])

  const handleOpenEditQuiz = async (quizId: string) => {
    if (editingQuizId === quizId) {
      setEditingQuizId(null)
      setEditingQuestions([])
      return
    }
    setEditingQuizId(quizId)
    setLoadingEditQuestions(true)
    try {
      const { data, error } = await supabase
        .from('questions')
        .select('id, question_text, options, correct_option')
        .eq('quiz_id', quizId)
      if (error) throw error
      setEditingQuestions(
        (data || []).map((q: any) => ({
          id: q.id,
          question_text: q.question_text,
          options: Array.isArray(q.options) ? q.options : [],
          correct_option: Number(q.correct_option ?? 0),
          original_correct: Number(q.correct_option ?? 0),
        }))
      )
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to load quiz questions.')
    } finally {
      setLoadingEditQuestions(false)
    }
  }

  const handleSaveAnswersAndRegrade = async () => {
    if (!editingQuizId) return
    setSavingRegrade(true)
    try {
      const changed = editingQuestions.filter(q => q.correct_option !== q.original_correct)
      for (const q of changed) {
        const { error } = await supabase
          .from('questions')
          .update({ correct_option: q.correct_option })
          .eq('id', q.id)
        if (error) throw error
      }

      const res = await regradeQuizAttempts(editingQuizId)
      setEditingQuestions(prev =>
        prev.map(q => ({ ...q, original_correct: q.correct_option }))
      )
      showToast(
        'success',
        `Saved answers & regenerated Rs! (${res.attempts_regraded} attempts, ${res.students_updated} students updated)`
      )
      await refreshAdminLeaderboard()
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to save answers / regenerate Rs. Run 009_admin_quiz_regrade.sql in Supabase.')
    } finally {
      setSavingRegrade(false)
    }
  }

  const handleAdminToggleReaction = async (
    messageId: string,
    emoji: string,
    currentlyReacted: boolean
  ) => {
    const userId = profile?.id
    if (!userId) return
    const adminName = profile?.name || 'Admin'
    setBroadcastReactions(prev =>
      applyOptimisticReaction(prev, messageId, emoji, currentlyReacted, userId, adminName)
    )
    await toggleCommunityReaction(messageId, userId, emoji, currentlyReacted, adminName)
  }

  useEffect(() => {
    if (currentTab === 'overview' && !loading) {
      refreshAdminLeaderboard()
    } else if (currentTab === 'quizzes' && !loading) {
      loadExistingQuizzes()
    } else if ((currentTab === 'settings' || currentTab === 'users') && !loading) {
      loadAllStudents()
    } else if (currentTab === 'broadcast' && !loading) {
      refreshAdminCommunity()
    }
  }, [currentTab, loading, refreshAdminLeaderboard, loadExistingQuizzes, loadAllStudents, refreshAdminCommunity])

  useEffect(() => {
    const channel = supabase
      .channel('admin-leaderboard-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'profiles' },
        () => {
          refreshAdminLeaderboard()
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'community_messages' },
        () => {
          refreshAdminCommunity()
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'community_reactions' },
        () => {
          if (recentMsgs.length > 0) {
            refreshBroadcastReactions(recentMsgs.map(m => m.id), profile?.id, profile?.name || 'Admin')
          }
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [refreshAdminLeaderboard, refreshAdminCommunity, refreshBroadcastReactions, recentMsgs, profile?.id, profile?.name])

  // Question Draft Helpers (1 to 200 questions for full NEET papers)
  const handleAddQuestion = () => {
    if (questionList.length >= 200) {
      return showToast('error', 'Maximum 200 questions allowed per test.')
    }
    setQuestionList(prev => [...prev, createEmptyQuestion()])
  }

  const handleRemoveQuestion = (index: number) => {
    if (index === 0 || questionList.length <= 1) return
    setQuestionList(prev => prev.filter((_, i) => i !== index))
  }

  const handleQuestionTextChange = (index: number, value: string) => {
    setQuestionList(prev => prev.map((q, i) => (i === index ? { ...q, question_text: value } : q)))
  }

  const handleOptionChange = (qIndex: number, optIndex: number, value: string) => {
    setQuestionList(prev =>
      prev.map((q, i) => {
        if (i !== qIndex) return q
        const updatedOpts = [...q.options] as [string, string, string, string]
        updatedOpts[optIndex] = value
        return { ...q, options: updatedOpts }
      })
    )
  }

  const handleCorrectOptChange = (qIndex: number, optIndex: number) => {
    setQuestionList(prev => prev.map((q, i) => (i === qIndex ? { ...q, correct_option: optIndex } : q)))
  }

  // Smart Bulk Paste Handlers
  const applyAnswerKeyToList = (list: ParsedQuestion[], keyText: string): ParsedQuestion[] => {
    const keyMap = parseAnswerKeyText(keyText)
    if (keyMap.size === 0) return list
    return list.map((q, idx) => {
      const mapped = keyMap.get(idx + 1)
      if (mapped === undefined) return q
      return { ...q, correct_option: mapped, answerDetected: true }
    })
  }

  const handlePasteTextChange = (value: string) => {
    setRawPasteText(value)
    const parsed = parsePastedQuestions(value)
    setParsedPreview(applyAnswerKeyToList(parsed, bulkAnswerKeyText))
  }

  const handleBulkAnswerKeyChange = (value: string) => {
    setBulkAnswerKeyText(value)
    if (!value.trim()) {
      setParsedPreview(parsePastedQuestions(rawPasteText))
      return
    }
    setParsedPreview(prev => applyAnswerKeyToList(prev, value))
  }

  const handlePreviewCorrectToggle = (qIndex: number, optIndex: number) => {
    setParsedPreview(prev =>
      prev.map((q, i) =>
        i === qIndex
          ? { ...q, correct_option: optIndex, answerDetected: true }
          : q
      )
    )
  }

  const handleApplyAlignedQuestions = (mode: 'append' | 'replace') => {
    if (parsedPreview.length === 0) return

    const hasExistingContent = questionList.some(
      q => q.question_text.trim() !== '' || q.options.some(o => o.trim() !== '')
    )

    const shouldReplace = mode === 'replace' || !hasExistingContent
    const existingCount = shouldReplace ? 0 : questionList.length
    const availableSlots = 200 - existingCount

    if (availableSlots <= 0) {
      return showToast('error', 'Maximum 200 questions reached. Remove some or use Replace All.')
    }

    const itemsToAdd = parsedPreview.slice(0, availableSlots).map<QuestionDraft>(p => ({
      question_text: p.question_text,
      options: [...p.options] as [string, string, string, string],
      correct_option: p.correct_option,
    }))

    if (shouldReplace) {
      setQuestionList(itemsToAdd)
    } else {
      setQuestionList(prev => [...prev, ...itemsToAdd])
    }

    const untickedCount = itemsToAdd.filter(q => q.correct_option === null).length
    if (parsedPreview.length > availableSlots) {
      showToast(
        'success',
        `Aligned ${itemsToAdd.length} of ${parsedPreview.length} questions (200 max limit).`
      )
    } else if (untickedCount > 0) {
      showToast(
        'success',
        `Aligned ${itemsToAdd.length} question${itemsToAdd.length > 1 ? 's' : ''}! Tick the correct answer${untickedCount > 1 ? 's' : ''} below.`
      )
    } else {
      showToast(
        'success',
        `Aligned ${itemsToAdd.length} question${itemsToAdd.length > 1 ? 's' : ''} with answers ready!`
      )
    }

    setRawPasteText('')
    setBulkAnswerKeyText('')
    setParsedPreview([])
  }

  // Create Quiz (Batch insert quiz + all questions)
  const handleCreateQuiz = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!qTitle.trim()) return showToast('error', 'Quiz Title is required.')
    const parsedDuration = Number(durationMinutes)
    if (!Number.isFinite(parsedDuration) || parsedDuration < 1 || parsedDuration > 180) {
      return showToast('error', 'Timer duration must be between 1 and 180 minutes.')
    }

    for (let i = 0; i < questionList.length; i++) {
      const q = questionList[i]
      if (!q.question_text.trim()) {
        return showToast('error', `Question ${i + 1}: Question text is required.`)
      }
      if (q.options.some(o => !o.trim())) {
        return showToast('error', `Question ${i + 1}: All 4 options must be filled.`)
      }
      if (q.correct_option === null || q.correct_option < 0 || q.correct_option > 3) {
        return showToast('error', `Question ${i + 1}: Please tick the correct option.`)
      }
    }

    setCreatingQuiz(true)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      const { data: quiz, error: qzErr } = await supabase
        .from('quizzes')
        .insert({
          title: qTitle.trim(),
          duration_minutes: Math.round(parsedDuration),
          is_active: true,
          created_by: user?.id,
        })
        .select('id')
        .single()

      if (qzErr) throw qzErr

      const questionsPayload = questionList.map(q => ({
        quiz_id: quiz.id,
        question_text: q.question_text.trim(),
        options: q.options.map(o => o.trim()),
        correct_option: q.correct_option as number,
      }))

      const { error: questErr } = await supabase.from('questions').insert(questionsPayload)
      if (questErr) {
        await supabase.from('quizzes').delete().eq('id', quiz.id)
        throw questErr
      }

      showToast('success', `Quiz published with ${questionList.length} question${questionList.length > 1 ? 's' : ''}!`)
      setQTitle('')
      setDurationMinutes(8)
      setQuestionList([createEmptyQuestion()])
      setStats(prev => ({ ...prev, quizzes: prev.quizzes + 1 }))
      await loadExistingQuizzes()
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to publish quiz.')
    } finally {
      setCreatingQuiz(false)
    }
  }

  // Delete Quiz
  const handleDeleteQuiz = async (quizId: string, quizTitle: string) => {
    setDeletingQuizId(quizId)
    try {
      const { data: deletedRows, error } = await supabase
        .from('quizzes')
        .delete()
        .eq('id', quizId)
        .select('id')

      if (error) throw error
      if (!deletedRows || deletedRows.length === 0) {
        throw new Error('Could not delete quiz. Check admin permissions in Supabase.')
      }

      setExistingQuizzes(prev => prev.filter(q => q.id !== quizId))
      if (editingQuizId === quizId) {
        setEditingQuizId(null)
        setEditingQuestions([])
      }
      setConfirmDeleteQuizId(null)
      setStats(prev => ({ ...prev, quizzes: Math.max(0, prev.quizzes - 1) }))
      showToast('success', `Deleted quiz "${quizTitle}".`)
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to delete quiz.')
    } finally {
      setDeletingQuizId(null)
    }
  }

  // Send Community / Broadcast Message
  const handleBroadcast = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!broadcastMsg.trim()) return

    setBroadcasting(true)
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) throw new Error('Session expired. Please sign in again.')

      const inserted = await sendCommunityMessage(
        user.id,
        broadcastMsg,
        profile?.name || 'Admin',
        'admin'
      )

      showToast('success', 'Message sent to community.')
      setBroadcastMsg('')
      setRecentMsgs(prev => [inserted, ...prev.filter(m => m.id !== inserted.id)])
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to send message.')
    } finally {
      setBroadcasting(false)
    }
  }

  // Delete Community Message
  const handleDeleteBroadcast = async (msgId: string) => {
    setDeletingMsgId(msgId)
    try {
      await deleteCommunityMessage(msgId)
      setRecentMsgs(prev => prev.filter(m => m.id !== msgId))
      showToast('success', 'Message deleted.')
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to delete message.')
    } finally {
      setDeletingMsgId(null)
    }
  }

  // Delete Student User
  const handleDeleteStudent = async (student: StudentWithScores) => {
    setDeletingStudentId(student.id)
    try {
      await deleteStudentAccount(student.id)
      setAllStudents(prev => prev.filter(s => s.id !== student.id))
      setConfirmDeleteStudentId(null)
      showToast('success', `Deleted user ${student.name}.`)
      await refreshAdminLeaderboard()
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to delete user.')
    } finally {
      setDeletingStudentId(null)
    }
  }

  // Make Admin
  const handleMakeAdmin = async () => {
    if (!targetEmail.trim()) return
    setUserActionLoading(true)
    try {
      const { error } = await supabase
        .from('profiles')
        .update({ role: 'admin' })
        .eq('email', targetEmail.trim().toLowerCase())

      if (error) throw error
      showToast('success', `${targetEmail} promoted to Admin.`)
      setTargetEmail('')
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to update role.')
    } finally {
      setUserActionLoading(false)
    }
  }

  const handleLogout = async () => {
    await supabase.auth.signOut()
    navigate('/admin/login')
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#03060f] text-white flex flex-col items-center justify-center gap-3">
        <Loader2 className="w-8 h-8 text-amber-500 animate-spin" />
        <p className="text-xs text-neutral-400 font-mono">Loading Administrator Panel...</p>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-white text-[#0A0A0A] flex flex-col font-sans select-none overflow-x-hidden">
      {/* Toast Notification */}
      {toast && (
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className={`fixed top-5 left-1/2 -translate-x-1/2 z-50 px-5 py-3 rounded-full flex items-center gap-2.5 text-xs font-semibold shadow-xl ${
            toast.type === 'success'
              ? 'bg-[#0A0A0A] text-white'
              : 'bg-[#FF0F67] text-white'
          }`}
        >
          {toast.type === 'success' ? <CheckCircle2 className="w-4 h-4 text-[#36D399]" /> : <AlertCircle className="w-4 h-4 text-white" />}
          <span>{toast.text}</span>
        </motion.div>
      )}

      {/* Top Header */}
      <header className="w-full border-b border-[#0A0A0A]/10 bg-white/90 backdrop-blur-xl sticky top-0 z-40 px-4 md:px-8 py-3.5 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#0A0A0A] flex items-center justify-center font-bold text-white shadow-sm">
            A
          </div>
          <div>
            <span className="text-[10px] md:text-[11px] font-bold tracking-widest uppercase text-[#454ADE] block">
              NEET Preparation
            </span>
            <h1 className="text-base md:text-lg font-bold font-['Space_Grotesk'] text-[#0A0A0A] leading-tight">
              Admin Portal
            </h1>
          </div>
        </div>

        {/* Laptop Dynamic Slide Pill Navbar */}
        <div className="hidden md:flex items-center">
          <BottomNavBar
            items={navItems}
            activeIndex={activeTabIdx}
            onChange={setActiveTabIdx}
          />
        </div>

        <button
          onClick={handleLogout}
          className="hidden md:inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#FF0F67]/15 hover:bg-[#FF0F67]/25 text-[#FF0F67] text-xs font-semibold transition-all cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" /> Logout
        </button>
      </header>

      {/* Main Responsive Body */}
      <main className="flex-1 w-full max-w-lg md:max-w-5xl lg:max-w-6xl mx-auto px-3 sm:px-4 md:px-8 py-4 sm:py-6 pb-24 md:pb-12">
        <AnimatePresence mode="wait">

          {/* TAB 1: OVERVIEW */}
          {currentTab === 'overview' && (
            <motion.div
              key="overview"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="flex flex-col gap-6"
            >
              {/* Intro Banner */}
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pt-2">
                <div>
                  <span className="-rotate-2 inline-block px-3.5 py-1 rounded-full bg-[#0A0A0A]/90 text-white text-[11px] font-semibold uppercase tracking-wider mb-3">
                    Admin Console
                  </span>
                  <h2 className="text-3xl sm:text-4xl font-semibold text-[#0A0A0A] leading-tight">
                    System Overview
                  </h2>
                </div>
                <p className="text-xs md:text-sm font-medium text-[#222222]/60 max-w-sm">
                  Managing live skill contests, student scores, rankings, and community broadcasts.
                </p>
              </div>

              {/* Pastel Bento Stats Grid */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="rounded-xl p-5 bg-[#439775]/20 hover:scale-105 hover:rotate-2 hover:shadow-[-6px_6px_32px_8px_rgba(192,192,192,0.25)] transition-all duration-200 ease-in-out flex flex-col justify-between gap-3 min-h-[140px]">
                  <span className="-rotate-2 w-fit px-3 py-1 rounded-full bg-[#0A0A0A]/90 text-white text-[11px] font-semibold">
                    Total Students
                  </span>
                  <div className="text-3xl sm:text-4xl font-bold text-[#0A0A0A]">{stats.students}</div>
                </div>

                <div className="rounded-xl p-5 bg-[#454ADE]/20 hover:scale-105 hover:-rotate-2 hover:shadow-[-6px_6px_32px_8px_rgba(192,192,192,0.25)] transition-all duration-200 ease-in-out flex flex-col justify-between gap-3 min-h-[140px]">
                  <span className="rotate-2 w-fit px-3 py-1 rounded-full bg-[#0A0A0A]/90 text-white text-[11px] font-semibold">
                    Live Quizzes
                  </span>
                  <div className="text-3xl sm:text-4xl font-bold text-[#0A0A0A]">{stats.quizzes}</div>
                </div>

                <div className="rounded-xl p-5 bg-[#FFF07C]/25 hover:scale-105 hover:rotate-3 hover:shadow-[-6px_6px_32px_8px_rgba(192,192,192,0.25)] transition-all duration-200 ease-in-out flex flex-col justify-between gap-3 min-h-[140px]">
                  <span className="-rotate-3 w-fit px-3 py-1 rounded-full bg-[#0A0A0A]/90 text-white text-[11px] font-semibold">
                    System Status
                  </span>
                  <div className="text-xl font-bold text-[#439775]">Active</div>
                </div>

                <div className="rounded-xl p-5 bg-[#FF0F67]/20 hover:scale-105 hover:-rotate-3 hover:shadow-[-6px_6px_32px_8px_rgba(192,192,192,0.25)] transition-all duration-200 ease-in-out flex flex-col justify-between gap-3 min-h-[140px]">
                  <span className="rotate-3 w-fit px-3 py-1 rounded-full bg-white/85 text-[#0A0A0A] text-[11px] font-semibold">
                    Admin Account
                  </span>
                  <div className="text-xs font-mono font-semibold text-[#0A0A0A] truncate">{profile?.email}</div>
                </div>
              </div>

              {/* Leaderboard */}
              <div className="rounded-xl bg-[#454ADE]/15 hover:shadow-[-6px_6px_32px_8px_rgba(192,192,192,0.25)] transition-all duration-200 ease-in-out p-6 flex flex-col gap-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="-rotate-2 px-4 py-1.5 rounded-full bg-[#0A0A0A]/90 text-white text-xs font-semibold inline-flex items-center gap-2">
                      <Trophy className="w-3.5 h-3.5 text-[#FFF07C]" />
                      Top 3 Performing Students
                    </span>
                  </div>

                  {allRanked.length > 3 && (
                    <button
                      type="button"
                      onClick={() => setShowAllLeaderboard(prev => !prev)}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-white/85 hover:bg-white text-xs font-semibold text-[#0A0A0A] cursor-pointer transition-colors shadow-sm"
                    >
                      {showAllLeaderboard ? (
                        <>Hide All <ChevronUp className="w-3.5 h-3.5" /></>
                      ) : (
                        <>View All ({allRanked.length}) <ChevronDown className="w-3.5 h-3.5" /></>
                      )}
                    </button>
                  )}
                </div>

                <div className="flex flex-col gap-2.5">
                  {leaderboard.map((item) => (
                    <div
                      key={item.id}
                      onClick={() => handleOpenRankedStudent(item)}
                      className="p-3.5 rounded-xl bg-white/80 hover:bg-white flex items-center justify-between cursor-pointer transition-colors"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-full bg-[#0A0A0A]/90 text-white flex items-center justify-center text-xs font-bold">
                          #{item.rank}
                        </div>
                        <div>
                          <p className="text-sm font-bold text-[#0A0A0A]">{item.name || 'Student'}</p>
                          <p className="text-xs text-[#222222]/60 font-medium">Rank #{item.rank} • Tap for attempts</p>
                        </div>
                      </div>
                      <span className="text-sm font-bold text-[#454ADE]">{item.total_score} Rs</span>
                    </div>
                  ))}
                  {leaderboard.length === 0 && <p className="text-xs text-[#222222]/60 py-3 text-center">No scores yet.</p>}
                </div>

                {/* Expandable Full Ranked Student List */}
                <AnimatePresence>
                  {showAllLeaderboard && allRanked.length > 0 && (
                    <motion.div
                      initial={{ opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: 'auto' }}
                      exit={{ opacity: 0, height: 0 }}
                      className="overflow-hidden border-t border-[#0A0A0A]/10 pt-4"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
                        <h4 className="text-xs font-bold uppercase tracking-wider text-[#222222]/60">
                          All Ranked Students ({allRanked.length})
                        </h4>
                        <div className="relative w-full sm:w-64">
                          <Search className="w-3.5 h-3.5 text-[#222222]/45 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            placeholder="Search student..."
                            value={rankedSearch}
                            onChange={e => setRankedSearch(e.target.value)}
                            className="w-full bg-white/85 rounded-full pl-8 pr-8 py-1.5 text-xs text-[#0A0A0A] placeholder-[#222222]/45 outline-none focus:ring-2 focus:ring-[#454ADE]"
                          />
                          {rankedSearch && (
                            <button
                              type="button"
                              onClick={() => setRankedSearch('')}
                              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#222222]/50 hover:text-[#0A0A0A] cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-col gap-2 max-h-80 overflow-y-auto pr-1">
                        {allRanked
                          .filter(s =>
                            !rankedSearch.trim() ||
                            s.name.toLowerCase().includes(rankedSearch.trim().toLowerCase())
                          )
                          .map(student => (
                            <div
                              key={student.id}
                              onClick={() => handleOpenRankedStudent(student)}
                              className="px-3.5 py-2.5 rounded-xl bg-white/75 hover:bg-white flex items-center justify-between text-sm cursor-pointer transition-colors"
                            >
                              <div className="flex items-center gap-3">
                                <span className="w-8 text-xs font-mono font-bold text-[#454ADE]">#{student.rank}</span>
                                <span className="text-[#0A0A0A] font-semibold">{student.name}</span>
                              </div>
                              <div className="flex items-center gap-2">
                                <span className="text-[11px] font-semibold text-[#454ADE] bg-[#454ADE]/10 px-2.5 py-0.5 rounded-full">
                                  Attempts
                                </span>
                                <span className="font-bold text-[#439775]">{student.total_score} Rs</span>
                              </div>
                            </div>
                          ))}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </motion.div>
          )}

          {/* TAB 2: QUIZZES */}
          {currentTab === 'quizzes' && (
            <motion.div
              key="quizzes"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="flex flex-col gap-5 max-w-2xl mx-auto pb-8"
            >
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-2xl sm:text-3xl font-semibold text-[#0A0A0A]">Create New NEET Test</h2>
                  <p className="text-xs text-[#222222]/60 mt-1">Add 1 to 200 questions &amp; publish instantly (open 24/7)</p>
                </div>
                <span className="-rotate-2 px-3.5 py-1 rounded-full bg-[#0A0A0A]/90 text-white text-xs font-bold shrink-0">
                  {questionList.length} / 200 Qs
                </span>
              </div>

              <form onSubmit={handleCreateQuiz} className="flex flex-col gap-4">
                {/* Quiz Metadata Card: Title + Timer Duration */}
                <div className="rounded-xl p-5 bg-[#439775]/20 flex flex-col gap-4">
                  <div>
                    <label className="text-xs font-bold uppercase text-[#0A0A0A] block mb-2">Quiz Title</label>
                    <input
                      className="w-full bg-white/85 rounded-xl px-4 py-3 text-sm text-[#0A0A0A] placeholder-[#222222]/40 outline-none focus:ring-2 focus:ring-[#439775]"
                      placeholder="e.g. Next.js & React Core Concepts"
                      value={qTitle}
                      onChange={e => setQTitle(e.target.value)}
                    />
                  </div>

                  <div>
                    <label className="text-xs font-bold uppercase text-[#0A0A0A] flex items-center gap-1.5 mb-2">
                      <Clock className="w-3.5 h-3.5 text-[#439775]" />
                      Timer Duration (Minutes)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={180}
                      className="w-full sm:w-44 bg-white/85 rounded-xl px-4 py-2.5 text-sm text-[#0A0A0A] outline-none focus:ring-2 focus:ring-[#439775]"
                      value={durationMinutes}
                      onChange={e => setDurationMinutes(Math.max(1, parseInt(e.target.value || '8', 10)))}
                    />
                    <p className="text-[11px] text-[#222222]/65 mt-1 font-medium">Default: 8 minutes. Auto-submits when time ends.</p>
                  </div>
                </div>

                {/* Smart Paste & Auto-Align Section */}
                <div className="rounded-xl p-5 bg-[#454ADE]/12 border border-[#454ADE]/20 flex flex-col gap-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="-rotate-1 px-3 py-1 rounded-full bg-[#454ADE] text-white text-[11px] font-bold inline-flex items-center gap-1.5 shadow-sm">
                        <Sparkles className="w-3 h-3" />
                        Quick Paste &amp; Auto-Align
                      </span>
                      <span className="text-[11px] font-semibold text-[#222222]/65">
                        Up to 200 questions at once
                      </span>
                    </div>

                    {!rawPasteText.trim() ? (
                      <button
                        type="button"
                        onClick={() => handlePasteTextChange(SAMPLE_PASTE_TEXT)}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/85 hover:bg-white text-[#454ADE] text-[11px] font-bold cursor-pointer transition-colors shadow-xs"
                      >
                        <ClipboardPaste className="w-3 h-3" />
                        Try Sample
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setBulkAnswerKeyText('')
                          handlePasteTextChange('')
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-white/85 hover:bg-white text-[#FF0F67] text-[11px] font-bold cursor-pointer transition-colors"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Clear
                      </button>
                    )}
                  </div>

                  <p className="text-xs text-[#222222]/75 leading-relaxed">
                    Paste up to 200 NEET questions together (with <code className="font-mono">Q1..Q100</code>, Match Column, Statements, <code className="font-mono">A/B/C/D</code>, or plain lines). Everything auto-aligns so you can tick answers or paste an Answer Key!
                  </p>

                  <textarea
                    rows={6}
                    className="w-full bg-white rounded-xl px-4 py-3 text-xs sm:text-sm text-[#0A0A0A] placeholder-[#222222]/40 outline-none focus:ring-2 focus:ring-[#454ADE] resize-y font-normal select-text"
                    placeholder={`Paste Q1..Q100 here... e.g.\nQ1. Which statement is incorrect?\n\nOption 1\nOption 2\nOption 3\nOption 4`}
                    value={rawPasteText}
                    onChange={e => handlePasteTextChange(e.target.value)}
                  />

                  {/* Live Aligned Preview with Instant Answer Tick */}
                  {parsedPreview.length > 0 && (
                    <div className="flex flex-col gap-3 pt-1">
                      <div className="rounded-xl bg-white/85 p-3 border border-[#454ADE]/20 flex flex-col gap-1.5">
                        <label className="text-[11px] font-bold uppercase text-[#454ADE]">
                          Optional: Paste Answer Key (Auto-ticks Q1..Q{parsedPreview.length})
                        </label>
                        <input
                          type="text"
                          value={bulkAnswerKeyText}
                          onChange={e => handleBulkAnswerKeyChange(e.target.value)}
                          placeholder="e.g. 1.B 2.C 3.B 4.C ... or Q1:B, Q2:C"
                          className="w-full bg-white rounded-lg px-3 py-2 text-xs text-[#0A0A0A] placeholder-[#222222]/40 border border-[#0A0A0A]/10 outline-none focus:ring-2 focus:ring-[#454ADE] select-text"
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#0A0A0A] flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4 text-[#439775]" />
                          Aligned {parsedPreview.length} {parsedPreview.length === 1 ? 'Question' : 'Questions'} — Tick correct option{parsedPreview.length > 1 ? 's' : ''}:
                        </span>
                        <span className="text-[11px] font-semibold text-[#222222]/60">
                          {parsedPreview.filter(p => p.correct_option !== null).length}/{parsedPreview.length} ticked
                        </span>
                      </div>

                      <div className="flex flex-col gap-2.5 max-h-96 overflow-y-auto pr-1">
                        {parsedPreview.map((item, pIdx) => (
                          <div
                            key={pIdx}
                            className="rounded-xl bg-white p-3.5 border border-[#0A0A0A]/10 flex flex-col gap-2.5 shadow-xs"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="text-xs sm:text-sm font-semibold text-[#0A0A0A] whitespace-pre-line">
                                <span className="inline-block mr-1.5 px-2 py-0.5 rounded-full bg-[#0A0A0A] text-white text-[10px] font-bold align-middle">
                                  Q{pIdx + 1}
                                </span>
                                {item.question_text || <span className="text-[#FF0F67] italic">Missing question text</span>}
                              </div>
                              {item.correct_option !== null ? (
                                <span className="shrink-0 px-2.5 py-0.5 rounded-full bg-[#439775]/15 text-[#439775] text-[10px] font-bold">
                                  ✓ {String.fromCharCode(65 + item.correct_option)}
                                </span>
                              ) : (
                                <span className="shrink-0 px-2.5 py-0.5 rounded-full bg-[#FFF07C]/70 text-[#0A0A0A] text-[10px] font-bold">
                                  Tick ans
                                </span>
                              )}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                              {item.options.map((opt, oIdx) => {
                                const isTicked = item.correct_option === oIdx
                                return (
                                  <button
                                    key={oIdx}
                                    type="button"
                                    onClick={() => handlePreviewCorrectToggle(pIdx, oIdx)}
                                    className={`flex items-center gap-2 px-3 py-2 rounded-lg text-left text-xs transition-all cursor-pointer border ${
                                      isTicked
                                        ? 'bg-[#439775]/15 border-[#439775] text-[#0A0A0A] font-semibold'
                                        : 'bg-[#f7f7f7] hover:bg-[#efefef] border-transparent text-[#222222]'
                                    }`}
                                  >
                                    <span
                                      className={`w-5 h-5 rounded-md flex items-center justify-center text-[10px] font-bold shrink-0 transition-colors ${
                                        isTicked
                                          ? 'bg-[#439775] text-white'
                                          : 'bg-white border border-[#0A0A0A]/20 text-[#0A0A0A]'
                                      }`}
                                    >
                                      {isTicked ? <Check className="w-3 h-3" /> : String.fromCharCode(65 + oIdx)}
                                    </span>
                                    <span className="truncate flex-1">
                                      {opt || <span className="text-[#222222]/40 italic">Empty option {String.fromCharCode(65 + oIdx)}</span>}
                                    </span>
                                  </button>
                                )
                              })}
                            </div>
                          </div>
                        ))}
                      </div>

                      {(() => {
                        const hasExistingContent = questionList.some(
                          q => q.question_text.trim() !== '' || q.options.some(o => o.trim() !== '')
                        )
                        const remainingSlots = 200 - (hasExistingContent ? questionList.length : 0)
                        return (
                          <div className="flex flex-col sm:flex-row gap-2 pt-1">
                            {hasExistingContent ? (
                              <>
                                <button
                                  type="button"
                                  disabled={remainingSlots <= 0}
                                  onClick={() => handleApplyAlignedQuestions('append')}
                                  className="flex-1 py-2.5 px-4 rounded-full font-bold text-xs bg-[#454ADE] hover:opacity-95 text-white cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-opacity"
                                >
                                  Append to Quiz ({remainingSlots} slot{remainingSlots === 1 ? '' : 's'} left)
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleApplyAlignedQuestions('replace')}
                                  className="py-2.5 px-5 rounded-full font-bold text-xs bg-[#0A0A0A]/90 hover:bg-[#0A0A0A] text-white cursor-pointer transition-colors"
                                >
                                  Replace All
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleApplyAlignedQuestions('replace')}
                                className="w-full py-2.5 px-4 rounded-full font-bold text-xs bg-[#454ADE] hover:opacity-95 text-white cursor-pointer transition-opacity"
                              >
                                Align {parsedPreview.length} {parsedPreview.length === 1 ? 'Question' : 'Questions'} into Quiz
                              </button>
                            )}
                          </div>
                        )
                      })()}
                    </div>
                  )}
                </div>

                {/* Quick Summary & Top Publish Bar when multiple questions are loaded */}
                {questionList.length >= 2 && (
                  <div className="rounded-xl p-3.5 bg-[#439775]/15 border border-[#439775]/25 flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs font-bold text-[#0A0A0A]">
                      {questionList.length} Questions Ready •{' '}
                      <span className="text-[#439775]">
                        {questionList.filter(q => q.correct_option !== null).length}/{questionList.length} answers ticked
                      </span>
                    </div>
                    <button
                      type="submit"
                      disabled={creatingQuiz}
                      className="px-5 py-2 rounded-full font-bold text-xs bg-[#0A0A0A]/90 hover:bg-[#0A0A0A] text-white cursor-pointer disabled:opacity-40 transition-colors"
                    >
                      {creatingQuiz ? 'Publishing...' : `Publish Quiz (${questionList.length})`}
                    </button>
                  </div>
                )}

                {/* Dynamic Question Blocks */}
                {questionList.map((q, qIdx) => (
                  <div
                    key={qIdx}
                    className="rounded-xl p-5 bg-[#f0f0f0] flex flex-col gap-3 transition-all duration-200 ease-in-out"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="-rotate-1 px-3.5 py-1 rounded-full bg-[#0A0A0A]/90 text-white text-xs font-semibold">
                          Question {qIdx + 1}
                        </span>
                        {q.correct_option !== null ? (
                          <span className="px-2.5 py-0.5 rounded-full bg-[#439775]/20 text-[#2c6e53] text-[11px] font-bold inline-flex items-center gap-1">
                            <Check className="w-3 h-3" />
                            Ans: {String.fromCharCode(65 + q.correct_option)}
                          </span>
                        ) : (
                          <span className="px-2.5 py-0.5 rounded-full bg-[#FFF07C] text-[#0A0A0A] text-[11px] font-bold">
                            Tick correct ans
                          </span>
                        )}
                      </div>
                      {qIdx > 0 && (
                        <button
                          type="button"
                          onClick={() => handleRemoveQuestion(qIdx)}
                          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#FF0F67]/15 hover:bg-[#FF0F67]/25 text-[#FF0F67] text-xs font-semibold cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Remove
                        </button>
                      )}
                    </div>

                    <textarea
                      rows={2}
                      className="w-full bg-white rounded-xl px-4 py-3 text-sm text-[#0A0A0A] placeholder-[#222222]/40 outline-none focus:ring-2 focus:ring-[#454ADE] resize-none select-text"
                      placeholder={`Enter question ${qIdx + 1} text...`}
                      value={q.question_text}
                      onChange={e => handleQuestionTextChange(qIdx, e.target.value)}
                    />

                    <label className="text-[11px] font-bold uppercase text-[#222222]/70 mt-1">
                      Options (Tick the correct answer)
                    </label>
                    <div className="flex flex-col gap-2.5">
                      {q.options.map((opt, optIdx) => {
                        const isCorrect = q.correct_option === optIdx
                        return (
                          <div
                            key={optIdx}
                            className={`flex items-center gap-2.5 rounded-xl p-1.5 transition-all ${
                              isCorrect ? 'bg-[#439775]/15 ring-2 ring-[#439775]' : ''
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handleCorrectOptChange(qIdx, optIdx)}
                              title={`Mark Option ${String.fromCharCode(65 + optIdx)} as correct`}
                              aria-label={`Mark Option ${String.fromCharCode(65 + optIdx)} as correct`}
                              className={`w-9 h-9 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 cursor-pointer transition-all ${
                                isCorrect
                                  ? 'bg-[#439775] text-white shadow-sm'
                                  : 'bg-white text-[#0A0A0A]/70 hover:bg-[#439775]/15 hover:text-[#439775] border border-[#0A0A0A]/15'
                              }`}
                            >
                              {isCorrect ? <Check className="w-4 h-4" /> : String.fromCharCode(65 + optIdx)}
                            </button>
                            <input
                              className="flex-1 bg-white rounded-xl px-4 py-2.5 text-sm text-[#0A0A0A] placeholder-[#222222]/40 outline-none focus:ring-2 focus:ring-[#454ADE] select-text"
                              placeholder={`Option ${String.fromCharCode(65 + optIdx)}`}
                              value={opt}
                              onChange={e => handleOptionChange(qIdx, optIdx, e.target.value)}
                            />
                          </div>
                        )
                      })}
                    </div>
                  </div>
                ))}

                {/* Add Question Button */}
                <button
                  type="button"
                  onClick={handleAddQuestion}
                  disabled={questionList.length >= 200}
                  className="w-full py-3 rounded-full font-semibold text-sm bg-[#454ADE]/15 hover:bg-[#454ADE]/25 text-[#0A0A0A] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  <Plus className="w-4 h-4 text-[#454ADE]" />
                  Add Question ({questionList.length}/200)
                </button>

                {/* Publish Quiz Button */}
                <button
                  type="submit"
                  disabled={creatingQuiz}
                  className="w-full py-3.5 rounded-full font-bold text-sm bg-[#0A0A0A]/90 hover:bg-[#0A0A0A] text-white cursor-pointer disabled:opacity-40 transition-colors"
                >
                  {creatingQuiz
                    ? 'Publishing Quiz...'
                    : `Publish Quiz (${questionList.length} ${questionList.length === 1 ? 'Question' : 'Questions'})`}
                </button>
              </form>

              {/* Manage Live Quizzes & Fix Answer Key + Regenerate Points */}
              <div className="rounded-xl p-5 bg-[#FFF07C]/25 border border-[#0A0A0A]/10 flex flex-col gap-3.5 mt-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="-rotate-1 inline-block px-3.5 py-1 rounded-full bg-[#0A0A0A]/90 text-white text-xs font-semibold mb-1">
                      Manage Live Tests (Edit / Delete)
                    </span>
                    <p className="text-xs text-[#222222]/70 font-medium">
                      Edit answer keys, recalculate student Rs, or delete any test
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={loadExistingQuizzes}
                    disabled={loadingExistingQuizzes}
                    className="px-3.5 py-1.5 rounded-full bg-white/85 hover:bg-white text-[#0A0A0A] text-xs font-semibold cursor-pointer transition-colors"
                  >
                    {loadingExistingQuizzes ? 'Loading...' : 'Refresh'}
                  </button>
                </div>

                {existingQuizzes.length === 0 ? (
                  <p className="text-xs text-[#222222]/60 text-center py-4">No quizzes found.</p>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    {existingQuizzes.map(qz => {
                      const isEditing = editingQuizId === qz.id
                      const isConfirmDel = confirmDeleteQuizId === qz.id
                      const isDeleting = deletingQuizId === qz.id
                      return (
                        <div key={qz.id} className="rounded-xl bg-white/90 p-3.5 flex flex-col gap-3">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-sm font-bold text-[#0A0A0A] truncate">{qz.title}</div>
                              <div className="text-[11px] text-[#222222]/60">
                                {new Date(qz.created_at).toLocaleString()}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleOpenEditQuiz(qz.id)}
                                className="px-3.5 py-1.5 rounded-full bg-[#0A0A0A]/90 hover:bg-[#0A0A0A] text-white text-xs font-bold cursor-pointer shrink-0 transition-colors"
                              >
                                {isEditing ? 'Close' : 'Edit Answers'}
                              </button>
                              {isConfirmDel ? (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={isDeleting}
                                    onClick={() => handleDeleteQuiz(qz.id, qz.title)}
                                    className="px-3 py-1.5 rounded-full bg-[#FF0F67] hover:opacity-90 text-white text-xs font-bold cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
                                  >
                                    {isDeleting ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Confirm'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isDeleting}
                                    onClick={() => setConfirmDeleteQuizId(null)}
                                    className="px-2.5 py-1.5 rounded-full bg-[#f0f0f0] hover:bg-[#e5e5e5] text-[#0A0A0A] text-xs font-semibold cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteQuizId(qz.id)}
                                  title={`Delete ${qz.title}`}
                                  aria-label={`Delete ${qz.title}`}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#FF0F67]/15 hover:bg-[#FF0F67]/25 text-[#FF0F67] text-xs font-bold cursor-pointer transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  Delete
                                </button>
                              )}
                            </div>
                          </div>

                          {isEditing && (
                            <div className="border-t border-[#0A0A0A]/10 pt-3 flex flex-col gap-3">
                              {loadingEditQuestions ? (
                                <div className="py-4 flex items-center justify-center gap-2 text-xs text-[#222222]/60">
                                  <Loader2 className="w-4 h-4 animate-spin" /> Loading questions...
                                </div>
                              ) : (
                                <>
                                  <div className="flex flex-col gap-2.5 max-h-96 overflow-y-auto pr-1">
                                    {editingQuestions.map((eq, idx) => (
                                      <div key={eq.id} className="rounded-xl bg-[#f5f5f5] p-3 flex flex-col gap-2">
                                        <div className="flex items-start justify-between gap-2">
                                          <p className="text-xs font-semibold text-[#0A0A0A]">
                                            <span className="inline-block mr-1.5 px-2 py-0.5 rounded-full bg-[#0A0A0A] text-white text-[10px] font-bold">
                                              Q{idx + 1}
                                            </span>
                                            {eq.question_text}
                                          </p>
                                          <span className="shrink-0 px-2 py-0.5 rounded-full bg-[#439775]/20 text-[#2c6e53] text-[10px] font-bold">
                                            {String.fromCharCode(65 + eq.correct_option)}
                                          </span>
                                        </div>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                          {eq.options.map((optText, oIdx) => {
                                            const active = eq.correct_option === oIdx
                                            return (
                                              <button
                                                key={oIdx}
                                                type="button"
                                                onClick={() =>
                                                  setEditingQuestions(prev =>
                                                    prev.map(item =>
                                                      item.id === eq.id
                                                        ? { ...item, correct_option: oIdx }
                                                        : item
                                                    )
                                                  )
                                                }
                                                className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-xs cursor-pointer transition-all border ${
                                                  active
                                                    ? 'bg-[#439775]/15 border-[#439775] text-[#0A0A0A] font-semibold'
                                                    : 'bg-white border-transparent hover:border-[#0A0A0A]/15 text-[#222222]'
                                                }`}
                                              >
                                                <span
                                                  className={`w-5 h-5 rounded-md flex items-center justify-center text-[10px] font-bold shrink-0 ${
                                                    active
                                                      ? 'bg-[#439775] text-white'
                                                      : 'bg-[#efefef] text-[#0A0A0A]'
                                                  }`}
                                                >
                                                  {active ? <Check className="w-3 h-3" /> : String.fromCharCode(65 + oIdx)}
                                                </span>
                                                <span className="truncate flex-1">{optText}</span>
                                              </button>
                                            )
                                          })}
                                        </div>
                                      </div>
                                    ))}
                                  </div>

                                  <button
                                    type="button"
                                    disabled={savingRegrade}
                                    onClick={handleSaveAnswersAndRegrade}
                                    className="w-full py-2.5 rounded-full font-bold text-xs bg-[#439775] hover:opacity-95 text-white cursor-pointer disabled:opacity-40 transition-opacity"
                                  >
                                    {savingRegrade
                                      ? 'Saving & Regenerating Rs...'
                                      : 'Save Answers & Regenerate Rs'}
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </motion.div>
          )}

          {/* TAB 3: BROADCAST */}
          {currentTab === 'broadcast' && (
            <motion.div
              key="broadcast"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="flex flex-col gap-5 max-w-2xl mx-auto"
            >
              <div>
                <h2 className="text-2xl sm:text-3xl font-semibold text-[#0A0A0A]">Community Chat &amp; Broadcast</h2>
                <p className="text-xs text-[#222222]/60 mt-1">Two-way messages — send announcements and reply to students</p>
              </div>

              <form onSubmit={handleBroadcast} className="flex flex-col gap-3 rounded-xl p-5 bg-[#454ADE]/15">
                <textarea
                  rows={3}
                  className="w-full bg-white rounded-xl p-4 text-sm text-[#0A0A0A] placeholder-[#222222]/40 outline-none focus:ring-2 focus:ring-[#454ADE] resize-none"
                  placeholder="Write an announcement or reply to students..."
                  value={broadcastMsg}
                  onChange={e => setBroadcastMsg(e.target.value)}
                />
                <button
                  type="submit"
                  disabled={broadcasting || !broadcastMsg.trim()}
                  className="py-3 rounded-full font-semibold text-sm bg-[#0A0A0A]/90 hover:bg-[#0A0A0A] text-white cursor-pointer disabled:opacity-40 transition-colors"
                >
                  {broadcasting ? 'Sending...' : 'Send Message'}
                </button>
              </form>

              <div className="flex flex-col gap-3 mt-2">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs uppercase font-bold text-[#222222]/60">Community Messages</h4>
                  {recentMsgs.length > 0 && (
                    <button
                      type="button"
                      onClick={() => refreshAdminCommunity()}
                      className="text-[11px] font-semibold text-[#454ADE] hover:underline cursor-pointer"
                    >
                      Refresh Messages
                    </button>
                  )}
                </div>
                {reactionsFallback && (
                  <div className="rounded-xl px-4 py-2.5 bg-[#FFF07C]/50 border border-[#0A0A0A]/10 text-[11px] font-semibold text-[#0A0A0A]">
                    Shared reactions sync karne ke liye Supabase SQL Editor mein <code className="font-mono">007_community_reactions.sql</code> run karo — abhi sirf local device reactions dikh rahe hain.
                  </div>
                )}
                {recentMsgs.map((m, idx) => (
                  <CommunityMessageCard
                    key={m.id}
                    id={m.id}
                    message={m.message}
                    createdAt={m.created_at}
                    bgClass={idx % 2 === 0 ? 'bg-[#FFF07C]/25' : 'bg-[#f0f0f0]'}
                    senderLabel={formatCommunitySenderLabel(m, profile?.id)}
                    senderRole={m.sender_role}
                    isSelf={Boolean(profile?.id && m.sender_id === profile.id)}
                    reactions={broadcastReactions[m.id] || []}
                    canReact={Boolean(profile?.id)}
                    onToggleReaction={handleAdminToggleReaction}
                    onDelete={handleDeleteBroadcast}
                    deleting={deletingMsgId === m.id}
                  />
                ))}
                {recentMsgs.length === 0 && (
                  <p className="text-xs text-[#222222]/55 text-center py-6 bg-[#f0f0f0] rounded-xl">
                    No messages yet.
                  </p>
                )}
              </div>
            </motion.div>
          )}

          {/* TAB 4: USERS */}
          {currentTab === 'users' && (
            <motion.div
              key="users"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="flex flex-col gap-5 max-w-2xl mx-auto"
            >
              <div>
                <h2 className="text-2xl sm:text-3xl font-semibold text-[#0A0A0A]">User Role Management</h2>
                <p className="text-xs text-[#222222]/60 mt-1">Promote or manage students</p>
              </div>

              <div className="rounded-xl p-6 bg-[#FFF07C]/25 hover:scale-[1.01] hover:rotate-1 hover:shadow-[-6px_6px_32px_8px_rgba(192,192,192,0.25)] transition-all duration-200 ease-in-out flex flex-col gap-3">
                <span className="-rotate-2 w-fit px-3.5 py-1 rounded-full bg-[#0A0A0A]/90 text-white text-xs font-semibold inline-flex items-center gap-2">
                  <UserPlus className="w-3.5 h-3.5 text-[#FFF07C]" /> Promote User to Admin
                </span>
                <div className="flex flex-col sm:flex-row gap-2 mt-2">
                  <input
                    className="flex-1 bg-white rounded-xl px-4 py-2.5 text-sm text-[#0A0A0A] placeholder-[#222222]/40 outline-none focus:ring-2 focus:ring-[#0A0A0A]"
                    placeholder="student@example.com"
                    value={targetEmail}
                    onChange={e => setTargetEmail(e.target.value)}
                  />
                  <button
                    onClick={handleMakeAdmin}
                    disabled={userActionLoading || !targetEmail.trim()}
                    className="px-6 py-2.5 rounded-full font-bold text-xs bg-[#0A0A0A]/90 hover:bg-[#0A0A0A] text-white cursor-pointer disabled:opacity-40 transition-colors"
                  >
                    Promote
                  </button>
                </div>
              </div>

              {/* All Students Directory with Search & Delete */}
              <div className="rounded-xl p-6 bg-[#454ADE]/12 flex flex-col gap-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="-rotate-1 inline-block px-3.5 py-1 rounded-full bg-[#0A0A0A]/90 text-white text-xs font-semibold mb-1.5">
                      All Students ({allStudents.length})
                    </span>
                    <p className="text-xs text-[#222222]/70 font-medium">
                      Search students or delete a user account
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={loadAllStudents}
                    disabled={loadingStudents}
                    className="px-3.5 py-1.5 rounded-full bg-white/85 hover:bg-white text-[#0A0A0A] text-xs font-semibold cursor-pointer transition-colors"
                  >
                    {loadingStudents ? 'Refreshing...' : 'Refresh'}
                  </button>
                </div>

                {/* Search Input */}
                <div className="relative">
                  <Search className="w-4 h-4 text-[#222222]/45 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    placeholder="Search student by name, email, or college..."
                    value={studentSearch}
                    onChange={e => setStudentSearch(e.target.value)}
                    className="w-full bg-white rounded-xl pl-10 pr-9 py-2.5 text-xs sm:text-sm text-[#0A0A0A] placeholder-[#222222]/45 outline-none focus:ring-2 focus:ring-[#454ADE]"
                  />
                  {studentSearch && (
                    <button
                      type="button"
                      onClick={() => setStudentSearch('')}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[#222222]/50 hover:text-[#0A0A0A] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {loadingStudents && allStudents.length === 0 ? (
                  <div className="py-8 flex items-center justify-center gap-2 text-xs text-[#222222]/60">
                    <Loader2 className="w-4 h-4 animate-spin" /> Loading students...
                  </div>
                ) : (() => {
                  const query = studentSearch.trim().toLowerCase()
                  const filtered = allStudents.filter(
                    s =>
                      !query ||
                      s.name.toLowerCase().includes(query) ||
                      s.email.toLowerCase().includes(query) ||
                      (s.college || '').toLowerCase().includes(query)
                  )
                  if (filtered.length === 0) {
                    return (
                      <p className="text-xs text-[#222222]/60 text-center py-6">
                        {query ? `No student matched "${studentSearch.trim()}".` : 'No students found.'}
                      </p>
                    )
                  }
                  return (
                    <div className="flex flex-col gap-2.5 max-h-[460px] overflow-y-auto pr-1">
                      {filtered.map(student => {
                        const isConfirming = confirmDeleteStudentId === student.id
                        const isDeleting = deletingStudentId === student.id
                        return (
                          <div
                            key={student.id}
                            className="rounded-xl p-3.5 bg-white/85 hover:bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 transition-colors"
                          >
                            <div
                              onClick={() => setSelectedStudent(student)}
                              className="min-w-0 cursor-pointer flex-1"
                            >
                              <div className="text-sm font-bold text-[#0A0A0A] truncate">{student.name}</div>
                              <div className="text-xs text-[#222222]/60 truncate">{student.email}</div>
                              {(student.college || student.age || student.phone) && (
                                <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                  {student.college && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#454ADE]/12 text-[#454ADE] text-[10px] font-semibold">
                                      <GraduationCap className="w-3 h-3" />
                                      {student.college}
                                    </span>
                                  )}
                                  {Boolean(student.age) && (
                                    <span className="px-2 py-0.5 rounded-full bg-[#f0f0f0] text-[#222222]/75 text-[10px] font-semibold">
                                      Age: {student.age}
                                    </span>
                                  )}
                                  {student.phone && (
                                    <span className="px-2 py-0.5 rounded-full bg-[#439775]/12 text-[#2c6e53] text-[10px] font-semibold">
                                      {student.phone}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <span className="px-3 py-1 rounded-full bg-[#0A0A0A]/90 text-white text-xs font-bold">
                                {student.total_score} Rs
                              </span>
                              <button
                                type="button"
                                onClick={() => setSelectedStudent(student)}
                                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#454ADE]/15 hover:bg-[#454ADE]/25 text-[#454ADE] text-xs font-bold cursor-pointer transition-colors"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                Attempts
                              </button>
                              {isConfirming ? (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={isDeleting}
                                    onClick={() => handleDeleteStudent(student)}
                                    className="px-3 py-1.5 rounded-full bg-[#FF0F67] hover:opacity-90 text-white text-xs font-bold cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
                                  >
                                    {isDeleting ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Confirm Delete'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isDeleting}
                                    onClick={() => setConfirmDeleteStudentId(null)}
                                    className="px-3 py-1.5 rounded-full bg-[#f0f0f0] hover:bg-[#e5e5e5] text-[#0A0A0A] text-xs font-semibold cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteStudentId(student.id)}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#FF0F67]/15 hover:bg-[#FF0F67]/25 text-[#FF0F67] text-xs font-bold cursor-pointer transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  Delete
                                </button>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )
                })()}
              </div>
            </motion.div>
          )}

          {/* TAB 5: SETTINGS */}
          {currentTab === 'settings' && (
            <motion.div
              key="settings"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="flex flex-col gap-5 max-w-3xl mx-auto pb-8"
            >
              <div>
                <h2 className="text-2xl sm:text-3xl font-semibold text-[#0A0A0A]">Admin Session</h2>
                <p className="text-xs text-[#222222]/60 mt-1">Administrator details &amp; student bonus Rs</p>
              </div>

              <div className="rounded-xl p-6 bg-[#f0f0f0] hover:scale-[1.01] hover:rotate-1 hover:shadow-[-6px_6px_32px_8px_rgba(192,192,192,0.25)] transition-all duration-200 ease-in-out flex flex-col gap-3">
                <div className="text-base text-[#0A0A0A] font-bold">{profile?.name || 'Administrator'}</div>
                <div className="text-xs text-[#222222]/70 font-medium">{profile?.email}</div>
                <span className="-rotate-2 w-fit text-[10px] font-bold uppercase tracking-wider text-white bg-[#0A0A0A]/90 px-3 py-1 rounded-full mt-1">
                  System Admin
                </span>
              </div>

              {/* All Students Bonus Points Section */}
              <div className="rounded-xl p-6 bg-[#439775]/15 flex flex-col gap-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="-rotate-1 inline-block px-3.5 py-1 rounded-full bg-[#0A0A0A]/90 text-white text-xs font-semibold mb-1.5">
                      All Students
                    </span>
                    <p className="text-xs text-[#222222]/70 font-medium">
                      Award bonus Rs manually (e.g. LinkedIn Share verification)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={loadAllStudents}
                    disabled={loadingStudents}
                    className="px-3.5 py-1.5 rounded-full bg-white/85 hover:bg-white text-[#0A0A0A] text-xs font-semibold cursor-pointer transition-colors"
                  >
                    {loadingStudents ? 'Refreshing...' : 'Refresh'}
                  </button>
                </div>

                {/* Search Input in All Students */}
                <div className="relative">
                  <Search className="w-4 h-4 text-[#222222]/45 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    placeholder="Search student by name, email, or college..."
                    value={studentSearch}
                    onChange={e => setStudentSearch(e.target.value)}
                    className="w-full bg-white/90 rounded-xl pl-10 pr-9 py-2.5 text-xs sm:text-sm text-[#0A0A0A] placeholder-[#222222]/45 outline-none focus:ring-2 focus:ring-[#439775]"
                  />
                  {studentSearch && (
                    <button
                      type="button"
                      onClick={() => setStudentSearch('')}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[#222222]/50 hover:text-[#0A0A0A] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {loadingStudents && allStudents.length === 0 ? (
                  <div className="py-8 flex items-center justify-center gap-2 text-xs text-[#222222]/60">
                    <Loader2 className="w-4 h-4 animate-spin" /> Loading students...
                  </div>
                ) : (() => {
                  const query = studentSearch.trim().toLowerCase()
                  const filteredStudents = allStudents.filter(
                    s =>
                      !query ||
                      s.name.toLowerCase().includes(query) ||
                      s.email.toLowerCase().includes(query) ||
                      (s.college || '').toLowerCase().includes(query)
                  )
                  if (filteredStudents.length === 0) {
                    return (
                      <p className="text-xs text-[#222222]/60 text-center py-6">
                        {query ? `No student matched "${studentSearch.trim()}".` : 'No students found.'}
                      </p>
                    )
                  }
                  return (
                  <div className="flex flex-col gap-3">
                    {filteredStudents.map(student => {
                      const custom = customBonusMap[student.id] || { points: '', reason: '' }
                      const linkedInClaimed = student.claimed_reasons.some(
                        r => r.toLowerCase() === 'linkedin share'
                      )
                      const isBusy = awardingId === student.id
                      const isConfirmDel = confirmDeleteStudentId === student.id
                      const isDeleting = deletingStudentId === student.id

                      return (
                        <div
                          key={student.id}
                          className="rounded-xl p-4 bg-white/85 flex flex-col gap-3 transition-all duration-200 hover:shadow-sm"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div
                              onClick={() => setSelectedStudent(student)}
                              className="min-w-0 cursor-pointer flex-1"
                            >
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-sm font-bold text-[#0A0A0A] truncate">{student.name}</span>
                                {student.bonus_total > 0 && (
                                  <span className="px-2 py-0.5 rounded-full bg-[#454ADE]/15 text-[#454ADE] text-[10px] font-bold">
                                    +{student.bonus_total} Rs Bonus
                                  </span>
                                )}
                                {linkedInClaimed && (
                                  <span className="px-2 py-0.5 rounded-full bg-[#3ABFF8]/20 text-[#0A0A0A] text-[10px] font-bold">
                                    LinkedIn Claimed
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-[#222222]/60 truncate">{student.email}</p>
                              {(student.college || student.age || student.phone) && (
                                <div className="flex flex-wrap items-center gap-1.5 mt-1">
                                  {student.college && (
                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#454ADE]/12 text-[#454ADE] text-[10px] font-semibold">
                                      <GraduationCap className="w-3 h-3" />
                                      {student.college}
                                    </span>
                                  )}
                                  {Boolean(student.age) && (
                                    <span className="px-2 py-0.5 rounded-full bg-[#f0f0f0] text-[#222222]/75 text-[10px] font-semibold">
                                      Age: {student.age}
                                    </span>
                                  )}
                                  {student.phone && (
                                    <span className="px-2 py-0.5 rounded-full bg-[#439775]/12 text-[#2c6e53] text-[10px] font-semibold">
                                      {student.phone}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0 mt-1 sm:mt-0">
                              <span className="px-3 py-1.5 rounded-full bg-[#0A0A0A]/90 text-white text-xs font-bold">
                                {student.total_score} Rs
                              </span>
                              <button
                                type="button"
                                onClick={() => setSelectedStudent(student)}
                                className="inline-flex items-center gap-1 px-3.5 py-2 rounded-full bg-[#454ADE]/15 hover:bg-[#454ADE]/25 text-[#454ADE] text-xs font-bold cursor-pointer transition-colors"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                Attempts
                              </button>
                              <button
                                type="button"
                                disabled={isBusy || linkedInClaimed}
                                onClick={() => handleAwardBonus(student, 10, 'LinkedIn Share')}
                                className="px-4 py-2 rounded-full bg-[#439775] hover:opacity-90 text-white text-xs font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed transition-opacity"
                              >
                                {isBusy ? 'Saving...' : linkedInClaimed ? 'LinkedIn +10 Rs Given' : '+10 Rs'}
                              </button>
                              {isConfirmDel ? (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={isDeleting}
                                    onClick={() => handleDeleteStudent(student)}
                                    className="px-3 py-2 rounded-full bg-[#FF0F67] hover:opacity-90 text-white text-xs font-bold cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
                                  >
                                    {isDeleting ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Confirm'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isDeleting}
                                    onClick={() => setConfirmDeleteStudentId(null)}
                                    className="px-2.5 py-2 rounded-full bg-[#f0f0f0] text-[#0A0A0A] text-xs font-semibold cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteStudentId(student.id)}
                                  title="Delete user"
                                  aria-label={`Delete ${student.name}`}
                                  className="w-8 h-8 rounded-full bg-[#FF0F67]/15 hover:bg-[#FF0F67]/25 text-[#FF0F67] flex items-center justify-center cursor-pointer transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Custom Points & Reason Row */}
                          <div className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-[#0A0A0A]/10">
                            <input
                              type="number"
                              min={1}
                              placeholder="Rs"
                              value={custom.points}
                              onChange={e =>
                                setCustomBonusMap(prev => ({
                                  ...prev,
                                  [student.id]: { ...custom, points: e.target.value },
                                }))
                              }
                              className="w-full sm:w-24 bg-[#f0f0f0] rounded-xl px-3 py-2 text-xs text-[#0A0A0A] placeholder-[#222222]/40 outline-none focus:ring-2 focus:ring-[#439775]"
                            />
                            <input
                              type="text"
                              placeholder="Reason (e.g. LinkedIn Share)"
                              value={custom.reason}
                              onChange={e =>
                                setCustomBonusMap(prev => ({
                                  ...prev,
                                  [student.id]: { ...custom, reason: e.target.value },
                                }))
                              }
                              className="flex-1 bg-[#f0f0f0] rounded-xl px-3 py-2 text-xs text-[#0A0A0A] placeholder-[#222222]/40 outline-none focus:ring-2 focus:ring-[#439775]"
                            />
                            <button
                              type="button"
                              disabled={isBusy || !custom.points || Number(custom.points) <= 0}
                              onClick={() =>
                                handleAwardBonus(
                                  student,
                                  parseInt(custom.points, 10),
                                  custom.reason || 'Manual Bonus'
                                )
                              }
                              className="px-4 py-2 rounded-full bg-[#0A0A0A]/90 hover:bg-[#0A0A0A] text-white text-xs font-semibold cursor-pointer disabled:opacity-40 transition-colors"
                            >
                              Award
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                  )
                })()}
              </div>

              <button
                onClick={handleLogout}
                className="w-full py-3.5 rounded-full font-semibold text-sm bg-[#FF0F67]/15 hover:bg-[#FF0F67]/25 text-[#0A0A0A] cursor-pointer transition-colors"
              >
                Logout from Admin Console
              </button>
            </motion.div>
          )}

        </AnimatePresence>
      </main>

      {/* Student Attempts & Profile Manager Modal */}
      {selectedStudent && (
        <AdminStudentModal
          key={selectedStudent.id}
          student={selectedStudent}
          onClose={() => setSelectedStudent(null)}
          onUpdated={async () => {
            await Promise.all([loadAllStudents(), refreshAdminLeaderboard()])
          }}
          showToast={showToast}
        />
      )}

      {/* Floating Pill Bottom Navigation (Phone) */}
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
