# Security audit: 20 findings

- Findings 20 (critical 0, high 3, medium 6, low 11; 4 with the second check unclear). Primitives 1. Facts for the owners 51. Refuted and not security 13.
- Commit `0b602ae19b54efd08c40038e59cb8ce74819683d`. Model `deepseek-v4.1-flash-free`. Skill `095116d14429`.
- Steps: unit review (4 of 4 units); second check; cross-unit pass; lifecycle pass; variant search.
- Not run: cross-unit pass, round 2; entry-point pass; history lens; dependency reachability; dependency parsers; dependency check.
- Lenses: companion sections in 4 of 4 unit packets; stated invariants: 0 in round 1.
- Location check against the checkout: 20 ok, 0 soft, 0 bad.
- Each finding is a source claim of a model; the second check is a model too. Read the code at the cited line before you act.
- For important code, run the audit again into another directory and merge: `final-report.cjs --out <this dir> --also <other dir>`.

## Findings

### 1. Unverified phone and reserved synthetic-email identifiers allow account squatting

high · conditional · confidence medium · second check: confirmed · `app.js:64` · unit review · F-8404a928d0

- **Holds if:** The Supabase project has email confirmation disabled \(needed for the synthetic phone accounts\) and add\_staff resolves phone or email identifiers to the user-writable profiles.phone field or synthetic email of the matching account.
- Attacker: An unauthenticated remote user who registers with a chosen email address or phone number.
- Path: Attacker signs up with an email under the reserved synthetic domain \(e.g. 967...@​phone.tabeeb.app\): app.js:64 accepts any address containing @​, app.js:280 passes it to identifierToEmail, and app.js:288 calls sb.auth.signUp, which returns an authenticated session when email confirmation is disabled; alternatively app.js:282 lets an email registrant store an arbitrary victims phone in profiles.phone without verification. When a hospital admin later calls add\_staff with that phone or email at hospital.js:626, the server resolves the claimed identifier to the attackers profile and grants staff access.
- Missing control: Registration does not reject the reserved @​phone.tabeeb.app namespace and no control verifies ownership \(email confirmation or OTP\) of the email/phone identifier before it is stored in the profile and used for account lookup.
- Impact: The attacker claims another persons phone or email identity, blocks that victims registration and phone password recovery \(recovery is explicitly blocked for @​phone.tabeeb.app at app.js:115\), and if add\_staff resolves the claimed identifier the attacker receives hospital staff access and that hospitals patient and appointment data.
- Fix: Reject @​phone.tabeeb.app addresses in email registration and verify phone/email ownership with OTP or confirmed email before storing or using either identifier; make add\_staff require a verified invitation bound to the authenticated account instead of a bare phone/email string.
- Second check: confirmed. Registration accepts any email including the reserved @​phone.tabeeb.app domain \(app.js:64,280\) and any patient can write an arbitrary profiles.phone \(patient.js:598\); the step that turns this into staff access, add\_staff, is outside the repository, so the finding is conditional on that RPC resolving the identifier. (`app.js:64, app.js:280, patient.js:598`) Gain: They can pre-claim another person's phone or email so the real owner cannot register or recover the phone account, and, if add\_staff resolves the claimed identifier, be added as hospital staff under the victim's identity.. Blast radius: other-tenants.

### 2. Reschedule does not bind the old appointment id to the current patient

high · confidence medium · second check: unclear · `patient.js:263` · lifecycle pass · X-4a6bf14fa4

- Attacker: patient A; input: another patient's appointment id in the route \(\#/book/&lt;doctorId&gt;/&lt;oldId&gt;\)
- Path: app.js:492 \(route passes hash.split\('/'\)\[2\] as oldId\) -&gt; patient.js:194 \(oldId banner\) -&gt; patient.js:262-264 \(reschedule\_appointment with p\_appointment\_id: oldId\)
- Missing control: Verify that oldId belongs to the current patient's appointments before calling reschedule\_appointment; otherwise A can pass B's appointment id and cancel/reassign B's appointment.
- Impact: A can cause another patient's appointment to be rescheduled \(moved/cancelled\) if the RPC does not check ownership of p\_appointment\_id.
- Fix: Look up the appointment and check patient\_id === profile.id before calling the RPC.
- Second check: unclear. patient.js:262-263 passes oldId straight to reschedule\_appointment; the ownership check that decides this finding is in the RPC, which is not in this repository. (`patient.js:263`) Gain: If the RPC has no ownership check, A can reschedule or cancel another patient's appointment.. Blast radius: other-users.

### 3. Rollback reintroduces the unrestricted profiles\_update\_own policy

high · conditional · confidence medium · second check: confirmed · `policies-backup.sql:5` · lifecycle pass · X-72637fbcf6

- **Holds if:** the profiles\_guard trigger from security-fixes.sql is not installed in the Supabase project
- Attacker: any authenticated user \(low privilege\)
- Path: input: an authenticated user sends a profiles UPDATE \(public client, config.js:4\) that sets role and/or is\_active on their own profile row; input2: executing the rollback script policies-backup.sql:5. Steps: policies-backup.sql:5 creates policy profiles\_update\_own for UPDATE to authenticated with using \(\(id = auth.uid\(\)\)\) and no column restriction; operation: the update changes any column of the caller's own profile row, e.g. role = 'super\_admin' or is\_active flipped.
- Missing control: the policy must restrict the update to full\_name and phone \(column restriction\), or the guard\_profile\_protected\_cols trigger \(security-fixes.sql:53\) must be installed to block role/is\_active changes for non-super\_admin.
- Impact: a low-privilege user escalates their own account to super\_admin \(gaining owner-panel capabilities such as reviewing subscription requests and ads moderation\) and can re-activate a disabled account, bypassing the documented rule that users cannot change role/is\_active \(README.md:78\).
- Fix: remove the restored profiles\_update\_own policy from policies-backup.sql and keep only the column-restricted policy from security-fixes.sql; add a column restriction to the policy so only full\_name and phone can be updated.
- Second check: confirmed. policies-backup.sql:5 recreates profiles\_update\_own with no column restriction; the only protection would be the guard trigger, which the rollback file does not restore. The finding is conditional on that trigger being absent. (`policies-backup.sql:5`) Gain: If the rollback runs and profiles\_guard is absent, the user can set role/is\_active on their own row and become super\_admin.. Blast radius: other-tenants.

### 4. Push subscription is not revoked on sign-out outside the patient panel, so the next account on the browser receives the previous user's notifications

medium · conditional · confidence medium · second check: confirmed · `app.js:410` · lifecycle pass · X-b0e8ef46b7

- **Holds if:** the send-push Edge Function delivers to every push\_subscriptions row of the notification's user\_id without checking which account currently uses the device.
- Attacker: the next user of a shared browser, who controls only which account they sign in with
- Path: user A enables push -&gt; push.js:45 stores endpoint bound to A's user\_id -&gt; A's session ends through app.js:410 \(inactive account\), app.js:489 \(booking page\) or token expiry; app.js:504-510 only re-routes on SIGNED\_OUT -&gt; the browser PushSubscription and A's push\_subscriptions row survive \(only patient.js:323, whose failure is swallowed at :323, deletes them\) -&gt; user B signs in on the same browser -&gt; pushState at push.js:22 reports 'on' from the browser subscription alone -&gt; send-push for A delivers to A's stored endpoint and sw.js:69 displays it on B's device
- Missing control: a single revocation of the browser's push subscription and its push\_subscriptions row on every SIGNED\_OUT/session end, scoped by user\_id, with failures surfaced instead of swallowed
- Impact: B sees A's notification titles and bodies \(doctor, ticket number, appointment events\) and B's own notifications are not delivered, because the device remains bound to A
- Fix: Handle push cleanup in the shared onAuthStateChange SIGNED\_OUT path \(app.js:504-510\) or before every signOut: delete push\_subscriptions where endpoint = current subscription endpoint and user\_id = session user, then unsubscribe; do not swallow the error.
- Second check: confirmed. Only the patient-panel logout calls disablePush \(patient.js:323, failures swallowed\); other sign-outs \(app.js:410, 489\) and token expiry leave the browser subscription and A's row, and pushState reports 'on' from the subscription alone \(push.js:22-27\). (`push.js:22`) Gain: The previous user's push notifications \(doctor, ticket number, appointment events\) are delivered to and shown on the device the next user uses, while the next user's own notifications are not delivered there.. Blast radius: other-users.

### 5. Facility registration accepts the reserved phone-derived email namespace that password recovery rejects

medium (reported high) · conditional · confidence medium · second check: confirmed · `app.js:275` · variant search · X-6ce5d9fe23

- **Holds if:** The attacker obtains an authenticated session \(for example, email confirmation is disabled\) and add\_staff resolves the identifier against the user-writable profile phone or synthetic email.
- Attacker: An unauthenticated remote user who submits a facility registration with a chosen email address, including 967...@​phone.tabeeb.app.
- Path: Facility signup input -&gt; app.js:275 isEmail accepts any syntactically valid address, including the reserved @​phone.tabeeb.app namespace -&gt; app.js:277 lowercases it and app.js:278 attaches an arbitrary contact phone -&gt; app.js:288 sb.auth.signUp creates the account without ownership verification -&gt; profiles.phone/email become attacker-controlled \(patient.js:598, app.js:384\) -&gt; hospital admin submits that identifier at hospital.js:626 -&gt; outside the repository, add\_staff resolves it and grants staff access.
- Missing control: Facility registration does not reject @​phone.tabeeb.app and does not verify ownership of the email or phone before the identifier is stored and later used for account lookup. The only reserved-namespace check is in the password-recovery path at app.js:115.
- Impact: The attacker can pre-claim a victim's phone-derived identity, block the victim's registration and phone password recovery, and, if add\_staff resolves the claimed identifier, obtain hospital staff access and that hospital's patient and appointment data.
- Fix: Apply the reserved-namespace rejection at registration as well as recovery, and require verified email or OTP ownership before storing or resolving phone/email identifiers; make add\_staff issue and require a verified invitation bound to the authenticated account.
- Second check: confirmed. The facility form only runs isEmail \(app.js:275\), so @​phone.tabeeb.app is accepted even though the recovery path treats that namespace as reserved \(app.js:115\), and signUp then stores the attacker-chosen email and phone; the staff-access outcome depends on add\_staff, which is not in this repository, so the finding is conditional and rated one level below high. (`app.js:275`) Gain: The attacker can pre-claim the exact synthetic email derived from a victim's phone, so the victim cannot register that phone number and the attacker's password becomes the login for that phone identifier; if add\_staff resolves identifiers the same way, a hospital admin typing that phone grants the attacker staff access.. Blast radius: other-users.

### 6. Offline check-in queue keeps patient bearer tokens past sign-out with no expiry and replays them under whatever session loads next

medium · confidence medium · second check: confirmed · `idb.js:81` · lifecycle pass · X-8f307e061c

- Attacker: A later user of the same browser profile on a shared reception device, or any script running on the app origin, after a staff member signed out
- Path: staff scans a patient QR -&gt; reception.js:247 accepts TABEEB:&lt;48 hex&gt; -&gt; idb.js:59-60 stores {client\_op\_id, token\|booking\_number, queued\_at} in the persistent queue store -&gt; reception sign-out only calls sb.auth.signOut\(\) \(app.js:433-437\) -&gt; next user logs in and loads the app -&gt; app.js:545 calls flushQueue\(sb\) -&gt; idb.js:84 iterates every item with no owner or age check -&gt; idb.js:85-90 sends check\_in with the stored token under the new session -&gt; idb.js:92 deletes only on success, idb.js:97 keeps failures forever
- Missing control: No purge or partitioning of the queue at sign-out, no expiry check on queued\_at, and no verification that the replaying session is the one that created the item
- Impact: Patient check-in tokens \(bearer credentials\) persist in plaintext and remain readable after logout; queued check-ins execute automatically under the next principal, and failed items are retried indefinitely, so a patient's attendance can be recorded or disturbed by a different staff account.
- Fix: Key queue items by the creating user id and hospital, clear or quarantine them on sign-out, reject items older than a short TTL in flushQueue, and only replay when the current session matches the item's owner.
- Second check: confirmed. The queue is persistent and stores the token in plaintext with no owner or expiry \(idb.js:59-60, 84-90\), sign-out only calls auth.signOut \(app.js:433-437\), and app.js:545 flushes it on the next load. (`idb.js:84`) Gain: The stored patient check-in tokens stay readable after sign-out, and the next session's app load replays them automatically under the new principal.. Blast radius: other-users.

### 7. Application can be embedded in cross-origin frames \(clickjacking\)

medium · conditional · confidence medium · second check: confirmed · `index.html:8` · unit review · F-4540ead3fd

- **Holds if:** The server hosting index.html does not send a CSP frame-ancestors or X-Frame-Options response header.
- Attacker: A remote website that embeds the TABEEB app in an iframe and overlays decoy content.
- Path: A victim with an active hospital admin or owner session visits the attacker page; the attacker page loads index.html in an iframe, app.js renders the authenticated panel, and overlaid decoy clicks reach state-changing controls in hospital.js or owner.js because no frame restriction is sent.
- Missing control: No CSP frame-ancestors directive or X-Frame-Options response header is delivered by the page or repository configuration.
- Impact: UI redress can induce an authenticated administrator to perform state-changing actions in their session; confirmation dialogs and required form input raise the interaction needed but do not cover every action.
- Fix: Serve index.html with Content-Security-Policy: frame-ancestors 'none' \(and X-Frame-Options: DENY\) from the host in addition to the existing meta CSP.
- Second check: confirmed. index.html:8 has no frame-ancestors directive and the repository ships no header configuration; a meta CSP cannot enforce frame-ancestors, so framing is blocked only if the host adds a header. (`index.html:8`) Gain: It can frame the authenticated app and overlay decoy content so clicks land on state-changing controls in the victim's session.. Blast radius: other-tenants.

### 8. Rollback SQL reinstates the pre-fix hospitals\_update policy that lets a hospital admin update protected lifecycle columns

medium · conditional · confidence medium · second check: confirmed · `policies-backup.sql:8` · lifecycle pass · X-9c505ba655

- **Holds if:** the hospitals\_guard trigger from security-fixes.sql is not installed
- Attacker: a hospital admin \(is\_hospital\_admin\(id\)\), non-super-admin, of a hospital
- Path: policies-backup.sql:8 \(create policy hospitals\_update ... with check \(\(is\_super\_admin\(\) OR is\_hospital\_admin\(id\)\)\)\) -&gt; policies-backup.sql:8 \(policy hospitals\_update for UPDATE to authenticated\) -&gt; UPDATE public.hospitals via that policy by that hospital admin with status, is\_featured, or requested\_by in the SET list
- Missing control: The restored policy's with check must not allow is\_hospital\_admin\(id\) to update the protected columns status, is\_featured, requested\_by; only the guard trigger public.guard\_hospital\_protected\_cols \(security-fixes.sql:27-48\) blocks those columns, and the rollback file does not include that trigger
- Impact: A hospital admin of a hospital can change its status \(suspend/reject/reactivate\), is\_featured, and requested\_by, so they can hide the hospital from the status=active public listings \(public.js:279, 526, 544, 566\) or flip featured placement, within the same tenant.
- Fix: Drop the restored hospitals\_update policy from policies-backup.sql \(or restrict its with check to the editable columns\); keep the security-fixes trigger in place.
- Already tracked in the repository: F-4b5df2dba9 at policies-backup.sql:11 \(rollback SQL restores the vulnerable advertisement RLS policy\).
- Second check: confirmed. policies-backup.sql:8 restores hospitals\_update with only is\_super\_admin\(\)/is\_hospital\_admin\(id\) and no column restriction; the guard trigger is the only column-level protection and is not restored by the rollback. (`policies-backup.sql:8`) Gain: If the rollback runs and hospitals\_guard is absent, a hospital admin can change its hospital's status, is\_featured, and requested\_by.. Blast radius: own.

### 9. Push subscription writes lack ownership checks and rely on external RLS

medium · conditional · confidence medium · second check: confirmed · `push.js:45` · cross-unit pass · X-d6ff2621c8

- **Holds if:** The Supabase project's RLS policies on public.push\_subscriptions do not enforce user\_id = auth.uid\(\) for INSERT/DELETE/SELECT or permit changing user\_id.
- Attacker: Any authenticated user \(for example a patient\) who can call the Supabase REST API with their own session token.
- Path: Authenticated attacker submits a PostgREST insert into public.push\_subscriptions with a victim user\_id and the attacker's own Web Push endpoint and keys, or deletes a row by endpoint -&gt; the repository client performs the same unscoped operations at push.js:44-45 and push.js:52 \(delete filters only endpoint and insert takes caller-supplied userId from patient.js:548\) -&gt; Supabase applies the table's RLS policy, which is not defined anywhere in the repository -&gt; if that policy is missing or permissive, the attacker's row is written or the victim's row is deleted.
- Missing control: No ownership check binds push\_subscriptions rows to auth.uid\(\): deletes filter only by endpoint, inserts accept a caller-supplied user\_id, and no RLS policy for the table is included in the repository.
- Impact: The attacker can register their own push endpoint for a victim's user\_id to receive the victim's appointment and queue notifications, or delete a victim's subscription to suppress notifications across tenants.
- Fix: Define Supabase RLS policies on public.push\_subscriptions that allow SELECT/INSERT/UPDATE/DELETE only when user\_id = auth.uid\(\), and bind inserts to auth.uid\(\) \(or use a security-definer RPC that derives the user from auth.uid\(\)\); also scope client deletes by user\_id as defense in depth.
- Second check: confirmed. push.js:44 deletes only by endpoint and push.js:45 inserts a caller-supplied user\_id \(from patient.js:548\), and no policy for push\_subscriptions exists in any SQL file in the repository, so the finding is real but conditional on the external Supabase RLS settings named in holds\_if not enforcing ownership; the RLS layer is the deciding check and the severity is one level below the cross-tenant impact it would have. (`push.js:44-45; patient.js:548`) Gain: If RLS on push\_subscriptions does not enforce user\_id = auth.uid\(\), the caller can insert a row with a victim's user\_id and the attacker's own push endpoint to receive the victim's appointment/queue notifications, or delete a victim's row by endpoint; the client code itself applies no ownership filter.. Blast radius: other-tenants.

### 10. Unbounded doctor ID array in publicly callable doctors\_queue\_info RPC

low · confidence high · second check: confirmed · `queue-notifications.sql:301` · unit review · F-64ac7474c1

- Attacker: An unauthenticated or authenticated visitor calling Supabase RPC directly with the public anon key.
- Path: Attacker-controlled p\_doctor\_ids array -&gt; doctors\_queue\_info\(\) defined at queue-notifications.sql:275 and granted to anon/authenticated at queue-notifications.sql:305 -&gt; unnest\(p\_doctor\_ids\) at queue-notifications.sql:301 executes three correlated subqueries over queue\_entries per supplied element without any length or element limit.
- Missing control: A bound on the size of p\_doctor\_ids \(and on the number of returned rows\) before the SECURITY DEFINER query runs.
- Impact: An anonymous caller can force a single RPC call to run thousands of subqueries and return one row per supplied UUID, consuming database CPU and memory and enabling resource exhaustion of the shared project.
- Fix: Reject arrays larger than a small fixed maximum \(for example 200 identifiers\) and/or limit the query result length in doctors\_queue\_info\(\).
- Second check: confirmed. doctors\_queue\_info is granted to anon \(queue-notifications.sql:305\) and unnests p\_doctor\_ids \(line 301\) with no length or row limit, so a large array multiplies the work inside one SECURITY DEFINER call. (`queue-notifications.sql:301`) Gain: They can pass an arbitrarily large uuid\[\] and make one call run three correlated subqueries per element, consuming database CPU and returning one row per UUID.. Blast radius: other-tenants.

### 11. Queue notification dedupe log is written before sending and never cleared, so a failed send or a repeated status transition suppresses the notification permanen

low · confidence high · second check: confirmed · `queue-notifications.sql:40` · lifecycle pass · X-a8e8df438d

- Attacker: none required; reaches any patient through a transient failure or a normal status cycle
- Path: queue\_entries change -&gt; queue\_entry\_notify -&gt; queue\_notify\_send inserts \(queue\_id, kind\) into queue\_notify\_log at queue-notifications.sql:40 -&gt; notification insert fails and is swallowed by the exception block at :52-56 -&gt; the log row stays -&gt; every later call for the same \(queue\_id, kind\) returns at :43 -&gt; patient never gets that notification; the same happens when a status goes waiting -&gt; in\_consultation -&gt; skipped -&gt; waiting -&gt; in\_consultation because 'called' is already logged
- Missing control: no rollback or deletion of the dedupe row when the notification insert fails, and no clearing of the log on a backwards status transition
- Impact: the patient can miss 'your turn', 'called', or 'requeued' notices while the system considers them already sent
- Fix: Insert the log row and the notification in one block where failure rolls back the log \(or delete the log row in the exception handler\), and key or clear the log by transition instead of only by \(queue\_id, kind\).
- Second check: confirmed. queue\_notify\_send inserts the dedupe row first \(queue-notifications.sql:40-43\) and swallows notification-insert errors \(:52-56\) without deleting it, and nothing clears the log, so later sends for the same \(queue\_id, kind\) return at :43. (`queue-notifications.sql:40`) Gain: A lost notification for a patient when the notification insert fails, or when a status returns to a state whose kind was already logged.. Blast radius: own.

### 12. Non-atomic pending-request check lets one hospital create multiple pending subscription requests

low · confidence high · second check: confirmed · `subscription-requests.sql:96` · unit review · F-1ae928f1fb

- Attacker: An authenticated hospital\_admin of a tenant.
- Path: Concurrent request\_subscription\(\) RPC calls -&gt; each executes the EXISTS check for a pending row at subscription-requests.sql:96-101 before any insert -&gt; no lock or unique constraint prevents all calls from seeing no pending row -&gt; each inserts a pending subscription\_requests row at subscription-requests.sql:107-112 and notifies the owner.
- Missing control: An atomic uniqueness guarantee for pending requests per hospital \(for example a partial unique index on \(hospital\_id\) WHERE status = 'pending', or a per-hospital advisory lock/row lock\).
- Impact: The documented one-pending-request rule is bypassed, allowing duplicate pending requests with the same receipt path and notification spam; if the owner approves more than one duplicate, the same payment can grant multiple subscription periods.
- Fix: Add a partial unique index on subscription\_requests\(hospital\_id\) WHERE status = 'pending' and handle unique\_violation by raising REQUEST\_PENDING, or lock the hospital row before the EXISTS check.
- Second check: confirmed. The EXISTS check at lines 96-101 has no unique index or lock and the insert at 107-112 follows it, so two concurrent transactions can both see no pending row and insert. (`subscription-requests.sql:96`) Gain: Concurrent calls let them create more than one pending request for the same hospital, bypassing the one-pending rule and enabling duplicate notifications and, if the owner approves several, extra subscription periods.. Blast radius: own.

### 13. Subscription request existence and status leaked before authorization check

low · confidence high · second check: confirmed · `subscription-requests.sql:142` · unit review · F-aedee279c2

- Attacker: Any authenticated user, including a user from another hospital or a patient.
- Path: Caller-controlled p\_id -&gt; cancel\_subscription\_request\(\) at subscription-requests.sql:129 \(SECURITY DEFINER, bypasses RLS on subscription\_requests\) -&gt; SELECT ... FOR UPDATE at line 138 -&gt; REQUEST\_NOT\_FOUND \(lines 139-140\) when missing, REQUEST\_NOT\_PENDING \(lines 142-143\) when non-pending, and FORBIDDEN \(lines 145-146\) only after those checks when pending but not authorized.
- Missing control: Authorization check before revealing existence/status, or a single indistinguishable error for missing, unauthorized, and non-pending requests.
- Impact: An authenticated user can probe sequential bigint IDs and learn whether another hospital's subscription request exists and whether it is pending, cancelling, approved, or rejected.
- Fix: Check is\_super\_admin\(\)/is\_hospital\_admin\(v\_req.hospital\_id\) immediately after reading the row and return the same REQUEST\_NOT\_FOUND error for nonexistent, unauthorized, and non-pending rows.
- Second check: confirmed. cancel\_subscription\_request is SECURITY DEFINER and returns distinct errors for missing and non-pending rows at lines 138-144 before the authorization check at line 145. (`subscription-requests.sql:142`) Gain: They can distinguish REQUEST\_NOT\_FOUND, REQUEST\_NOT\_PENDING and FORBIDDEN for arbitrary bigint IDs and learn whether another hospital's request exists and whether it is pending, approved, rejected or cancelled.. Blast radius: other-tenants.

### 14. Ad delete is not restricted to pending ads

low (reported medium) · confidence medium · second check: unclear · `hospital.js:563` · lifecycle pass · X-c6f74cceb2

- Attacker: a hospital admin of one tenant; input is the id of a pending ad shown in their admin ad list
- Path: hospital admin session -&gt; hospital.js:546 \(delete button rendered only for ads with status='pending'\) -&gt; hospital.js:563 \(delete filtered only by id, with no status predicate\) -&gt; row deleted although its status is no longer 'pending' \(the owner approved it via owner.js:461\)
- Missing control: restrict the delete to rows whose status is still 'pending', like the ads\_update policy does \(security-fixes.sql:10\)
- Impact: The hospital admin can delete an ad that the owner has already approved \(or that became approved after the list was rendered\), removing it from the hospital data and from the public display.
- Fix: add a status='pending' condition to the delete \(filtered delete or a guarded RPC\), so a non-pending ad cannot be deleted.
- Second check: unclear. hospital.js:563 indeed filters only by id, but whether the row is deleted is decided by the advertisements delete RLS policy, which is not in this repository; the affected data is the admin's own hospital's ad. (`hospital.js:563`) Gain: Deleting one of their own hospital's ads that is no longer pending, if the advertisements delete policy permits it.. Blast radius: own.

### 15. Calendar line escaping leaves bare CR injection in ICS fields

low · conditional · confidence medium · second check: confirmed · `patient.js:113` · unit review · F-fd890d328e

- **Holds if:** If the victim's calendar application treats a bare CR as a line delimiter when importing the downloaded .ics file.
- Attacker: A hospital administrator controlling doctor or hospital display fields
- Path: Hospital administrator stores a bare CR plus forged iCalendar lines in a field such as doctors.full\_name loaded at patient.js:165-168 -&gt; patient.js:290-299 passes it as title/location to icsFile\(\) -&gt; patient.js:124-126 calls line\(\) -&gt; patient.js:113 escapes only /\\r?\\n/g and leaves a lone CR intact -&gt; downloadIcs writes the text/calendar blob at patient.js:140-149 -&gt; the calendar application parses the bare CR as a line break
- Missing control: line\(\) does not escape or reject a standalone carriage return
- Impact: Forged iCalendar properties or components can be injected into the downloaded appointment file, such as misleading descriptions, links, or reminders
- Fix: Escape every CR and LF for TEXT values using /\[\\r\\n\]/g and reject bare CR in the source fields
- Second check: confirmed. line\(\) at patient.js:113 escapes CRLF and LF but not a lone CR, and the administrator-controlled doctor name and hospital name/address reach it at lines 296-298 and 438-440. (`patient.js:113`) Gain: They can inject a bare CR that survives line\(\) and forge extra iCalendar properties or components in the patient's downloaded .ics file.. Blast radius: other-users.

### 16. Review creation does not re-check the one-review-per-appointment rule or the completed-appointment status

low (reported medium) · confidence medium · second check: unclear · `patient.js:460` · lifecycle pass · X-f242cc2540

- Attacker: A patient \(authenticated, low privilege\) who controls which appointment's review form is submitted; input: an appointment id taken from the patient's own \(possibly stale or offline-cached\) appointment list
- Path: input: a patient who sees a review form for appointment A \(patient.js:411 shows the button because the local reviewed set lacks A and the appointment row shows status completed\) -&gt; step: the unreviewed check is client-side only \(patient.js:378 reads the patient's reviewed appointments from the reviews table; the set used for the gate is the one read at page load, and the offline cache fallback at patient.js:385-389 can serve a stale set\) -&gt; step: the insert sends appointment\_id A without re-checking that no review exists for A and without re-checking that A is completed \(patient.js:460-463\) -&gt; operation: a review row for appointment A is stored with status pending even though A may already have a review \(the same patient re-reviewing via a stale read or a second tab\) or may no longer be completed
- Missing control: At the insert, verify that the appointment exists with status = 'completed' and that no review row already exists for appointment\_id \(one review per appointment\), for example via a unique constraint on reviews.appointment\_id or an insert RPC that checks both conditions
- Impact: One appointment can end up with multiple review rows: the same patient can submit a second review for an appointment they already reviewed when the checked reviewed-set is stale \(offline cache or a second tab\), and a review can be created for an appointment that is no longer completed because the completed-status gate at patient.js:411 is not re-applied at the insert; approved duplicates inflate the hospital/doctor rating averages and appear in the public review lists, so the one-review-per-appointment rule is bypassed
- Fix: Enforce the rule and the lifecycle condition server-side: a unique constraint on reviews.appointment\_id \(or an RPC that checks appointment status = 'completed' and the absence of an existing review before insert\), and re-check both conditions in the insert path instead of relying on the client-side gating at patient.js:411
- Second check: unclear. The insert at patient.js:460-463 trusts the client-side gate, but whether a duplicate or non-completed review is accepted is decided by the reviews table constraints and insert RLS policy, which are not in this repository. (`patient.js:460`) Gain: Extra pending review rows, or a review on a non-completed appointment, if no unique constraint or insert-time check exists.. Blast radius: own.

### 17. Patient appointment cache survives every sign-out except the patient-panel logout

low · conditional · confidence medium · second check: confirmed · `patient.js:321` · variant search · X-da9894eefc

- **Holds if:** the next user can open browser developer tools or otherwise run script on the application origin
- Attacker: the next user of a shared browser, who can open developer tools on the origin
- Path: patient A opens the appointments tab -&gt; the tab stores the appointment list under 'appts:' + A's profile id \(patient.js:367, cacheSet at patient.js:383, plaintext put at idb.js:40-41\) -&gt; A ends the session through the inactive-account sign-out \(app.js:410\), the booking-page sign-out \(app.js:489\), a role-panel sign-out \(app.js:367, 420, 427, 434, 441\), or token expiry -&gt; the shared SIGNED\_OUT handler only re-routes \(app.js:504-510\) and the cache is cleared only by the patient-panel logout \(patient.js:321\) -&gt; user B opens IndexedDB 'tabeeb-offline', store 'cache' \(idb.js:12-16\) and reads A's rows
- Missing control: clearing the per-user cache on every sign-out or expiry, not only in the patient-panel logout; alternatively an expiry or a per-session key
- Impact: B reads A's appointment metadata: doctor and hospital names, dates and times, booking numbers, statuses, and reviewed appointment ids
- Fix: Clear the cache in the shared SIGNED\_OUT handler at app.js:504-510 \(or before every signOut\), and clear the queue there as well; do not rely on the patient panel's logout alone.
- Second check: confirmed. The only cacheClear call is inside the patient-panel logout \(patient.js:321\); the SIGNED\_OUT handler merely re-routes \(app.js:504-510\), so the plaintext appointment cache written at patient.js:383 and idb.js:40-41 survives the other sign-out and expiry paths and is readable in IndexedDB 'tabeeb-offline' by the next user. (`patient.js:321`) Gain: Reads patient A's cached appointment metadata \(doctor and hospital names, dates and times, booking numbers, statuses, reviewed ids\) that the app intended to clear on shared devices.. Blast radius: other-users.

### 18. Public ad query does not require the parent hospital to be active

low (reported medium) · confidence medium · second check: confirmed · `public.js:242` · lifecycle pass · X-ed088ed514

- Attacker: an anonymous visitor \(no input\)
- Path: anon visitor -&gt; public.js:240 \(query advertisements\) -&gt; public.js:242 \(status='approved' filter and window filters at public.js:243-244, no constraint on the parent hospital's status\) -&gt; ad belonging to a hospital whose status is not 'active' is rendered on the home page
- Missing control: join the parent hospital and require status='active', as the hospital page does at public.js:566
- Impact: An ad of a hospital that is not active \(pending or suspended\) is displayed publicly even though the hospital itself is not publicly listed \(its hospital page returns no content at public.js:566\).
- Fix: add a join/filter on hospitals.status='active' in the publicAds query \(both call sites: public.js:281 and public.js:578\).
- Second check: confirmed. publicAds filters only on ad status and dates \(public.js:242-244\) and never joins the hospital status, while renderHospital requires status='active' \(public.js:566\); the ad is therefore displayed for an inactive hospital. (`public.js:242`) Gain: An approved ad \(title, body, image, hospital name\) of a hospital that is pending or suspended is shown on the home page.. Blast radius: none.

### 19. Offline queueing is decided by navigator.onLine, so a request whose response was lost is queued again

low (reported medium) · confidence medium · second check: unclear · `reception.js:169` · lifecycle pass · X-8099fe229f

- Attacker: receptionist of a hospital; input: a QR token or booking number whose check\_in request reached the server but whose response was lost
- Path: reception.js:247 \(QR token format\) / reception.js:262 \(booking number\) -&gt; reception.js:162 \(check\_in RPC\) -&gt; reception.js:169 \(\!navigator.onLine\) -&gt; reception.js:171 \(queueCheckin\) -&gt; idb.js:85 \(flushQueue replays the same token/booking with a new client\_op\_id\)
- Missing control: The client must base the offline queue decision on the RPC failure \(fetch rejection / network error\), not on navigator.onLine, so a request that reached the server is not queued a second time.
- Impact: If the check\_in reached the server but its response was lost, the client queues a duplicate check\_in for the same token/booking; the replay is a second check\_in operation for the same appointment \(or is rejected as duplicate and stranded as failed\).
- Fix: Queue only when the RPC call itself failed with a network error; otherwise rely on the server idempotency \(p\_client\_op\_id\) and do not re-queue.
- Second check: unclear. reception.js:169 queues only on an RPC error, and idb.js:88 replays the item's original client\_op\_id \(generated once at reception.js:161\), not a new one; whether check\_in dedupes on that key is in the server function, which is not in the repository. (`idb.js:88`) Gain: At most a redundant check\_in call with the same p\_client\_op\_id; no new credential, data or state.. Blast radius: own.

### 20. Prefix-only receipt path validation accepts traversal segments

low · conditional · confidence medium · second check: confirmed · `subscription-requests.sql:83` · unit review · F-ca22639319

- **Holds if:** Supabase Storage resolves or preserves '..' path segments in object names/signed-URL requests instead of rejecting them, causing the storage lookup to address another hospital's prefix.
- Attacker: An authenticated hospital\_admin of one tenant controlling p\_receipt\_path and the uploaded storage object name.
- Path: Hospital admin supplies p\_receipt\_path -&gt; request\_subscription\(\) only checks p\_receipt\_path LIKE hospital\_id \|\| '/%' at subscription-requests.sql:83 \(and the storage policies at lines 262 and 279 only check split\_part\(name, '/', 1\)\) -&gt; paths containing '..' such as '&lt;own\_id&gt;/../&lt;other\_id&gt;/requests/&lt;file&gt;' pass -&gt; those paths are later passed to storage signed-URL/download calls in hospital.js:798 and owner.js:367.
- Missing control: Validation that receipt\_path/object name contains only safe path segments with no '.', '..', empty, or encoded traversal components, and matches the '&lt;hospital\_id&gt;/requests/&lt;file&gt;' layout.
- Impact: If Supabase Storage resolves or stores '..' segments, a hospital admin could escape their own storage prefix and access or write into another hospital's payment-receipt folder.
- Fix: Normalize and validate both the RPC parameter and storage object name, rejecting any segment equal to '.' or '..', backslashes, encoded traversal, or paths not matching '&lt;hospital\_id&gt;/requests/&lt;single\_file\_name&gt;'.
- Second check: confirmed. request\_subscription only checks p\_receipt\_path LIKE hospital\_id \|\| '/%' \(line 83\) and the storage policies only check split\_part\(name,'/',1\) \(lines 262,279\), so '..' segments pass; the deciding behavior is in Storage. (`subscription-requests.sql:83`) Gain: They can pass a path such as &lt;own\_id&gt;/../&lt;other\_id&gt;/... that satisfies the LIKE check and the split\_part storage policies, and if Storage resolves '..' the path addresses another hospital's receipt prefix.. Blast radius: other-tenants.

## Primitives

The second check found each of these to be a real weakness that an attacker cannot exploit alone: it needs another defect or a condition. Fix it when the condition can come true.

- X-cfe2686571: CDN-hosted scripts run without integrity checks, exposing Supabase sessions (medium, `app.js:3`, cross-unit pass). Would need: Compromise of cdn.jsdelivr.net or the published pinned npm package \(or equivalent upstream takeover\) so the imported script body is attacker-controlled.. Would give: Arbitrary script execution in the application origin for every user who loads the app, exposing their Supabase session token and all tenant data reachable as that user..

## Facts for the owners

Each item is a candidate that one fact outside what the agents could read decides: in a deployed setting, another service, or another repository. Check the fact; when it holds, the candidate is a defect.

- Whether the Supabase public.check\_in RPC verifies that the current auth.uid\(\) is active receptionist staff for the appointment's hospital and enforces its queue window; read in the hosted Supabase database function definition, not present in this repository. (`idb.js:81-90; app.js:545; reception.js:162-174`) Candidate: idb.js:81-100 flushes a shared offline queue under whatever session app.js:545 has and the queue is not cleared on logout, but this only replays the previous receptionist's check-in and relies on server-side check\_in authorization, so no additional privilege is shown.
- The allowed values of appointments.status and advertisements.status \(including the moderation\_status enum definition\) and whether any external RPC/RLS path lets an attacker write arbitrary status text; read in the Supabase schema and function definitions, not present in this repository. (`hospital.js:500-504,528-541`) Candidate: hospital.js:501 and hospital.js:540 interpolate unknown status strings unescaped, but advertisements.status is the moderation\_status enum and no attacker-controlled appointments.status write path exists in the repository.
- The INSERT RLS policies and table definitions for public.profiles and public.hospitals, including whether insert paths constrain caller-supplied role, is\_active, status, and is\_featured server-side; read in the Supabase database policy definitions, not present in this repository. (`security-fixes.sql:45-48,70-73`) Candidate: profiles/hospitals INSERT guards depend on Supabase RLS policies not present in this repository.
- Whether the stored session copy is subject to the client-side signOut clearing, which affects whether a revoked session can be re-accepted by a later route. (`app.js:47`) Candidate: The supabase-js client stores the session in browser storage by default
- The auth.uid\(\)/is\_super\_admin\(\)/is\_hospital\_admin\(\) checks inside the security definer RPCs cannot be read, so their flow checks are open. (`subscription-requests.sql:73`) Candidate: The SQL functions is\_super\_admin, is\_hospital\_admin and the RPC request\_hospital\_registration exist in the repository with the authorization checks the map claims
- Whether the recovery/password-update path \(paths.0\) and password login \(creates.0\) leave other sessions valid, which decides if the session-fixation block can be confirmed there. (`app.js:157 and app.js:207`) Candidate: Supabase revokes other sessions when a password is updated \(updateUser\) or when a new sign-in occurs
- Whether the Supabase project contains the trigger; cannot be read from the repository. (`app.js:288 and the map entry creates.0`) Candidate: The profile row is auto-created on sign-up by a trigger on auth.users \(definition not in the repository\)
- Whether the hospital admin identifier of owner\_create\_hospital is validated against an existing profile and its role; not readable from the repository. (`owner.js:186 and owner.js:186 call site`) Candidate: The owner\_create\_hospital / add\_staff RPC definitions \(derived hospital\_staff membership\) are not in the repository
- Whether the policies-backup.sql:5 restore can change role and is\_active of a profile row. (`security-fixes.sql:70`) Candidate: The profiles\_guard trigger from security-fixes.sql is installed in the Supabase project
- I cannot read whether owner\_set\_hospital\_status validates status transitions or whether book\_appointment/display\_queue re-check the hospital status, so the two-flow race \(suspend after the page check\) cannot be confirmed. (`README.md:63`) Candidate: The server-side RPCs of the family \(request\_hospital\_registration, owner\_create\_hospital, owner\_set\_hospital\_status, doctor\_availability, book\_appointment, display\_queue\) enforce the hospital status transitions and re-check hospitals.status='active' at the operation, so a hospital suspended after a 
- the server-side authorization and lifecycle \(create/remove/disable\) of hospital\_staff rows cannot be confirmed (`README.md:69, hospital.js:626, hospital.js:634, owner.js:186`) Candidate: The hospital\_staff table DDL, its RLS policies, and the add\_staff/remove\_staff/owner\_create\_hospital/request\_hospital\_registration server functions are not readable in the repository
- the role check is absent and its effect cannot be confirmed (`reception.js:404-406`) Candidate: the reception.js:405 membership read enforces staff\_role='receptionist'
- Whether owner\_set\_subscription rechecks is\_super\_admin\(\)/plan is\_active/no-existing-active-subscription cannot be read from the repo. (`owner.js:225 / subscription-requests.sql:189`) Candidate: owner\_set\_subscription \(manual activation at owner.js:225 and the dynamic call at subscription-requests.sql:189\) enforces super-admin-only execution and an active-plan check
- Whether a hospital can hold multiple live subscription rows and how status changes \(expire/disable at hospital.js:900\) are represented cannot be read. (`hospital.js:864`) Candidate: The subscriptions table, its RLS policies, and the one-row-per-hospital/expiry semantics \(referenced by stores.4 and the hospital.js:864 query\)
- The exact authorization predicates of the SQL checks cannot be read. (`subscription-requests.sql:44`) Candidate: The bodies of is\_super\_admin\(\), is\_hospital\_admin\(\), trim\_scale\(\), and the other helper functions used by subscription-requests.sql
- Policies and constraints that the delta files assume \(subscriptions table constraints, storage.objects select policies, subscriptions RLS\) cannot be verified. (`tabeeb-full.zip`) Candidate: The base schema \(tables, RLS policies, storage policies, trigger functions\) exists only outside the readable repository files
- Whether a second check\_in for the same token/booking/appointment is an error \(which would strand duplicate queued items as failed\) or idempotent success cannot be read from the repository. (`reception.js:162`) Candidate: check\_in RPC enforces one check-in per appointment and binds the token/booking number to the caller's hospital
- Whether a patient can pass another patient's appointment id as oldId and cancel/reschedule that appointment cannot be read from the repository. (`patient.js:263`) Candidate: reschedule\_appointment / cancel\_appointment verify that p\_appointment\_id belongs to the requesting principal's data
- Whether an arbitrary or foreign booking number can reach check\_in via p\_booking\_number is not readable from the repository. (`reception.js:358`) Candidate: check\_in RPC validates p\_booking\_number against stored booking numbers \(client does no format/ownership check\)
- Whether the duplicate-replay handling in flushQueue can rely on the server deduping by client\_op\_id. (`idb.js:88`) Candidate: check\_in is idempotent per client\_op\_id \(replay of the same operation with the same p\_client\_op\_id does not create a second check-in\)
- Because those definitions cannot be read, claims that depend on them stay open: the state transitions of owner\_review\_ad/owner\_retract\_ad \(status changes, p\_days to starts\_at/ends\_at, reviewed\_by/review\_note assignment, and whether a revoked ad stops passing the public status filter\), and whether the hospital\_admin role check on advertisement writes is enforced by a policy in the repo \(the map says it is not in the repo\) (`tabeeb/README.md:71 and tabeeb/owner.js:461`) Candidate: The advertisements table schema, its base RLS policies \(select/insert/delete\) and the RPC bodies owner\_review\_ad and owner\_retract\_ad are present in the repository
- Whether a unique constraint on reviews.appointment\_id or an insert RPC check exists; not readable from the repository. (`patient.js:460`) Candidate: The review insert path enforces the one-review-per-appointment rule and the completed-appointment status check at insert time
- Whether the function validates review.status = 'pending' before the update. (`owner.js:494`) Candidate: owner\_review\_review \(the rpc called at owner.js:494\) re-checks that the review is still pending before applying approve or reject
- Whether doctor\_availability, shift\_free\_slots and book\_appointment exclude shifts overlapping doctor\_leaves \(and shifts with is\_absent or is\_closed\). Read from the Supabase function definitions, which are not present in this repository. (`hospital.js:433`) Candidate: A leave added after shifts are generated leaves those shifts open and bookable, so the leave does not revoke availability.
- Whether book\_appointment rechecks doctors.is\_active, doctors.booking\_paused and hospitals.status atomically when it consumes a shift, and whether set\_doctor\_live\_status rejects an inactive doctor. Both function bodies are outside this repository. (`hospital.js:295`) Candidate: Deactivating a doctor or pausing booking does not retire live\_status or future shifts, and an in-flight or direct booking can still consume a shift.
- Whether book\_appointment locks the doctor\_shifts row and rechecks is\_closed, is\_absent and booked\_count &lt; max\_patients in the same transaction. Read from the function definition, not present in this repository. (`hospital.js:444`) Candidate: Closing a shift or marking the doctor absent races with booking: a booking can be accepted after the shift is closed or the doctor is absent.
- Whether generate\_shifts is idempotent \(unique doctor/date/time key\) and skips doctor\_leaves dates. Read from the function and table constraints, not present in this repository. (`hospital.js:427`) Candidate: Concurrent or repeated generate\_shifts calls can duplicate shifts, including shifts on leave days.
- Whether the doctors\_public\_status view filters doctors.is\_active and hospitals.status. The view definition is not in this repository. (`public.js:230`) Candidate: The home page lists doctors from doctors\_public\_status without rechecking is\_active or hospital status, so an inactive doctor or a doctor of a suspended hospital can appear as available.
- the deployed storage.objects INSERT/UPDATE policies for bucket hospital-media \(not in the repository\); they must require the object name to start with the caller's hospital\_id and the caller to be an active hospital\_admin of that hospital. (`hospital.js:81`) Candidate: A hospital admin can overwrite or plant objects in hospital-media outside their own hospital because uploadMedia uses upsert at a path prefix with only client-side checks.
- the doctors UPDATE policy in the deployed database; if it admits any authenticated user or any hospital admin, a hospital admin can overwrite another hospital's doctor photo. (`hospital.js:266`) Candidate: The doctor photo update by id alone can change another hospital's doctor when the doctors UPDATE policy is not hospital-scoped.
- the SELECT and UPDATE RLS policies on public.notifications in the deployed Supabase project (`patient.js:575`) Candidate: The notifications list, unread count, and mark-all-read queries carry no user\_id filter and rely entirely on RLS; a missing or permissive notifications policy would let any authenticated user read or mark other users' notifications.
- the body and grants of owner\_broadcast\_notification in the deployed database (`owner.js:518`) Candidate: owner\_broadcast\_notification receives its audience from the browser and its server-side authorization is not in the repository; if the RPC is granted broadly, any authenticated user could broadcast notifications.
- Whether the RLS policy on doctors, hospital\_staff, or hospital\_branches, or the add\_staff RPC, compares the active subscription's max\_\* before insert; those definitions are not in the repository. (`hospital.js:303`) Candidate: A hospital admin can exceed the plan's max\_doctors, max\_branches, or max\_staff because the limits are only displayed.
- Whether owner\_set\_subscription re-reads subscription\_plans.is\_active and the current limits before creating the subscription; its definition is not in the repository. (`subscription-requests.sql:189`) Candidate: A pending subscription request can still activate a plan after the owner deactivates or reprices it.
- Whether RLS on subscription\_plans, cities, areas, and specialties restricts insert and update to super\_admin; the policy definitions are not in the repository. (`owner.js:286`) Candidate: Catalog writes to subscription\_plans, cities, areas, and specialties are authorized only by RLS that is not in the repository.
- Whether the check\_in RPC derives the hospital and actor from auth.uid\(\) and rejects a token/booking\_number outside the caller's hospital. It is decided in the check\_in function definition, which is server-side Supabase SQL and is not present in this repository \(README.md:67 lists it only\). (`idb.js:81`) Candidate: A check-in queued offline by one signed-out account is replayed under the next account's session, so it can act with the wrong principal's authority
- Whether the deployed Supabase project has RLS enabled on support\_tickets with select/update restricted to super\_admin \(or equivalent\); that grant configuration lives in the database, not in this repository, and there is no context repository. (`owner.js:538`) Candidate: Any authenticated user holding the public anon key can read every support ticket \(including the submitter's profile full\_name and phone\) or change any ticket's status, because the client talks to support\_tickets directly and no RLS policy for it exists in the repository.
- The body of public.add\_staff in the deployed Supabase schema: whether it matches p\_identifier against profiles.phone or the synthetic auth email without proving ownership, and what role it grants. (`hospital.js:626`) Candidate: add\_staff resolves the supplied phone or email to an account and grants hospital staff access
- The Supabase Auth email-confirmation setting for the deployed project. (`app.js:288`) Candidate: A signup under a reserved synthetic address returns an authenticated session
- whether the Supabase project has an INSERT policy \(or an upsert-capable policy\) on public.profiles that lets an authenticated user supply role or is\_active; that policy is configured in the Supabase project, not in this repository (`security-fixes.sql:71`) Candidate: The profile guard covers UPDATE only, so an INSERT or upsert into public.profiles could still set role/is\_active to a privileged value
- Whether the Supabase RLS policy for public.notifications restricts UPDATE to rows with user\_id = auth.uid\(\); that policy is not in the repository. (`patient.js:575`) Candidate: The notification mark-all-read updates at patient.js:575 and hospital.js:592 write every unread notification row without an ownership predicate, the same reliance on externally defined RLS as the push\_subscriptions writes.
- The Supabase project has email confirmation disabled \(needed for the synthetic phone accounts\) and add\_staff resolves phone or email identifiers to the user-writable profiles.phone field or synthetic email of the matching account. Decides the conditional finding F-8404a928d0.
- the profiles\_guard trigger from security-fixes.sql is not installed in the Supabase project Decides the conditional finding X-72637fbcf6.
- the send-push Edge Function delivers to every push\_subscriptions row of the notification's user\_id without checking which account currently uses the device. Decides the conditional finding X-b0e8ef46b7.
- The attacker obtains an authenticated session \(for example, email confirmation is disabled\) and add\_staff resolves the identifier against the user-writable profile phone or synthetic email. Decides the conditional finding X-6ce5d9fe23.
- The server hosting index.html does not send a CSP frame-ancestors or X-Frame-Options response header. Decides the conditional finding F-4540ead3fd.
- the hospitals\_guard trigger from security-fixes.sql is not installed Decides the conditional finding X-9c505ba655.
- The Supabase project's RLS policies on public.push\_subscriptions do not enforce user\_id = auth.uid\(\) for INSERT/DELETE/SELECT or permit changing user\_id. Decides the conditional finding X-d6ff2621c8.
- If the victim's calendar application treats a bare CR as a line delimiter when importing the downloaded .ics file. Decides the conditional finding F-fd890d328e.
- the next user can open browser developer tools or otherwise run script on the application origin Decides the conditional finding X-da9894eefc.
- Supabase Storage resolves or preserves '..' path segments in object names/signed-URL requests instead of rejecting them, causing the storage lookup to address another hospital's prefix. Decides the conditional finding F-ca22639319.

## Refuted and not security

The second check refuted each of these, or found no security effect. The checker is a model too: read the reason before you close one.

- F-54cbf038a3: QR library dynamically imported from CDN without integrity check. refuted: The app already imports supabase-js from the same CDN without integrity \(app.js:3\), so the party that controls the CDN already has full script execution; the qrcode import adds no new capability. (`app.js:3`)
- F-4b5df2dba9: Rollback SQL restores vulnerable advertisement RLS policy. refuted: policies-backup.sql:2 documents the file as the pre-fix backup for reverting; running it is a deliberate operator action, and the operator can already run arbitrary SQL, so it adds nothing an attacker can reach. (`policies-backup.sql:2`)
- X-3b4b0e67ac: The is\_active gate is not re-applied on profile writes or in-flight operations. refuted: app.js:408 checks is\_active only at route entry, but the only affected party is the account owner, who can bypass client checks with the same session; no other principal's data is reached. (`app.js:408`)
- X-b332edf251: Derived rating averages are computed from truncated row sets. not-security: public.js:692 limits the doctor reviews to 10 and public.js:698 averages those rows; this is a display-accuracy bug, not an access-control or data-exposure defect. (`public.js:692`)
- X-0fde073a7b: Superseded route still performs the profile load and can revoke the live session. refuted: Although the stale check follows the await, it is still evaluated before any signOut; the superseded route only performs a harmless profile read. (`app.js:407`)
- X-58158831c0: Approving a subscription request creates a second active subscription for a hospital that already has one. refuted: The approving actor is the super\_admin, who already controls owner\_set\_subscription directly; the approval path adds no capability beyond that. (`subscription-requests.sql:189`)
- X-254abad30d: Withdrawing a subscription request leaves the payment receipt file in the bucket, still readable via signed URL. refuted: cancel\_subscription\_request only sets status to cancelled at subscription-requests.sql:149-151; receipts\_select at subscription-requests.sql:268-282 authorizes by bucket and hospital prefix, so the same admins could already read the object. This is data retention, not a new exposure. (`subscription-requests.sql:149`)
- X-02ba518090: The hospital subscription tab treats the latest subscription row as current regardless of status or expiry. not-security: hospital.js:892 takes cur.data\[0\] without filtering status or ends\_at, so the tab can show a stale plan; this is a UI correctness issue for the admin's own hospital. (`hospital.js:892`)
- X-8f3324e2c7: Duplicate offline-queued check-ins are retained as failed after the first replay succeeds. not-security: idb.js:96-97 keeps any non-network error as a failed queue item; even if a duplicate produces such an error, the effect is a local queue entry for the receptionist's own operation, with no access or data of another party. (`idb.js:96`)
- X-cc8b13118a: Offline appointment cache is rendered without lifecycle revalidation. not-security: The stale copy is the patient's own data, the UI warns it may be old \(patient.js:421\), and offline only the ICS export is bound \(patient.js:426-446\) because the rest returns at patient.js:448. (`patient.js:448`)
- X-cc7288fe82: Ad update path bypasses the create-time title and kind validation. not-security: The update policy keeps the ad pending and fixes status, price, sort order, dates and reviewer \(security-fixes.sql:12-22\), so the admin only changes content of their own ad that the owner still reviews; kind is rendered with a fallback and title is escaped. (`security-fixes.sql:12`)
- X-3e330d9496: Deactivated cities and specialties remain usable in public search. not-security: The queries filter the parent hospital on status='active' \(public.js:501, 526\), so the missing cities.is\_active/specialties.is\_active predicates only let a stale filter value keep matching already-public active facilities; no confidentiality or integrity boundary is crossed. (`public.js:506`)
- X-25c1e6a3a3: request\_subscription accepts a receipt path that does not exist in the bucket. refuted: The path check only enforces a hospital-id prefix \(subscription-requests.sql:81-85\), but the same administrator can already submit a request referencing an uploaded arbitrary file, so skipping the upload adds no capability; payment verification rests on the owner's manual review, which is unchanged. (`subscription-requests.sql:81`)

## Sources

- report/findings.json
- report/cross-unit.json
- report/lifecycle/cross-unit.json
- report/variants/cross-unit.json

<sub>Automated review. It does not replace human review.</sub>
