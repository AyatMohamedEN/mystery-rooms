# Mystery Rooms — Project Specification

**Status:** Planning only. No application code, schema, or Supabase project exists yet. This document does not authorize implementation.

**Rules version:** 2, confirmed by the project owner on 2026-12-01.

This version replaces earlier proposals that conflict with the rules below. In particular, it replaces: one shared participation turn per student, a shrinking pool that leaves a student out, in-game question and answer submission, automatic Yes/No checking, speech recognition, and any score other than the teacher-recorded question count.

A technical detail that is still undecided is marked `OPEN — Requires project owner approval`. Those items are not rules.

## 1. Confirmed product

| Item | Confirmed rule |
| --- | --- |
| Product name | Mystery Rooms |
| Client | Browser |
| Stack | React, TypeScript, Vite, Tailwind CSS, Supabase |
| People | One teacher and the students that teacher adds as present |
| Roles in a round | One Detective and one Secret Keeper, who are two different students |
| Rooms | 10 living-room images. The backend picks one secret room at random at the start of each round |
| Questions | Spoken in the external online meeting. The game does not record them |
| Detective score | The teacher-recorded question count for that round. Lower is better |
| Secret Keeper score | None |
| Teacher sign-in | Username and password (teachers do not enter an email address as their login identifier) |
| Access | One shared 8-character access code per classroom session (valid for 12 hours). Students enter the shared code, select their name from the session's registered Waiting List to create a pending join request, and enter only after teacher approval |

## 2. Roles

### Teacher

The teacher:

- Signs in with username and password (no email input required).
- Creates the classroom session.
- Selects the students who are present and enters a display name for each Waiting List (roster) row.
- Receives, copies, hides, reveals (from page memory only), revokes, and regenerates the session's 8-character, 12-hour shared access code on the Teacher Dashboard, and shares that code with the students on the Waiting List; after a dashboard reload where plaintext is no longer in page memory, generates a new code (which immediately invalidates the previous code).
- Reviews pending student join requests (showing the student's selected name, including rejoin requests after disconnect) and approves or rejects each request before that student can enter the game, and may revoke an active student session at any time to immediately block further access.
- Starts the next scheduled round, pauses an active round, resumes a paused round, and ends the session when appropriate.
- Sees the secret room image during an active or paused round.
- Monitors the Detective's eliminations.
- Operates the Question Counter.
- Sees round results, final question counts, and the session leaderboard.

The teacher does not hand-pick which student receives a role. The backend schedule does that. The teacher does not type spoken questions into the game, and the teacher does not mark a Secret Keeper's spoken answer correct or incorrect inside the game. The teacher listens in the meeting and may ask the Secret Keeper to reconsider a spoken answer. That reconsideration stays outside the game.

### Detective

One student is the Detective for the current round. While the round is active or paused, the Detective screen shows all 10 room images, the Vocabulary Guide, elimination controls, the remaining-room count, and the final room-selection action. The Detective asks questions aloud in the meeting. While the round is active, the Detective marks and undoes eliminations, then uses up to two final guesses. When the round completes, the Detective sees their guess correctness and the round outcome (`detective_won` or `detective_lost`), without the final question count.

### Secret Keeper

One other student is the Secret Keeper for the current round. While the round is active or paused, the Secret Keeper screen shows the secret room image for this round and nothing from the other nine rooms. The Secret Keeper answers the Detective's spoken questions aloud in the meeting. The Secret Keeper has no elimination control, no question counter, and no in-game answer form. When the assigned round is completed or abandoned, the Secret Keeper receives a safe status update showing that the round ended, without revealing the Detective's guesses, the secret room id, or the final question count.

### Students who are not in the current round

A registered student whose join request has been approved by the teacher and who is not the current Detective or Secret Keeper sees a waiting state. That state has no secret image, no full room inventory, and no round controls.

### Backend

The backend is the authority for schedule generation, secret selection, shared session access-code checks, pending join-request creation, teacher-approved credential binding to `session_student_id`, duplicate-connection prevention, eliminations, guesses, the question count, participation, and scores. The browser displays authorized results and sends intents.

## 3. Classroom session, Waiting List (roster), and shared access code

A classroom session belongs to one teacher. It contains the present-student Waiting List (roster), one shared session access code, one rotation cycle, and that cycle's rounds.

The teacher adds each present student to the Waiting List before the schedule is built. Each roster row has a stable id (`session_student_id`). The display name is the label the teacher enters so the class can tell rows apart. Duplicate display names are allowed. The id is the identity.

Each classroom session has one shared access code generated for that session (not per student). The shared code is **exactly 8 characters** and **valid for 12 hours** (unless revoked earlier or the session closes). The teacher shares that single code with all students on the Waiting List. Entering the code does not assign a game role and does not create a roster row.

Confirmed student join flow:

1. The teacher creates or opens a session; the system generates one 8-character shared access code valid for 12 hours for that session.
2. The teacher shares the same code with all students on the Waiting List.
3. A student enters the shared access code on the Join screen.
4. Only after the backend validates the shared code does it return that session's registered Waiting List so the student can select their name.
5. Selecting a name creates a pending join request bound to that request's browser claim credential.
6. The teacher sees the pending request and the selected name on the Teacher Dashboard and approves or rejects it.
7. Only after teacher approval can the student's browser exchange the approved request for an authenticated student session credential (30-minute lifetime, automatically renewed during active gameplay) assigned by the backend to the corresponding `session_student_id`. Students cannot bypass teacher approval, and the backend never trusts a student id supplied by the browser.
8. Only one active student session is permitted per `session_student_id` at a time.

No additional identity-verification step is required beyond the shared session access code, Waiting List name selection, and teacher approval. The project owner accepts that the system verifies the selected registered name and the teacher-approved request, and does not independently prove the real-world identity of the person using that name. Existing protections remain enforced: teacher approval is required before entry, only one active student connection is allowed per `session_student_id`, and backend identity is bound server-side after approval.

Student session lifetime, revocation, and disconnect rejoin:

- **30-minute credential with automatic renewal:** After teacher approval, the backend issues a secure student session credential with a **30-minute** lifetime. During active gameplay, the student client automatically renews the credential before expiration while the student's session remains unrevoked and the classroom session remains open.
- **Immediate revocation:** Revoking a student session on the Teacher Dashboard (or closing the classroom session) immediately blocks all further backend reads, writes, credential renewals, Realtime updates, and new image access grants for that student credential.
- **Rejoin after disconnect:** If a student disconnects and needs to rejoin, they submit a new join request using the same registered Waiting List name and the session's active shared access code, and the teacher must approve the request again. Approving the rejoin atomically revokes any prior active session row for that `session_student_id` before activating the new session so only one active connection exists and any stale browser tab is immediately locked out.

Closing a session (`close_session`) revokes the active shared access code, expires pending join requests, and revokes all active student sessions. Revoking or regenerating the shared code invalidates the previous code immediately. All join attempts verify that the session is still eligible for joining (not `completed` or `cancelled`).

The teacher can copy, hide, reveal, revoke, and regenerate the shared code on the dashboard. Plaintext of the shared code is held in **page memory only** (never persisted in browser storage or readable back from the database). If the teacher reloads the dashboard and the plaintext is no longer available in page memory, the teacher generates a new shared code, which immediately revokes the previous code.

Teacher authentication:

- Teachers sign in with **Username + Password** and are never required to enter an email address as their login identifier.

`OPEN — Requires project owner approval`: exact 8-character alphabet, verifier algorithm parameters, and numeric rate limits for code attempts and join requests. The security requirements in `SECURITY_RULES.md` still apply.

`OPEN — Requires project owner approval`: hosting region, how long roster data is kept, and any school-privacy conditions for a real class.

`OPEN — Requires project owner approval`: choosing students from a saved class list. The confirmed path is names entered for this session.

## 4. Rotation cycle

This section is a confirmed game rule.

During one cycle, each present student plays:

- Detective exactly once.
- Secret Keeper exactly once.

Playing Detective leaves the student available for Secret Keeper. Playing Secret Keeper leaves the student available for Detective. The same student cannot hold both roles in the same round. The two roles are tracked separately.

A completed round records both role assignments as completed participation; each student's just-played role becomes `Completed`, while their other role retains its existing status (remaining `Completed` if already played, or `Not completed` if not yet played). An abandoned round releases its temporary assignments, writes no completed participation or score, returns each student's status for that abandoned round's assigned role back to `Not completed` while preserving any already completed status on their other role, and leaves the pairing open to be replayed.

The cycle does not reset itself. There is no reset control. A new classroom session starts a new cycle.

For N present students, a complete cycle is N rounds and 2N role assignments. With 8 students that is 8 rounds, 8 Detective assignments, 8 Secret Keeper assignments, and 16 role assignments.

N must be at least 2, because one student cannot fill both seats. The backend refuses to build a schedule for fewer than 2 students.

### Status shown for each role

The Teacher Dashboard shows every present student twice, once for Detective and once for Secret Keeper:

| Status | Meaning |
| --- | --- |
| Not completed | No completed participation for that role, and the student is not in that seat for the current round |
| Temporarily assigned | The student holds that seat in a round that has not been completed |
| Completed | A completed round recorded that role for that student |

A temporary assignment is not completion. Releasing it on abandon returns that assigned role's status to Not completed while preserving the student's other role status.

### Pairing guarantee and implementation approach

As a confirmed gameplay rule, the backend chooses every pair after the roster is locked and must guarantee that the cycle can finish without self-pairing—in particular, without leaving the same student as the last remaining Detective and the last remaining Secret Keeper.

Independent per-round random draws can violate that rule. For three students A, B, and C, drawing Detective A with Secret Keeper B, then Detective B with Secret Keeper A, leaves C as the only remaining student for both seats. The product therefore does not draw each seat independently.

To satisfy the confirmed rule, the backend technical implementation approach builds the full schedule once before the first round:

1. The teacher confirms the roster. The roster then stays fixed for the cycle.
2. The backend shuffles the N student ids with an unbiased cryptographic shuffle (Fisher–Yates, using a cryptographic random integer).
3. For round number `r` from 1 to N, Detective is shuffled position `r`, and Secret Keeper is shuffled position `r + 1`, wrapping from the last position back to the first.
4. The backend stores all N pairs in one transaction. A second request returns the stored schedule and does not shuffle again.

For any N of 2 or more, shift-by-one puts every student in the Detective seat once, every student in the Secret Keeper seat once, and never puts the same student in both seats of a round. The last round is two different students because the shift distance is 1, which is not a multiple of N.

Example after a shuffle that leaves students S1 through S8 in that order:

| Round | Detective | Secret Keeper |
| --- | --- | --- |
| 1 | S1 | S2 |
| 2 | S2 | S3 |
| 3 | S3 | S4 |
| 4 | S4 | S5 |
| 5 | S5 | S6 |
| 6 | S6 | S7 |
| 7 | S7 | S8 |
| 8 | S8 | S1 |

The teacher starts rounds in ascending round number. One round is in progress at a time. The teacher does not pick a different student from the scheduled pair.

`OPEN — Requires project owner approval`: changing the roster after the schedule exists. Until that is approved, roster modification requests after the schedule is locked are rejected, and adding or removing a student requires a new session. Rebuilding a partial schedule is not a confirmed rule.

## 5. Round lifecycle

| Session status | Meaning |
| --- | --- |
| `roster` | The teacher is adding students and issuing codes. No schedule yet |
| `scheduled` | The N pairs exist, and no round is currently in progress |
| `in_round` | A round is active |
| `paused` | The teacher paused the active round |
| `between_rounds` | At least one pair is completed, at least one pair is still open, and nothing is in progress |
| `cycle_complete` | All N pairs have a completed round |
| `completed` | The teacher closed the session after the cycle was complete |
| `cancelled` | The teacher closed the session before the cycle was complete |

| Round status | Meaning |
| --- | --- |
| `active` | The Detective may eliminate rooms and guess. The teacher may change the question count |
| `paused` | Those actions are refused. Assignments stay temporary |
| `completed` | A final guess ended the round. Participation and the final question count are stored |
| `abandoned` | The teacher ended this attempt before a normal result. No participation and no score |

Confirmed flow:

1. The teacher creates or opens a session (generating one shared session access code), adds the present students to the Waiting List, shares the code with those students, and approves or rejects incoming join requests.
2. The teacher confirms the roster. The backend stores the N pairs.
3. The teacher starts the next open pair. The backend selects the secret room, opens the two temporary assignments, and sets the round to `active` and the session to `in_round`.
4. The class plays the spoken round in the meeting. The Detective marks rooms. The teacher maintains the question count.
5. The Detective submits a final guess. The backend compares it with the secret room.
6. A correct guess, or a second incorrect guess, completes the round immediately. The teacher does not have to press an extra button for that normal ending.
7. If open pairs remain, the session moves to `between_rounds` and the teacher may start the next pair. If none remain, the cycle is marked `cycle_complete` and the session remains available until the teacher closes it (further rounds cannot be started).
8. The teacher closes the session.

Pause sets the round and session to `paused`. Resume returns the round to `active` and the session to `in_round`. Ending the session while a round is active or paused abandons that round first, then sets the session to `cancelled`, and invalidates the shared access code, pending join requests, and active student sessions. Completed pairs already stored stay stored. Ending the session from `cycle_complete` sets it to `completed` and invalidates the shared access code, pending join requests, and active student sessions.

Abandoning a round releases both temporary assignments, writes no participation, writes no leaderboard score, and returns that pair to open (`pending`). The teacher may start that same pair again. The new attempt begins with a fresh uniform random secret room selection from the 10 rooms (it may coincidentally select the same room as the abandoned attempt), a question count of zero, no eliminations, and two fresh final guesses. The abandoned attempt remains as an audit record in history.

A disconnected student who needs to rejoin submits a new join request using the same registered name and active shared access code and must be approved again by the teacher. `OPEN — Requires project owner approval`: whether a student disconnect should automatically pause or abandon an active round. A refresh reloads authorized state and does not itself change the schedule, the secret, eliminations, the question count, or participation.

## 6. Rooms and the secret room

There are 10 living-room images. They are the same catalog for every round.

At the start of each round the backend chooses one of the 10 uniformly at random. The browser does not send the chosen id.

While that round is `active` or `paused`:

- The Secret Keeper sees only that room's image through the authorized `secret_keeper_room` path (with no direct access to `secrets` or the full room catalog).
- The Teacher sees that same image.
- The Detective sees all 10 images and is not told which one was chosen.

When the round becomes `completed` or `abandoned`, student room and image access for that round is no longer granted (any already-issued short-lived signed storage URLs expire via their short TTL rather than instant CDN revocation, and backend authorization checks refuse to mint new image access once the round ends).

The Detective's browser must not receive the secret room id or any field that flags the secret room. That covers page data, API responses, database reads made with the Detective credential, stored browser state, and live updates.

The Secret Keeper's credential must not be able to read the other nine rooms or query `secrets` directly.

The Teacher is authorized to see the secret image and to see which rooms the Detective has eliminated.

`OPEN — Requires project owner approval`: the image files themselves. The rule that there are 10 images is confirmed. The files have to be supplied before the round screens can show them.

`OPEN — Requires project owner approval`: whether the Detective is shown the secret room after two wrong guesses. A correct guess needs no reveal, because the Detective selected that room. An incorrect guess response tells the Detective only that the selected room was wrong.

## 7. Detective screen

The Detective screen shows:

- All 10 room images (while the round is `active` or `paused`).
- A visual Vocabulary Guide listing Sofa, Two chairs, Three books, TV, Two lamps, Table, and Two plants.
- A control that marks a room with an X.
- A control that removes that X.
- The number of rooms that are not currently marked.
- A final room-selection action.

The Vocabulary Guide is a hint for spoken questions. It is not a menu of questions, and selecting a word does not submit anything.

The remaining-room count is 10 minus the number of active elimination marks.

## 8. Spoken questions and answers

Questions and answers happen in the external meeting audio.

The Detective asks freely in the target patterns, for example "Is there a sofa?", "Are there two chairs?", and "Is there a TV?". The Secret Keeper answers aloud. The teacher listens and can ask the Secret Keeper to reconsider.

The game does not:

- Store the spoken question or the spoken answer.
- Offer an in-game question form.
- Offer in-game voice chat or speech recognition.
- Ask the Detective to pick a vocabulary item in order to ask a question.
- Ask the Secret Keeper to submit Yes or No in the game.
- Judge a spoken answer or keep a wrong-answer or retry state for one.

There is no in-game record of Secret Keeper answers.

## 9. Question Counter

While a round is `active` or `paused`, the Teacher Dashboard shows the secret room image. The Question Counter is shown there as well, and it can be changed only while the round is `active`.

The teacher listens to the meeting and records each spoken Detective question by hand. The game does not hear the meeting and does not count questions by itself.

The counter:

- Has an Add Question action.
- Shows the current count.
- Lets the teacher correct a mistake by decrementing or by editing the count.
- Accepts only a whole number of 0 or greater.
- Changes only while the round status is `active`.
- Is refused for every student credential and for any round that is paused, completed, abandoned, or not started.
- Is copied into the completed round as that round's final question count.

That final count is the Detective's score for the round. It stays fixed after the round completes.

## 10. Elimination

- Only the current Detective can mark or undo a mark.
- A mark is an X on one of the 10 rooms.
- Undo removes that X.
- The remaining-room count follows the active marks.
- The teacher can see the current marks.
- The Secret Keeper cannot mark or undo.
- The backend accepts a mark or an undo only from the current Detective while the round is `active`.

An X is the Detective's working note. It does not change the secret room.

`OPEN — Requires project owner approval`: whether a room that currently has an X can still be chosen as a final guess. No prohibition is confirmed, so this document does not add one.

## 11. Final guesses

The Detective has two attempts to name the secret room. These attempts are room guesses. They are not Secret Keeper answers. Attempt 2 is accepted only after an incorrect attempt 1, enforced transactionally by the backend.

1. The Detective selects a room.
2. The backend compares that room with the secret room.
3. If the first guess is correct, the Detective wins and the round completes.
4. If the first guess is incorrect, one attempt remains and the round stays active.
5. If the second guess is correct, the Detective wins and the round completes.
6. If the second guess is incorrect, the Detective loses and the round completes.

The normal round ends on that result. The teacher does not complete it by hand.

The incorrect-guess response does not include the secret room id. The Detective already knows which room they selected. Upon completion, the Detective sees whether their guess was correct and the round outcome, without the final question count.

A win or a loss does not add or remove question points.

## 12. Scoring and leaderboard

Only the Detective earns a score, and only for a completed round.

- The score is the final question count.
- Each spoken question the teacher recorded is one point.
- A lower score is a better result.
- The leaderboard totals completed Detective scores for this session.
- Secret Keeper participation adds no points.
- There is no combined role score, bonus, or penalty.

A student with no completed Detective round has no Detective score. The leaderboard does not treat that missing score as zero, because zero would look like the best result.

The teacher's round result and leaderboard state plainly that fewer questions is a better result. The final question count is visible to the teacher; exposing the final question count or leaderboard to students is not confirmed unless explicitly approved by the project owner.

In one cycle each student is Detective once, so that student's total is that one completed round's question count. The total is still defined as a sum so the meaning of "accumulated" stays exact.

`OPEN — Requires project owner approval`: how to break ties when two Detective totals are equal. Until a tie-break is approved, equal totals are shown as tied. The interface must not place one tied student above the other by name, time, wins, or any other key.

`OPEN — Requires project owner approval`: whether students can see the leaderboard or final question counts. The teacher can see them. That part is confirmed.

## 13. Screens

| Screen | Who | Confirmed contents |
| --- | --- | --- |
| Teacher sign-in | Teacher | Username and password authentication (no email required) |
| Create session | Teacher | Session title |
| Teacher Dashboard | Teacher | Waiting List (roster), per-role status, scheduled pairs, shared 8-character (12-hour) session access code copy / hide / reveal (page memory only) / revoke / regenerate (generating a new code after reload immediately invalidates the previous code), pending join and rejoin requests (approve / reject) and active student connection management (immediate revocation), start, pause, resume, end session, secret image while the round is active or paused, elimination monitor, Question Counter, results, final question counts, leaderboard |
| Join | Student | Shared session access code entry, Waiting List name selection after code verification, and pending-approval state until teacher approves |
| Waiting | Approved student with no current seat | Session state for that student, without rooms or the secret |
| Detective | Current Detective | The Detective screen in section 7 |
| Secret Keeper | Current Secret Keeper | The assigned room image while active or paused, and a safe round-ended status update (without guesses, secret room id, or final question count) when the round ends or is abandoned |
| Round result | Teacher, and the Detective for their own round | Teacher: outcome, final question count, and the session leaderboard. Detective: guess correctness and round outcome only (without the final question count) |

Shared behavior once the live session exists: the screens follow the database, controls stay inactive while a request is in flight, and a lost connection is visible. A lost connection is not a change to the round.

## 14. Client modules

These are future boundaries. This task does not create them.

| Module | Responsibility |
| --- | --- |
| `session` | Create and close a classroom session |
| `roster` | Waiting List students, shared session access code, pending join requests, and teacher approvals |
| `schedule` | Show pairs and the three statuses for each role |
| `teacher` | Dashboard, pause, counter, secret image, results |
| `detective` | Ten images, Vocabulary Guide, elimination, two guesses |
| `secret-keeper` | The one assigned image and safe round-end status |
| `rooms` | Image display from data that role is allowed to receive |
| `scoring` | Final question count and leaderboard display (teacher) |
| `realtime` | Apply live changes the current credential may already read |

The Vocabulary Guide is static copy in the Detective module. It is not a question table.

## 15. Backend operations

The browser does not write protected tables directly. Trusted operations:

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
- `resume_round`
- `set_question_count`
- `eliminate_room`
- `undo_elimination`
- `submit_final_guess`
- `abandon_round`
- `close_session`

`submit_final_guess` completes the round in the same transaction when the guess is correct or is the second guess. `abandon_round` is the teacher's early stop. `close_session` ends the classroom session, abandoning any active or paused round first and invalidating the active shared access code, pending join requests, and active student sessions.

## 16. Out of scope

- More than one teacher in a session.
- Individual per-student access codes.
- Self-registration by students without being on the teacher's Waiting List and receiving teacher approval.
- Duplicate concurrent active connections for the same `session_student_id`.
- Hand-picking the student for a seat.
- An automatic or manual cycle reset inside the same session.
- A round with one student in both seats.
- Storing or scoring spoken questions and spoken answers.
- In-game chat, voice, or speech recognition.
- Automatic checking of Secret Keeper answers.
- Points for the Secret Keeper, bonuses, penalties, or a score that mixes both roles.
- A timer.
- Permanent student accounts.
- A public leaderboard outside this classroom session.
- Native mobile apps and AI-written questions.

## 17. Open decisions

Each line is `OPEN — Requires project owner approval`.

| Topic | What is already fixed | What is still open |
| --- | --- | --- |
| Ties | Equal Detective totals are not given an invented winner | Any tie-break rule |
| Loss reveal | An incorrect guess does not include the secret room id | Whether the Detective sees the secret room after a lost round |
| Guess and X | An X does not change the secret | Whether a marked room may be submitted as a guess |
| Code shape and rate limits | One 8-character, 12-hour shared session code (revocable & regenerable, immediately invalidating the old code; plaintext in page memory only, regenerate on reload) with verifier stored and rate-limited join/request attempts | Exact 8-character alphabet, verifier parameters, and numeric rate limits for code attempts and join requests |
| Student leaderboard | The teacher can see the session leaderboard and final question counts | Whether a student can see the leaderboard or final question counts |
| Roster after lock | The schedule is built for the confirmed roster and post-lock edits are rejected | Any later add or remove |
| Disconnect | Refresh reloads server state and does not rewrite the round; disconnected student rejoins via new join request + shared code + teacher approval (revoking prior active session) | Whether a student dropout should automatically pause or abandon an active round |
| Saved class list | Names can be entered for this session | A reusable class roster |
| Images | There are 10 living-room images | The image files |
| Retention and privacy | Names stay inside the session and codes stay out of logs | Retention period, deletion, and school-privacy conditions |
| Hosting | Supabase is the backend | Project region and where the web app is hosted |