
# Mystery Rooms — Implementation Plan

**Status:** Active implementation and verification. Phases 1–11 are merged. The Phase 12 security test suite and internal-helper privilege lockdown are merged and have passed against the connected Supabase project. Phase 12 sign-off is not yet complete: Supabase still reports three SECURITY DEFINER views as critical, and `app_private` remains in Data API Exposed Schemas. Phase 13 browser end-to-end testing and deployment preparation remain pending. No class deployment, live round, or schedule generation has been started.

**Rules version:** 2, aligned with `PROJECT_SPEC.md`, `DATABASE_SCHEMA.md`, and `SECURITY_RULES.md`.

Work starts only after the project owner explicitly approves this documentation. Phases then run in the order below. A phase is finished when its acceptance checks pass, including the backend checks, not when a screen has been drawn.

Spoken questions, in-game Yes/No answers, speech recognition, in-game chat, and automatic Secret Keeper scoring are not phases and are not tasks inside any phase.

## 1. Phase map

```text
Phase 1   Project setup and architecture
Phase 2   Supabase setup and secure database structure
Phase 3   Authentication, shared session access code, and teacher join approval
Phase 4   Classroom session and student rotation status
Phase 5   Secure role assignment and pairing
Phase 6   Secret room selection and access control
Phase 7   Teacher Dashboard, secret image, and Question Counter
Phase 8   Detective screen
Phase 9   Secret Keeper screen
Phase 10  Round completion and Detective-only scoring
Phase 11  Leaderboard
Phase 12  Security and permission testing
Phase 13  End-to-end testing and deployment preparation
```

Phases 1 through 11 each include the tests for the behavior they introduce. Phase 12 runs the full security list. Phase 13 runs the full classroom path on the hosted project.

`OPEN — Requires project owner approval` items stay out of the phase that would otherwise guess them. The blocking list is in section 4.

## 2. Architecture constraints for every phase

- React, TypeScript, Vite, and Tailwind on the client. Supabase for data, auth, storage, and realtime.
- Client modules match `PROJECT_SPEC.md` section 14: `session`, `roster`, `schedule`, `teacher`, `detective`, `secret-keeper`, `rooms`, `scoring`, `realtime`.
- The client sends intents. Trusted functions from `DATABASE_SCHEMA.md` section 10 perform privileged writes.
- Protected backend operations derive student identity (`session_student_id`, `session_id`) from the verified, trusted authentication/session credential—never from client-supplied identity parameters alone.
- The Detective module has no query path to `secrets`.
- The Secret Keeper module requests `secret_keeper_room` only, with no direct `SELECT` on `secrets` or `room_catalog`.
- The service-role key is never referenced by client code.

## 3. Phases

### Phase 1 — Project setup and architecture

**Purpose:** Create the browser shell and the module boundaries, with no live game data.

Work:

- Create the Vite, React, TypeScript, and Tailwind application.
- Add routes for teacher sign-in, create session, Teacher Dashboard, student join, waiting, Detective, and Secret Keeper.
- Add shared types for the session statuses, round statuses, and the three role statuses: Not completed, Temporarily assigned, and Completed.
- Put placeholder copy on each route that names the confirmed purpose of that screen.
- Keep the Vocabulary Guide text in the Detective module as static copy: Sofa, Two chairs, Three books, TV, Two lamps, Table, Two plants.

Depends on: explicit approval to leave planning.

Acceptance:

- The development server starts and the production build succeeds.
- Each route renders without a backend.
- Searching the Detective module finds no secret-table client.
- No route offers a question form, a Yes/No control, a microphone, or a score other than a placeholder for the question count.

### Phase 2 — Supabase setup and secure database structure

**Purpose:** Create the hosted project and the rules-version-2 schema with Row Level Security in place before feature screens depend on it.

Work:

- Create the Supabase project after the hosting decision, or on a private project the owner names.
- Add migrations for every table, constraint, view, and function stub in `DATABASE_SCHEMA.md`, except seeding the 10 images if the files are not supplied yet.
- Enable and force Row Level Security. Revoke browser writes.
- Add the policy sketch from `SECURITY_RULES.md` section 9, ensuring no direct Secret Keeper `SELECT` on `secrets` or `room_catalog`, Detective `room_catalog` access gated on both `assignment_status = 'active'` and `rounds.status IN ('active', 'paused')`, and `detective_result` omitting `final_question_count`.
- Confirm there is no `prompts`, `prompt_attempts`, `score_entries`, client-readable access-code column on `game_sessions`, or furniture-Boolean column.

Depends on: Phase 1 for the client that will eventually call this project. The migration itself can be written against the schema document. `OPEN — Requires project owner approval`: hosting region.

Acceptance:

- Migrations apply on an empty database through the migration tool.
- Every table has a policy test for teacher, Detective, Secret Keeper, a joined student with no current seat, and anonymous.
- Anonymous reads of game tables return nothing.
- Browser roles cannot insert into pairings, secrets, participation, eliminations, guesses, or rounds.
- The service-role key is not in the client environment.

### Phase 3 — Authentication, shared session access code, and teacher join approval

**Purpose:** The teacher signs in with username and password, generates one 8-character (12-hour) shared access code per session, shares it with students on the Waiting List, approves or rejects pending join and rejoin requests, and binds each approved browser to a single active 30-minute renewable `session_student_id` credential.

Work:

- Author Phase 3 forward migration (`0007+`) transitioning from the Phase 2 per-student `student_access_codes` schema to `session_access_codes` (12-hour TTL), `session_join_requests`, `student_sessions` (30-minute renewable TTL), `app_private.join_rate_limits`, `teacher_join_requests`, `profiles.username` + profile provisioning, and updated `app_private` predicates + Phase 3 RPCs (including `renew_student_session` and atomic prior-session revocation on rejoin approval).
- Implement confirmed teacher sign-in via **Username + Password** compatible with Supabase Auth: the browser collects only `username` and `password` (never prompting for an email address), normalizes/validates the username, maps it deterministically to a reserved synthetic internal email (`<normalized_username>@teachers.mystery-rooms.invalid`), calls standard `supabase.auth.signInWithPassword`, and binds `auth.uid()` to `public.profiles` (`username`, `display_name`). No custom password table or browser-side privileged keys.
- Implement `issue_session_access_code` (8 characters, 12-hour expiry, immediate revocation of any prior active code), `revoke_session_access_code`, `verify_session_access_code`, `request_session_join`, `approve_join_request` (atomically revoking any prior active `student_sessions` row for that `session_student_id` on rejoin), `reject_join_request`, `claim_approved_join`, `renew_student_session`, and `revoke_student_session` as specified in `SECURITY_RULES.md` section 3.
- Implement Supabase Edge Functions for student JWT minting (`claim-approved-join`) and automatic 30-minute credential renewal (`student-session-renew`) using a server-only signing secret, avoiding `auth.users` rows for students (preserving `PROJECT_SPEC.md` section 16) while remaining natively compatible with PostgREST RLS (`request.jwt.claims`) and Realtime (`supabase.realtime.setAuth()`).
- Verify on every join-flow and renewal call that the session is eligible for joining (not `completed` or `cancelled`, `ended_at IS NULL`) and that `close_session` revokes active `session_access_codes`, expires pending `session_join_requests`, and revokes active `student_sessions`.
- Never expose Waiting List names (`session_students`) before validating the shared access code; return only that session's registered Waiting List upon code verification.
- Bind each pending join request to a single-use `claim_secret` (storing only `claim_secret_hash`) so students cannot bypass teacher approval or claim another student's approved request.
- Enforce single active connection per `session_student_id` via `student_sessions` (`revoked_at IS NULL`) and verify `revoked_at IS NULL AND expires_at > now()` + open game session on every student read, write, signed-URL grant, and renewal so teacher revocation blocks further access immediately.
- Support the confirmed disconnect rejoin flow: a disconnected student submits a new join request using their registered Waiting List name and the active shared code; teacher approval is required again and atomically revokes any prior active `student_sessions` row before activating the new session.
- Derive student identity (`session_student_id`, `session_id`, `student_session_id`) strictly from the verified, trusted student JWT on every subsequent read and write, never trusting client-supplied student or session IDs.
- Return plaintext 8-character shared code and `claim_secret` once. Store verifiers only. Hold the shared-code plaintext in **page memory only** (never `localStorage`, `sessionStorage`, or DB plaintext); if the Teacher Dashboard is reloaded and plaintext is unavailable, the teacher generates a new code (immediately revoking the previous code).
- Rate-limit failed code-verification attempts and join requests (including repeated rejoin requests). Production numeric rate-limit thresholds, exact 8-character alphabet, and verifier parameters remain open and may use temporary test values during verification.

Depends on: Phase 2. `OPEN — Requires project owner approval`: exact 8-character alphabet, verifier parameters, and production numeric rate-limit thresholds (test values may be used in automated verification), plus operational teacher-account provisioning policy and Edge Function JWT signing key configuration.

Acceptance:

- Teacher signs in using Username + Password only without entering an email address, and `profiles` maps cleanly to `auth.uid()`.
- Two teachers cannot read each other's sessions, shared codes, or join requests.
- Unauthenticated callers cannot read Waiting List names before submitting a valid 8-character shared session code.
- Validating a shared code returns only that single session's Waiting List and rejects codes from other sessions.
- A wrong, revoked, expired (after 12 hours), and closed-session shared code all fail with the same generic message and create no join request or session identity.
- Shared-code plaintext is held only in dashboard page memory; reloading the Teacher Dashboard clears plaintext and requires generating a new code, which immediately invalidates the previous code.
- A pending or rejected student cannot bypass teacher approval to enter `/waiting`, read `my_seat`, or call student operations, and another browser cannot claim an approved request without its `claim_secret`.
- Approving a request issues a 30-minute student JWT bound strictly to that `session_student_id`; substituting a client-supplied student id does not switch identity, and active gameplay automatically renews the 30-minute credential via `student-session-renew` while unrevoked and open.
- Rejoining after disconnect requires a new join request with the shared code + registered name and fresh teacher approval; approving the rejoin atomically revokes any prior active `student_sessions` row so only one active connection exists and stale tabs are blocked immediately.
- Automated tests using temporary test expiry and rate-limit configuration values verify that expired 12-hour codes and expired 30-minute student sessions fail, and repeated failed code attempts and join requests are rate-limited.
- The database, browser storage, events, and logs contain no plaintext shared code, code verifier, `claim_secret`, or `claim_secret_hash`.
- Regenerating or revoking the shared code makes the old code fail immediately; revoking an active student session makes stale student JWTs fail subsequent reads, writes, renewals, and new signed-URL requests immediately.
- A joined student cannot issue codes, approve requests, revoke sessions, or edit the Waiting List.

### Phase 4 — Classroom session and student rotation status

**Purpose:** The teacher can create a session, generate its shared access code, add present students to the Waiting List, and see each student as Not completed for both roles.

Work:

- Implement `create_session` and `add_session_student` while the session is `roster`.
- Show the Waiting List (roster) and the two role statuses from `teacher_role_status`.
- Require a display name on each roster row. Allow duplicate names and keep the UUID as the identity.
- Do not add a saved class-roster importer while that decision is open.

Depends on: Phase 3.

Acceptance:

- The teacher can add more than two students to the Waiting List.
- Before any round, every student shows Not completed for Detective and Not completed for Secret Keeper.
- No pairing, assignment, or participation row exists yet.
- A student credential cannot add a student.

### Phase 5 — Secure role assignment and pairing

**Purpose:** Lock the roster and store a complete, valid set of pairs.

Work:

- Implement `lock_roster_and_build_schedule` exactly as `PROJECT_SPEC.md` section 4 and `DATABASE_SCHEMA.md` section 10.
- Refuse to lock fewer than 2 students.
- Shuffle with Fisher–Yates and a cryptographic random integer, then assign round `r` Detective to shuffled index `r - 1` and Secret Keeper to index `r` modulo N.
- Persist all N rows in one transaction. A second call returns the same rows.
- Show the pairs and the per-role statuses on the Teacher Dashboard.
- Do not add a hand-pick control, a per-slot random draw, or a reset control.
- Reject roster modification requests once `roster_locked_at` is set (or the session leaves `roster`); a roster change requires a new session under the current plan while post-lock edits remain open.

Depends on: Phase 4.

The shift-by-one schedule is the required pairing method because a fresh random draw for each seat can leave one student as the only remaining Detective and the only remaining Secret Keeper. The 3-student counterexample in the specification is a permanent test fixture, not a story.

Acceptance:

- With 8 students, the database holds 8 pairs, 8 different Detectives, 8 different Secret Keepers, and 16 seats.
- Every pair has two different students.
- Each student appears once in the Detective column and once in the Secret Keeper column.
- The fixture that draws Detective A with Secret Keeper B, then Detective B with Secret Keeper A, is not what this function produces. Its output for 3 students still has a last round of two different students.
- A client-supplied student id does not change a pair.
- Two concurrent lock calls create one schedule.
- Post-lock roster modification requests (`add_session_student` or roster edits) are rejected by the backend.
- A student credential cannot call the function.
- Statuses remain Not completed for both roles until a round starts.

### Phase 6 — Secret room selection and access control

**Purpose:** Starting a round picks one of the 10 rooms on the server and exposes images according to role.

Work:

- Store the 10 images in a private bucket and the 10 `room_catalog` rows, once the files are supplied.
- Implement `start_round` for the lowest `pending` round number: create the attempt, both temporary assignments, and one random `secrets` row.
- Issue image access as in `SECURITY_RULES.md` section 5 using short-lived signed URLs and enforcing authorization checks (`assignment_status = 'active'` and `rounds.status IN ('active', 'paused')`, plus role match) whenever new image access is issued, without claiming instant revocation of already-issued signed URLs.
- Enforce that the Secret Keeper has no direct `SELECT` on `secrets` or `room_catalog` and receives only their assigned room through `secret_keeper_room`.
- Enforce that Detective `room_catalog` and image access stops when the round becomes `completed` or `abandoned` (never relying solely on `assignment_status`).
- Move the two students on that pair to Temporarily assigned.
- Leave every other student's statuses unchanged.

Depends on: Phase 5. `OPEN — Requires project owner approval`: the image files. Without them, this phase can still test ids and policies with placeholder objects, and the real images block only the visual check.

Acceptance:

- A catalog other than 10 rows prevents start.
- Exactly one `secrets` row exists for the attempt, and its source is `random`.
- Repeating the start request id does not create a second secret.
- The Detective credential can read 10 catalog rows and mint image access only while the round is `active` or `paused` (refused once `completed` or `abandoned`), and cannot read `secrets`.
- The Secret Keeper credential receives one room through `secret_keeper_room` (the same room the teacher reads) while the round is `active` or `paused`, and cannot directly select `secrets`, `room_catalog`, or the other nine objects.
- A student who is not on the pair can read neither the catalog nor the secret.
- Detective responses, errors, and Realtime payloads contain no secret room id.

### Phase 7 — Teacher Dashboard, secret image, and Question Counter

**Purpose:** The teacher can run the sitting and record spoken questions by hand.

Work:

- Show the secret image from `teacher_secret_room` during `active` and `paused` rounds.
- Show elimination marks as read-only.
- Implement Add Question, decrement, and direct edit through `set_question_count`.
- Show the current integer.
- Implement pause, resume (`rounds.status = 'active'` and `game_sessions.status = 'in_round'`), abandon, and close session (abandoning any `active` or `paused` round first, setting `completed` or `cancelled`, revoking the active shared code, expiring pending join requests, and revoking active student sessions).
- Disable the counter unless the round is `active`.

Depends on: Phase 6.

Acceptance:

- The teacher sees the same image the Secret Keeper is assigned.
- Add Question increases the stored count by one when the teacher sends the next integer.
- Repeated or concurrent Add Question actions must not silently lose increments or overwrite a newer counter value with a stale value.
- Decrement and edit store the integer the teacher submitted, and values below 0 are rejected.
- Detective and Secret Keeper calls are rejected.
- A paused, completed, or abandoned round rejects the counter.
- `resume_round` restores `rounds.status = 'active'` and `game_sessions.status = 'in_round'`.
- `close_session` abandons any in-progress round first, sets `completed` or `cancelled` according to cycle completion, and rejects previously active shared codes, pending join requests, and active student sessions.
- The teacher's screen shows the Detective's current marks and does not itself write them.

### Phase 8 — Detective screen

**Purpose:** The current Detective can use the 10 images, the guide, elimination, and two guesses.

Work:

- Render all 10 images (while `active` or `paused`) and the Vocabulary Guide.
- Implement mark and undo through `eliminate_room` and `undo_elimination`.
- Show the remaining count as 10 minus active marks.
- Implement final room selection through `submit_final_guess`, enforcing sequential attempt numbering (attempt 2 only after an incorrect attempt 1).
- After the first incorrect guess, show that one attempt remains, without showing the secret room.
- Show only guess correctness and round outcome in `detective_result` (without exposing `final_question_count`).
- Do not add a question picker or an answer form.

Depends on: Phase 6. The guess-completion behavior is finished in Phase 10; this phase still submits the guess and shows the authorized result.

Acceptance:

- Only the current Detective can mark, undo, and guess.
- The Secret Keeper's calls to those functions fail.
- Undo restores the remaining count.
- Marks and guesses fail when the round is not `active`.
- The first incorrect guess does not complete the round.
- Submitting attempt 2 out of order (without an existing incorrect attempt 1) is rejected transactionally.
- The screen and `detective_result` never render a secret flag or `final_question_count`.

`OPEN — Requires project owner approval`: hiding marked rooms from the guess control. The screen allows a guess on any of the 10 until that is approved.

### Phase 9 — Secret Keeper screen

**Purpose:** The current Secret Keeper sees only the assigned room image.

Work:

- Render `secret_keeper_room` while the round is `active` or `paused`.
- Render a safe round-ended status update (from `my_seat` and/or `secret_keeper_round_ended`) when the round becomes `completed` or `abandoned`, without exposing Detective guesses, `secrets.room_id`, or `final_question_count`.
- Omit the other images, the catalog, the counter, elimination, guesses, and any answer control.

Depends on: Phase 6.

Acceptance:

- The image matches the teacher's secret image for that round.
- Direct reads of `secrets`, `room_catalog`, and the other storage objects fail for this credential.
- When the round completes or is abandoned, the Secret Keeper receives the safe round-ended status update and stops receiving active room access from `secret_keeper_room`; the update contains no guesses, no secret room id, and no `final_question_count`.
- The screen has no Yes/No control and no question list.

### Phase 10 — Round completion and Detective-only scoring

**Purpose:** A normal round ends on the guess, records both roles, and stores the question count as the Detective score.

Work:

- Inside `submit_final_guess`, enforce sequential attempts and complete the round on a correct guess or on the second guess, using the transaction in `DATABASE_SCHEMA.md`.
- Set `outcome` to `detective_won` or `detective_lost`.
- Copy `question_count` into `final_question_count`.
- Write exactly two participation rows and mark both assignments completed.
- Set the pairing to `satisfied`.
- Move the session to `between_rounds` or `cycle_complete`.
- Emit safe completion status updates (`round_completed` for teacher; `secret_keeper_round_ended` for Secret Keeper).
- Keep abandon as a separate teacher path that preserves the abandoned round audit row, writes no participation, leaves `final_question_count` null, emits safe status updates, and leaves the pairing `pending`.
- Do not add points for a win, a loss, or Secret Keeper participation.

Depends on: Phases 5, 7, and 8.

Acceptance:

- A correct first guess completes the round as `detective_won` and leaves the second guess unused.
- A wrong first guess leaves the pair Temporarily assigned.
- A correct second guess completes the round as `detective_won`.
- A wrong second guess completes the round as `detective_lost`.
- In every completed case, `final_question_count` equals the counter at that moment (visible to the teacher and absent from `detective_result`), and the Secret Keeper score contribution is absent.
- Exactly two participation rows exist, one per role.
- Both students become `Completed` for the role they just played, and each student's other role retains its existing status (remaining `Completed` if already completed in an earlier round, or `Not completed` if not yet played—never resetting an already completed role to `Not completed`).
- Abandon writes no participation, nulls `final_question_count` (preserving the abandoned round as an audit record), returns each student's status for that abandoned round's assigned role from `Temporarily assigned` back to `Not completed` while preserving any already `Completed` status on their other role, and allows that pair to be started again.
- Abandoned-round replay test: starting that abandoned pairing again verifies that (1) a new secret assignment is created using a fresh uniform random selection from the 10 rooms (it may coincidentally select the same room as the abandoned attempt), (2) the Question Counter starts at `0`, (3) eliminations start empty (0 active marks, 10 remaining rooms), (4) the Detective receives two fresh final guess attempts, (5) the abandoned attempt creates no `participation_records`, and (6) the abandoned attempt contributes no leaderboard score.
- The teacher does not have to press a separate complete button after a normal guess.
- A third guess fails.
- Eight completed rounds for eight students produce 16 participation rows and status `cycle_complete`.

### Phase 11 — Leaderboard

**Purpose:** The teacher can see accumulated Detective scores, with lower totals described as better.

Work:

- Read `leaderboard`.
- Show each scored student's display name and Detective total.
- Include only students with a completed Detective participation.
- State on the screen that fewer questions is a better result.
- Show equal totals as tied, with no secondary ordering presented as a ranking rule.

Depends on: Phase 10. `OPEN — Requires project owner approval`: a tie-break, and whether students can open this view or read final question counts. The teacher view is the required work.

Acceptance:

- Inside one cycle, the displayed total equals that student's one completed `final_question_count`.
- A Secret Keeper-only participation does not add to any total.
- An abandoned round adds no score to any total.
- A student who has not finished a Detective round is omitted, not listed as 0.
- A win and a loss with the same question count produce the same total.
- Two equal totals are not labeled as first and second.
- The Detective credential cannot read `final_question_count` or change the total.

### Phase 12 — Security and permission testing

**Purpose:** Run the whole acceptance list in `SECURITY_RULES.md` section 14 against the project the class would use.

Work:

- Execute every isolation, shared-code, join-approval, duplicate-connection, rotation, secret, counter, elimination, and guess test in that section.
- Add the phase tests from Phases 5 through 11 where they are security-relevant: 8-student schedule, 3-student last-pair fixture, post-lock roster edits rejected, Secret Keeper denied direct `SELECT` on `secrets` and `room_catalog` and denied the other nine rooms, Detective `room_catalog`/image access revoked when the round is `completed` or `abandoned` (not relying on assignment status alone), `detective_result` omitting `final_question_count`, Secret Keeper round-end status update omitting guesses/secret id/`final_question_count`, student identity derived from trusted credential rather than client-supplied parameters, approval-bypass and duplicate active connection rejection, short-lived signed URL issuance checks, counter denied to students, sequential two-guess completion, closed-session code and student-session invalidation, and abandon without participation.
- Scan the client bundle for the service-role key.

Depends on: Phases 2 through 11 for the features included. Open product decisions that were left unimplemented are listed in the report rather than filled in for the test.

Acceptance:

- The section 14 list passes.
- No test is satisfied only by hiding a control. Each denial is a failed read or a failed function call with the restricted credential.
- A documented open decision has no pretend passing test that assumes an answer.

### Phase 13 — End-to-end testing and deployment preparation

**Purpose:** Prove one full sitting and prepare deployment without deploying to a class until the owner asks.

Work:

- Run three browser contexts: teacher, Detective, and Secret Keeper.
- Walk an 8-student schedule through at least one completed round, one abandoned round, a restarted (replayed) pair, a two-guess loss, and a one-guess win, using placeholder or real images according to what the owner has supplied.
- Verify the abandoned-round replay path end-to-end (a new secret assignment created via a fresh uniform random selection from the 10 rooms—which may coincidentally select the same room as the abandoned attempt—counter at 0, empty eliminations, two fresh guesses, zero participation/score from the abandoned attempt, and preserved status on any previously completed other role).
- Confirm the meeting audio stays outside the app: no microphone permission and no question request in the network log.
- Apply retention only after that open decision is approved.
- Prepare the production build, environment separation, and the bundle scan.
- Do not deploy to students until the owner approves deployment. This phase prepares that step.

Depends on: Phase 12. `OPEN — Requires project owner approval`: whether a student disconnect should auto-pause or auto-abandon an active round, retention, privacy sign-off, and the deployment target.

Acceptance:

- The teacher can create a session, add students to the Waiting List, copy the shared session code, approve joining students, lock the schedule, start a round, see the secret image, change the counter, watch an elimination, and see the result and leaderboard.
- The Detective can see 10 images and the Vocabulary Guide while active/paused, undo an X, finish by guess, and see guess correctness and outcome without `final_question_count`.
- The Secret Keeper sees one image while active/paused and receives a safe round-ended update without guesses, secret id, or `final_question_count`.
- Abandoned, replayed, and completed outcomes match Phase 10.
- Reload does not reset the cycle or reveal the secret to the Detective.
- The deployment checklist names the host and region only after the owner approves them.

## 4. Open decisions and the phases they block

| Open item | What may proceed | What stays blocked |
| --- | --- | --- |
| Tie-break | Phase 11 shows equals as tied | Any ordered winner among equals |
| Loss reveal | Incorrect guesses omit the secret id | A Detective view of the secret after a loss |
| Guessing a marked room | All 10 rooms can be guessed | A block on rooms that have an X |
| Code shape and rate limits | One 8-character, 12-hour shared code (revocable & regenerable, immediately invalidating old code; page-memory-only plaintext, regenerate on reload) + rate-limited verification/join flow | Production 8-character alphabet, verifier parameters, and numeric rate-limit thresholds (temporary test values allowed during verification) |
| Student leaderboard | Teacher leaderboard and final question counts | A student route to `leaderboard` or `final_question_count` |
| Roster edits after lock | Lock, then reject post-lock roster modification requests | Add or remove after lock |
| Disconnect | Reload from the server; disconnected student rejoins via new join request + shared code + teacher approval (revoking prior session) | Auto-pause or auto-abandon of an active round on student dropout |
| Saved class list | Names typed for this session | An importer |
| Image files | Policy tests with placeholders | The real visual check in Phases 6, 8, 9, and 13 |
| Retention and school privacy | Session-scoped names | Deletion jobs and a real student pilot |
| Hosting | Local development | The hosted project region and public URL |

## 5. Testing approach

| Layer | Proves | Starts |
| --- | --- | --- |
| Migration tests | The database matches `DATABASE_SCHEMA.md` | Phase 2 (updated in Phase 3 for shared-code tables) |
| Policy tests | Each credential receives only its rows; Secret Keeper has no direct `secrets` or `room_catalog` select; Detective catalog access ends on round completion/abandon | Phase 2, extended as reads are added |
| Shared code, teacher auth, & approval tests | Username+Password teacher sign-in without email input; 8-char, 12-hr hashed, revocable, regenerable codes (page-memory plaintext cleared on reload); rate-limited verification & join requests; Waiting List hidden before valid code; pending/rejected cannot bypass approval; 30-min student JWT with auto-renewal; immediate DB revocation; rejoin re-approval revoking prior active connection; closed-session rejection; credential-derived student identity | Phase 3 |
| Schedule fixtures | 8 students produce a full valid cycle; the 3-student trap does not occur; post-lock roster edits are rejected | Phase 5 |
| Secret tests | Detective receives 10 images while active/paused and no secret id; Secret Keeper receives one image via `secret_keeper_room`; signed URLs use short TTL and issuance checks | Phase 6 |
| Counter tests | Teacher edits an active round; repeated or concurrent Add Question actions do not lose increments or overwrite newer values with stale ones; students and closed/paused rounds cannot | Phase 7 |
| Elimination tests | Detective mark and undo; Secret Keeper denied; remaining count | Phase 8 |
| Guess fixtures | First wrong continues; second wrong loses; out-of-order attempt 2 fails; correct wins; `detective_result` omits `final_question_count`; score unchanged by outcome | Phases 8 and 10 |
| Rotation and replay fixtures | Completed roles are independent and preserve the other role's status; abandon restores the assigned role to Not completed; replayed round creates a new secret assignment via a fresh uniform random selection from the 10 rooms (which may coincidentally select the same room as the abandoned attempt), zero counter, empty eliminations, two fresh guesses, and zero participation/score from the abandoned attempt | Phase 10 |
| Leaderboard fixtures | Sum of Detective final counts only; abandoned rounds and missing Detective rounds are omitted; ties are unlabeled | Phase 11 |
| Three-browser pass | Teacher, Detective, and Secret Keeper together, including safe Secret Keeper round-end status | Phase 13 |
| Bundle scan | No service-role key or signing secrets | Phases 2 and 12 |

A hidden button is not a passing security test.

## 6. Risks

| Risk | Safeguard |
| --- | --- |
| An implementer restores per-click random draws | Phase 5 fixture for the 3-student trap, plus unique keys that still cannot save a bad last pair if the generator is wrong |
| The old one-participation-per-student key returns | Unique key includes `game_role`. Phase 10 checks that completing one role leaves the other role's existing status intact |
| A question or Yes/No table is added | Schema review in Phase 2 rejects those tables |
| The secret id is copied into a public event | Allow-list in `DATABASE_SCHEMA.md` section 6. Phase 12 reads events as the Detective |
| The Secret Keeper receives `secrets` or `room_catalog` directly | No direct select grant on either table. Phase 6 and Phase 12 test direct selects with that credential |
| Detective catalog access persists after round end | Policy requires both `assignment_status = 'active'` and `rounds.status IN ('active', 'paused')`; signed URLs use short TTLs and issuance checks |
| `final_question_count` leaks to the Detective | Excluded from `detective_result` and Detective events; tested in Phase 8 and Phase 12 |
| The question count becomes a second scoring system | `final_question_count` is the only score. No `score_entries` table |
| Shared code is guessed or approval queue flooded | Verifier, rate limits on both code attempts and join requests, generic errors, expiry, revocation, closed-session rejection |
| Student selects another student's name on Waiting List | Single active connection per `session_student_id` blocks claiming an occupied seat; teacher approval gate and server-side identity binding; project owner accepts that teacher approval does not independently prove real-world identity |
| Student bypasses teacher approval or claims another request | `pending`/`rejected` requests grant zero access; `claim_secret_hash` binds approved claim to requesting browser; `claim_approved_join` assigns `session_student_id` server-side |
| Duplicate active connections for one student | Partial unique active index on `student_sessions (session_student_id) WHERE revoked_at IS NULL` + atomic revocation of prior active session upon teacher-approved rejoin |
| A stale token keeps a finished role or revoked seat | Functions/RLS/renewal re-read `student_sessions` (`revoked_at IS NULL AND expires_at > now()`), `game_sessions`, `round_assignments`, and `rounds.status`, deriving identity solely from the verified 30-min JWT (blocking revoked sessions immediately without waiting for JWT expiry) |
| Abandon still blocks the pair | Pairing returns to `pending` and participation stays empty; replay test verifies fresh state |
| The service-role key or signing secrets reach the browser | Server-only secret and bundle scan |

## 7. What this plan does not include

- Application work before the owner approves the documents.
- Speech recognition, meeting audio inside the app, stored questions, stored spoken answers, or automatic answer checking.
- Individual per-student access codes, unapproved student self-join, a hand-picked pair, or a cycle reset.
- Secret Keeper points, bonuses, penalties, or a score that mixes both roles.
- Deployment to a real class before Phase 13 is accepted and the owner asks for deployment.

## 8. Approval gate

The current task ends at the updated documents. Phase 1 begins only when the project owner says to start implementation. Open rows in section 4 can stay open if the owner approves starting the unblocked parts; they are not filled in by the implementer.
