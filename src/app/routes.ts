export const ROUTES = {
  home: '/',
  teacherSignIn: '/teacher/sign-in',
  createSession: '/teacher/sessions/new',
  teacherDashboard: '/teacher/dashboard',
  roomContent: '/teacher/room-content',
  studentJoin: '/join',
  waiting: '/waiting',
  detective: '/play/detective',
  secretKeeper: '/play/secret-keeper',
} as const;

export type AppRoutePath = (typeof ROUTES)[keyof typeof ROUTES];

export interface RouteDescriptor {
  path: AppRoutePath;
  label: string;
  audience: 'Teacher' | 'Student' | 'Current Detective' | 'Current Secret Keeper' | 'Architecture';
  summary: string;
}

export const PHASE_1_ROUTES: RouteDescriptor[] = [
  {
    path: ROUTES.teacherSignIn,
    label: 'Teacher Sign-In',
    audience: 'Teacher',
    summary: 'Username and password teacher authentication (no email required).',
  },
  {
    path: ROUTES.createSession,
    label: 'Create Session',
    audience: 'Teacher',
    summary: 'Creates a new classroom session with a teacher-entered title.',
  },
  {
    path: ROUTES.teacherDashboard,
    label: 'Teacher Dashboard',
    audience: 'Teacher',
    summary:
      'Manages the Waiting List, 8-character shared access code, pending join requests, active student sessions, and rotation/round controls.',
  },
  {
    path: ROUTES.roomContent,
    label: 'Room Content',
    audience: 'Teacher',
    summary: 'Edit the permanent list of objects visible in each of the ten room images.',
  },
  {
    path: ROUTES.studentJoin,
    label: 'Student Join',
    audience: 'Student',
    summary:
      'Verifies the shared 8-character session code, selects a name from the Waiting List, and waits for teacher approval.',
  },
  {
    path: ROUTES.waiting,
    label: 'Waiting',
    audience: 'Student',
    summary:
      'Session waiting state for an approved student who is not currently assigned to the active round.',
  },
  {
    path: ROUTES.detective,
    label: 'Detective',
    audience: 'Current Detective',
    summary:
      'Shows the 10-room board, static Vocabulary Guide, X elimination controls, remaining count, and two final room guesses.',
  },
  {
    path: ROUTES.secretKeeper,
    label: 'Secret Keeper',
    audience: 'Current Secret Keeper',
    summary:
      'Shows only the single assigned room image while active or paused, and a safe round-ended status update when finished.',
  },
];
