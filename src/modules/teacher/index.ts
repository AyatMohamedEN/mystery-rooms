/**
 * Teacher module boundary.
 *
 * Confirmed rules:
 * - Owns teacher Username + Password authentication view, session dashboard,
 *   shared access code controls (page-memory only), join approval controls,
 *   round lifecycle controls, secret image display, read-only elimination monitor,
 *   Question Counter, and session leaderboard view.
 */

export {TeacherSignInPage} from './TeacherSignInPage';
export {TeacherDashboardPage} from './TeacherDashboardPage';
export * from './teacherAuth';
export * from './teacherSessionApi';
