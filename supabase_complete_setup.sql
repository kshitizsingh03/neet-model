-- =====================================================================
-- SKILLFLOW / NEET QUIZ PORTAL - COMPLETE ONE-CLICK SUPABASE SETUP
-- Fresh blank Supabase project ke SQL Editor mein paste karke RUN karo
-- =====================================================================

-- 1. Helper: non-recursive role lookup for RLS policies
CREATE TABLE IF NOT EXISTS public.profiles (
  id               uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  role             text NOT NULL DEFAULT 'student',
  name             text,
  phone            text,
  email            text,
  age              integer,
  college          text,
  total_score      integer NOT NULL DEFAULT 0,
  has_seen_welcome boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS role             text NOT NULL DEFAULT 'student',
  ADD COLUMN IF NOT EXISTS name             text,
  ADD COLUMN IF NOT EXISTS phone            text,
  ADD COLUMN IF NOT EXISTS email            text,
  ADD COLUMN IF NOT EXISTS age              integer,
  ADD COLUMN IF NOT EXISTS college          text,
  ADD COLUMN IF NOT EXISTS total_score      integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS has_seen_welcome boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS created_at       timestamptz NOT NULL DEFAULT now();

CREATE OR REPLACE FUNCTION public.get_my_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role FROM public.profiles WHERE id = auth.uid();
$$;

-- Auto-create profile whenever a user signs up (Email or Google OAuth)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
BEGIN
  v_role := CASE
    WHEN lower(COALESCE(NEW.email, '')) = 'kshitizsinghgkp@gmail.com' THEN 'admin'
    ELSE 'student'
  END;

  INSERT INTO public.profiles (id, email, role, name, phone)
  VALUES (
    NEW.id,
    NEW.email,
    v_role,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', ''),
    COALESCE(NEW.raw_user_meta_data->>'phone', '')
  )
  ON CONFLICT (id) DO UPDATE
  SET email = COALESCE(EXCLUDED.email, public.profiles.email),
      role  = CASE
        WHEN lower(COALESCE(EXCLUDED.email, '')) = 'kshitizsinghgkp@gmail.com' THEN 'admin'
        ELSE public.profiles.role
      END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- 2. Quizzes table
CREATE TABLE IF NOT EXISTS public.quizzes (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title            text NOT NULL,
  is_active        boolean NOT NULL DEFAULT false,
  duration_minutes integer NOT NULL DEFAULT 8,
  created_by       uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);

-- 3. Questions table
CREATE TABLE IF NOT EXISTS public.questions (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quiz_id        uuid NOT NULL REFERENCES public.quizzes(id) ON DELETE CASCADE,
  question_text  text NOT NULL,
  options        jsonb NOT NULL,
  correct_option integer NOT NULL CHECK (correct_option BETWEEN 0 AND 3),
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- 4. Attempts table + trigger
CREATE TABLE IF NOT EXISTS public.attempts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id      uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  quiz_id         uuid NOT NULL REFERENCES public.quizzes(id) ON DELETE CASCADE,
  score           integer NOT NULL DEFAULT 0,
  answers         jsonb DEFAULT '{}'::jsonb,
  result_revealed boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now()
);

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

-- 4b. Extra attempt grants & device lock resets per student per quiz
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

-- 5. Community messages & reactions
CREATE TABLE IF NOT EXISTS public.community_messages (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id  uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  message    text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.community_reactions (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.community_messages(id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  emoji      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (message_id, user_id, emoji)
);

CREATE INDEX IF NOT EXISTS idx_community_reactions_message_id
  ON public.community_reactions(message_id);

-- 6. Daily quiz schedule (IST 6:00 PM - 6:25 PM default)
CREATE TABLE IF NOT EXISTS public.quiz_schedule (
  id           integer PRIMARY KEY DEFAULT 1,
  window_start time NOT NULL DEFAULT '18:00:00',
  window_end   time NOT NULL DEFAULT '18:25:00',
  CONSTRAINT single_row CHECK (id = 1)
);

INSERT INTO public.quiz_schedule (id, window_start, window_end)
VALUES (1, '18:00:00', '18:25:00')
ON CONFLICT (id) DO NOTHING;

-- 7. Bonus points table + trigger
CREATE TABLE IF NOT EXISTS public.bonus_points (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  points     integer NOT NULL,
  reason     text,
  awarded_by uuid REFERENCES public.profiles(id),
  created_at timestamptz DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.increment_score_from_bonus()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.profiles
  SET total_score = total_score + NEW.points
  WHERE id = NEW.student_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_bonus_points_increment ON public.bonus_points;
CREATE TRIGGER trg_bonus_points_increment
  AFTER INSERT ON public.bonus_points
  FOR EACH ROW
  EXECUTE FUNCTION public.increment_score_from_bonus();

-- =====================================================================
-- ROW LEVEL SECURITY (RLS) POLICIES
-- =====================================================================
ALTER TABLE public.profiles            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quizzes             ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.questions           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attempts            ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quiz_attempt_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_messages  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.community_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quiz_schedule       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bonus_points        ENABLE ROW LEVEL SECURITY;

-- profiles
DROP POLICY IF EXISTS "profiles_self_read"             ON public.profiles;
DROP POLICY IF EXISTS "profiles_self_insert"           ON public.profiles;
DROP POLICY IF EXISTS "profiles_self_update"           ON public.profiles;
DROP POLICY IF EXISTS "profiles_admin_read_all"        ON public.profiles;
DROP POLICY IF EXISTS "profiles_admin_update_all"      ON public.profiles;
DROP POLICY IF EXISTS "profiles_admin_delete_students" ON public.profiles;

CREATE POLICY "profiles_self_read"
  ON public.profiles FOR SELECT
  USING (auth.uid() = id);

CREATE POLICY "profiles_self_insert"
  ON public.profiles FOR INSERT
  WITH CHECK (
    auth.uid() = id
    AND (role = 'student' OR lower(COALESCE(email, '')) = 'kshitizsinghgkp@gmail.com')
  );

CREATE POLICY "profiles_self_update"
  ON public.profiles FOR UPDATE
  USING (auth.uid() = id)
  WITH CHECK (
    auth.uid() = id
    AND role = public.get_my_role()
  );

CREATE POLICY "profiles_admin_read_all"
  ON public.profiles FOR SELECT
  USING (public.get_my_role() = 'admin');

CREATE POLICY "profiles_admin_update_all"
  ON public.profiles FOR UPDATE
  USING (public.get_my_role() = 'admin');

CREATE POLICY "profiles_admin_delete_students"
  ON public.profiles FOR DELETE
  USING (role <> 'admin' AND public.get_my_role() = 'admin');

-- quizzes
DROP POLICY IF EXISTS "quizzes_admin_all"      ON public.quizzes;
DROP POLICY IF EXISTS "quizzes_student_active" ON public.quizzes;

CREATE POLICY "quizzes_admin_all"
  ON public.quizzes FOR ALL
  USING (public.get_my_role() = 'admin')
  WITH CHECK (public.get_my_role() = 'admin');

CREATE POLICY "quizzes_student_active"
  ON public.quizzes FOR SELECT
  USING (is_active = true);

-- questions
DROP POLICY IF EXISTS "questions_admin_all"      ON public.questions;
DROP POLICY IF EXISTS "questions_student_active" ON public.questions;

CREATE POLICY "questions_admin_all"
  ON public.questions FOR ALL
  USING (public.get_my_role() = 'admin')
  WITH CHECK (public.get_my_role() = 'admin');

CREATE POLICY "questions_student_active"
  ON public.questions FOR SELECT
  USING (
    EXISTS (
      SELECT 1 FROM public.quizzes
      WHERE quizzes.id = questions.quiz_id AND quizzes.is_active = true
    )
  );

-- attempts
DROP POLICY IF EXISTS "attempts_student_insert" ON public.attempts;
DROP POLICY IF EXISTS "attempts_student_read"   ON public.attempts;
DROP POLICY IF EXISTS "attempts_admin_read_all" ON public.attempts;

CREATE POLICY "attempts_student_insert"
  ON public.attempts FOR INSERT
  WITH CHECK (auth.uid() = student_id);

CREATE POLICY "attempts_student_read"
  ON public.attempts FOR SELECT
  USING (auth.uid() = student_id);

CREATE POLICY "attempts_admin_read_all"
  ON public.attempts FOR SELECT
  USING (public.get_my_role() = 'admin');

DROP POLICY IF EXISTS "attempts_admin_delete" ON public.attempts;
CREATE POLICY "attempts_admin_delete"
  ON public.attempts FOR DELETE
  USING (public.get_my_role() = 'admin');

-- quiz_attempt_grants
DROP POLICY IF EXISTS "quiz_attempt_grants_admin_all"    ON public.quiz_attempt_grants;
DROP POLICY IF EXISTS "quiz_attempt_grants_student_read" ON public.quiz_attempt_grants;

CREATE POLICY "quiz_attempt_grants_admin_all"
  ON public.quiz_attempt_grants FOR ALL
  USING (public.get_my_role() = 'admin')
  WITH CHECK (public.get_my_role() = 'admin');

CREATE POLICY "quiz_attempt_grants_student_read"
  ON public.quiz_attempt_grants FOR SELECT
  USING (auth.uid() = student_id);

-- community_messages (Two-way messaging: both students & admins can post and read)
DROP POLICY IF EXISTS "community_admin_insert"          ON public.community_messages;
DROP POLICY IF EXISTS "community_authenticated_insert"  ON public.community_messages;
DROP POLICY IF EXISTS "community_admin_delete"          ON public.community_messages;
DROP POLICY IF EXISTS "community_owner_or_admin_delete" ON public.community_messages;
DROP POLICY IF EXISTS "community_all_read"              ON public.community_messages;

CREATE POLICY "community_authenticated_insert"
  ON public.community_messages FOR INSERT
  WITH CHECK (auth.role() = 'authenticated' AND sender_id = auth.uid());

CREATE POLICY "community_owner_or_admin_delete"
  ON public.community_messages FOR DELETE
  USING (public.get_my_role() = 'admin' OR auth.uid() = sender_id);

CREATE POLICY "community_all_read"
  ON public.community_messages FOR SELECT
  USING (auth.role() = 'authenticated');

-- community_reactions
DROP POLICY IF EXISTS "community_reactions_all_read"    ON public.community_reactions;
DROP POLICY IF EXISTS "community_reactions_self_insert" ON public.community_reactions;
DROP POLICY IF EXISTS "community_reactions_self_delete" ON public.community_reactions;

CREATE POLICY "community_reactions_all_read"
  ON public.community_reactions FOR SELECT
  USING (auth.role() = 'authenticated');

CREATE POLICY "community_reactions_self_insert"
  ON public.community_reactions FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "community_reactions_self_delete"
  ON public.community_reactions FOR DELETE
  USING (auth.uid() = user_id);

-- quiz_schedule
DROP POLICY IF EXISTS "quiz_schedule_read_all"     ON public.quiz_schedule;
DROP POLICY IF EXISTS "quiz_schedule_admin_update" ON public.quiz_schedule;

CREATE POLICY "quiz_schedule_read_all"
  ON public.quiz_schedule FOR SELECT
  USING (true);

CREATE POLICY "quiz_schedule_admin_update"
  ON public.quiz_schedule FOR UPDATE
  USING (public.get_my_role() = 'admin');

-- bonus_points
DROP POLICY IF EXISTS "admin_manage_bonus_points" ON public.bonus_points;
DROP POLICY IF EXISTS "student_read_own_bonus"    ON public.bonus_points;

CREATE POLICY "admin_manage_bonus_points"
  ON public.bonus_points FOR ALL
  USING (public.get_my_role() = 'admin');

CREATE POLICY "student_read_own_bonus"
  ON public.bonus_points FOR SELECT
  USING (auth.uid() = student_id);

-- =====================================================================
-- RPC FUNCTIONS
-- =====================================================================

-- Global Leaderboard
CREATE OR REPLACE FUNCTION public.get_leaderboard()
RETURNS TABLE (id uuid, name text, total_score integer, rank bigint)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p.id,
    COALESCE(NULLIF(TRIM(p.name), ''), split_part(p.email, '@', 1), 'Student') AS name,
    p.total_score,
    RANK() OVER (ORDER BY p.total_score DESC) AS rank
  FROM public.profiles p
  WHERE p.role = 'student'
  ORDER BY p.total_score DESC, p.created_at ASC;
$$;

CREATE OR REPLACE FUNCTION public.get_my_rank(target_user_id uuid)
RETURNS TABLE (rank bigint, total_score integer)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  WITH ranked AS (
    SELECT p.id, p.total_score, RANK() OVER (ORDER BY p.total_score DESC) AS rank
    FROM public.profiles p
    WHERE p.role = 'student'
  )
  SELECT r.rank, r.total_score FROM ranked r WHERE r.id = target_user_id;
$$;

-- Quiz Window Management & Checks
CREATE OR REPLACE FUNCTION public.update_quiz_window(p_window_start time, p_window_end time)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.get_my_role() <> 'admin' THEN
    RAISE EXCEPTION 'Access denied: admin role required';
  END IF;
  IF p_window_end <= p_window_start THEN
    RAISE EXCEPTION 'window_end must be after window_start';
  END IF;

  UPDATE public.quiz_schedule
  SET window_start = p_window_start, window_end = p_window_end
  WHERE id = 1;

  RETURN jsonb_build_object('success', true, 'window_start', p_window_start, 'window_end', p_window_end);
END;
$$;

CREATE OR REPLACE FUNCTION public.is_quiz_currently_active()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH ist_now AS (
    SELECT (now() AT TIME ZONE 'Asia/Kolkata') AS ts
  )
  SELECT jsonb_build_object(
    'is_active', true,
    'current_ist_time', ist_now.ts::time,
    'window_start', '00:00:00'::time,
    'window_end', '23:59:59'::time,
    'today_window_end', ((ist_now.ts::date + '23:59:59'::time) AT TIME ZONE 'Asia/Kolkata')
  )
  FROM ist_now;
$$;

-- Start Quiz Attempt (Open 24/7, any day, respects admin extra_attempts)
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

-- Submit Quiz Attempt (Immediate Result Reveal, respects admin extra_attempts)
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

    RETURN jsonb_build_object('attempt_id', v_attempt_id, 'already_submitted', true, 'result_revealed', true, 'message', 'Quiz already submitted.');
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

-- Get Attempt Result (Always available immediately)
CREATE OR REPLACE FUNCTION public.get_attempt_result(p_attempt_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_attempt record;
  v_review jsonb;
  v_total integer;
BEGIN
  SELECT a.*
  INTO v_attempt
  FROM public.attempts a
  WHERE a.id = p_attempt_id
    AND (a.student_id = v_user_id OR public.get_my_role() = 'admin');

  IF NOT FOUND THEN
    RETURN jsonb_build_object('available', false, 'status', 'not_found', 'message', 'Attempt not found');
  END IF;

  IF NOT v_attempt.result_revealed THEN
    UPDATE public.attempts SET result_revealed = true WHERE id = p_attempt_id;
  END IF;

  SELECT
    COUNT(*)::integer,
    COALESCE(jsonb_agg(
      jsonb_build_object(
        'id', q.id,
        'question_text', q.question_text,
        'options', q.options,
        'correct_option', q.correct_option,
        'selected_option', CASE
          WHEN (v_attempt.answers ->> q.id::text) IS NOT NULL AND (v_attempt.answers ->> q.id::text) ~ '^-?\d+$'
          THEN (v_attempt.answers ->> q.id::text)::integer
          ELSE NULL
        END
      )
    ), '[]'::jsonb)
  INTO v_total, v_review
  FROM public.questions q
  WHERE q.quiz_id = v_attempt.quiz_id;

  RETURN jsonb_build_object(
    'available', true,
    'status', 'revealed',
    'attempt_id', v_attempt.id,
    'quiz_id', v_attempt.quiz_id,
    'score', v_attempt.score,
    'total_questions', v_total,
    'answers', v_attempt.answers,
    'review', v_review
  );
END;
$$;

-- Weekly Leaderboard (includes bonus points)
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

-- Bonus Points & Student Management (Admin only)
CREATE OR REPLACE FUNCTION public.award_bonus_points(
  p_student_id uuid,
  p_points integer,
  p_reason text DEFAULT 'Bonus Points'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_new_total integer;
BEGIN
  IF public.get_my_role() <> 'admin' THEN
    RAISE EXCEPTION 'Access denied: only admins can award bonus points';
  END IF;
  IF p_points IS NULL OR p_points <= 0 THEN
    RAISE EXCEPTION 'Points must be greater than 0';
  END IF;

  INSERT INTO public.bonus_points (student_id, points, reason, awarded_by)
  VALUES (p_student_id, p_points, COALESCE(NULLIF(TRIM(p_reason), ''), 'Bonus Points'), v_admin_id);

  SELECT total_score INTO v_new_total FROM public.profiles WHERE id = p_student_id;

  RETURN jsonb_build_object(
    'success', true,
    'student_id', p_student_id,
    'points_awarded', p_points,
    'new_total_score', COALESCE(v_new_total, 0)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_all_students_with_scores()
RETURNS TABLE (
  id uuid,
  name text,
  email text,
  total_score integer,
  bonus_total bigint,
  claimed_reasons text[]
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
    p.id,
    COALESCE(NULLIF(TRIM(p.name), ''), split_part(p.email, '@', 1), 'Student') AS name,
    p.email,
    p.total_score,
    COALESCE(SUM(bp.points), 0)::bigint AS bonus_total,
    COALESCE(ARRAY_AGG(DISTINCT bp.reason) FILTER (WHERE bp.reason IS NOT NULL), ARRAY[]::text[]) AS claimed_reasons
  FROM public.profiles p
  LEFT JOIN public.bonus_points bp ON bp.student_id = p.id
  WHERE p.role = 'student'
  GROUP BY p.id, p.name, p.email, p.total_score, p.created_at
  ORDER BY p.total_score DESC, p.created_at ASC;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_delete_student(p_student_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_target_role text;
BEGIN
  IF public.get_my_role() <> 'admin' THEN
    RAISE EXCEPTION 'Access denied: admin role required';
  END IF;
  IF p_student_id IS NULL OR p_student_id = v_admin_id THEN
    RAISE EXCEPTION 'Cannot delete your own admin account';
  END IF;

  SELECT role INTO v_target_role FROM public.profiles WHERE id = p_student_id;
  IF v_target_role = 'admin' THEN
    RAISE EXCEPTION 'Cannot delete an admin account';
  END IF;

  DELETE FROM public.profiles WHERE id = p_student_id;
  DELETE FROM auth.users WHERE id = p_student_id;

  RETURN jsonb_build_object('success', true, 'deleted_id', p_student_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_regrade_quiz(p_quiz_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_attempts_updated integer := 0;
  v_students_updated integer := 0;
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

  WITH affected AS (
    SELECT DISTINCT student_id FROM public.attempts WHERE quiz_id = p_quiz_id
  ),
  totals AS (
    SELECT
      p.id AS student_id,
      COALESCE((
        SELECT SUM(best_per_quiz.max_score)
        FROM (
          SELECT MAX(a.score) AS max_score
          FROM public.attempts a
          WHERE a.student_id = p.id
          GROUP BY a.quiz_id
        ) best_per_quiz
      ), 0)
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

CREATE OR REPLACE FUNCTION public.get_community_messages_with_sender(p_limit integer DEFAULT 50)
RETURNS TABLE (
  id uuid,
  sender_id uuid,
  message text,
  created_at timestamptz,
  sender_name text,
  sender_role text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    cm.id,
    cm.sender_id,
    cm.message,
    cm.created_at,
    COALESCE(NULLIF(TRIM(p.name), ''), split_part(p.email, '@', 1), 'Student') AS sender_name,
    COALESCE(p.role, 'student') AS sender_role
  FROM public.community_messages cm
  LEFT JOIN public.profiles p ON p.id = cm.sender_id
  WHERE auth.role() = 'authenticated'
  ORDER BY cm.created_at DESC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 200));
$$;

CREATE OR REPLACE FUNCTION public.get_community_reactions_with_names(p_message_ids uuid[])
RETURNS TABLE (
  id uuid,
  message_id uuid,
  user_id uuid,
  emoji text,
  reactor_name text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    cr.id,
    cr.message_id,
    cr.user_id,
    cr.emoji,
    COALESCE(NULLIF(TRIM(p.name), ''), split_part(p.email, '@', 1), 'Student') AS reactor_name
  FROM public.community_reactions cr
  LEFT JOIN public.profiles p ON p.id = cr.user_id
  WHERE auth.role() = 'authenticated'
    AND cr.message_id = ANY(p_message_ids)
  ORDER BY cr.created_at ASC;
$$;

-- Admin student attempt management RPCs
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

-- Realtime publications
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.quizzes; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.profiles; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.attempts; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.quiz_attempt_grants; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.community_messages; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.community_reactions; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Grants
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT ON public.quiz_schedule TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_leaderboard() TO authenticated, anon;
GRANT EXECUTE ON FUNCTION public.get_my_rank(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_quiz_window(time, time) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_quiz_currently_active() TO authenticated, anon;
GRANT EXECUTE ON FUNCTION public.start_quiz_attempt(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.submit_quiz_attempt_delayed(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_attempt_result(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_weekly_leaderboard() TO authenticated, anon;
GRANT EXECUTE ON FUNCTION public.get_my_weekly_rank(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.award_bonus_points(uuid, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_all_students_with_scores() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_student(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_regrade_quiz(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.recalculate_student_total_score(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_get_student_quiz_attempts(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_grant_extra_attempts(uuid, uuid, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reset_student_quiz_lock(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_student_attempt(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_grant_extra_attempt_all_active(uuid, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_community_messages_with_sender(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_community_reactions_with_names(uuid[]) TO authenticated;
