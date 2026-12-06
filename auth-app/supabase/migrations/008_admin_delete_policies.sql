-- ============================================================
-- MIGRATION 008: Admin Delete Policies & Delete Student RPC
-- Supabase SQL Editor mein run karo
-- ============================================================

-- 1. Allow admins to delete broadcast messages
DROP POLICY IF EXISTS "community_admin_delete" ON public.community_messages;
CREATE POLICY "community_admin_delete"
  ON public.community_messages
  FOR DELETE
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE id = auth.uid() AND role = 'admin'
    )
  );

-- 2. Allow admins to delete student profiles (non-admin only)
DROP POLICY IF EXISTS "profiles_admin_delete_students" ON public.profiles;
CREATE POLICY "profiles_admin_delete_students"
  ON public.profiles
  FOR DELETE
  USING (
    role <> 'admin'
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'admin'
    )
  );

-- 3. Admin-only RPC to completely delete a student (profile + auth.users + cascaded data)
CREATE OR REPLACE FUNCTION public.admin_delete_student(p_student_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_is_admin boolean;
  v_target_role text;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = v_admin_id AND role = 'admin'
  ) INTO v_is_admin;

  IF NOT v_is_admin THEN
    RAISE EXCEPTION 'Access denied: admin role required';
  END IF;

  IF p_student_id IS NULL OR p_student_id = v_admin_id THEN
    RAISE EXCEPTION 'Cannot delete your own admin account';
  END IF;

  SELECT role INTO v_target_role
  FROM public.profiles
  WHERE id = p_student_id;

  IF v_target_role = 'admin' THEN
    RAISE EXCEPTION 'Cannot delete an admin account';
  END IF;

  DELETE FROM public.profiles WHERE id = p_student_id;
  DELETE FROM auth.users WHERE id = p_student_id;

  RETURN jsonb_build_object('success', true, 'deleted_id', p_student_id);
END;
$$;

GRANT EXECUTE ON FUNCTION public.admin_delete_student(uuid) TO authenticated;
