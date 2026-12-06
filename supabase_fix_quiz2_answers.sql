-- =====================================================================
-- ONE-CLICK FIX FOR QUIZ 2 (Q7 -> B, Q14 -> C) + REGENERATE ALL POINTS
-- Supabase SQL Editor mein paste karke RUN karo
-- =====================================================================

-- 1. Fix Question 7 ("What is a digital wallet used for?") -> Option B (index 1)
UPDATE public.questions
SET correct_option = 1
WHERE id = '19b3fedb-26cc-4e08-8f9d-8d3c756e63a6'
  AND quiz_id = '9aaa2811-8367-4832-8ba2-b7ab4c56f0d8';

-- 2. Fix Question 14 ("Which one is an example of artificial intelligence?") -> Option C (index 2)
UPDATE public.questions
SET correct_option = 2
WHERE id = '7aa7cdde-da82-46cc-bc16-b909b08e3a4a'
  AND quiz_id = '9aaa2811-8367-4832-8ba2-b7ab4c56f0d8';

-- 3. Recalculate every student's attempt score for Quiz 2
WITH recalculated AS (
  SELECT
    a.id AS attempt_id,
    COALESCE((
      SELECT COUNT(*)::integer
      FROM public.questions q
      WHERE q.quiz_id = '9aaa2811-8367-4832-8ba2-b7ab4c56f0d8'
        AND (a.answers ->> q.id::text) IS NOT NULL
        AND (a.answers ->> q.id::text) ~ '^-?\d+$'
        AND (a.answers ->> q.id::text)::integer = q.correct_option
    ), 0) AS new_score
  FROM public.attempts a
  WHERE a.quiz_id = '9aaa2811-8367-4832-8ba2-b7ab4c56f0d8'
)
UPDATE public.attempts a
SET score = r.new_score
FROM recalculated r
WHERE a.id = r.attempt_id;

-- 4. Regenerate profiles.total_score for all students who attempted Quiz 2
WITH affected AS (
  SELECT DISTINCT student_id
  FROM public.attempts
  WHERE quiz_id = '9aaa2811-8367-4832-8ba2-b7ab4c56f0d8'
),
totals AS (
  SELECT
    p.id AS student_id,
    COALESCE((SELECT SUM(a.score) FROM public.attempts a WHERE a.student_id = p.id), 0)
    + COALESCE((SELECT SUM(b.points) FROM public.bonus_points b WHERE b.student_id = p.id), 0) AS new_total
  FROM public.profiles p
  INNER JOIN affected af ON af.student_id = p.id
)
UPDATE public.profiles p
SET total_score = t.new_total
FROM totals t
WHERE p.id = t.student_id;

-- 5. Also install admin_regrade_quiz RPC so Admin Portal can regrade any quiz directly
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
