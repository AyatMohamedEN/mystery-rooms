import {getTeacherSupabase} from '../../lib/supabase';
import type {TeacherProfile} from '../../types';

const TEACHER_SYNTHETIC_DOMAIN = 'teachers.mystery-rooms.invalid';
const USERNAME_PATTERN = /^[a-z0-9._-]{3,32}$/;

export function normalizeTeacherUsername(rawUsername: string): string {
  const trimmed = rawUsername.trim().toLowerCase();
  if (!trimmed || trimmed.includes('@') || /\s/.test(trimmed)) {
    throw new Error(
      'Enter your teacher username (3-32 characters: letters, numbers, dots, underscores, or hyphens; do not enter an email address).',
    );
  }
  if (!USERNAME_PATTERN.test(trimmed)) {
    throw new Error(
      'Username must be 3-32 characters using only letters, numbers, dots, underscores, or hyphens.',
    );
  }
  return trimmed;
}

export function toTeacherSyntheticEmail(normalizedUsername: string): string {
  return `${normalizedUsername}@${TEACHER_SYNTHETIC_DOMAIN}`;
}

export async function signInTeacherWithUsernamePassword(
  rawUsername: string,
  password: string,
): Promise<TeacherProfile> {
  const username = normalizeTeacherUsername(rawUsername);
  if (!password || password.length < 1) {
    throw new Error('Password is required.');
  }

  const supabase = getTeacherSupabase();
  const syntheticEmail = toTeacherSyntheticEmail(username);

  const {data, error} = await supabase.auth.signInWithPassword({
    email: syntheticEmail,
    password,
  });

  if (error || !data?.user || !data?.session) {
    throw new Error('Invalid username or password.');
  }

  if (
    data.user.is_anonymous ||
    data.user.app_metadata?.account_kind === 'ephemeral_student'
  ) {
    await supabase.auth.signOut();
    throw new Error('Invalid teacher account.');
  }

  const {data: profile, error: profileErr} = await supabase.rpc('ensure_teacher_profile');
  if (profileErr || !profile) {
    throw new Error('Teacher profile could not be loaded for this account.');
  }

  return profile as TeacherProfile;
}

export async function loadCurrentTeacherProfile(): Promise<TeacherProfile | null> {
  const supabase = getTeacherSupabase();
  const {data: sessionData} = await supabase.auth.getSession();
  const user = sessionData?.session?.user;
  if (!user) {
    return null;
  }

  if (user.is_anonymous || user.app_metadata?.account_kind === 'ephemeral_student') {
    await supabase.auth.signOut();
    return null;
  }

  const {data: existing} = await supabase
    .from('profiles')
    .select('id, username, display_name, created_at')
    .eq('id', user.id)
    .maybeSingle();

  if (existing) {
    return existing as TeacherProfile;
  }

  const {data: ensured} = await supabase.rpc('ensure_teacher_profile');
  return (ensured as TeacherProfile | null) ?? null;
}
