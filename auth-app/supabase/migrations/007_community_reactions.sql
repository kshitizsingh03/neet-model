-- ============================================================
-- MIGRATION 007: Community Broadcast Reactions + Realtime
-- Supabase SQL Editor mein run karo
-- ============================================================

CREATE TABLE IF NOT EXISTS public.community_reactions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id  uuid NOT NULL REFERENCES public.community_messages(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  emoji       text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (message_id, user_id, emoji)
);

CREATE INDEX IF NOT EXISTS idx_community_reactions_message_id
  ON public.community_reactions(message_id);

ALTER TABLE public.community_reactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "community_reactions_all_read"   ON public.community_reactions;
DROP POLICY IF EXISTS "community_reactions_self_insert" ON public.community_reactions;
DROP POLICY IF EXISTS "community_reactions_self_delete" ON public.community_reactions;

CREATE POLICY "community_reactions_all_read"
  ON public.community_reactions
  FOR SELECT
  USING (auth.role() = 'authenticated');

CREATE POLICY "community_reactions_self_insert"
  ON public.community_reactions
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "community_reactions_self_delete"
  ON public.community_reactions
  FOR DELETE
  USING (auth.uid() = user_id);

-- Enable realtime for broadcast messages & reactions (safe if already added)
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.community_messages;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.community_reactions;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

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
    COALESCE(
      NULLIF(TRIM(p.name), ''),
      split_part(p.email, '@', 1),
      'Student'
    ) AS reactor_name
  FROM public.community_reactions cr
  LEFT JOIN public.profiles p ON p.id = cr.user_id
  WHERE auth.role() = 'authenticated'
    AND cr.message_id = ANY(p_message_ids)
  ORDER BY cr.created_at ASC;
$$;

GRANT EXECUTE ON FUNCTION public.get_community_reactions_with_names(uuid[]) TO authenticated;
