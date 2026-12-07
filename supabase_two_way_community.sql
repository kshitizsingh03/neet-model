-- =====================================================================
-- TWO-WAY COMMUNITY CHAT MIGRATION
-- Supabase SQL Editor mein paste karke RUN karo
-- =====================================================================

-- 1. Allow both students and admins (any authenticated user) to send messages,
--    and allow admins or message owners to delete their messages.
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

-- 2. RPC to return community messages with sender name & role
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

GRANT EXECUTE ON FUNCTION public.get_community_messages_with_sender(integer) TO authenticated;
