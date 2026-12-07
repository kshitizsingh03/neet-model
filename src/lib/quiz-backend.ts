import { supabase } from '@/lib/supabase'

export interface QuizScheduleStatus {
  is_active: boolean
  current_ist_time: string
  window_start: string
  window_end: string
  today_window_end: string
}

export interface StartQuizAttemptResult {
  allowed: boolean
  reason?: string
  quiz_id?: string
  attempt_number?: number
  used_attempts?: number
  allowed_attempts?: number
  remaining_attempts?: number
  server_now?: string
  effective_end_time?: string
  today_window_end?: string
  remaining_seconds?: number
  window_start?: string
  window_end?: string
  current_ist_time?: string
}

export interface DelayedSubmitResult {
  attempt_id: string
  submitted?: boolean
  already_submitted?: boolean
  result_revealed?: boolean
  reveal_at?: string
  message: string
}

export interface AttemptResultResponse {
  available: boolean
  status: 'revealed' | 'not_yet_available' | 'not_found'
  reveal_at?: string
  message?: string
  attempt_id?: string
  quiz_id?: string
  score?: number
  total_questions?: number
  answers?: Record<string, number>
  review?: Array<{
    id: string
    question_text: string
    options: string[]
    correct_option: number
    selected_option: number | null
  }>
}

export interface WeeklyRankedStudent {
  student_id: string
  name: string
  weekly_score: number
  rank: number
}

/**
 * Admin-only: Update daily quiz window (e.g. '18:00:00', '18:25:00').
 */
export async function updateQuizWindow(startTime: string, endTime: string) {
  const { data, error } = await supabase.rpc('update_quiz_window', {
    p_window_start: startTime,
    p_window_end: endTime,
  })
  if (error) throw error
  return data as { success: boolean; window_start: string; window_end: string }
}

/**
 * Check if current server time (IST) is within quiz_schedule window_start and window_end.
 */
export async function isQuizCurrentlyActive(): Promise<QuizScheduleStatus> {
  const { data, error } = await supabase.rpc('is_quiz_currently_active')
  if (error) throw error
  return data as QuizScheduleStatus
}

/**
 * Server-side start attempt: calculates hard effective_end_time = MIN(now + duration, window_end).
 */
export async function startQuizAttempt(quizId: string): Promise<StartQuizAttemptResult> {
  const { data, error } = await supabase.rpc('start_quiz_attempt', {
    p_quiz_id: quizId,
  })
  if (error) throw error
  return data as StartQuizAttemptResult
}

/**
 * Delayed result submission: calculates & stores score server-side without revealing score before window_end.
 */
export async function submitQuizAttemptDelayed(
  quizId: string,
  answers: Record<string, number>
): Promise<DelayedSubmitResult> {
  const { data, error } = await supabase.rpc('submit_quiz_attempt_delayed', {
    p_quiz_id: quizId,
    p_answers: answers,
  })
  if (error) throw error
  return data as DelayedSubmitResult
}

/**
 * Fetch attempt result only if current IST time >= window_end; otherwise returns not_yet_available.
 */
export async function getAttemptResult(attemptId: string): Promise<AttemptResultResponse> {
  const { data, error } = await supabase.rpc('get_attempt_result', {
    p_attempt_id: attemptId,
  })
  if (error) throw error
  return data as AttemptResultResponse
}

/**
 * Weekly Top 3 Leaderboard (auto-resets every Monday IST via date_trunc('week', ...)).
 */
export async function getWeeklyLeaderboard(): Promise<WeeklyRankedStudent[]> {
  const { data, error } = await supabase.rpc('get_weekly_leaderboard')
  if (error) throw error
  return (data || []).map((row: any) => ({
    student_id: row.student_id,
    name: row.name || 'Student',
    weekly_score: Number(row.weekly_score ?? 0),
    rank: Number(row.rank ?? 1),
  }))
}

/**
 * Get current student's weekly rank and score (even if outside Top 3).
 */
export async function getMyWeeklyRank(studentId: string): Promise<WeeklyRankedStudent | null> {
  if (!studentId) return null
  const { data, error } = await supabase.rpc('get_my_weekly_rank', {
    p_student_id: studentId,
  })
  if (error) throw error
  if (!Array.isArray(data) || data.length === 0) return null
  const row = data[0]
  return {
    student_id: row.student_id,
    name: row.name || 'Student',
    weekly_score: Number(row.weekly_score ?? 0),
    rank: Number(row.rank ?? 1),
  }
}

export interface StudentWithScores {
  id: string
  name: string
  email: string
  college?: string
  age?: number | null
  phone?: string
  total_score: number
  bonus_total: number
  claimed_reasons: string[]
}

/**
 * Admin-only: Award manual bonus points to a student (trigger updates profiles.total_score).
 */
export async function awardBonusPoints(
  studentId: string,
  points: number,
  reason: string
): Promise<{ success: boolean; student_id: string; points_awarded: number; new_total_score: number }> {
  const { data, error } = await supabase.rpc('award_bonus_points', {
    p_student_id: studentId,
    p_points: points,
    p_reason: reason,
  })
  if (error) throw error
  return data as { success: boolean; student_id: string; points_awarded: number; new_total_score: number }
}

/**
 * Admin-only: Get all students with their total_score, total bonus_points, and claimed reasons.
 */
export async function getAllStudentsWithScores(): Promise<StudentWithScores[]> {
  const [{ data, error }, { data: profileExtras }] = await Promise.all([
    supabase.rpc('get_all_students_with_scores'),
    supabase.from('profiles').select('id, college, age, phone').eq('role', 'student'),
  ])
  if (error) throw error

  const extrasMap = new Map<string, { college?: string; age?: number | null; phone?: string }>()
  for (const p of profileExtras || []) {
    extrasMap.set(p.id, {
      college: p.college || '',
      age: p.age ?? null,
      phone: p.phone || '',
    })
  }

  return (data || []).map((row: any) => {
    const extra = extrasMap.get(row.id)
    return {
      id: row.id,
      name: row.name || 'Student',
      email: row.email || '',
      college: extra?.college || '',
      age: extra?.age ?? null,
      phone: extra?.phone || '',
      total_score: Number(row.total_score ?? 0),
      bonus_total: Number(row.bonus_total ?? 0),
      claimed_reasons: Array.isArray(row.claimed_reasons) ? row.claimed_reasons : [],
    }
  })
}

/**
 * Admin-only: Delete a student user (uses admin_delete_student RPC, with profiles DELETE fallback).
 */
export async function deleteStudentAccount(studentId: string): Promise<void> {
  const { error: rpcError } = await supabase.rpc('admin_delete_student', {
    p_student_id: studentId,
  })

  if (!rpcError) return

  const isMissingRpc =
    rpcError.code === 'PGRST202' ||
    rpcError.code === '42883' ||
    rpcError.message?.toLowerCase().includes('admin_delete_student')

  if (!isMissingRpc) {
    throw rpcError
  }

  const { data: deletedRows, error: delError } = await supabase
    .from('profiles')
    .delete()
    .eq('id', studentId)
    .select('id')

  if (delError) throw delError
  if (!deletedRows || deletedRows.length === 0) {
    throw new Error('Delete blocked by database policy. Run migration 008_admin_delete_policies.sql in Supabase.')
  }
}

/**
 * Admin-only: Recalculate attempts.score and profiles.total_score for a quiz after fixing answer keys.
 */
export async function regradeQuizAttempts(quizId: string): Promise<{
  success: boolean
  quiz_id: string
  attempts_regraded: number
  students_updated: number
}> {
  const { data, error } = await supabase.rpc('admin_regrade_quiz', {
    p_quiz_id: quizId,
  })
  if (error) throw error
  return data as {
    success: boolean
    quiz_id: string
    attempts_regraded: number
    students_updated: number
  }
}

export interface StudentAttemptRecord {
  id: string
  score: number
  created_at: string
  result_revealed: boolean
}

export interface StudentQuizAttemptSummary {
  quiz_id: string
  quiz_title: string
  is_active: boolean
  duration_minutes: number
  quiz_created_at: string
  used_attempts: number
  extra_attempts: number
  allowed_attempts: number
  remaining_attempts: number
  last_reset_at: string | null
  note: string | null
  best_score: number | null
  attempts: StudentAttemptRecord[]
}

const isMissingExtraAttemptsMigration = (err: any) => {
  const msg = String(err?.message || '').toLowerCase()
  return (
    err?.code === 'PGRST202' ||
    err?.code === '42883' ||
    err?.code === '42P01' ||
    msg.includes('quiz_attempt_grants') ||
    msg.includes('admin_get_student_quiz_attempts') ||
    msg.includes('admin_grant_extra_attempts') ||
    msg.includes('admin_delete_student_attempt') ||
    msg.includes('admin_reset_student_quiz_lock') ||
    msg.includes('admin_grant_extra_attempt_all_active')
  )
}

function formatMigrationError(err: any): Error {
  if (isMissingExtraAttemptsMigration(err)) {
    return new Error(
      'Database update required: Run supabase_extra_attempts.sql in Supabase SQL Editor first.'
    )
  }
  return err instanceof Error ? err : new Error(err?.message || 'Operation failed.')
}

/**
 * Admin-only: Fetch all quizzes with a student's attempt counts, extra attempts, and attempt history.
 */
export async function getStudentQuizAttempts(
  studentId: string
): Promise<{ rows: StudentQuizAttemptSummary[]; migrationReady: boolean }> {
  const { data, error } = await supabase.rpc('admin_get_student_quiz_attempts', {
    p_student_id: studentId,
  })

  if (!error) {
    const rows: StudentQuizAttemptSummary[] = (data || []).map((row: any) => ({
      quiz_id: row.quiz_id,
      quiz_title: row.quiz_title || 'Untitled Test',
      is_active: Boolean(row.is_active),
      duration_minutes: Number(row.duration_minutes ?? 8),
      quiz_created_at: row.quiz_created_at,
      used_attempts: Number(row.used_attempts ?? 0),
      extra_attempts: Number(row.extra_attempts ?? 0),
      allowed_attempts: Number(row.allowed_attempts ?? 1),
      remaining_attempts: Number(row.remaining_attempts ?? 0),
      last_reset_at: row.last_reset_at ?? null,
      note: row.note ?? null,
      best_score: row.best_score !== null && row.best_score !== undefined ? Number(row.best_score) : null,
      attempts: Array.isArray(row.attempts)
        ? row.attempts.map((a: any) => ({
            id: a.id,
            score: Number(a.score ?? 0),
            created_at: a.created_at,
            result_revealed: Boolean(a.result_revealed),
          }))
        : [],
    }))
    return { rows, migrationReady: true }
  }

  if (!isMissingExtraAttemptsMigration(error)) {
    throw error
  }

  // Fallback read-only preview if supabase_extra_attempts.sql hasn't been run yet
  const [{ data: quizzes, error: qErr }, { data: attempts, error: aErr }] = await Promise.all([
    supabase
      .from('quizzes')
      .select('id, title, is_active, duration_minutes, created_at')
      .order('created_at', { ascending: false }),
    supabase
      .from('attempts')
      .select('id, quiz_id, score, created_at, result_revealed')
      .eq('student_id', studentId)
      .order('created_at', { ascending: false }),
  ])

  if (qErr) throw qErr
  if (aErr) throw aErr

  const attemptsByQuiz = new Map<string, StudentAttemptRecord[]>()
  for (const a of attempts || []) {
    const list = attemptsByQuiz.get(a.quiz_id) || []
    list.push({
      id: a.id,
      score: Number(a.score ?? 0),
      created_at: a.created_at,
      result_revealed: Boolean(a.result_revealed),
    })
    attemptsByQuiz.set(a.quiz_id, list)
  }

  const rows: StudentQuizAttemptSummary[] = (quizzes || []).map((q: any) => {
    const list = attemptsByQuiz.get(q.id) || []
    const best = list.length > 0 ? Math.max(...list.map(item => item.score)) : null
    return {
      quiz_id: q.id,
      quiz_title: q.title || 'Untitled Test',
      is_active: Boolean(q.is_active),
      duration_minutes: Number(q.duration_minutes ?? 8),
      quiz_created_at: q.created_at,
      used_attempts: list.length,
      extra_attempts: 0,
      allowed_attempts: 1,
      remaining_attempts: Math.max(0, 1 - list.length),
      last_reset_at: null,
      note: null,
      best_score: best,
      attempts: list,
    }
  })

  return { rows, migrationReady: false }
}

/**
 * Admin-only: Grant (+delta) or reduce (-delta) extra attempts for a student on a specific quiz.
 */
export async function grantStudentExtraAttempts(
  studentId: string,
  quizId: string,
  delta = 1,
  note?: string
): Promise<{
  success: boolean
  extra_attempts: number
  used_attempts: number
  allowed_attempts: number
  remaining_attempts: number
}> {
  const { data, error } = await supabase.rpc('admin_grant_extra_attempts', {
    p_student_id: studentId,
    p_quiz_id: quizId,
    p_delta: delta,
    p_note: note || null,
  })
  if (error) throw formatMigrationError(error)
  return data as {
    success: boolean
    extra_attempts: number
    used_attempts: number
    allowed_attempts: number
    remaining_attempts: number
  }
}

/**
 * Admin-only: Clear a student's device lock for a quiz without adding an extra attempt.
 */
export async function resetStudentQuizLock(studentId: string, quizId: string): Promise<void> {
  const { error } = await supabase.rpc('admin_reset_student_quiz_lock', {
    p_student_id: studentId,
    p_quiz_id: quizId,
  })
  if (error) throw formatMigrationError(error)
}

/**
 * Admin-only: Delete a specific attempt row for a student and recalculate their total_score.
 */
export async function deleteStudentAttempt(attemptId: string): Promise<{
  success: boolean
  new_total_score: number
}> {
  const { data, error } = await supabase.rpc('admin_delete_student_attempt', {
    p_attempt_id: attemptId,
  })
  if (error) throw formatMigrationError(error)
  return data as { success: boolean; new_total_score: number }
}

/**
 * Admin-only: Grant +delta extra attempt on all active quizzes for a student.
 */
export async function grantExtraAttemptAllActive(
  studentId: string,
  delta = 1
): Promise<{ success: boolean; quizzes_updated: number }> {
  const { data, error } = await supabase.rpc('admin_grant_extra_attempt_all_active', {
    p_student_id: studentId,
    p_delta: delta,
  })
  if (error) throw formatMigrationError(error)
  return data as { success: boolean; quizzes_updated: number }
}
