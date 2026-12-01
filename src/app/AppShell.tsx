import {useState, type ReactNode} from 'react';
import {Menu, X} from 'lucide-react';
import {useAuth} from './AuthContext';
import {Link, useRouter} from './router';
import {ROUTES} from './routes';

const HEADER_LINKS = [
  {to: ROUTES.teacherSignIn, label: 'Sign In'},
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
    <div className="min-h-screen bg-[#F4F8FF] text-[#152238] flex flex-col">
      <header className="border-b border-[#D6E2F5] bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-6 py-4">
          <Link
            to={ROUTES.home}
            onClick={() => setMobileMenuOpen(false)}
            className="font-display text-xl font-bold tracking-tight text-[#152238] transition-colors duration-150 hover:text-[#2563EB] whitespace-nowrap shrink-0"
          >
            Mystery Rooms
          </Link>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6 text-sm font-semibold text-[#475569]"
          >
            {HEADER_LINKS.map((item) => {
              const active = pathname === item.to;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`transition-colors duration-150 hover:text-[#2563EB] hover:underline underline-offset-8 decoration-2 whitespace-nowrap shrink-0 ${
                    active ? 'text-[#2563EB] underline' : ''
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {studentCredential ? (
              <Link
                to={ROUTES.waiting}
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] px-4 py-2 text-sm font-semibold text-[#065F46] transition-colors duration-150 hover:bg-[#D1FAE5] whitespace-nowrap shrink-0"
              >
                {studentCredential.displayName}
              </Link>
            ) : (
              <Link
                to={ROUTES.studentJoin}
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-xl bg-[#2563EB] px-4 py-2 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
              >
                Student Join
              </Link>
            )}

            <button
              type="button"
              aria-expanded={mobileMenuOpen}
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              onClick={() => setMobileMenuOpen((open) => !open)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#CBD5E1] bg-white text-[#334155] transition-colors duration-150 hover:border-[#2563EB] hover:text-[#2563EB] md:hidden"
            >
              {mobileMenuOpen ? (
                <X className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Menu className="h-5 w-5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {mobileMenuOpen ? (
          <nav
            aria-label="Mobile navigation"
            className="border-t border-[#E4ECF9] bg-[#F8FAFF] px-6 py-4 md:hidden"
          >
            <div className="flex flex-col gap-2">
              <Link
                to={ROUTES.home}
                onClick={() => setMobileMenuOpen(false)}
                className={`rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors ${
                  pathname === ROUTES.home
                    ? 'bg-white text-[#2563EB]'
                    : 'text-[#334155] hover:bg-white'
                }`}
              >
                Home
              </Link>
              {HEADER_LINKS.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  onClick={() => setMobileMenuOpen(false)}
                  className={`rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors ${
                    pathname === item.to
                      ? 'bg-white text-[#2563EB]'
                      : 'text-[#334155] hover:bg-white'
                  }`}
                >
                  {item.label}
                </Link>
              ))}
            </div>
          </nav>
        ) : null}
      </header>

      <main className="flex-1 px-6 py-8 sm:py-10">{children}</main>

      <footer className="border-t border-[#D6E2F5] bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-4 text-xs font-medium text-[#64748B]">
          <span>Mystery Rooms</span>
          <span>Classroom Living-Room Deduction Game</span>
        </div>
      </footer>
    </div>
  );
}
