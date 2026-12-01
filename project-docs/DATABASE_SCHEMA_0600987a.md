
# Mystery Rooms — Database Schema

**Status:** Planning proposal only. No Supabase project, migration, or table has been created. This document does not authorize implementation.

**Rules version:** 2, aligned with `PROJECT_SPEC.md`.

The schema stores classroom sessions, per-role rotation, the 10-room catalog, one secret room per round, teacher question counts, Detective eliminations, and two final guesses. It does not store spoken questions, spoken answers, Yes/No submissions, speech transcripts, or automatic answer judgments.

Items still marked `OPEN — Requires project owner approval` in the specification are not given extra columns here.

## 1. Relationships

```text
auth.users
    |
    v
profiles
    |
    v
game_sessions 1----1 rotation_cycles 1----* cycle_pairings
    |                                              |
    +----* session_access_codes                    v
    +----* session_join_requests            rounds *----1 secrets
    +----* student_sessions                    |
    |                                          *---- round_assignments
    *----* session_students                    *---- participation_records
              |                                *---- eliminations
              +----* session_join_requests     *---- final_guesses
              +----* student_sessions
              *---- participation_records
              *---- round_assignments

room_catalog 1----* secrets
room_catalog 1----* eliminations
room_catalog 1----* final_guesses

game_sessions 1----* game_events
```

One session has one teacher, one active shared access code (`session_access_codes`), many present Waiting List students (`session_students`), pending/decided join requests (`session_join_requests`), active student connection leases (`student_sessions`), and one rotation cycle. The cycle has exactly N pairings when the roster is locked, where N is the number of present students and N is at least 2. A pairing points at the Detective student and the Secret Keeper student for that round number. A round attempt belongs to one pairing. The secret room id for an attempt lives only in `secrets`.

A completed round writes two `participation_records`, one per role. An abandoned round writes none. Role completion is one row per student per role, so a student can complete Detective and still be open for Secret Keeper.

## 2. Identity and roster

### `profiles`

Teacher identity. Students do not get permanent accounts (`auth.users` rows are never created for students).

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | Primary key. Equals `auth.users.id` |
| `username` | `text` | Not null. Unique (case-insensitive normalized lowercase, e.g. `^[a-z0-9._-]{3,32}$`) |
| `display_name` | `text` | Not null |
| `created_at` | `timestamptz` | Default `now()` |

**Confirmed Teacher Authentication (Supabase Auth Username + Password):** Teachers sign in using `username` + `password` only and are never asked to enter an email address. Because Supabase Auth's standard password authentication (`auth.users` / GoTrue `signInWithPassword`) requires an email or phone identifier internally, the frontend or a lightweight login helper normalizes and validates the teacher's `username` (lowercase, trimmed, strict allow-list with no `@`), deterministically maps it to a reserved synthetic internal email (e.g., `<normalized_username>@teachers.mystery-rooms.invalid` under RFC 2606), and calls standard `supabase.auth.signInWithPassword({ email: syntheticEmail, password })` (with `Confirm email` disabled / teacher accounts pre-confirmed, since `.invalid` addresses receive no email). `profiles` stores the canonical normalized `username` mapped 1:1 to `auth.users.id`, provisioned via an `AFTER INSERT ON auth.users` trigger or `ensure_teacher_profile` `SECURITY DEFINER` RPC. No custom password-hashing table is used and no privileged service-role key is exposed in the browser.

### `game_sessions`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `teacher_id` | `uuid` | Not null. Foreign key to `profiles.id` |
| `title` | `text` | Not null |
| `status` | `text` | Not null. Check: `roster`, `scheduled`, `in_round`, `paused`, `between_rounds`, `cycle_complete`, `completed`, `cancelled` |
| `rules_version` | `integer` | Not null. This ruleset is `2` |
| `created_at` | `timestamptz` | Default `now()` |
| `started_at` | `timestamptz` | Null until the first round starts |
| `ended_at` | `timestamptz` | Null until `completed` or `cancelled` |

There is no client-readable access-code or verifier column on `game_sessions`. Shared session code verifiers live in `session_access_codes`.

Index: `(teacher_id, created_at desc)`.

`OPEN — Requires project owner approval`: a limit of one active session per teacher. No such unique index is included.

### `session_students`

One row for each student the teacher adds to this session's Waiting List.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `session_id` | `uuid` | Not null. Foreign key to `game_sessions.id` |
| `display_name` | `text` | Not null. Teacher-entered label |
| `added_at` | `timestamptz` | Default `now()` |

Duplicate display names are allowed. The primary key distinguishes students. There is no required `auth.users` foreign key.

`OPEN — Requires project owner approval`: a saved class-roster table. It is not part of this schema.

### `session_access_codes`

One active 8-character, 12-hour shared access-code verifier per classroom session. (Replaces the earlier Phase 2 `student_access_codes` per-student design via Phase 3 forward migration.)

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `session_id` | `uuid` | Not null. Foreign key to `game_sessions.id` |
| `code_hash` | `text` | Not null. Verifier for the 8-character shared session code. Never the plaintext |
| `created_at` | `timestamptz` | Default `now()` |
| `expires_at` | `timestamptz` | Not null. Default `created_at + interval '12 hours'` (and capped/revoked when the session closes) |
| `revoked_at` | `timestamptz` | Null while this row is the active shared code. Closed sessions revoke active codes |
| `created_by_teacher_id` | `uuid` | Not null. Foreign key to `profiles.id` |

Constraints:

- Unique `code_hash`.
- At most one row per session with `revoked_at is null`.
- Index on `session_id`.
- `created_by_teacher_id` must match `game_sessions.teacher_id`. Enforced in the issue function and by a constraint trigger.
- Plaintext is never stored in this table, in `game_events`, in browser persistent storage (`localStorage`/`sessionStorage`), or in a reveal column. The Teacher Dashboard holds the plaintext in page memory only; if the page reloads and plaintext is unavailable, the teacher generates a new code.

Regeneration revokes the previous active row (`revoked_at = now()`) and inserts the new 8-character, 12-hour verifier in one transaction, immediately invalidating the previous code. The issue function also revokes any expired row before inserting, so an expired but unrevoked row cannot block the partial unique index. Closing a session (`close_session`) revokes the active (`revoked_at is null`) code for that session, and join operations verify both the code's validity (`revoked_at is null and expires_at > now()`) and that the parent session is still eligible for joining (not `completed` or `cancelled`, and `ended_at is null`).

`OPEN — Requires project owner approval`: exact 8-character alphabet and exact verifier algorithm parameters (pepper + slow/keyed KDF). The column stays a single verifier string either way.

### `session_join_requests`

Pending and decided student join requests created after verifying the shared session code and selecting a `session_students` row.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `session_id` | `uuid` | Not null. Foreign key to `game_sessions.id` |
| `session_student_id` | `uuid` | Not null. Foreign key to `session_students.id` |
| `access_code_id` | `uuid` | Not null. Foreign key to `session_access_codes.id` |
| `status` | `text` | Not null. Default `pending`. Check: `pending`, `approved`, `rejected`, `cancelled`, `expired` |
| `claim_secret_hash` | `text` | Not null. Verifier for the single-use browser secret returned on request creation; never exposed to clients |
| `created_at` | `timestamptz` | Default `now()` |
| `decided_at` | `timestamptz` | Null until approved/rejected/cancelled/expired |
| `decided_by_teacher_id` | `uuid` | Null unless approved/rejected by the owning teacher |
| `expires_at` | `timestamptz` | Not null. Short TTL so stale pending requests expire |

Constraints:

- `session_student_id` and `access_code_id` must belong to `session_id`. Constraint trigger.
- Disconnected students may submit a new pending join request using the shared code and their registered Waiting List name; `teacher_join_requests` surfaces whether that `session_student_id` currently has an active `student_sessions` row so the teacher sees rejoin status before deciding.
- Approving a rejoin request (`approve_join_request`) atomically revokes any prior unrevoked `student_sessions` row (`revoked_at = now()`) for that `session_student_id` before allowing the new `student_sessions` row to be claimed, immediately terminating any stale session while preserving the single-active-connection invariant.
- Plaintext `claim_secret` is returned once when the request is created and is never stored or logged.

### `student_sessions`

Active approved student connections enforcing single active session per `session_student_id` with a 30-minute renewable lifetime and immediate revocation.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | Primary key (referenced as `student_session_id` in the student credential) |
| `session_id` | `uuid` | Not null. Foreign key to `game_sessions.id` |
| `session_student_id` | `uuid` | Not null. Foreign key to `session_students.id` |
| `join_request_id` | `uuid` | Not null. Unique. Foreign key to `session_join_requests.id` |
| `issued_at` | `timestamptz` | Not null. Default `now()` |
| `expires_at` | `timestamptz` | Not null. `now() + interval '30 minutes'` on issuance and extended by 30 minutes upon automatic renewal during active gameplay |
| `last_seen_at` | `timestamptz` | Not null. Default `now()`, updated on renewal |
| `revoked_at` | `timestamptz` | Null while active; set immediately on teacher revoke, rejoin approval replacement, or session close |

Constraints:

- Partial unique index on `(session_student_id)` where `revoked_at is null` (prevents duplicate active connections for the same student).
- `join_request_id` must belong to the same `session_id` and `session_student_id` with `status = 'approved'`.
- Student authorization helpers and automatic renewal require an active row (`revoked_at is null and expires_at > now()`) and an open parent `game_sessions` row (`ended_at is null and status not in ('completed', 'cancelled')`), so teacher revocation blocks further access immediately without waiting for JWT expiration.

`OPEN — Requires project owner approval`: exact numeric rate-limit thresholds in `app_private.join_rate_limits`.

### `rotation_cycles`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `session_id` | `uuid` | Not null. Foreign key to `game_sessions.id` |
| `cycle_number` | `integer` | Not null. Always `1` for a session |
| `opened_at` | `timestamptz` | Default `now()` |
| `roster_locked_at` | `timestamptz` | Null until the schedule is built |

Unique `(session_id, cycle_number)`. Unique `session_id`, because a session has one cycle. A new cycle is a new session.

## 3. Schedule, rounds, and participation

### `cycle_pairings`

The N planned pairs. Written once by `lock_roster_and_build_schedule`.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `cycle_id` | `uuid` | Not null. Foreign key to `rotation_cycles.id` |
| `round_number` | `integer` | Not null. `1` through N |
| `detective_student_id` | `uuid` | Not null. Foreign key to `session_students.id` |
| `secret_keeper_student_id` | `uuid` | Not null. Foreign key to `session_students.id` |
| `status` | `text` | Not null. Check: `pending`, `in_progress`, `satisfied` |

Constraints:

- Unique `(cycle_id, round_number)`.
- Unique `(cycle_id, detective_student_id)`.
- Unique `(cycle_id, secret_keeper_student_id)`.
- Check `detective_student_id <> secret_keeper_student_id`.
- Both students belong to the cycle's session. Constraint trigger.
- After lock, the number of rows equals the number of `session_students` in that session. Checked in the build transaction.
- The shift-by-one construction in `PROJECT_SPEC.md` section 4 is what inserts these rows. The unique keys are what keep each student in each role once and keep the two seats distinct.

`pending` means this pair has no completed round. `in_progress` means the current attempt is `active` or `paused`. `satisfied` means a completed round recorded both roles. Abandon returns `in_progress` to `pending`.

### `rounds`

One attempt to play a pairing.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `session_id` | `uuid` | Not null. Foreign key to `game_sessions.id` |
| `cycle_id` | `uuid` | Not null. Foreign key to `rotation_cycles.id` |
| `pairing_id` | `uuid` | Not null. Foreign key to `cycle_pairings.id` |
| `status` | `text` | Not null. Check: `active`, `paused`, `completed`, `abandoned` |
| `question_count` | `integer` | Not null. Default `0`. Check `question_count >= 0`. Live teacher counter |
| `final_question_count` | `integer` | Null until `completed`. Check null or `>= 0`. The Detective score |
| `outcome` | `text` | Null unless `completed`. Check null, `detective_won`, or `detective_lost` |
| `started_at` | `timestamptz` | Not null. Default `now()` |
| `ended_at` | `timestamptz` | Null until `completed` or `abandoned` |

Constraints:

- `cycle_id` matches the pairing and the session. Constraint trigger.
- At most one row per pairing with status `active` or `paused`.
- A `completed` row has a non-null `final_question_count` and a non-null `outcome`.
- An `abandoned` row has a null `final_question_count` and a null `outcome`.
- `final_question_count` is written only in the completion transaction, as a copy of `question_count` at that moment.
- After `completed` or `abandoned`, both count columns and `outcome` are immutable.

The player-facing round number is `cycle_pairings.round_number`. A restarted pairing gets a new `rounds` row. Older abandoned rows stay in `rounds` as an audit record for history and are excluded from participation and the leaderboard.

### `round_assignments`

Temporary seats for one round attempt.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `round_id` | `uuid` | Not null. Foreign key to `rounds.id` |
| `session_student_id` | `uuid` | Not null. Foreign key to `session_students.id` |
| `game_role` | `text` | Not null. Check: `detective`, `secret_keeper` |
| `assignment_status` | `text` | Not null. Check: `active`, `completed`, `released` |
| `drawn_at` | `timestamptz` | Default `now()` |
| `released_at` | `timestamptz` | Null unless `released` |

Constraints:

- Unique `(round_id, game_role)`.
- Unique `(round_id, session_student_id)`.
- The student and role match the parent pairing. Constraint trigger.
- Completion sets both rows to `completed` in the same transaction as the two participation rows.
- Abandon sets both rows to `released` and sets `released_at`. Released rows stay for audit history and do not create participation.

There is no `unassigned` role.

### `participation_records`

Completed role history. This is the source of the dashboard status Completed.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `cycle_id` | `uuid` | Not null. Foreign key to `rotation_cycles.id` |
| `round_id` | `uuid` | Not null. Foreign key to `rounds.id` |
| `session_student_id` | `uuid` | Not null. Foreign key to `session_students.id` |
| `game_role` | `text` | Not null. Check: `detective`, `secret_keeper` |
| `participated_at` | `timestamptz` | Default `now()` |

Constraints:

- Unique `(cycle_id, session_student_id, game_role)`. Detective completion does not occupy the Secret Keeper key.
- Unique `(round_id, game_role)`.
- The completion transaction inserts exactly two rows, for the two active assignments, and only when `rounds.status` becomes `completed`.
- No row is inserted for an abandoned round.

The earlier unique key on `(cycle_id, session_student_id)` alone is removed. It would make the second role impossible.

## 4. Rooms, secret, eliminations, and guesses

### `room_catalog`

The fixed list of 10 living-room images. Rows are not copied per round, and they have no secret flag.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `sort_order` | `integer` | Not null. Unique. Values `1` through `10` |
| `image_key` | `text` | Not null. Private storage key, not a public URL |
| `label` | `text` | Not null. A non-descriptive label such as the sort order, so a screen can name a tile |

Checks:

- `sort_order` is between 1 and 10.
- The trusted start path refuses to run unless this table contains exactly 10 rows.

No Boolean furniture columns. The Vocabulary Guide is Detective-screen copy, not room data, because spoken answers are not judged.

`OPEN — Requires project owner approval`: the 10 image files that `image_key` will point at.

### `secrets`

Exactly one secret room for one round attempt.

| Column | Type | Notes |
| --- | --- | --- |
| `round_id` | `uuid` | Primary key. Foreign key to `rounds.id` |
| `room_id` | `uuid` | Not null. Foreign key to `room_catalog.id` |
| `assigned_at` | `timestamptz` | Default `now()` |
| `assignment_source` | `text` | Not null. Check: `random` |

`start_round` chooses `room_id` with a uniform cryptographic random index over the 10 catalog rows (including on replay of an abandoned pairing, which may coincidentally select the same room as the abandoned attempt). The client does not supply it. This is the only table that stores which room is secret.

### `eliminations`

The Detective's X marks.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `round_id` | `uuid` | Not null. Foreign key to `rounds.id` |
| `room_id` | `uuid` | Not null. Foreign key to `room_catalog.id` |
| `session_student_id` | `uuid` | Not null. Foreign key to `session_students.id`. The Detective |
| `created_at` | `timestamptz` | Default `now()` |
| `undone_at` | `timestamptz` | Null while the X is showing |

Unique `(round_id, room_id)` where `undone_at is null`. Undo sets `undone_at`. It does not delete the history row. The remaining-room count is `10` minus the active rows for that round. The count is not a stored column.

The current Detective may create and undo rows only while the round is `active`. The Secret Keeper has no write path and no read requirement. The teacher can read the rows.

### `final_guesses`

The Detective's two room guesses. These rows are not Secret Keeper answers.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `round_id` | `uuid` | Not null. Foreign key to `rounds.id` |
| `session_student_id` | `uuid` | Not null. The current Detective |
| `room_id` | `uuid` | Not null. Foreign key to `room_catalog.id`. The room the Detective selected |
| `attempt_number` | `integer` | Not null. Check: `1` or `2` |
| `is_correct` | `boolean` | Not null. Set by the backend from `secrets.room_id` |
| `created_at` | `timestamptz` | Default `now()` |

Unique `(round_id, attempt_number)`. At most two rows per round.

`submit_final_guess` enforces sequential attempt ordering transactionally while locking the `rounds` row: `attempt_number = 1` is inserted first, and `attempt_number = 2` is accepted only when an existing `attempt_number = 1` row with `is_correct = false` already exists for that `round_id` and the round is still `active`.

`is_correct` is true only when `room_id` equals that round's `secrets.room_id`. The client cannot send this flag. A correct row, or a row with `attempt_number = 2`, completes the round in the same transaction:

- `attempt_number = 1` and `is_correct`: outcome `detective_won`.
- `attempt_number = 2` and `is_correct`: outcome `detective_won`.
- `attempt_number = 2` and not `is_correct`: outcome `detective_lost`.
- `attempt_number = 1` and not `is_correct`: the round stays `active` and no participation is written.

`OPEN — Requires project owner approval`: whether an active elimination on `room_id` rejects the guess. No such check is in this schema.

## 5. Scores

Detective scoring does not use a separate points ledger. `rounds.final_question_count` on a `completed` round is the Detective score. The leaderboard sums that column through the Detective `participation_records` row.

Secret Keeper participation rows are not part of the sum. Outcome does not change the sum. Abandoned rounds have a null `final_question_count`, write no participation rows, and are not summed.

There is no `score_entries` table. An earlier draft used one for unapproved point reasons. Rules version 2 has one score source, the question count, so a second table would be able to disagree with it.

## 6. Events

### `game_events`

Append-only notifications. Realtime reads this table under the visibility rules in `SECURITY_RULES.md`.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `uuid` | Primary key |
| `session_id` | `uuid` | Not null. Foreign key to `game_sessions.id` |
| `round_id` | `uuid` | Null for session-level events |
| `event_type` | `text` | Not null. Allow-list below |
| `actor_session_student_id` | `uuid` | Null for a teacher or server action |
| `actor_teacher_id` | `uuid` | Null for a student or server action |
| `visibility` | `text` | Not null. Check: `teacher`, `detective`, `secret_keeper` |
| `payload` | `jsonb` | Not null. Default `{}`. Allow-listed per event type |
| `created_at` | `timestamptz` | Default `now()` |

Index: `(session_id, created_at)`.

| `event_type` | `visibility` | Payload may contain |
| --- | --- | --- |
| `session_created` | `teacher` | `session_id` |
| `student_added` | `teacher` | `session_student_id`, `display_name` |
| `session_code_issued` | `teacher` | `session_id`, `access_code_id` |
| `session_code_revoked` | `teacher` | `session_id`, `access_code_id` |
| `join_requested` | `teacher` | `join_request_id`, `session_student_id`, `display_name` |
| `join_approved` | `teacher` | `join_request_id`, `session_student_id` |
| `join_rejected` | `teacher` | `join_request_id`, `session_student_id` |
| `student_session_revoked` | `teacher` | `student_session_id`, `session_student_id` |
| `schedule_built` | `teacher` | `cycle_id`, round count |
| `round_started` | `teacher` | `round_id`, `pairing_id`, both student ids, both roles |
| `secret_assigned` | `secret_keeper` | `round_id`, `room_id` |
| `question_count_changed` | `teacher` | `round_id`, `question_count` |
| `room_eliminated` | `detective` | `round_id`, `room_id` |
| `room_elimination_undone` | `detective` | `round_id`, `room_id` |
| `final_guess_recorded` | `detective` | `round_id`, `attempt_number`, selected `room_id`, `is_correct` |
| `secret_keeper_round_ended` | `secret_keeper` | `round_id`, `round_status` (`completed` or `abandoned`) |
| `round_completed` | `teacher` | `round_id`, `outcome`, `final_question_count`, Detective student id |
| `round_abandoned` | `teacher` | `round_id`, `pairing_id` |
| `session_closed` | `teacher` | `session_id`, final session status |

The teacher read path includes every visibility in that teacher's session, so the teacher still sees elimination and secret events. A `secret_keeper` event is not how the teacher learns the secret. The teacher reads `secrets` directly.

`final_guess_recorded`, `secret_keeper_round_ended`, and every `detective` or `teacher` payload omit the secret room id, except `secret_assigned`, which is `secret_keeper` visibility only. `round_completed` omits the secret room id. `secret_keeper_round_ended` delivers a safe round-end notification to the Secret Keeper without exposing the Detective's guesses, the secret room id, or `final_question_count`. The Detective learns a win because `is_correct` is true for the room they selected.

Payloads never contain an access code, a code verifier, a `claim_secret`, a `claim_secret_hash`, or a spoken question.

## 7. Views

| View | Contents |
| --- | --- |
| `teacher_join_requests` | Teacher-only view of `session_join_requests` joined to `session_students.display_name`, omitting `claim_secret_hash` |
| `teacher_role_status` | One row per present student per role. `role_status` is `temporarily_assigned` when an `active` assignment exists for that role in the current `active` or `paused` round, `completed` when a participation row exists, otherwise `not_completed` |
| `teacher_secret_room` | The secret catalog id, label, and `image_key` for a round the teacher owns |
| `detective_room_board` | All 10 catalog rows plus whether that room has an active elimination in the caller's current Detective round, exposed only while the caller holds an active `student_sessions` row, has an `active` Detective assignment, and `rounds.status` is `active` or `paused`. No join to `secrets` |
| `secret_keeper_room` | Trusted `SECURITY DEFINER` access path (with no direct student select on `secrets` or `room_catalog`) that derives the caller's identity from the verified student credential, checks an unrevoked `student_sessions` row and an `active` Secret Keeper assignment on an `active` or `paused` round, and returns only that one assigned catalog row (and mints a short-lived signed URL for that single image) |
| `leaderboard` | Students with at least one Detective participation in the session. `detective_score` is the sum of `final_question_count` on those completed rounds. No Secret Keeper rows. No rank column |
| `my_seat` | The caller's own current (`active`) or ended (`completed` or `released`) assignment (requiring an active unrevoked `student_sessions` row and open session): `round_id`, `game_role`, `assignment_status`, and parent `rounds.status` (`active`, `paused`, `completed`, or `abandoned`). No guesses, no secret id, and no `question_count` or `final_question_count` |
| `detective_result` | For the caller's Detective assignment only (requiring an active unrevoked `student_sessions` row): `round_id`, round status, `outcome` once the round is `completed`, and that Detective's guess rows (`attempt_number`, selected `room_id`, `is_correct`). Neither `question_count` nor `final_question_count` nor `secrets.room_id` is in this view |

`leaderboard` does not order tied scores into a winner. Presentation of ties is `OPEN — Requires project owner approval`.

The remaining-room count is `10 - count(active eliminations)` and can be selected beside `detective_room_board`. It is not stored on `rounds`.

## 8. Credentials

The join flow verifies the 8-character shared session code (`verify_session_access_code`), creates a pending join request bound to a single-use `claim_secret` (`request_session_join`), waits for teacher approval (`approve_join_request`), and then exchanges the approved request + `claim_secret` via a trusted Edge Function (`claim_approved_join`) for a **30-minute custom Supabase-compatible JWT** scoped strictly to `(session_student_id, session_id, student_session_id)` with `role = 'authenticated'`, `aud = 'authenticated'`, and `sub = session_student_id`.

- **Why Edge-Function JWTs rather than Supabase Auth `auth.users` + Custom Access Token Hook for students:** `PROJECT_SPEC.md` section 16 prohibits permanent student accounts. A Postgres Custom Access Token Hook (`auth_hook_custom_access_token`) only runs on GoTrue sessions backed by `auth.users` rows (which would create student `auth.users` rows even under Anonymous Auth). Using Edge Functions (`claim-approved-join` and `student-session-renew`) to mint 30-minute student JWTs signed with the server-only signing secret gives full PostgREST RLS (`request.jwt.claims`) and Realtime (`supabase.realtime.setAuth()`) compatibility without creating `auth.users` rows for students. (Teachers authenticate via standard Supabase Auth `signInWithPassword` using their normalized synthetic internal email mapped from `profiles.username`, and `auth.uid()` + `profiles` + `current_session_student_id() IS NULL` authoritatively identifies the teacher—or optionally a Custom Access Token Hook can add a teacher role claim on teacher tokens.)
- **Automatic 30-minute renewal during active gameplay:** While the student remains in an active session, the client calls the `student-session-renew` Edge Function before the 30-minute JWT expires. The Edge Function verifies the current JWT signature and calls Postgres (`renew_student_session`), which confirms `student_sessions.revoked_at IS NULL`, `student_sessions.expires_at > now()`, and parent `game_sessions` is open (`ended_at IS NULL AND status NOT IN ('completed', 'cancelled')`), extends `student_sessions.expires_at = now() + interval '30 minutes'` and `last_seen_at = now()`, and returns a freshly minted 30-minute JWT.
- **Immediate revocation & DB authority:** The backend always derives `session_student_id`, `session_id`, and `student_session_id` from the verified, trusted student JWT—never from client-supplied identity parameters alone—and every RLS policy, view, `SECURITY DEFINER` RPC, signed-URL grant, and renewal check verifies `student_sessions.revoked_at IS NULL AND expires_at > now()` and open `game_sessions`. Consequently, `revoke_student_session`, rejoin replacement, or `close_session` blocks further student access immediately without waiting for the 30-minute JWT `exp`. The credential does not carry an authoritative game role; every protected read and write looks up the student's roster row, current `round_assignments` row, and `rounds.status` from the database.

An approved student who is not assigned in the current round can hold a valid credential and still receive neither `detective_room_board` nor `secret_keeper_room`.

When image access uses short-lived signed storage URLs, already-issued signed URLs remain valid until their short expiry (they are not claimed to be immediately revoked at the storage layer); authorization checks (`student_sessions` active, `assignment_status = 'active'`, and `rounds.status IN ('active', 'paused')`, plus role match) are enforced whenever new signed URLs or image access grants are issued.

## 9. Realtime

Realtime notifies a client that a row it may already read has changed. Row Level Security remains the boundary.

| Client | May be notified about |
| --- | --- |
| Teacher | Own session, roster, join requests (safe projection without `claim_secret_hash`), active student connection status, role status, pairings, current round, secret room, eliminations, question count, guesses, leaderboard, all event visibilities in the session |
| Current Detective | `my_seat`, `detective_room_board` (while `active` or `paused`), `detective_result`, `detective` events for that round |
| Current Secret Keeper | `my_seat`, `secret_keeper_room` (while `active` or `paused`), plus `secret_keeper` events (`secret_assigned` and `secret_keeper_round_ended`) for that round |
| Approved student with no current seat | Own join state (`my_seat`) only |

Do not send plaintext codes, code verifiers, `claim_secret` / `claim_secret_hash`, `final_question_count` or the secret room id on a Detective subscription, the other nine room keys on a Secret Keeper subscription, guesses or `final_question_count` on a Secret Keeper subscription, or spoken-question text. There is no spoken-question text to send.

Presence may show a connection indicator. It does not write participation, the question count, or a guess.

## 10. Backend functions

| Function | Writes |
| --- | --- |
| `create_session` | `game_sessions`, `rotation_cycles` |
| `add_session_student` | `session_students`, while status is `roster` (rejected once locked) |
| `issue_session_access_code` | Revokes any prior active shared code for the session (`revoked_at = now()`), inserts a new 8-character, 12-hour verifier in `session_access_codes`, returns plaintext once (held in page memory only) |
| `revoke_session_access_code` | Sets `revoked_at` on the session's active shared access code |
| `verify_session_access_code` | Rate-limits failed attempts, validates the shared verifier/12-hour expiry/revocation/open session, and returns that session's Waiting List (`id`, `display_name`, active-connection indicator) only |
| `request_session_join` | Rate-limits attempts (including repeated requests per student/source), validates the shared code and target student in the session, inserts a `pending` `session_join_requests` row (allowing disconnected students to request rejoin), and returns `{ request_id, claim_secret }` once |
| `approve_join_request` | Teacher-only (`is_session_teacher`), locks the target student/active session state, atomically revokes any prior unrevoked `student_sessions` row for that `session_student_id` (supporting teacher-approved rejoin without duplicates), and transitions `pending` -> `approved` |
| `reject_join_request` | Teacher-only (`is_session_teacher`), transitions `pending` -> `rejected` |
| `claim_approved_join` | Edge Function + DB RPC: verifies `claim_secret_hash`, confirms request is `approved` and session is open, inserts `student_sessions` (`expires_at = now() + interval '30 minutes'`, single active row per student), marks request consumed/claimed, and mints the 30-minute student JWT scoped to `(session_student_id, session_id, student_session_id)` |
| `renew_student_session` | Edge Function + DB RPC: verifies current student JWT, checks `student_sessions` (`revoked_at is null and expires_at > now()`) and open `game_sessions`, extends `expires_at` by 30 minutes and updates `last_seen_at`, and mints a fresh 30-minute student JWT |
| `revoke_student_session` | Teacher-only (`is_session_teacher`), immediately sets `revoked_at` on an active `student_sessions` row, blocking subsequent access |
| `lock_roster_and_build_schedule` | Locks the roster (subsequent roster modification requests are rejected), shuffles, inserts N `cycle_pairings`, sets session to `scheduled` |
| `start_round` | Inserts `rounds`, two `active` assignments, and `secrets`; sets the pairing to `in_progress` |
| `pause_round` | Sets `rounds.status` to `paused` and `game_sessions.status` to `paused` |
| `resume_round` | Sets `rounds.status` to `active` and `game_sessions.status` to `in_round` |
| `set_question_count` | `rounds.question_count`, teacher only, round `active`, executed atomically while locking the round row so repeated or concurrent Add Question actions do not lose increments or overwrite newer counts with stale values |
| `eliminate_room` | One active elimination |
| `undo_elimination` | `undone_at` |
| `submit_final_guess` | Locks the round, enforces sequential attempt ordering (attempt 2 only after an incorrect attempt 1), inserts one `final_guesses` row; may complete the round |
| `abandon_round` | Round `abandoned`, assignments `released`, pairing `pending`, no participation, null final score |
| `close_session` | Abandons an `active` or `paused` round first if one exists, sets `game_sessions.status` to `completed` if the cycle is complete or `cancelled` otherwise, sets `ended_at`, revokes active `session_access_codes`, expires pending `session_join_requests`, and revokes all active `student_sessions` for the session |

### `lock_roster_and_build_schedule`

1. Lock the session row.
2. Require the teacher who owns it, status `roster`, and at least two students.
3. If pairings already exist, return them.
4. Shuffle student ids with Fisher–Yates and a cryptographic random integer.
5. Insert round `r` with Detective at shuffled index `r - 1` and Secret Keeper at index `r` modulo N.
6. Set `roster_locked_at` and session status `scheduled`.
7. Commit once. A failure inserts no partial schedule.

### `start_round`

1. Lock the session and the next `pending` pairing in ascending `round_number`.
2. Require session status `scheduled` or `between_rounds`.
3. Insert the round with `question_count = 0`.
4. Insert the two assignments from the pairing.
5. Choose one of the 10 catalog ids uniformly at random (including on replay of an abandoned pairing, which may coincidentally select the same room as the abandoned attempt) and insert `secrets`.
6. Set the pairing to `in_progress` and the session to `in_round`.
7. A repeated request id returns the existing round and does not insert a second secret.

### `submit_final_guess` completion

1. Lock the `rounds` (and `game_sessions`) row and require `rounds.status = 'active'` and the current Detective derived from the trusted student credential.
2. Enforce sequential attempt numbering: insert `attempt_number = 1` if no guess exists yet for the round, or `attempt_number = 2` only if an existing `attempt_number = 1` row has `is_correct = false`. Reject a third attempt or an out-of-order attempt 2.
3. Compare `room_id` against `secrets.room_id` on the server to set `is_correct`.

When the guess ends the round (`is_correct = true` or `attempt_number = 2`), the same transaction:

- Sets `final_question_count` from `question_count`.
- Sets `outcome`.
- Sets both assignments to `completed`.
- Inserts exactly two participation rows.
- Sets the pairing to `satisfied`.
- Sets the session to `between_rounds` if any pairing is still `pending`; otherwise marks the rotation cycle `cycle_complete` (keeping the session available until closed through `close_session`, while further `start_round` calls fail).
- Emits `round_completed` (`teacher`) and `secret_keeper_round_ended` (`secret_keeper`, with `round_id` and `round_status = 'completed'` only).

### `abandon_round`

- Requires a round in `active` or `paused` and the owning teacher.
- Sets the round to `abandoned` with null `final_question_count` and null `outcome`, preserving the row for audit history.
- Releases both assignments (`assignment_status = 'released'`, sets `released_at`).
- Sets the pairing to `pending`.
- Inserts no participation.
- Sets the session to `between_rounds` if any pairing is `satisfied`, otherwise `scheduled`.
- Emits `round_abandoned` (`teacher`) and `secret_keeper_round_ended` (`secret_keeper`, with `round_id` and `round_status = 'abandoned'` only).

### `close_session`

- Requires the owning teacher and locks the session row.
- If an `active` or `paused` round exists, abandons it first using the `abandon_round` rules above.
- Sets `game_sessions.status` to `completed` if all `cycle_pairings` are `satisfied`, otherwise `cancelled`, and sets `ended_at`.
- Revokes all active (`revoked_at is null`) `session_access_codes`, expires pending `session_join_requests`, and revokes all active `student_sessions` for that session.
- Emits `session_closed` (`teacher`).

## 11. Migration order

Phase 2 executed migrations `0001`–`0006` under the earlier per-student code schema (`student_access_codes`). Phase 3 introduces forward migration `0007+` to transition to the shared session access code and teacher approval architecture:

1. Phase 2 (`0001`–`0006`, executed): core tables (`profiles`, `game_sessions`, `session_students`, `rotation_cycles`, `cycle_pairings`, `rounds`, `round_assignments`, `participation_records`, `room_catalog`, `secrets`, `eliminations`, `final_guesses`, `game_events`), views, RLS, and baseline realtime publication.
2. Phase 3 forward migration (`0007+`):
   - `profiles` updates (`username` normalized unique column + `auth.users` profile provisioning trigger/RPC for Username + Password teacher sign-in).
   - Replace/retire `student_access_codes` and its old function stubs with `session_access_codes` (12-hour default expiry), `session_join_requests`, `student_sessions` (30-minute renewable TTL + immediate revocation), `app_private.join_rate_limits`, and `teacher_join_requests`.
   - Update `game_events` allowed `event_type` values, `app_private` student-credential checks (`student_sessions` active & unrevoked + session open), and Phase 3 RPCs (including `renew_student_session` and atomic rejoin revocation inside `approve_join_request`).
   - Update Realtime publication (`teacher_join_requests` / `session_join_requests` safe columns and `student_sessions`; never publish `session_access_codes` or `claim_secret_hash`).
3. Later phase: the 10 `room_catalog` rows, after the image files exist.

Do not create `prompts`, `prompt_attempts`, `accepted_answers`, `score_entries`, or furniture Boolean columns.

## 12. Decisions that still affect storage

| Open item | Schema effect |
| --- | --- |
| Tie-break | None until approved. `leaderboard` has no rank key |
| Loss reveal | No Detective-readable copy of `secrets.room_id` |
| Guess of a marked room | No extra check on `final_guesses` |
| Code alphabet, verifier, and rate limits | Verifier text only in `session_access_codes`; `app_private.join_rate_limits` numeric thresholds |
| Student leaderboard access | Grant on `leaderboard`, not a new table; `final_question_count` stays teacher-only until approved |
| Roster edits after lock | No edit path after `roster_locked_at`; modification requests rejected |
| Disconnect round impact | Rejoin uses existing `session_join_requests` + `student_sessions` atomic revocation; whether dropout auto-pauses/abandons a round stays open with no schema change unless approved |
| Saved class list | No extra table |
| Image files | `room_catalog.image_key` targets |
| Retention | Future deletion job, not a column |
| Hosting | No schema effect |