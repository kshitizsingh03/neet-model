import { useCallback, useEffect, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import {
  X,
  Plus,
  Minus,
  RotateCcw,
  Loader2,
  GraduationCap,
  CheckCircle2,
  Clock,
  Sparkles,
  Unlock,
  Search,
  AlertCircle,
  RefreshCw,
} from 'lucide-react'
import {
  awardBonusPoints,
  deleteStudentAttempt,
  getStudentQuizAttempts,
  grantExtraAttemptAllActive,
  grantStudentExtraAttempts,
  resetStudentQuizLock,
  type StudentQuizAttemptSummary,
  type StudentWithScores,
} from '@/lib/quiz-backend'

interface AdminStudentModalProps {
  student: StudentWithScores | null
  onClose: () => void
  onUpdated: () => Promise<void> | void
  showToast: (type: 'success' | 'error', text: string) => void
}

export function AdminStudentModal({
  student,
  onClose,
  onUpdated,
  showToast,
}: AdminStudentModalProps) {
  const [rows, setRows] = useState<StudentQuizAttemptSummary[]>([])
  const [migrationReady, setMigrationReady] = useState(true)
  const [loading, setLoading] = useState(false)
  const [busyQuizId, setBusyQuizId] = useState<string | null>(null)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [confirmDeleteAttemptId, setConfirmDeleteAttemptId] = useState<string | null>(null)
  const [deletingAttemptId, setDeletingAttemptId] = useState<string | null>(null)
  const [quizSearch, setQuizSearch] = useState('')
  const [liveScore, setLiveScore] = useState<number>(student?.total_score ?? 0)
  const [liveBonus, setLiveBonus] = useState<number>(student?.bonus_total ?? 0)
  const [bonusPts, setBonusPts] = useState('')
  const [bonusReason, setBonusReason] = useState('')
  const [bonusBusy, setBonusBusy] = useState(false)

  const fetchStudentAttempts = useCallback(async (studentId: string) => {
    setLoading(true)
    try {
      const res = await getStudentQuizAttempts(studentId)
      setRows(res.rows)
      setMigrationReady(res.migrationReady)
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to load student attempts.')
    } finally {
      setLoading(false)
    }
  }, [showToast])

  const loadData = useCallback(() => {
    if (student) {
      fetchStudentAttempts(student.id)
    }
  }, [student, fetchStudentAttempts])

  useEffect(() => {
    if (!student) return
    let active = true
    getStudentQuizAttempts(student.id)
      .then(res => {
        if (!active) return
        setRows(res.rows)
        setMigrationReady(res.migrationReady)
      })
      .catch((err: any) => {
        if (!active) return
        showToast('error', err?.message || 'Failed to load student attempts.')
      })
    return () => {
      active = false
    }
  }, [student, showToast])

  if (!student) return null

  const totalAttemptsTaken = rows.reduce((acc, r) => acc + r.used_attempts, 0)
  const totalExtraGranted = rows.reduce((acc, r) => acc + r.extra_attempts, 0)
  const activeCount = rows.filter(r => r.is_active).length

  const filteredRows = rows.filter(r => {
    const q = quizSearch.trim().toLowerCase()
    return !q || r.quiz_title.toLowerCase().includes(q)
  })

  const handleDeltaAttempt = async (quiz: StudentQuizAttemptSummary, delta: number) => {
    setBusyQuizId(quiz.quiz_id)
    try {
      const res = await grantStudentExtraAttempts(student.id, quiz.quiz_id, delta)
      setRows(prev =>
        prev.map(r =>
          r.quiz_id === quiz.quiz_id
            ? {
                ...r,
                extra_attempts: res.extra_attempts,
                allowed_attempts: res.allowed_attempts,
                remaining_attempts: res.remaining_attempts,
              }
            : r
        )
      )
      showToast(
        'success',
        delta > 0
          ? `Gave +${delta} attempt on "${quiz.quiz_title}" (${res.remaining_attempts} remaining)`
          : `Reduced extra attempts on "${quiz.quiz_title}" (${res.remaining_attempts} remaining)`
      )
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to update attempts.')
    } finally {
      setBusyQuizId(null)
    }
  }

  const handleResetLock = async (quiz: StudentQuizAttemptSummary) => {
    setBusyQuizId(quiz.quiz_id)
    try {
      await resetStudentQuizLock(student.id, quiz.quiz_id)
      showToast('success', `Cleared device lock for ${student.name} on "${quiz.quiz_title}".`)
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to reset device lock.')
    } finally {
      setBusyQuizId(null)
    }
  }

  const handleGrantAllActive = async () => {
    if (activeCount === 0) return showToast('error', 'No active tests found.')
    setBulkBusy(true)
    try {
      const res = await grantExtraAttemptAllActive(student.id, 1)
      await loadData()
      showToast(
        'success',
        `Gave +1 extra attempt on ${res.quizzes_updated} active test(s) for ${student.name}.`
      )
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to grant attempts on active tests.')
    } finally {
      setBulkBusy(false)
    }
  }

  const handleDeleteAttempt = async (quiz: StudentQuizAttemptSummary, attemptId: string) => {
    setDeletingAttemptId(attemptId)
    try {
      const res = await deleteStudentAttempt(attemptId)
      setConfirmDeleteAttemptId(null)
      setLiveScore(res.new_total_score)
      await Promise.all([loadData(), Promise.resolve(onUpdated())])
      showToast(
        'success',
        `Deleted attempt on "${quiz.quiz_title}". Student can re-attempt now (Rs: ${res.new_total_score}).`
      )
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to delete attempt.')
    } finally {
      setDeletingAttemptId(null)
    }
  }

  const handleQuickBonus = async () => {
    const pts = parseInt(bonusPts, 10)
    if (!pts || pts <= 0) return showToast('error', 'Enter Rs amount > 0.')
    setBonusBusy(true)
    try {
      const reason = bonusReason.trim() || 'Manual Bonus'
      const res = await awardBonusPoints(student.id, pts, reason)
      setLiveScore(res.new_total_score)
      setLiveBonus(prev => prev + pts)
      setBonusPts('')
      setBonusReason('')
      await onUpdated()
      showToast('success', `Awarded +${pts} Rs to ${student.name}.`)
    } catch (err: any) {
      showToast('error', err?.message || 'Failed to award Rs.')
    } finally {
      setBonusBusy(false)
    }
  }

  return (
    <AnimatePresence>
      <div
        className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
        onClick={onClose}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 12 }}
          onClick={e => e.stopPropagation()}
          className="w-full max-w-2xl max-h-[90vh] rounded-2xl bg-white shadow-2xl border border-[#0A0A0A]/10 flex flex-col overflow-hidden"
        >
          {/* Header */}
          <div className="p-4 sm:p-5 border-b border-[#0A0A0A]/10 bg-[#454ADE]/8 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-lg sm:text-xl font-bold text-[#0A0A0A] truncate">
                  {student.name}
                </h3>
                <span className="px-2.5 py-0.5 rounded-full bg-[#0A0A0A]/90 text-white text-xs font-bold">
                  {liveScore} Rs
                </span>
                {liveBonus > 0 && (
                  <span className="px-2.5 py-0.5 rounded-full bg-[#454ADE]/15 text-[#454ADE] text-[11px] font-bold">
                    +{liveBonus} Rs Bonus
                  </span>
                )}
              </div>
              <p className="text-xs text-[#222222]/65 truncate mt-0.5">{student.email}</p>
              {(student.college || student.age || student.phone) && (
                <div className="flex flex-wrap items-center gap-1.5 mt-2">
                  {student.college && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white text-[#454ADE] text-[10px] font-semibold border border-[#454ADE]/20">
                      <GraduationCap className="w-3 h-3" />
                      {student.college}
                    </span>
                  )}
                  {Boolean(student.age) && (
                    <span className="px-2 py-0.5 rounded-full bg-white text-[#222222]/75 text-[10px] font-semibold border border-[#0A0A0A]/10">
                      Age: {student.age}
                    </span>
                  )}
                  {student.phone && (
                    <span className="px-2 py-0.5 rounded-full bg-white text-[#2c6e53] text-[10px] font-semibold border border-[#439775]/25">
                      {student.phone}
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={loadData}
                disabled={loading}
                title="Refresh attempts"
                className="w-8 h-8 rounded-full bg-white hover:bg-[#f0f0f0] text-[#0A0A0A] flex items-center justify-center cursor-pointer transition-colors border border-[#0A0A0A]/10"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close student manager"
                className="w-8 h-8 rounded-full bg-[#0A0A0A]/90 hover:bg-[#0A0A0A] text-white flex items-center justify-center cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 flex flex-col gap-4">
            {!migrationReady && (
              <div className="rounded-xl p-3 bg-[#FF0F67]/12 border border-[#FF0F67]/25 flex items-start gap-2.5 text-xs text-[#0A0A0A]">
                <AlertCircle className="w-4 h-4 text-[#FF0F67] shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold">Database migration pending:</span> Run{' '}
                  <code className="px-1.5 py-0.5 rounded bg-white font-mono text-[11px]">
                    supabase_extra_attempts.sql
                  </code>{' '}
                  in Supabase SQL Editor to enable granting extra attempts and resetting attempts.
                </div>
              </div>
            )}

            {/* Quick Summary + Bulk Action */}
            <div className="rounded-xl p-3.5 bg-[#439775]/12 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 text-xs font-semibold text-[#0A0A0A]">
                <span>Tests: {rows.length}</span>
                <span className="text-[#222222]/30">•</span>
                <span>Attempts Taken: {totalAttemptsTaken}</span>
                <span className="text-[#222222]/30">•</span>
                <span className="text-[#454ADE]">Extra Granted: +{totalExtraGranted}</span>
              </div>
              <button
                type="button"
                disabled={bulkBusy || activeCount === 0}
                onClick={handleGrantAllActive}
                className="px-3.5 py-2 rounded-full bg-[#0A0A0A]/90 hover:bg-[#0A0A0A] text-white text-xs font-bold cursor-pointer disabled:opacity-40 inline-flex items-center justify-center gap-1.5 transition-colors shrink-0"
              >
                {bulkBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-[#FFF07C]" />
                )}
                +1 Attempt on All Active ({activeCount})
              </button>
            </div>

            {/* Search Tests */}
            {rows.length > 3 && (
              <div className="relative">
                <Search className="w-4 h-4 text-[#222222]/45 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Filter tests by title..."
                  value={quizSearch}
                  onChange={e => setQuizSearch(e.target.value)}
                  className="w-full bg-[#f0f0f0] rounded-xl pl-10 pr-8 py-2 text-xs text-[#0A0A0A] placeholder-[#222222]/45 outline-none focus:ring-2 focus:ring-[#454ADE]"
                />
                {quizSearch && (
                  <button
                    type="button"
                    onClick={() => setQuizSearch('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#222222]/50 hover:text-[#0A0A0A] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {/* Per-Test Attempt Controls */}
            {loading && rows.length === 0 ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-[#222222]/60">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading tests &amp; attempts...
              </div>
            ) : filteredRows.length === 0 ? (
              <p className="text-xs text-[#222222]/60 text-center py-8">
                {quizSearch.trim() ? `No test matched "${quizSearch.trim()}".` : 'No tests created yet.'}
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                {filteredRows.map(quiz => {
                  const isBusy = busyQuizId === quiz.quiz_id
                  return (
                    <div
                      key={quiz.quiz_id}
                      className="rounded-xl p-3.5 sm:p-4 bg-[#f7f7f9] border border-[#0A0A0A]/8 flex flex-col gap-3"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-bold text-[#0A0A0A]">
                              {quiz.quiz_title}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                quiz.is_active
                                  ? 'bg-[#439775]/18 text-[#2c6e53]'
                                  : 'bg-[#0A0A0A]/10 text-[#222222]/60'
                              }`}
                            >
                              {quiz.is_active ? 'Active' : 'Inactive'}
                            </span>
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-[#222222]/60">
                              <Clock className="w-3 h-3" />
                              {quiz.duration_minutes}m
                            </span>
                          </div>

                          {/* Attempt Counters */}
                          <div className="flex flex-wrap items-center gap-1.5 mt-2">
                            <span className="px-2.5 py-0.5 rounded-full bg-white text-[#0A0A0A] text-[11px] font-semibold border border-[#0A0A0A]/10">
                              Used: {quiz.used_attempts} / {quiz.allowed_attempts}
                            </span>
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                                quiz.remaining_attempts > 0
                                  ? 'bg-[#439775]/20 text-[#2c6e53]'
                                  : 'bg-[#FF0F67]/12 text-[#FF0F67]'
                              }`}
                            >
                              {quiz.remaining_attempts > 0
                                ? `${quiz.remaining_attempts} Attempt Left`
                                : '0 Left'}
                            </span>
                            {quiz.extra_attempts > 0 && (
                              <span className="px-2.5 py-0.5 rounded-full bg-[#454ADE]/15 text-[#454ADE] text-[11px] font-bold">
                                +{quiz.extra_attempts} Extra
                              </span>
                            )}
                            {quiz.best_score !== null && (
                              <span className="px-2.5 py-0.5 rounded-full bg-[#FFF07C]/45 text-[#0A0A0A] text-[11px] font-bold">
                                Best: {quiz.best_score} Rs
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Attempt Action Buttons */}
                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleDeltaAttempt(quiz, 1)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#439775] hover:opacity-90 text-white text-xs font-bold cursor-pointer disabled:opacity-45 transition-opacity"
                          >
                            {isBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Plus className="w-3.5 h-3.5" />
                            )}
                            1 Attempt
                          </button>

                          {quiz.extra_attempts > 0 && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleDeltaAttempt(quiz, -1)}
                              title="Reduce extra attempts by 1"
                              className="inline-flex items-center gap-0.5 px-2.5 py-1.5 rounded-full bg-white hover:bg-[#f0f0f0] text-[#0A0A0A] text-xs font-bold cursor-pointer disabled:opacity-45 border border-[#0A0A0A]/15"
                            >
                              <Minus className="w-3 h-3" />1
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleResetLock(quiz)}
                            title="Clear device browser lock if student got stuck mid-test without submitting"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-white hover:bg-[#f0f0f0] text-[#0A0A0A] text-xs font-semibold cursor-pointer disabled:opacity-45 border border-[#0A0A0A]/15"
                          >
                            <Unlock className="w-3 h-3 text-[#454ADE]" />
                            Unlock
                          </button>
                        </div>
                      </div>

                      {/* Attempt History Rows */}
                      {quiz.attempts.length > 0 && (
                        <div className="border-t border-[#0A0A0A]/8 pt-2.5 flex flex-col gap-1.5">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#222222]/55">
                            Submitted Attempts ({quiz.attempts.length})
                          </span>
                          {quiz.attempts.map((attempt, idx) => {
                            const attemptNumber = quiz.attempts.length - idx
                            const isConfirming = confirmDeleteAttemptId === attempt.id
                            const isDeleting = deletingAttemptId === attempt.id
                            return (
                              <div
                                key={attempt.id}
                                className="rounded-lg px-3 py-2 bg-white border border-[#0A0A0A]/8 flex items-center justify-between gap-2 text-xs"
                              >
                                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                                  <CheckCircle2 className="w-3.5 h-3.5 text-[#439775] shrink-0" />
                                  <span className="font-bold text-[#0A0A0A]">
                                    Attempt #{attemptNumber}
                                  </span>
                                  <span className="px-2 py-0.5 rounded-full bg-[#454ADE]/12 text-[#454ADE] font-bold text-[11px]">
                                    {attempt.score} Rs
                                  </span>
                                  <span className="text-[11px] text-[#222222]/55 truncate">
                                    {new Date(attempt.created_at).toLocaleString()}
                                  </span>
                                </div>

                                {isConfirming ? (
                                  <div className="flex items-center gap-1 shrink-0">
                                    <button
                                      type="button"
                                      disabled={isDeleting}
                                      onClick={() => handleDeleteAttempt(quiz, attempt.id)}
                                      className="px-2.5 py-1 rounded-full bg-[#FF0F67] hover:opacity-90 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50 inline-flex items-center gap-1"
                                    >
                                      {isDeleting ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : (
                                        'Confirm Reset'
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isDeleting}
                                      onClick={() => setConfirmDeleteAttemptId(null)}
                                      className="px-2 py-1 rounded-full bg-[#f0f0f0] text-[#0A0A0A] text-[11px] font-semibold cursor-pointer"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteAttemptId(attempt.id)}
                                    title="Delete this attempt so student can retake cleanly"
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#FF0F67]/12 hover:bg-[#FF0F67]/22 text-[#FF0F67] text-[11px] font-bold cursor-pointer shrink-0 transition-colors"
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    Reset
                                  </button>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            {/* Quick Bonus Rs Section */}
            <div className="rounded-xl p-3.5 bg-[#FFF07C]/25 border border-[#0A0A0A]/8 flex flex-col gap-2">
              <span className="text-xs font-bold text-[#0A0A0A]">Quick Bonus Rs</span>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="number"
                  min={1}
                  placeholder="Rs"
                  value={bonusPts}
                  onChange={e => setBonusPts(e.target.value)}
                  className="w-full sm:w-24 bg-white rounded-xl px-3 py-2 text-xs text-[#0A0A0A] placeholder-[#222222]/40 outline-none focus:ring-2 focus:ring-[#0A0A0A]"
                />
                <input
                  type="text"
                  placeholder="Reason (e.g. LinkedIn Share, Support)"
                  value={bonusReason}
                  onChange={e => setBonusReason(e.target.value)}
                  className="flex-1 bg-white rounded-xl px-3 py-2 text-xs text-[#0A0A0A] placeholder-[#222222]/40 outline-none focus:ring-2 focus:ring-[#0A0A0A]"
                />
                <button
                  type="button"
                  disabled={bonusBusy || !bonusPts || Number(bonusPts) <= 0}
                  onClick={handleQuickBonus}
                  className="px-4 py-2 rounded-full bg-[#0A0A0A]/90 hover:bg-[#0A0A0A] text-white text-xs font-bold cursor-pointer disabled:opacity-40 transition-colors"
                >
                  {bonusBusy ? 'Saving...' : 'Award Rs'}
                </button>
              </div>
            </div>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  )
}
