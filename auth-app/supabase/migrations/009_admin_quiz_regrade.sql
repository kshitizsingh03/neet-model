-- ============================================================
-- MIGRATION 009: Admin-only Quiz Regrade & Score Regeneration
-- Supabase SQL Editor mein run karo
-- ============================================================

CREATE OR REPLACE FUNCTION public.admin_regrade_quiz(p_quiz_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_admin boolean;
  v_attempts_updated integer := 0;
  v_students_updated integer := 0;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin'
  ) INTO v_is_admin;

  IF NOT v_is_admin THEN
    RAISE EXCEPTION 'Access denied: admin role required';
  END IF;

  -- 1. Recompute score for every attempt on this quiz from current questions.correct_option
  WITH recalculated AS (
    SELECT
      a.id AS attempt_id,
      COALESCE((
        SELECT COUNT(*)::integer
        FROM public.questions q
        WHERE q.quiz_id = p_quiz_id
          AND (a.answers ->> q.id::text) IS NOT NULL
          AND (a.answers ->> q.id::text) ~ '^-?\d+$'
          AND (a.answers ->> q.id::text)::integer = q.correct_option
      ), 0) AS new_score
    FROM public.attempts a
    WHERE a.quiz_id = p_quiz_id
  ),
  upd AS (
    UPDATE public.attempts a
    SET score = r.new_score
    FROM recalculated r
    WHERE a.id = r.attempt_id
    RETURNING a.student_id
  )
  SELECT COUNT(*)::integer INTO v_attempts_updated FROM upd;

  -- 2. Recompute profiles.total_score = SUM(attempts.score) + SUM(bonus_points.points)
  WITH affected AS (
    SELECT DISTINCT student_id FROM public.attempts WHERE quiz_id = p_quiz_id
  ),
  totals AS (
    SELECT
      p.id AS student_id,
      COALESCE((SELECT SUM(a.score) FROM public.attempts a WHERE a.student_id = p.id), 0)
      + COALESCE((SELECT SUM(b.points) FROM public.bonus_points b WHERE b.student_id = p.id), 0) AS new_total
    FROM public.profiles p
    INNER JOIN affected af ON af.student_id = p.id
  ),
  prof_upd AS (
    UPDATE public.profiles p
    SET total_score = t.new_total
    FROM totals t
    WHERE p.id = t.student_id
    RETURNING p.id
  )
  SELECT COUNT(*)::integer INTO v_students_updated FROM prof_upd;

  RETURN jsonb_build_object(
    'success', true,
    'quiz_id', p_quiz_id,
    'attempts_regraded', v_attempts_updated,
    'students_updated', v_students_updated
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_regrade_quiz(uuid) TO authenticated;
