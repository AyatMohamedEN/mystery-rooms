import {useState, type ReactNode} from 'react';
import {Compass, Menu, Sparkles, X} from 'lucide-react';
import {useAuth} from './AuthContext';
import {Link, useRouter} from './router';
import {ROUTES} from './routes';

const HEADER_LINKS = [
  {to: ROUTES.teacherSignIn, label: 'Teacher Sign-In'},
  {to: ROUTES.createSession, label: 'New Session'},
  {to: ROUTES.teacherDashboard, label: 'Dashboard'},
  {to: ROUTES.detective, label: 'Detective'},
  {to: ROUTES.secretKeeper, label: 'Secret Keeper'},
] as const;

export function AppShell({children}: {children: ReactNode}) {
  const {pathname} = useRouter();
  const {studentCredential} = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden bg-[#f5f8ff] text-slate-800">
      <div aria-hidden="true" className="pointer-events-none fixed -left-32 top-36 h-72 w-72 rounded-full bg-sky-200/30 blur-3xl" />
      <div aria-hidden="true" className="pointer-events-none fixed -right-32 bottom-20 h-80 w-80 rounded-full bg-violet-200/30 blur-3xl" />
      <header className="sticky top-0 z-30 border-b border-white/80 bg-white/90 shadow-[0_4px_20px_rgba(74,111,170,0.06)] backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link
            to={ROUTES.home}
            onClick={() => setMobileMenuOpen(false)}
            className="group flex items-center gap-2.5"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-400 to-violet-500 text-white shadow-md shadow-sky-200 transition-transform group-hover:-rotate-6">
              <Compass className="h-5 w-5" aria-hidden="true" />
            </span>
            <span>
              <span className="block font-display text-lg font-extrabold leading-tight tracking-tight text-slate-800 sm:text-xl">Mystery Rooms</span>
              <span className="hidden text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400 sm:block">Think · Explore · Discover</span>
            </span>
          </Link>

          <nav aria-label="Primary navigation" className="hidden items-center gap-1 lg:flex">
            {HEADER_LINKS.map((item) => {
              const active = pathname === item.to;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`rounded-full px-3.5 py-2 text-xs font-bold transition-all hover:bg-sky-50 hover:text-sky-700 xl:text-sm ${active ? 'bg-sky-50 text-sky-700' : 'text-slate-500'}`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            {studentCredential ? (
              <Link to={ROUTES.waiting} onClick={() => setMobileMenuOpen(false)} className="inline-flex min-h-10 items-center gap-2 rounded-full border border-emerald-100 bg-emerald-50 px-3.5 text-xs font-extrabold text-emerald-700 transition hover:bg-emerald-100 sm:px-4">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                <span className="max-w-24 truncate sm:max-w-none">{studentCredential.displayName}</span>
              </Link>
            ) : (
              <Link to={ROUTES.studentJoin} onClick={() => setMobileMenuOpen(false)} className="inline-flex min-h-10 items-center gap-2 rounded-full bg-gradient-to-r from-sky-500 to-blue-600 px-4 text-xs font-extrabold text-white shadow-md shadow-sky-200 transition hover:-translate-y-0.5 hover:shadow-lg">
                <Sparkles className="h-4 w-4" aria-hidden="true" />
                Join Game
              </Link>
            )}
            <button type="button" aria-expanded={mobileMenuOpen} aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'} onClick={() => setMobileMenuOpen((open) => !open)} className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 transition hover:border-sky-300 hover:text-sky-700 lg:hidden">
              {mobileMenuOpen ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
            </button>
          </div>
        </div>

        {mobileMenuOpen ? (
          <nav aria-label="Mobile navigation" className="border-t border-slate-100 bg-white px-4 py-3 lg:hidden sm:px-6">
            <div className="mx-auto flex max-w-6xl flex-col gap-1">
              <Link to={ROUTES.home} onClick={() => setMobileMenuOpen(false)} className={`rounded-xl px-4 py-3 text-sm font-bold ${pathname === ROUTES.home ? 'bg-sky-50 text-sky-700' : 'text-slate-600 hover:bg-slate-50'}`}>Home</Link>
              {HEADER_LINKS.map((item) => (
                <Link key={item.to} to={item.to} onClick={() => setMobileMenuOpen(false)} className={`rounded-xl px-4 py-3 text-sm font-bold ${pathname === item.to ? 'bg-sky-50 text-sky-700' : 'text-slate-600 hover:bg-slate-50'}`}>
                  {item.label}
                </Link>
              ))}
            </div>
          </nav>
        ) : null}
      </header>

      <main className="relative z-10 mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6 sm:py-9">{children}</main>

      <footer className="relative z-10 border-t border-white/80 bg-white/75 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-4 text-xs font-semibold text-slate-400 sm:px-6">
          <span className="inline-flex items-center gap-2 text-slate-600"><Sparkles className="h-4 w-4 text-amber-400" aria-hidden="true" /> Mystery Rooms</span>
          <span>Classroom Mystery Adventure</span>
        </div>
      </footer>
    </div>
  );
}
