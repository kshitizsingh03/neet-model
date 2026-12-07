-- =====================================================================
-- STUDENT EXTRA ATTEMPTS & ATTEMPT MANAGEMENT MIGRATION
-- Supabase SQL Editor mein paste karke RUN karo
-- =====================================================================

-- 1. Table to store admin-granted extra attempts & device lock resets per student per quiz
CREATE TABLE IF NOT EXISTS public.quiz_attempt_grants (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id     uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  quiz_id        uuid NOT NULL REFERENCES public.quizzes(id) ON DELETE CASCADE,
  extra_attempts integer NOT NULL DEFAULT 0 CHECK (extra_attempts >= 0),
  last_reset_at  timestamptz,
  granted_by     uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  note           text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (student_id, quiz_id)
);

CREATE INDEX IF NOT EXISTS idx_quiz_attempt_grants_student
  ON public.quiz_attempt_grants(student_id);

ALTER TABLE public.quiz_attempt_grants ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "quiz_attempt_grants_admin_all"    ON public.quiz_attempt_grants;
DROP POLICY IF EXISTS "quiz_attempt_grants_student_read" ON public.quiz_attempt_grants;

CREATE POLICY "quiz_attempt_grants_admin_all"
  ON public.quiz_attempt_grants FOR ALL
  USING (public.get_my_role() = 'admin')
  WITH CHECK (public.get_my_role() = 'admin');

CREATE POLICY "quiz_attempt_grants_student_read"
  ON public.quiz_attempt_grants FOR SELECT
  USING (auth.uid() = student_id);

-- Allow admins to delete individual student attempts (e.g., reset an accidental attempt)
DROP POLICY IF EXISTS "attempts_admin_delete" ON public.attempts;
CREATE POLICY "attempts_admin_delete"
  ON public.attempts FOR DELETE
  USING (public.get_my_role() = 'admin');

-- 2. Recalculate student total_score using BEST score per quiz + all bonus_points
--    Prevents double-counting points when a student takes multiple attempts on the same quiz.
CREATE OR REPLACE FUNCTION public.recalculate_student_total_score(p_student_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_new_total integer := 0;
BEGIN
  SELECT
    COALESCE((
      SELECT SUM(best_per_quiz.max_score)::integer
      FROM (
        SELECT MAX(a.score) AS max_score
        FROM public.attempts a
        WHERE a.student_id = p_student_id
        GROUP BY a.quiz_id
      ) best_per_quiz
    ), 0)
    + COALESCE((
      SELECT SUM(b.points)::integer
      FROM public.bonus_points b
      WHERE b.student_id = p_student_id
    ), 0)
  INTO v_new_total;

  UPDATE public.profiles
  SET total_score = v_new_total
  WHERE id = p_student_id;

  RETURN v_new_total;
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_total_score_on_attempt()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.recalculate_student_total_score(COALESCE(NEW.student_id, OLD.student_id));
  RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_increment_total_score ON public.attempts;
CREATE TRIGGER trg_increment_total_score
  AFTER INSERT OR UPDATE OR DELETE ON public.attempts
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_total_score_on_attempt();

-- Update weekly leaderboard helpers so multiple attempts on the same quiz count best score per quiz
CREATE OR REPLACE FUNCTION public.get_weekly_leaderboard()
RETURNS TABLE(student_id uuid, name text, weekly_score bigint, rank bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH week_start AS (
    SELECT (date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata') AS ts
  ),
  attempt_scores AS (
    SELECT per_quiz.student_id, COALESCE(SUM(per_quiz.quiz_best), 0)::bigint AS pts
    FROM (
      SELECT a.student_id, a.quiz_id, MAX(a.score) AS quiz_best
      FROM public.attempts a, week_start ws
      WHERE a.created_at >= ws.ts
      GROUP BY a.student_id, a.quiz_id
    ) per_quiz
    GROUP BY per_quiz.student_id
  ),
  bonus_scores AS (
    SELECT b.student_id, COALESCE(SUM(b.points), 0)::bigint AS pts
    FROM public.bonus_points b, week_start ws
    WHERE b.created_at >= ws.ts
    GROUP BY b.student_id
  )
  SELECT
    p.id AS student_id,
    COALESCE(NULLIF(TRIM(p.name), ''), split_part(p.email, '@', 1), 'Student') AS name,
    (COALESCE(att.pts, 0) + COALESCE(bon.pts, 0))::bigint AS weekly_score,
    RANK() OVER (ORDER BY (COALESCE(att.pts, 0) + COALESCE(bon.pts, 0)) DESC) AS rank
  FROM public.profiles p
  LEFT JOIN attempt_scores att ON att.student_id = p.id
  LEFT JOIN bonus_scores bon ON bon.student_id = p.id
  WHERE p.role = 'student'
  ORDER BY weekly_score DESC, p.created_at ASC
  LIMIT 3;
$$;

CREATE OR REPLACE FUNCTION public.get_my_weekly_rank(p_student_id uuid)
RETURNS TABLE(student_id uuid, name text, weekly_score bigint, rank bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH week_start AS (
    SELECT (date_trunc('week', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata') AS ts
  ),
  attempt_scores AS (
    SELECT per_quiz.student_id, COALESCE(SUM(per_quiz.quiz_best), 0)::bigint AS pts
    FROM (
      SELECT a.student_id, a.quiz_id, MAX(a.score) AS quiz_best
      FROM public.attempts a, week_start ws
      WHERE a.created_at >= ws.ts
      GROUP BY a.student_id, a.quiz_id
    ) per_quiz
    GROUP BY per_quiz.student_id
  ),
  bonus_scores AS (
    SELECT b.student_id, COALESCE(SUM(b.points), 0)::bigint AS pts
    FROM public.bonus_points b, week_start ws
    WHERE b.created_at >= ws.ts
    GROUP BY b.student_id
  ),
  weekly_ranked AS (
    SELECT
      p.id AS student_id,
      COALESCE(NULLIF(TRIM(p.name), ''), split_part(p.email, '@', 1), 'Student') AS name,
      (COALESCE(att.pts, 0) + COALESCE(bon.pts, 0))::bigint AS weekly_score,
      RANK() OVER (ORDER BY (COALESCE(att.pts, 0) + COALESCE(bon.pts, 0)) DESC) AS rank
    FROM public.profiles p
    LEFT JOIN attempt_scores att ON att.student_id = p.id
    LEFT JOIN bonus_scores bon ON bon.student_id = p.id
    WHERE p.role = 'student'
  )
  SELECT wr.student_id, wr.name, wr.weekly_score, wr.rank
  FROM weekly_ranked wr
  WHERE wr.student_id = p_student_id;
$$;

-- Update admin_regrade_quiz to also use best score per quiz
CREATE OR REPLACE FUNCTION public.admin_regrade_quiz(p_quiz_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_attempts_updated integer := 0;
  v_students_updated integer := 0;
  v_student_id uuid;
BEGIN
  IF public.get_my_role() <> 'admin' THEN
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

  FOR v_student_id IN
    SELECT DISTINCT student_id FROM public.attempts WHERE quiz_id = p_quiz_id
  LOOP
    PERFORM public.recalculate_student_total_score(v_student_id);
    v_students_updated := v_students_updated + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'quiz_id', p_quiz_id,
    'attempts_regraded', v_attempts_updated,
    'students_updated', v_students_updated
  );
END;
$$;

-- 3. Update start_quiz_attempt & submit_quiz_attempt_delayed to respect extra_attempts
CREATE OR REPLACE FUNCTION public.start_quiz_attempt(p_quiz_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_duration integer;
  v_is_active boolean;
  v_effective_end timestamptz;
  v_used_attempts integer := 0;
  v_extra_attempts integer := 0;
  v_allowed_attempts integer := 1;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'Authentication required');
  END IF;

  SELECT COUNT(*)::integer
  INTO v_used_attempts
  FROM public.attempts
  WHERE student_id = v_user_id AND quiz_id = p_quiz_id;

  SELECT COALESCE(extra_attempts, 0)
  INTO v_extra_attempts
  FROM public.quiz_attempt_grants
  WHERE student_id = v_user_id AND quiz_id = p_quiz_id;

  v_allowed_attempts := 1 + COALESCE(v_extra_attempts, 0);

  IF v_used_attempts >= v_allowed_attempts THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'Quiz already attempted',
      'used_attempts', v_used_attempts,
      'allowed_attempts', v_allowed_attempts,
      'remaining_attempts', 0
    );
  END IF;

  SELECT duration_minutes, is_active
  INTO v_duration, v_is_active
  FROM public.quizzes
  WHERE id = p_quiz_id;

  IF NOT FOUND OR NOT v_is_active THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'Quiz is not active');
  END IF;

  v_effective_end := now() + make_interval(mins => COALESCE(v_duration, 8));

  RETURN jsonb_build_object(
    'allowed', true,
    'quiz_id', p_quiz_id,
    'attempt_number', v_used_attempts + 1,
    'used_attempts', v_used_attempts,
    'allowed_attempts', v_allowed_attempts,
    'remaining_attempts', v_allowed_attempts - v_used_attempts,
    'server_now', now(),
    'effective_end_time', v_effective_end,
    'remaining_seconds', GREATEST(0, floor(extract(epoch FROM (v_effective_end - now())))::integer)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.submit_quiz_attempt_delayed(
  p_quiz_id uuid,
  p_answers jsonb DEFAULT '{}'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_score integer := 0;
  v_attempt_id uuid;
  v_used_attempts integer := 0;
  v_extra_attempts integer := 0;
  v_allowed_attempts integer := 1;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  SELECT COUNT(*)::integer
  INTO v_used_attempts
  FROM public.attempts
  WHERE student_id = v_user_id AND quiz_id = p_quiz_id;

  SELECT COALESCE(extra_attempts, 0)
  INTO v_extra_attempts
  FROM public.quiz_attempt_grants
  WHERE student_id = v_user_id AND quiz_id = p_quiz_id;

  v_allowed_attempts := 1 + COALESCE(v_extra_attempts, 0);

  IF v_used_attempts >= v_allowed_attempts THEN
    SELECT id INTO v_attempt_id
    FROM public.attempts
    WHERE student_id = v_user_id AND quiz_id = p_quiz_id
    ORDER BY created_at DESC
    LIMIT 1;

    RETURN jsonb_build_object(
      'attempt_id', v_attempt_id,
      'already_submitted', true,
      'result_revealed', true,
      'message', 'Quiz already submitted.'
    );
  END IF;

  SELECT COUNT(*)::integer
  INTO v_score
  FROM public.questions q
  WHERE q.quiz_id = p_quiz_id
    AND (p_answers ->> q.id::text) IS NOT NULL
    AND (p_answers ->> q.id::text) ~ '^-?\d+$'
    AND (p_answers ->> q.id::text)::integer = q.correct_option;

  INSERT INTO public.attempts (student_id, quiz_id, score, answers, result_revealed)
  VALUES (v_user_id, p_quiz_id, v_score, COALESCE(p_answers, '{}'::jsonb), true)
  RETURNING id INTO v_attempt_id;

  RETURN jsonb_build_object(
    'attempt_id', v_attempt_id,
    'submitted', true,
    'result_revealed', true,
    'message', 'Submitted successfully.'
  );
END;
$$;

-- 4. Admin RPCs for viewing & managing a student's quiz attempts
CREATE OR REPLACE FUNCTION public.admin_get_student_quiz_attempts(p_student_id uuid)
RETURNS TABLE (
  quiz_id uuid,
  quiz_title text,
  is_active boolean,
  duration_minutes integer,
  quiz_created_at timestamptz,
  used_attempts integer,
  extra_attempts integer,
  allowed_attempts integer,
  remaining_attempts integer,
  last_reset_at timestamptz,
  note text,
  best_score integer,
  attempts jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.get_my_role() <> 'admin' THEN
    RAISE EXCEPTION 'Access denied: admin role required';
  END IF;

  RETURN QUERY
  SELECT
    q.id AS quiz_id,
    q.title AS quiz_title,
    q.is_active,
    q.duration_minutes,
    q.created_at AS quiz_created_at,
    COALESCE(att.cnt, 0)::integer AS used_attempts,
    COALESCE(g.extra_attempts, 0)::integer AS extra_attempts,
    (1 + COALESCE(g.extra_attempts, 0))::integer AS allowed_attempts,
    GREATEST(0, (1 + COALESCE(g.extra_attempts, 0)) - COALESCE(att.cnt, 0))::integer AS remaining_attempts,
    g.last_reset_at,
    g.note,
    att.best_score,
    COALESCE(att.attempt_list, '[]'::jsonb) AS attempts
  FROM public.quizzes q
  LEFT JOIN public.quiz_attempt_grants g
    ON g.quiz_id = q.id AND g.student_id = p_student_id
  LEFT JOIN LATERAL (
    SELECT
      COUNT(*)::integer AS cnt,
      MAX(a.score)::integer AS best_score,
      jsonb_agg(
        jsonb_build_object(
          'id', a.id,
          'score', a.score,
          'created_at', a.created_at,
          'result_revealed', a.result_revealed
        )
        ORDER BY a.created_at DESC
      ) AS attempt_list
    FROM public.attempts a
    WHERE a.quiz_id = q.id AND a.student_id = p_student_id
  ) att ON true
  ORDER BY q.created_at DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_grant_extra_attempts(
  p_student_id uuid,
  p_quiz_id uuid,
  p_delta integer DEFAULT 1,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_extra integer := 0;
  v_used integer := 0;
  v_reset_at timestamptz;
BEGIN
  IF public.get_my_role() <> 'admin' THEN
    RAISE EXCEPTION 'Access denied: admin role required';
  END IF;

  INSERT INTO public.quiz_attempt_grants (
    student_id, quiz_id, extra_attempts, last_reset_at, granted_by, note, updated_at
  )
  VALUES (
    p_student_id,
    p_quiz_id,
    GREATEST(0, COALESCE(p_delta, 1)),
    CASE WHEN COALESCE(p_delta, 1) > 0 THEN now() ELSE NULL END,
    v_admin_id,
    NULLIF(TRIM(COALESCE(p_note, '')), ''),
    now()
  )
  ON CONFLICT (student_id, quiz_id) DO UPDATE
  SET
    extra_attempts = GREATEST(0, public.quiz_attempt_grants.extra_attempts + COALESCE(p_delta, 1)),
    last_reset_at  = CASE
      WHEN COALESCE(p_delta, 1) > 0 THEN now()
      ELSE public.quiz_attempt_grants.last_reset_at
    END,
    granted_by     = v_admin_id,
    note           = COALESCE(NULLIF(TRIM(COALESCE(p_note, '')), ''), public.quiz_attempt_grants.note),
    updated_at     = now()
  RETURNING extra_attempts, last_reset_at INTO v_extra, v_reset_at;

  SELECT COUNT(*)::integer INTO v_used
  FROM public.attempts
  WHERE student_id = p_student_id AND quiz_id = p_quiz_id;

  RETURN jsonb_build_object(
    'success', true,
    'student_id', p_student_id,
    'quiz_id', p_quiz_id,
    'extra_attempts', v_extra,
    'used_attempts', v_used,
    'allowed_attempts', 1 + v_extra,
    'remaining_attempts', GREATEST(0, (1 + v_extra) - v_used),
    'last_reset_at', v_reset_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_reset_student_quiz_lock(
  p_student_id uuid,
  p_quiz_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_reset_at timestamptz := now();
BEGIN
  IF public.get_my_role() <> 'admin' THEN
    RAISE EXCEPTION 'Access denied: admin role required';
  END IF;

  INSERT INTO public.quiz_attempt_grants (
    student_id, quiz_id, extra_attempts, last_reset_at, granted_by, updated_at
  )
  VALUES (p_student_id, p_quiz_id, 0, v_reset_at, v_admin_id, now())
  ON CONFLICT (student_id, quiz_id) DO UPDATE
  SET
    last_reset_at = v_reset_at,
    granted_by    = v_admin_id,
    updated_at    = now();

  RETURN jsonb_build_object(
    'success', true,
    'student_id', p_student_id,
    'quiz_id', p_quiz_id,
    'last_reset_at', v_reset_at
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_student_attempt(p_attempt_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_student_id uuid;
  v_quiz_id uuid;
  v_new_total integer;
BEGIN
  IF public.get_my_role() <> 'admin' THEN
    RAISE EXCEPTION 'Access denied: admin role required';
  END IF;

  SELECT student_id, quiz_id
  INTO v_student_id, v_quiz_id
  FROM public.attempts
  WHERE id = p_attempt_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Attempt not found';
  END IF;

  DELETE FROM public.attempts WHERE id = p_attempt_id;

  -- Also clear any stale device lock for this quiz
  INSERT INTO public.quiz_attempt_grants (
    student_id, quiz_id, extra_attempts, last_reset_at, granted_by, updated_at
  )
  VALUES (v_student_id, v_quiz_id, 0, now(), v_admin_id, now())
  ON CONFLICT (student_id, quiz_id) DO UPDATE
  SET
    last_reset_at = now(),
    granted_by    = v_admin_id,
    updated_at    = now();

  SELECT total_score INTO v_new_total FROM public.profiles WHERE id = v_student_id;

  RETURN jsonb_build_object(
    'success', true,
    'deleted_attempt_id', p_attempt_id,
    'student_id', v_student_id,
    'quiz_id', v_quiz_id,
    'new_total_score', COALESCE(v_new_total, 0)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_grant_extra_attempt_all_active(
  p_student_id uuid,
  p_delta integer DEFAULT 1
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quiz_id uuid;
  v_count integer := 0;
BEGIN
  IF public.get_my_role() <> 'admin' THEN
    RAISE EXCEPTION 'Access denied: admin role required';
  END IF;

  FOR v_quiz_id IN
    SELECT id FROM public.quizzes WHERE is_active = true
  LOOP
    PERFORM public.admin_grant_extra_attempts(p_student_id, v_quiz_id, p_delta, 'Bulk active quizzes grant');
    v_count := v_count + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'success', true,
    'student_id', p_student_id,
    'quizzes_updated', v_count
  );
END;
$$;

-- Realtime & Grants
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.quiz_attempt_grants; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.attempts; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.quiz_attempt_grants TO authenticated;
GRANT EXECUTE ON FUNCTION public.recalculate_student_total_score(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_student_quiz_attempts(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_grant_extra_attempts(uuid, uuid, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reset_student_quiz_lock(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_student_attempt(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_grant_extra_attempt_all_active(uuid, integer) TO authenticated;
