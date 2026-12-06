-- ============================================================
-- MIGRATION 010: Fetch Community Reactions with Reactor Names
-- Supabase SQL Editor mein run karo (007 ke baad)
-- ============================================================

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
