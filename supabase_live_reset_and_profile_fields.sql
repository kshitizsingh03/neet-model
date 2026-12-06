-- 1. Add phone, age, and college columns to public.profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS age integer,
  ADD COLUMN IF NOT EXISTS college text;

-- 2. Delete all test/demo data before going live (keeps admin account & quiz_schedule intact)
DELETE FROM public.bonus_points;
DELETE FROM public.attempts;
DELETE FROM public.questions;
DELETE FROM public.quizzes;
DELETE FROM public.community_messages;

-- Remove all student profiles (keep admin)
DELETE FROM public.profiles
WHERE role <> 'admin'
  AND COALESCE(email, '') <> 'support@skillflowlearn.com';

-- Remove all student auth users so test accounts start fresh (keep admin)
DELETE FROM auth.users
WHERE COALESCE(email, '') <> 'support@skillflowlearn.com';
