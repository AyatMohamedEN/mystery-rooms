import {Compass, KeyRound, ShieldCheck, Sparkles, Users} from 'lucide-react';
import {useAuth} from './AuthContext';
import {Link} from './router';
import {ROUTES} from './routes';
import {IllustratedFrame} from '../components/IllustratedFrame';

const HERO_IMAGE = '/src/assets/images/mystery_clubhouse_hero_1796124955541.jpg';
const DETECTIVE_IMAGE = '/src/assets/images/detective_kid_tools_1796124956273.jpg';
const SECRET_KEEPER_IMAGE = '/src/assets/images/secret_keeper_key_1796124955689.jpg';

const HOW_TO_PLAY_STEPS = [
  {
    number: '01.',
    title: 'Join with the Class Code',
    description:
      'Enter the 8-letter code from your teacher, pick your name on the list, and wait for a quick green light.',
  },
  {
    number: '02.',
    title: 'Ask Yes-or-No Questions',
    description:
      'The Detective asks questions aloud about items in the room and taps Mark X to cross out rooms that do not match.',
  },
  {
    number: '03.',
    title: 'Guess the Secret Room',
    description:
      'When you are ready, pick the secret living room in up to two final guesses. Fewer questions means a better score!',
  },
] as const;

export function RouteDirectoryPage() {
  const {teacherProfile, studentCredential} = useAuth();

  return (
    <div className="mx-auto w-full max-w-6xl space-y-12">
      <section className="grid items-stretch gap-8 rounded-3xl border border-[#D6E2F5] bg-white p-6 shadow-xs sm:p-8 lg:grid-cols-12">
        <div className="flex flex-col justify-between gap-6 lg:col-span-6 lg:py-2">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#2563EB]">
              <span>Classroom Deduction Game</span>
              <span aria-hidden="true">·</span>
              <span>Living-Room Vocabulary</span>
            </div>

            <h1 className="mt-3 text-3xl font-bold tracking-tight text-[#152238] sm:text-5xl sm:leading-[1.1]">
              Find the Secret Living Room Together
            </h1>

            <p className="mt-4 max-w-xl text-base leading-relaxed text-[#475569]">
              One student becomes the Detective with all ten rooms on their board. Another keeps a
              single secret room. Ask sharp questions aloud, cross out clues, and solve the room!
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {studentCredential ? (
              <Link
                to={ROUTES.waiting}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
              >
                <Compass className="h-4 w-4" aria-hidden="true" />
                Back to Waiting Room ({studentCredential.displayName})
              </Link>
            ) : (
              <Link
                to={ROUTES.studentJoin}
                className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#2563EB] px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
              >
                <Users className="h-4 w-4" aria-hidden="true" />
                Join as a Student
              </Link>
            )}

            <Link
              to={teacherProfile ? ROUTES.teacherDashboard : ROUTES.teacherSignIn}
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-[#CBD5E1] bg-white px-5 py-2.5 text-sm font-semibold text-[#152238] transition-colors duration-150 hover:border-[#2563EB] hover:text-[#2563EB] whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="h-4 w-4 text-[#2563EB]" aria-hidden="true" />
              {teacherProfile ? 'Open Teacher Dashboard' : 'Teacher Sign-In'}
            </Link>
          </div>
        </div>

        <div className="lg:col-span-6">
          <IllustratedFrame
            src={HERO_IMAGE}
            alt="Sunny illustrated living room clubhouse with a sofa, bookshelf, plants, and magnifying glass"
            fallbackTitle="Mystery Rooms Clubhouse"
            fallbackIcon={<Sparkles className="h-6 w-6" aria-hidden="true" />}
            className="h-full min-h-64 overflow-hidden rounded-2xl border border-[#E4ECF9] bg-[#EFF6FF]"
            imgClassName="h-full w-full object-cover lg:h-full"
          />
        </div>
      </section>

      <section className="space-y-5">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-[#152238]">
            How a Round Works
          </h2>
          <p className="mt-1 text-sm text-[#475569]">
            Every student gets a turn to play both roles during the class session.
          </p>
        </div>

        <div className="grid gap-5 md:grid-cols-3">
          {HOW_TO_PLAY_STEPS.map((step) => (
            <div
              key={step.number}
              className="rounded-2xl border border-[#D6E2F5] bg-white p-6"
            >
              <div className="font-mono text-sm font-semibold text-[#2563EB] tabular-nums">
                {step.number}
              </div>
              <h3 className="mt-2 text-lg font-bold text-[#152238]">
                {step.title}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[#475569]">
                {step.description}
              </p>
            </div>
          ))}
        </div>
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="flex flex-col justify-between rounded-2xl border border-[#D6E2F5] bg-white p-6">
          <div>
            <div className="grid gap-5 sm:grid-cols-5 sm:items-center">
              <IllustratedFrame
                src={DETECTIVE_IMAGE}
                alt="Magnifying glass, notebook, and miniature room cards on a sky-blue desk"
                fallbackTitle="Student Play"
                fallbackIcon={<Compass className="h-5 w-5" aria-hidden="true" />}
                className="aspect-[4/3] overflow-hidden rounded-xl border border-[#E4ECF9] sm:col-span-2"
              />
              <div className="sm:col-span-3">
                <span className="text-xs font-semibold text-[#2563EB]">For Students</span>
                <h2 className="mt-1 text-xl font-bold text-[#152238]">
                  Student Rooms &amp; Waiting Area
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[#475569]">
                  Enter your class code once, wait for your turn, and jump right into your Detective
                  or Secret Keeper board.
                </p>
              </div>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap gap-2.5 border-t border-[#E4ECF9] pt-5">
            <Link
              to={ROUTES.studentJoin}
              className="inline-flex min-h-10 items-center rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] whitespace-nowrap"
            >
              Student Join
            </Link>
            <Link
              to={ROUTES.waiting}
              className="inline-flex min-h-10 items-center rounded-xl border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#334155] transition-colors duration-150 hover:border-[#2563EB] hover:text-[#2563EB] whitespace-nowrap"
            >
              Waiting Room
            </Link>
            <Link
              to={ROUTES.detective}
              className="inline-flex min-h-10 items-center rounded-xl border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#334155] transition-colors duration-150 hover:border-[#2563EB] hover:text-[#2563EB] whitespace-nowrap"
            >
              Detective Board
            </Link>
            <Link
              to={ROUTES.secretKeeper}
              className="inline-flex min-h-10 items-center rounded-xl border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#334155] transition-colors duration-150 hover:border-[#2563EB] hover:text-[#2563EB] whitespace-nowrap"
            >
              Secret Keeper
            </Link>
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-2xl border border-[#D6E2F5] bg-white p-6">
          <div>
            <div className="grid gap-5 sm:grid-cols-5 sm:items-center">
              <IllustratedFrame
                src={SECRET_KEEPER_IMAGE}
                alt="Golden key and cozy living-room frame on a sky-blue cushion"
                fallbackTitle="Teacher Controls"
                fallbackIcon={<KeyRound className="h-5 w-5" aria-hidden="true" />}
                className="aspect-[4/3] overflow-hidden rounded-xl border border-[#E4ECF9] sm:col-span-2"
              />
              <div className="sm:col-span-3">
                <span className="text-xs font-semibold text-[#B45309]">For Teachers</span>
                <h2 className="mt-1 text-xl font-bold text-[#152238]">
                  Classroom Host &amp; Controls
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[#475569]">
                  Create a session, share the 8-letter code, approve students, count spoken
                  questions, and view the class leaderboard.
                </p>
              </div>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap gap-2.5 border-t border-[#E4ECF9] pt-5">
            <Link
              to={ROUTES.teacherSignIn}
              className="inline-flex min-h-10 items-center rounded-xl bg-[#2563EB] px-4 py-2 text-xs font-semibold text-white transition-colors duration-150 hover:bg-[#1D4ED8] whitespace-nowrap"
            >
              Teacher Sign-In
            </Link>
            <Link
              to={ROUTES.createSession}
              className="inline-flex min-h-10 items-center rounded-xl border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#334155] transition-colors duration-150 hover:border-[#2563EB] hover:text-[#2563EB] whitespace-nowrap"
            >
              New Session
            </Link>
            <Link
              to={ROUTES.teacherDashboard}
              className="inline-flex min-h-10 items-center rounded-xl border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#334155] transition-colors duration-150 hover:border-[#2563EB] hover:text-[#2563EB] whitespace-nowrap"
            >
              Teacher Dashboard
            </Link>
            <Link
              to={ROUTES.roomContent}
              className="inline-flex min-h-10 items-center rounded-xl border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#334155] transition-colors duration-150 hover:border-[#2563EB] hover:text-[#2563EB] whitespace-nowrap"
            >
              Room Content
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
