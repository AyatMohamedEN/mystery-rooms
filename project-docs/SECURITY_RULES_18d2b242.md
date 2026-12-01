# Mystery Rooms — Security Rules

**Status:** Security design only. These rules are not implemented. A written rule is not a claim that a deployed application enforces it.

**Rules version:** 2, aligned with `PROJECT_SPEC.md` and `DATABASE_SCHEMA.md`.

The Detective must not learn which of the 10 rooms is secret except by their own correct guess. The Secret Keeper must receive only the assigned room. Only the teacher can change the question count. Only the Detective can mark rooms and submit the two final guesses. Spoken answers are not stored and are not judged.

## 1. Security principles

1. **Backend authority.** The browser may request an action. The server decides the schedule, the secret room, guess correctness, the stored question count, participation, and the leaderboard total.
2. **Least privilege.** Each credential receives the rows its current screen needs.
3. **Session isolation.** A credential for one session cannot read or change another session.
4. **No secret in the Detective client.** The secret room id is absent from Detective rows, views, function results, errors, logs, browser storage, and Realtime.
5. **One image for the Secret Keeper.** That credential cannot read the other nine catalog rows or their storage objects, and has no direct select on `secrets` or `room_catalog`.
6. **Participation follows completion.** Only the completion transaction inside `submit_final_guess` inserts `participation_records`.
7. **No implicit reset.** Role history stays for the session. A new cycle is a new session.
8. **Privacy by default.** The game stores a session display name and game state. It does not store spoken audio or answer text.
9. **No service-role key in the frontend.** The Vite app receives the public Supabase URL and the anon key only.

## 2. Who can do what

### Teacher

The signed-in teacher (authenticated via **Username + Password** mapped internally to a reserved synthetic email in Supabase Auth without requiring the teacher to enter an email address) who owns the session may:

- Create the session and manage its Waiting List (`session_students`) while the status is `roster` (post-lock roster modification requests are rejected).
- Issue, revoke, regenerate, copy, hide, and reveal (from page memory only) the session's 8-character, 12-hour shared access code through the rules in section 3; after a dashboard reload, generate a new code (immediately revoking the previous code).
- Read pending and decided join requests for their own session, approve or reject pending join and rejoin requests (`session_join_requests`), and revoke an active student session (`student_sessions`) at any time to immediately block further access.
- Build the schedule through `lock_roster_and_build_schedule`.
- Start, pause, resume (`rounds.status = 'active'`, `game_sessions.status = 'in_round'`), abandon, and close (`completed` or `cancelled`, abandoning any in-progress round first and revoking the active shared code, pending join requests, and active student sessions), within the lifecycle in the specification.
- Read the secret room image for their own session.
- Read elimination marks.
- Call `set_question_count` while the round is `active`.
- Read round results, `final_question_count`, and the session leaderboard.

The teacher cannot update protected tables with a direct browser write. Hide and reveal of the shared code operate only on plaintext held in dashboard page memory from the issue or regeneration response (never stored in `localStorage`/`sessionStorage`). There is no reveal API that reads `code_hash` back into plaintext; reloading the dashboard requires generating a new code, which immediately revokes the prior code.

### Detective

While the student holds an unrevoked, approved student credential (`student_sessions`) and has an `active` Detective assignment (`round_assignments.assignment_status = 'active'`) **and** the round status (`rounds.status`) is `active` or `paused`, that Detective may:

- Read all 10 `room_catalog` rows (via `detective_room_board` / `room_catalog`) and request short-lived storage access for those 10 images. Room catalog and image-issuance access are revoked when `rounds.status` becomes `completed` or `abandoned` and are never granted based on `assignment_status` alone.

While the Detective assignment is `active` **and** `rounds.status` is `active`, that Detective may:

- Read and change their own elimination marks.
- Submit a final guess when fewer than two guesses exist, with attempt 2 accepted only after an existing incorrect attempt 1.

During and after the round (including when `completed`), the assigned Detective may:

- Read their own guess rows (`attempt_number`, selected `room_id`, `is_correct`) and, once `rounds.status` is `completed`, read the round `outcome` (`detective_won` or `detective_lost`) through `detective_result`—without `question_count` or `final_question_count`.

The Detective cannot:

- Read `secrets`, or any view that joins it.
- Read `room_catalog` or request new image signed URLs after `rounds.status` becomes `completed` or `abandoned`.
- Read a Secret Keeper event.
- Read the live `question_count` or `final_question_count`, or write `question_count` or `final_question_count`.
- Read `session_access_codes`, `session_join_requests` (or another student's `claim_secret_hash` / `student_sessions` row).
- Choose a role, edit a pairing, or insert participation.
- Submit attempt 2 out of order without an existing incorrect attempt 1.
- Submit a guess or elimination while the round is `paused`, `completed`, or `abandoned`.

### Secret Keeper

While the student holds an unrevoked, approved student credential (`student_sessions`) and has an `active` Secret Keeper assignment (`round_assignments.assignment_status = 'active'`) **and** `rounds.status` is `active` or `paused`, that Secret Keeper may:

- Read only the one room image referenced by `secrets` for that round through the trusted `secret_keeper_room` access path.

When that assigned round becomes `completed` or `abandoned`, the Secret Keeper stops receiving room access from `secret_keeper_room` and receives a safe round-ended status update (via `my_seat` and/or the `secret_keeper_round_ended` event) showing only that the round ended (`completed` or `abandoned`), without Detective guesses, `secrets.room_id`, or `final_question_count`.

The Secret Keeper cannot:

- Directly select `secrets` or `room_catalog`, or read the other nine `room_catalog` rows or their storage objects.
- Read another round's secret.
- Read Detective guesses or `final_question_count` in any round-end status update.
- Mark or undo an elimination.
- Submit a final guess.
- Change the question count, the pairing, the secret, or participation.
- Read `session_access_codes`, `session_join_requests`, or another student's `student_sessions` row.

The Secret Keeper screen has no answer form, so there is no answer-submission function to protect.

### Approved student without a current seat

This student may see their own waiting state (`my_seat`). They cannot read the catalog, the secret, eliminations, guesses, the question count, `final_question_count`, `session_access_codes`, `session_join_requests`, or other students' `student_sessions` rows.

### Unauthenticated caller (and pending-approval browser)

An unauthenticated caller may call Username+Password teacher sign-in, `verify_session_access_code`, `request_session_join`, and `claim_approved_join` (using the request's own `claim_secret`). Before entering a valid shared code, they cannot read any Waiting List names or session metadata. While `pending` (before teacher approval), they cannot enter the game or read `my_seat`, `session_students` beyond the initial verified-code Waiting List response, codes, pairings, secrets, eliminations, guesses, scores, or events.

## 3. Shared session access code and teacher-approved join

- Each `game_sessions` row has one **8-character** shared access code valid for **12 hours** stored as a verifier in `session_access_codes` (at most one active `revoked_at is null` code per session). Individual per-student access codes are not part of this ruleset.
- `game_sessions` itself has no client-readable access-code or verifier column (`session_access_codes` denies all direct client `SELECT`).
- The teacher receives the shared code plaintext only in the issue or regeneration response and holds it in **page memory only** (never in browser persistent storage). If the dashboard reloads and plaintext is unavailable, the teacher generates a new code, which immediately revokes the previous code.
- The database stores a verifier suitable for an 8-character code: a server-side pepper or key, plus a slow or keyed verification step. A plain fast hash by itself is not enough.
- Events, analytics, browser logs, URLs, query strings, browser storage, and error text never contain the plaintext code, the code verifier, or a join-request `claim_secret`.
- A shared code validates access only to the single `game_sessions` row to which it belongs. It does not assign a game role and does not add a student to the Waiting List.
- Codes are generated with a cryptographic random generator (`8` characters) once the alphabet is approved.
- A code expires after **12 hours** (or earlier if revoked or when the session ends). Closing a session (`close_session`) revokes the active `session_access_codes` row (`revoked_at = now()`), expires pending `session_join_requests`, and revokes all active `student_sessions` for that session. Closed sessions (`completed` or `cancelled`) reject any join or code verification attempt.
- Regeneration revokes the previous active code in the same transaction, immediately invalidating the previous code. An expired row is revoked or superseded before a replacement is inserted, so expiry cannot block the one-active-code-per-session index.
- Every join-flow operation (`verify_session_access_code`, `request_session_join`, `approve_join_request`, `claim_approved_join`) checks revocation, 12-hour expiry, and that the parent session is still eligible for joining (not `completed` or `cancelled`, and `ended_at is null`).
- Failed code-verification attempts AND join requests are rate-limited by source (e.g., IP/client) and by verification target (and per session/student for join requests, including rejoin requests) to prevent brute-forcing and approval-queue flooding.
- Code-verification failure messages are generic. They do not say whether a code exists, which session it belongs to, or whether it expired or was revoked.
- Waiting List names (`session_students.id`, `display_name`) are never exposed before a valid shared access code is verified, and only that session's registered Waiting List is returned upon code verification.
- **Anti-bypass and claim binding:** Submitting a name creates a `pending` `session_join_requests` row and returns a single-use cryptographic `claim_secret` (only its verifier/hash is stored server-side). A student cannot self-approve, cannot enter the game while `status = 'pending'` or `'rejected'`, and cannot claim another student's approved request without the matching `claim_secret`.
- **Single active connection & confirmed rejoin flow:** Only one active (`revoked_at is null`) `student_sessions` row may exist per `session_student_id` at a time. If an approved student disconnects and needs to rejoin, they submit a new join request using the same registered Waiting List name and active shared session code, and the teacher must approve the request again. Approving a rejoin request (`approve_join_request`) atomically revokes any prior active `student_sessions` row (`revoked_at = now()`) for that `session_student_id`, immediately blocking any stale browser session while preserving the partial unique active index.
- **Confirmed name-selection & approval posture:** Because all students share one session access code, the system verifies only the selected registered Waiting List name and the teacher-approved join request, and does not independently prove the real-world identity of the person using that name (accepted by the project owner; no additional identity-verification step is required). Existing protections remain mandatory: teacher approval is required, only one active `student_sessions` connection is allowed per `session_student_id`, no access is granted before approval, and server-side identity binding prevents client tampering after approval.
- **Trusted identity after approval (30-minute renewable JWT):** Upon `claim_approved_join`, a server Edge Function mints a **30-minute** student JWT scoped strictly to `(session_student_id, session_id, student_session_id)` where `session_student_id` comes from the approved `session_join_requests` record on the server—never trusting a `session_student_id` supplied directly by the browser on subsequent reads or writes. During active gameplay, the student client automatically renews the credential via `renew_student_session` (`student-session-renew` Edge Function) only while `student_sessions.revoked_at IS NULL`, `student_sessions.expires_at > now()`, and the session is open. Every protected read and write derives identity from the verified JWT, checks `student_sessions` active/unrevoked status and open session, and loads `round_assignments` and `rounds.status` from the database—so teacher revocation blocks further access immediately without waiting for JWT expiry.

`OPEN — Requires project owner approval`: exact 8-character alphabet, verifier parameters, and numeric rate limits (for code attempts and join requests).

Students cannot select `session_access_codes` or `session_join_requests`. The teacher cannot select `code_hash` or `claim_secret_hash`. Copy, hide, and reveal operate only on the shared-code plaintext the teacher browser holds in page memory from the issue/regeneration response.

## 4. Schedule and rotation

- Only `lock_roster_and_build_schedule`, called by the owning teacher, writes `cycle_pairings`.
- The client does not send student ids or a shuffle seed for that function.
- The shuffle uses a cryptographic random source and Fisher–Yates, then the shift-by-one pairs from `PROJECT_SPEC.md` section 4.
- Database uniqueness enforces one Detective seat per student per cycle, one Secret Keeper seat per student per cycle, and two different students inside each pair.
- A student cannot be given both roles by editing a pairing from the browser. Browser updates on `cycle_pairings` are denied.
- Temporary assignments are the two `round_assignments` rows created by `start_round`.
- Dashboard status Completed comes from `participation_records`, keyed by student and role. Completing one role updates only that role and preserves the student's existing status for the other role (never resetting an already completed role).
- `submit_final_guess` is the only function that inserts participation, and only when that guess completes the round.
- `abandon_round` sets assignments to `released`, sets the pairing back to `pending`, preserves the abandoned round record for audit history without inserting into `participation_records`, and returns each student's status for the abandoned round's assigned role to `Not completed` while preserving any already completed status on their other role.
- No function deletes participation or inserts a second cycle for the same session.
- When every pairing is `satisfied`, the rotation cycle is marked `cycle_complete`. The session remains available until the teacher closes it through `close_session`. Further `start_round` calls fail.
- Roster modification requests after `roster_locked_at` fail until a later approved rule says otherwise.

Concurrent schedule builds lock the session row. A repeat returns the existing N pairs.

## 5. Secret room

### Selection

`start_round` chooses one of the 10 `room_catalog` ids with a uniform cryptographic random index and inserts `secrets`. There is no browser-callable secret-selection endpoint. The catalog row has no secret flag. (When an abandoned pairing is replayed, `start_round` again performs a fresh uniform random selection from the 10 rooms, which may coincidentally select the same room as the abandoned attempt.)

### Reads

| Credential | `room_catalog` | `secrets` | Storage objects |
| --- | --- | --- | --- |
| Teacher of the session | All 10 | The row for their round | All 10, including the secret image |
| Current Detective (`assignment_status = 'active'` and `rounds.status IN ('active', 'paused')`) | All 10 | No row | All 10 (minted while `active` or `paused`), with no object marked secret |
| Current Secret Keeper (`assignment_status = 'active'` and `rounds.status IN ('active', 'paused')`) | No direct select | No direct select; receives only the single assigned room through `secret_keeper_room` | The one object for that room only |
| Anyone else (including unseated students, anonymous callers, and `completed` or `abandoned` rounds) | No row | No row | No object access granted |

`secret_keeper_room` is a `SECURITY DEFINER` function (or equivalent server-enforced access path with fixed `search_path`)—not a broad table select filtered in the client. It derives `session_student_id` and `session_id` solely from the verified, trusted student credential, verifies an `active` `secret_keeper` row in `round_assignments` whose parent `rounds.status` is `active` or `paused` for that session, joins `secrets` and `room_catalog` internally on the server, and returns only that single assigned room (`room_id`, `label`, and a short-lived signed URL for its `image_key`). Once the round becomes `completed` or `abandoned`, `secret_keeper_room` returns no rows and refuses new URL minting.

Similarly, `detective_room_board` does not join `secrets` and returns rows only while `round_assignments.assignment_status = 'active'` and `rounds.status IN ('active', 'paused')`.

Short-lived signed URLs (or equivalent object grants) are minted only for the objects that role is authorized to see at the time of issuance. The bucket is private, and guessing another image key is not a grant. Do not claim that an already-issued signed URL is immediately revoked at the storage layer; instead, keep signed URL TTLs short and enforce the full authorization checks (`assignment_status = 'active'`, `rounds.status IN ('active', 'paused')`, and role match) whenever issuing new signed URLs or image access grants.

`secret_assigned` is visibility `secret_keeper`. `secret_keeper_round_ended` is visibility `secret_keeper` and contains only `round_id` and `round_status` (`completed` or `abandoned`). The teacher reads `teacher_secret_room`. The Detective subscription does not receive `secret_assigned` or `secret_keeper_round_ended`.

An incorrect `submit_final_guess` result contains the selected room id and `is_correct = false`. It does not contain `secrets.room_id`. A correct result is `is_correct = true` for the room the Detective selected.

`OPEN — Requires project owner approval`: any later reveal of the secret room to the Detective after a loss. That reveal, if approved, is a separate completion payload. It is not a Detective select policy on `secrets`.

Errors use a fixed message. They do not echo the secret row.

## 6. Question Counter

`set_question_count` is the only write path for `rounds.question_count`.

- The caller is the teacher who owns the session.
- The round status is `active`.
- The new value is an integer greater than or equal to 0.
- Repeated or concurrent Add Question actions are handled atomically/safely on the backend so increments are not silently lost and newer counter values are not overwritten with stale values.
- Paused, completed, abandoned, and not-yet-started rounds reject the call.
- Student credentials reject the call.
- Completion copies the current value into `final_question_count` and then rejects further changes to both columns. `final_question_count` stays teacher-only unless an explicit approved decision permits student visibility.

The counter is not derived from audio, from a question table, or from guess attempts. Add, decrement, and edit use this trusted path while the round is `active`. The client may show separate buttons.

## 7. Elimination and final guesses

`eliminate_room` and `undo_elimination`:

- Caller is the student in the current Detective assignment, derived from the trusted student credential.
- Round status is `active`.
- The room id is one of the 10 catalog ids.
- Undo applies only to an active mark in that round.
- The Secret Keeper and the teacher cannot call these functions. The teacher can read the marks.
- A repeated request id does not create a second active mark.

`submit_final_guess`:

- Caller is the current Detective, derived from the trusted student credential.
- Locks the `rounds` (and `game_sessions`) row and requires `rounds.status = 'active'`.
- Enforces sequential attempt numbering transactionally: `attempt_number = 1` is recorded first, and `attempt_number = 2` is accepted only when an existing `attempt_number = 1` row with `is_correct = false` already exists for that `round_id`. Out-of-order attempt 2 requests and third guesses are rejected.
- The room id is one of the 10 catalog ids.
- The server sets `is_correct` by comparison with `secrets`. A client-supplied flag is ignored.
- The first incorrect guess leaves the round `active`.
- A correct guess, or the second guess, runs the completion transaction in section 10 of `DATABASE_SCHEMA.md` (emitting `round_completed` for the teacher and `secret_keeper_round_ended` for the Secret Keeper).
- The Secret Keeper cannot call this function.

`OPEN — Requires project owner approval`: rejecting a guess because the room has an X. The function does not do that unless that decision is approved.

## 8. Backend-only operations

These run as trusted server code or as security-definer database functions with a fixed `search_path`. The browser role has no insert, update, or delete grant on the game tables.

- `create_session`
- `add_session_student`
- `issue_session_access_code`
- `revoke_session_access_code`
- `verify_session_access_code`
- `request_session_join`
- `approve_join_request`
- `reject_join_request`
- `claim_approved_join`
- `renew_student_session`
- `revoke_student_session`
- `lock_roster_and_build_schedule`
- `start_round`
- `pause_round`
- `resume_round` (sets `rounds.status = 'active'` and `game_sessions.status = 'in_round'`)
- `set_question_count`
- `eliminate_room`
- `undo_elimination`
- `submit_final_guess`
- `abandon_round`
- `close_session` (abandons an `active` or `paused` round first if one exists, sets `completed` or `cancelled`, sets `ended_at`, revokes active `session_access_codes`, expires pending `session_join_requests`, and revokes active `student_sessions`)

There is no `submit_attempt`, `judge_attempt`, `draw_role`, or `award_score` function in this ruleset.

Each function authenticates the caller, derives student identity (`session_student_id`, `session_id`, `student_session_id`) strictly from the verified, trusted student JWT when acting as a student (never trusting client-supplied student/session IDs alone), confirms the `student_sessions` row is active (`revoked_at IS NULL AND expires_at > now()`) and the game session is open, loads the session and the current assignment and round status from the database, validates input, and uses a transaction for multi-row changes. Edge Functions (`claim-approved-join`, `student-session-renew`, and optional teacher username-login/signed-URL helpers) hold any signing keys strictly server-side. Retry-prone functions take a request id and return the first result on a repeat. Responses include only fields that caller may see.

Security-definer functions are not general read endpoints. `secret_keeper_room` and any secret-image lookup check that the caller is the owning teacher or the current Secret Keeper with an unrevoked `student_sessions` row and an `active` assignment on an `active` or `paused` round.

## 9. Row Level Security

- Enable and force Row Level Security on every table the client API can reach, including `room_catalog`, `game_events`, `session_access_codes`, `session_join_requests`, and `student_sessions`.
- Revoke default table privileges from `anon` and `authenticated`, then grant the minimum selects.
- Views and `SECURITY DEFINER` read functions are reviewed on their own. `detective_room_board` is safe only if its definition never references `secrets`.
- `secrets` select: owning teacher only. Students (including the Secret Keeper) have **no** direct `SELECT` privilege on `secrets`. The Secret Keeper accesses only their single assigned room via `secret_keeper_room`.
- `room_catalog` select: owning teacher, or the student with an active `student_sessions` row and an `active` Detective `round_assignments` row where the parent `rounds.status` is `active` or `paused`. Access stops when `rounds.status` becomes `completed` or `abandoned` (never gated on `assignment_status` alone). The Secret Keeper has **no** direct `SELECT` privilege on `room_catalog`.
- `session_access_codes`: no client select (`code_hash` is never readable from the browser).
- `session_join_requests` / `teacher_join_requests`: owning teacher reads safe request fields (omitting `claim_secret_hash`); students have no direct `SELECT` on `session_join_requests`.
- `student_sessions`: owning teacher may inspect active connection status for their own session; students cannot read other students' `student_sessions` rows.
- `cycle_pairings` and `teacher_role_status`: owning teacher.
- `eliminations` and `final_guesses`: owning teacher, and the Detective assigned to that round.
- `rounds`: direct select for the owning teacher, who needs the live `question_count` and `final_question_count`. Detective and Secret Keeper credentials have no select on the base table, so neither `question_count` nor `final_question_count` is exposed to them. Both read `my_seat` (which exposes `round_id`, `game_role`, `assignment_status`, and `rounds.status`, giving the Secret Keeper and Detective a safe round-end status update without guesses, secret room id, or question counts). The Detective also reads `detective_result`, which exposes their guess rows and `outcome` once `completed`, and omits `question_count` and `final_question_count`.
- `round_assignments`: the owning teacher reads the session. A student reads only their own row through `my_seat`.
- `leaderboard`: owning teacher. Student access to `leaderboard` and `final_question_count` waits on the open leaderboard decision.
- `game_events`: teacher reads all visibilities in the session. Detective reads `visibility = 'detective'` for a round they are assigned to. Secret Keeper reads `visibility = 'secret_keeper'` (`secret_assigned` and `secret_keeper_round_ended`) for a round they are assigned to, with no guesses, no secret room id on round end, and no `final_question_count`.
- Direct writes from the browser are denied on every game table.

Helper predicates resolve the teacher with `auth.uid()` matching `game_sessions.teacher_id` (backed by Supabase Auth Username+Password mapped internally to `<normalized_username>@teachers.mystery-rooms.invalid` and `profiles.username`, with `current_session_student_id() IS NULL`), and resolve the student's `session_student_id`, `session_id`, and `student_session_id` exclusively from the verified 30-minute student JWT minted by the server Edge Function (avoiding `auth.users` rows for students, unlike a GoTrue Custom Access Token Hook), paired with `student_sessions` (`revoked_at IS NULL AND expires_at > now()`) + open `game_sessions` + `round_assignments` and `rounds.status` checks. A role string inside the token is not sufficient.

## 10. Realtime

- Publish a table only after its policy tests pass.
- Do not publish `session_access_codes`, `secrets`, or `claim_secret_hash`.
- Teacher Realtime may receive `session_join_requests` (safe view/columns without `claim_secret_hash`) and `student_sessions` updates for their own session.
- A Detective subscription on `secrets` returns no rows.
- A Secret Keeper subscription on `secrets` or `room_catalog` returns no rows.
- `secret_assigned` reaches the Secret Keeper credential and, through the teacher policy, the teacher. It does not reach the Detective.
- `secret_keeper_round_ended` (or `my_seat` updates) reaches the assigned Secret Keeper when the round completes or is abandoned, without guesses, `secrets.room_id`, or `final_question_count`.
- `detective_result` and Detective Realtime events omit `final_question_count` and `secrets.room_id`.
- Reconnect reloads from the database. Cached pages are not authorization.
- A channel name that contains a session id is not a secret.

## 11. Credentials

- The student credential is a server-minted **30-minute** JWT scoped strictly to one roster row (`session_student_id`), one `session_id`, and one `student_session_id` assigned by the backend after teacher approval; backend checks derive all three identifiers exclusively from the verified JWT—never from client-supplied parameters alone.
- Automatic renewal during active gameplay (`renew_student_session` via `student-session-renew` Edge Function) extends `student_sessions.expires_at` by 30 minutes and mints a new 30-minute JWT **only** if `student_sessions.revoked_at IS NULL`, `student_sessions.expires_at > now()`, and the parent `game_sessions` row is open.
- Changing a student id, session id, or join-request id in a request cannot move the credential to another student or session.
- Privileged functions, RLS policies, and views re-read `student_sessions` (`revoked_at IS NULL AND expires_at > now()`), `session_students`, `game_sessions`, `round_assignments`, `rounds.status`, and `cycle_pairings`.
- Role changes, completion, abandon, access-code or student-session revocation, rejoin replacement approval, and session close make stale credentials fail subsequent authorization checks, renewals, and new signed-URL issuance **immediately** without waiting for the 30-minute JWT expiration (without claiming instantaneous storage-layer revocation of already-issued short-lived signed URLs).
- Only one active (`revoked_at is null`) `student_sessions` connection is permitted per `session_student_id`; approving a disconnected student's rejoin request atomically revokes any prior active row before activating the new session.
- The token does not contain a secret room id, a code, a `claim_secret`, or a question count the client could treat as official.

## 12. Concurrency and state

- Schedule build, start, guess, abandon, and close lock the session row (and `submit_final_guess` / `set_question_count` lock the `rounds` row as needed).
- Unique constraints back the one-pair-per-role rules, one secret per round, one active mark per room, and sequential guesses up to two per round.
- `set_question_count` enforces active-round and teacher-only checks atomically so repeated or concurrent Add Question requests do not silently lose increments or overwrite newer values with stale ones.
- Completion and abandon are mutually exclusive. A guess that arrives after abandon fails.
- An abandoned round's late elimination or counter call fails because `rounds.status` is no longer `active`.
- Closing a session abandons any active or paused round first and revokes active codes in the same transaction.
- Idempotency keys prevent a double secret, a double participation pair, and a double guess number.

## 13. Privacy

- Store the display name the teacher entered for this session.
- Do not collect student email, phone number, or date of birth for this game.
- Do not store speech, question text, or Secret Keeper answer text.
- Do not put names or codes in public URLs, analytics, or public events. `student_added` is teacher visibility.
- The leaderboard is a session view for the teacher. It is not a public internet leaderboard.
- Deletion, once the retention decision exists, includes names copied into teacher-visible event payloads.

`OPEN — Requires project owner approval`: retention period and any school or guardian requirement before a real class uses a hosted project.

## 14. Acceptance tests

### Isolation, shared code, and approval

- Teacher signs in with Username + Password without entering an email address; Teacher A cannot read Teacher B's session or join requests.
- A shared 8-character code for session A cannot verify or join session B.
- An unauthenticated caller cannot read Waiting List names before submitting a valid shared code, and cannot read secrets, eliminations, guesses, or score data.
- A student cannot bypass teacher approval: a `pending` or `rejected` join request cannot access `my_seat`, `room_catalog`, or game operations, and another browser cannot claim an approved request without its `claim_secret`.
- A student cannot substitute another `session_student_id` or `session_id` in a request to act as another student; identity comes solely from the verified 30-minute server-issued JWT.
- Active gameplay automatically renews the 30-minute student credential (`renew_student_session`) while unrevoked and open, and refuses renewal or access once expired, revoked, or closed.
- Rejoining after disconnect requires submitting a new join request with the shared code and registered name plus fresh teacher approval; approving the rejoin atomically revokes any prior active `student_sessions` row so only one active connection exists and stale tabs fail immediately.
- Only the code verifier and `claim_secret_hash` are stored; plaintext codes and secrets never appear in DB rows, browser storage (`localStorage`/`sessionStorage`), logs, Realtime, or the browser bundle. Reloading the Teacher Dashboard clears in-memory plaintext and requires generating a new code.
- Regeneration, revocation, student-session revocation, and `close_session` invalidate the previous code and stale student sessions immediately on subsequent checks without waiting for JWT or 12-hour code expiry.
- Expired (after 12 hours), revoked, and closed-session codes fail with the same generic message as a wrong code.
- Failed code verifications and join requests are rate-limited.

### Rotation

- A student credential cannot build the schedule or edit a pairing, and post-lock roster modification requests are rejected.
- For 8 students, the stored schedule has 8 pairs, 8 distinct Detectives, 8 distinct Secret Keepers, and no pair where both seats match.
- For the three-student case that traps independent draws, the stored schedule still gives the last round two different students.
- Completing one role updates only that role to Completed and preserves the student's existing status for the other role.
- A completed round writes exactly two participation rows.
- An abandoned round writes zero participation rows (preserving the abandoned `rounds` row for audit history), returns only the abandoned round's assigned roles back to Not completed while preserving any already completed other role, and allows replay with a fresh uniform random secret assignment (which may coincidentally match the abandoned attempt's room).
- A second cycle row cannot be inserted for the same session.

### Secret, counter, elimination, and guesses

- Detective reads of `secrets`, `secret_keeper_room`, `detective_result`, Detective events, and guess errors contain no secret room id and no `final_question_count`.
- Detective reads of `room_catalog` and new signed-URL minting succeed only while `assignment_status = 'active'` and `rounds.status IN ('active', 'paused')`, and fail once `rounds.status` becomes `completed` or `abandoned`.
- Detective Realtime on `secrets` receives nothing.
- Secret Keeper direct `SELECT` on `secrets`, `room_catalog`, and the other nine storage objects fails; `secret_keeper_room` returns one room while `active` or `paused` and returns nothing once `completed` or `abandoned`.
- Secret Keeper receives a safe round-end status update (`my_seat` / `secret_keeper_round_ended`) on completion or abandon, containing no guesses, no secret room id, and no `final_question_count`.
- Teacher reads show the same secret room the Secret Keeper received, plus `final_question_count` and `leaderboard`.
- `set_question_count` succeeds for the owning teacher on an `active` round (without losing increments on repeated/concurrent Add Question actions) and fails for the Detective, the Secret Keeper, a paused round, and a completed round.
- Completion stores `final_question_count` equal to the counter, and a later counter call fails.
- The Detective can mark and undo while `active`. The Secret Keeper cannot.
- Attempt 2 fails if submitted before an existing incorrect attempt 1.
- The first wrong guess leaves one attempt and does not write participation.
- The second wrong guess completes the round as `detective_lost`.
- A correct guess completes the round as `detective_won`.
- A client-supplied `is_correct` value does not override the comparison.
- Browser clients cannot insert pairings, secrets, participation, eliminations, guesses, or question counts directly.
- The service-role key is absent from the client bundle.

## 15. Approval gate

Implementation of these controls waits for explicit approval of this documentation. Open items in section 3, section 5, section 7, and section 13 stay unimplemented guesses until the project owner answers them.

Until the acceptance tests pass on the real project, this file is the plan for enforcement, not evidence that the game is safe.