import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {getStudentSupabase, getTeacherSupabase, isSupabaseConfigured} from '../lib/supabase';
import type {StudentActiveCredential, TeacherProfile} from '../types';
import {
  loadCurrentTeacherProfile,
  signInTeacherWithUsernamePassword,
} from '../modules/teacher/teacherAuth';
import {renewStudentSessionCredential} from '../modules/roster/studentJoinApi';

interface InMemorySharedCode {
  code: string;
  expiresAt: string;
}

interface AuthContextValue {
  teacherProfile: TeacherProfile | null;
  teacherLoading: boolean;
  signInTeacher: (username: string, password: string) => Promise<TeacherProfile>;
  signOutTeacher: () => Promise<void>;
  activeTeacherSessionId: string | null;
  setActiveTeacherSessionId: (sessionId: string | null) => void;
  // Plaintext shared code is held in page memory ONLY (cleared on reload)
  inMemoryCodes: Record<string, InMemorySharedCode>;
  setInMemoryCode: (sessionId: string, code: string, expiresAt: string) => void;
  clearInMemoryCode: (sessionId: string) => void;
  // Student 30-minute renewable in-memory credential
  studentCredential: StudentActiveCredential | null;
  studentRevokedReason: string | null;
  activateStudentCredential: (credential: StudentActiveCredential) => void;
  clearStudentCredential: (reason?: string | null) => void;
  renewStudentNow: () => Promise<boolean>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const RENEW_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes (well inside 30-minute session TTL)

export function AuthProvider({children}: {children: ReactNode}) {
  const [teacherProfile, setTeacherProfile] = useState<TeacherProfile | null>(null);
  const [teacherLoading, setTeacherLoading] = useState<boolean>(isSupabaseConfigured);
  const [activeTeacherSessionId, setActiveTeacherSessionId] = useState<string | null>(null);
  const [inMemoryCodes, setInMemoryCodes] = useState<Record<string, InMemorySharedCode>>({});

  const [studentCredential, setStudentCredential] = useState<StudentActiveCredential | null>(null);
  const [studentRevokedReason, setStudentRevokedReason] = useState<string | null>(null);

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setTeacherLoading(false);
      return;
    }

    let cancelled = false;
    const supabase = getTeacherSupabase();

    loadCurrentTeacherProfile()
      .then((profile) => {
        if (!cancelled) {
          setTeacherProfile(profile);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setTeacherProfile(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setTeacherLoading(false);
        }
      });

    const {data: sub} = supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') {
        setTeacherProfile(null);
        setActiveTeacherSessionId(null);
        setInMemoryCodes({});
      } else if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') {
        loadCurrentTeacherProfile()
          .then((profile) => {
            if (!cancelled) {
              setTeacherProfile(profile);
            }
          })
          .catch(() => undefined);
      }
    });

    return () => {
      cancelled = true;
      sub.subscription.unsubscribe();
    };
  }, []);

  const signInTeacher = useCallback(async (username: string, password: string) => {
    const profile = await signInTeacherWithUsernamePassword(username, password);
    setTeacherProfile(profile);
    return profile;
  }, []);

  const signOutTeacher = useCallback(async () => {
    if (isSupabaseConfigured) {
      await getTeacherSupabase().auth.signOut().catch(() => undefined);
    }
    setTeacherProfile(null);
    setActiveTeacherSessionId(null);
    setInMemoryCodes({});
  }, []);

  const setInMemoryCode = useCallback(
    (sessionId: string, code: string, expiresAt: string) => {
      setInMemoryCodes((prev) => ({
        ...prev,
        [sessionId]: {code, expiresAt},
      }));
    },
    [],
  );

  const clearInMemoryCode = useCallback((sessionId: string) => {
    setInMemoryCodes((prev) => {
      if (!(sessionId in prev)) {
        return prev;
      }
      const next = {...prev};
      delete next[sessionId];
      return next;
    });
  }, []);

  const activateStudentCredential = useCallback((credential: StudentActiveCredential) => {
    setStudentRevokedReason(null);
    setStudentCredential(credential);
  }, []);

  const clearStudentCredential = useCallback((reason: string | null = null) => {
    setStudentCredential(null);
    setStudentRevokedReason(reason);
    if (isSupabaseConfigured) {
      const studentClient = getStudentSupabase();
      studentClient.removeAllChannels().catch(() => undefined);
      studentClient.auth.signOut().catch(() => undefined);
    }
  }, []);

  const renewStudentNow = useCallback(async (): Promise<boolean> => {
    if (!studentCredential || !isSupabaseConfigured) {
      return false;
    }
    try {
      const updated = await renewStudentSessionCredential(studentCredential);
      setStudentCredential(updated);
      return true;
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Your student session has ended. Enter the shared code again to request approval.';
      clearStudentCredential(message);
      return false;
    }
  }, [studentCredential, clearStudentCredential]);

  // Automatic 30-minute student session renewal while active
  useEffect(() => {
    if (!studentCredential || !isSupabaseConfigured) {
      return;
    }

    const expiresMs = Date.parse(studentCredential.sessionExpiresAt);
    const msUntilPreExpiry = Number.isFinite(expiresMs)
      ? Math.max(30_000, expiresMs - Date.now() - 3 * 60 * 1000)
      : RENEW_INTERVAL_MS;
    const nextDelayMs = Math.min(RENEW_INTERVAL_MS, msUntilPreExpiry);

    const timerId = window.setTimeout(() => {
      renewStudentNow().catch(() => undefined);
    }, nextDelayMs);

    return () => {
      window.clearTimeout(timerId);
    };
  }, [studentCredential, renewStudentNow]);

  return (
    <AuthContext.Provider
      value={{
        teacherProfile,
        teacherLoading,
        signInTeacher,
        signOutTeacher,
        activeTeacherSessionId,
        setActiveTeacherSessionId,
        inMemoryCodes,
        setInMemoryCode,
        clearInMemoryCode,
        studentCredential,
        studentRevokedReason,
        activateStudentCredential,
        clearStudentCredential,
        renewStudentNow,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
