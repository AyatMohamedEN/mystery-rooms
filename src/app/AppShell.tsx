import {useState, type ReactNode} from 'react';
import {Compass, Menu, Sparkles, X} from 'lucide-react';
import {useAuth} from './AuthContext';
import {Link, useRouter} from './router';
import {ROUTES} from './routes';

export function AppShell({children}: {children: ReactNode}) {
  const {pathname} = useRouter();
  const {studentCredential, teacherProfile} = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const teacherLinks = [
    {to: ROUTES.teacherDashboard, label: 'My Classroom'},
    {to: ROUTES.createSession, label: 'New Game'},
  ] as const;
  const studentLinks = studentCredential
    ? [{to: ROUTES.waiting, label: 'My Game'}, {to: ROUTES.detective, label: 'Detective'}, {to: ROUTES.secretKeeper, label: 'Secret Room'}]
    : [];

  const links = teacherProfile ? teacherLinks : studentLinks;

  return (
    <div className="app-background flex min-h-screen flex-col text-[#17233B]">
      <header className="sticky top-0 z-30 border-b border-white/70 bg-white/90 shadow-sm backdrop-blur-xl">
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link to={ROUTES.home} onClick={() => setMobileMenuOpen(false)} className="group flex items-center gap-3">
            <span className="brand-mark flex h-11 w-11 items-center justify-center rounded-2xl text-white shadow-md">
              <Compass className="h-6 w-6" aria-hidden="true" />
            </span>
            <span className="flex flex-col leading-tight">
              <span className="font-display text-lg font-extrabold tracking-tight text-[#1D2B4D] sm:text-xl">Mystery Rooms</span>
              <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#8290AA]">The classroom adventure</span>
            </span>
          </Link>

          <nav aria-label="Primary navigation" className="hidden items-center gap-2 md:flex">
            {links.map((item) => (
              <Link key={item.to} to={item.to} className={`rounded-full px-4 py-2 text-sm font-bold transition-all hover:bg-[#EEF3FF] hover:text-[#4F5FE8] ${pathname === item.to ? 'bg-[#EEF3FF] text-[#4F5FE8]' : 'text-[#66738D]'}`}>
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            {studentCredential ? (
              <Link to={ROUTES.waiting} className="flex min-h-10 items-center gap-2 rounded-full border border-[#BDEBDD] bg-[#ECFBF5] px-3 text-xs font-extrabold text-[#16845D] sm:px-4 sm:text-sm">
                <span aria-hidden="true">⭐</span><span className="max-w-28 truncate sm:max-w-none">{studentCredential.displayName}</span>
              </Link>
            ) : teacherProfile ? (
              <span className="hidden rounded-full bg-[#F1F3FF] px-4 py-2 text-xs font-bold text-[#5964C9] sm:inline-flex">Teacher Space</span>
            ) : (
              <Link to={ROUTES.studentJoin} className="primary-pill inline-flex min-h-10 items-center gap-2 rounded-full px-4 text-sm font-extrabold text-white shadow-md transition-transform hover:-translate-y-0.5">
                <Sparkles className="h-4 w-4" aria-hidden="true" /> Join the game
              </Link>
            )}
            <button type="button" aria-expanded={mobileMenuOpen} aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'} onClick={() => setMobileMenuOpen((open) => !open)} className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#E2E8F5] bg-white text-[#596782] md:hidden">
              {mobileMenuOpen ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
            </button>
          </div>
        </div>
        {mobileMenuOpen ? (
          <nav aria-label="Mobile navigation" className="border-t border-[#EDF0F8] bg-white px-4 py-3 md:hidden">
            <div className="mx-auto flex max-w-6xl flex-col gap-1">
              {links.map((item) => (
                <Link key={item.to} to={item.to} onClick={() => setMobileMenuOpen(false)} className={`rounded-xl px-4 py-3 text-sm font-bold ${pathname === item.to ? 'bg-[#EEF3FF] text-[#4F5FE8]' : 'text-[#596782]'}`}>{item.label}</Link>
              ))}
              {!teacherProfile ? <Link to={ROUTES.teacherSignIn} onClick={() => setMobileMenuOpen(false)} className="rounded-xl px-4 py-3 text-sm font-semibold text-[#7B86A0]">Teacher sign in</Link> : null}
            </div>
          </nav>
        ) : null}
      </header>

      <main className="relative flex-1 px-4 py-7 sm:px-6 sm:py-10">{children}</main>

      <footer className="border-t border-white/80 bg-white/75">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-4 text-xs font-semibold text-[#8994AA] sm:px-6">
          <span className="font-extrabold text-[#66738D]">Mystery Rooms</span>
          <span>Think • Discover • Play together</span>
        </div>
      </footer>
    </div>
  );
}
