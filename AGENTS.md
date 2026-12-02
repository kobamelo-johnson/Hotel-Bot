# AGENTS.md — Kgosi Sands Hotel & Spa PMS (Project Context)

This file is the single source of truth for any coding agent (Vibe Code,
CLI, VS Code extension) working on this project. Read it before touching code.

## Project

A hotel Property Management System (PMS) for Kgosi Sands Hotel & Spa,
Gaborone, Botswana. Positioning: WhatsApp-first local PMS for 10-60 room
independent hotels, guesthouses and safari lodges. Not a head-on OPERA clone;
the wedge is Botpress WhatsApp booking, MyZaka/Orange Money receipts, Omang
ID flows, BWP/14% VAT/BWP 10-per-night tourism levy handling, and price.

## Stack

- Static web app: `index.html` + `app.js` + `style.css` + `auth.js`, no build step.
- Firebase (project id `kgosi-sands-dashboard`): Auth + Firestore, modular
  web SDK v12.12.1 loaded from gstatic URLs.
- Tailwind (CDN config), Chart.js, Phosphor icons, Google Fonts.
- The Firebase web API key in client code is public by design; security =
  Firestore rules + Auth, never obscurity.

## Files

| File | Role |
|---|---|
| `index.html` | App shell + secure login screen (Gmail / Outlook / staff email+PIN). Loads `auth.js` BEFORE `app.js`. Settings view contains the Data Model v2 migration card. |
| `auth.js` | Owns Firebase config/init, Google + Microsoft OAuth + Email/PIN login, role gate via `users` collection, pending-approval flow, sidebar ROLE_NAV masking, logout. |
| `app.js` | All app logic. DATA MODEL v2 (see below). |
| `style.css` | Design system + auth screen additions. |
| `firestore.rules` | Deploy to the Firebase project. |
| `kgosi.png` | Logo, referenced as `./kgosi.png`. |

## Data model v2 (current)

Two Firestore collections, joined in memory in `app.js`:

- `guests` = one doc per PERSON. Doc id `ID{omang}`. Fields: full_name,
  id_type, id_number, whatsapp_number, is_profile: true.
- `reservations` = one doc per STAY. Doc id = booking reference. Fields:
  guest_id (points to the guests doc), guest_name (denormalized label),
  room_number, room_type, check_in_date, check_out_date (both `DD-MM-YYYY`),
  addons (array), total_price_bwp, payment_method, payment_status
  ("Complete" = OCR-verified paid; anything else = soft hold),
  booking_status (Confirmed / Checked-In / Checked-Out), booking_reference,
  early_checkout_reason, source ("walk-in" / "whatsapp-bot" / "legacy").
- `users` = staff accounts. Fields: email, name, photo, role
  (admin / manager / frontdesk / housekeeping / pending), createdAt, lastLoginAt.
- `room_status` = one doc per physical room (doc id = room number, e.g. `"101"`).
  Fields: `occupied` (bool, synced automatically from Checked-In stays),
  `hk_status` (`unattended` | `in_progress` | `complete`; owned by housekeeping),
  `updated_at`. Lifecycle: checkout (normal or early) auto-sets
  `hk_status: "unattended"`; housekeeping taps Start cleaning → `in_progress`;
  Mark complete → `complete` (room becomes sellable again). A room is only
  bookable when it has no overlapping reservation AND `hk_status` is
  `complete` — walk-in and the WhatsApp-bot simulator both enforce this.

Invariants:
- Walk-ins and the bot ALWAYS write a profile doc + a reservation doc
  (a returning guest reuses their profile; never overwrite a past stay).
- Legacy pre-split docs (a `guests` doc that still has `check_in_date`) are
  split by the Settings migration card into profile + `LEG-` reservation.
- Any external writer (Botpress webhook) must follow the same two-doc shape
  or its bookings will not appear in the dashboard.

## Auth & roles

- Login: Google (Gmail), Microsoft (Outlook/M365) popups, or staff
  email+PIN (Email/Password provider).
- First login (no `users` doc yet) → onboarding screen: first name, surname,
  position (industry-standard job list, each mapped to a default role),
  phone, optional photo. Saved with role "pending"; the user is then signed
  out with an awaiting-approval banner. First admin bootstraps their own
  `users` doc via the Firebase console (console edits bypass rules).
- Roles: built-ins `admin`, `manager`, `finance` (lands on Finance),
  `frontdesk`, `housekeeping` — each with `home` (landing view) and `nav`
  (visible pages). Admins create custom roles in Settings → Team & Roles,
  stored in the `roles` collection (`label`, `home`, `nav`, `is_admin`).
  Admins approve/change staff roles in the same card (role dropdown per user).
- Every user has a My Profile view: edit name/surname/position/phone/photo
  (synced to `users` + Firebase Auth profile), and change their PIN if they
  use email+password (reauth + updatePassword).
- Sidebar nav is masked per role (cosmetic only; real enforcement is rules).

## Firestore rules (firestore.rules)

- `users`: self-signup allowed (role forced pending), only admin changes roles.
- `guests` + `reservations`: read for any signed-in staff; write for
  admin/manager/frontdesk; delete admin only.
- Default deny catch-all LAST. Deploy from console → Firestore → Rules.

## Design system

- Dark luxury theme: near-black #060B14 base, gold #D4AF37 / #C9A227 accents.
- Fonts: Cinzel (serif headings), Plus Jakarta Sans (UI).
- Icons: Phosphor. Currency BWP. VAT 14%. Tourism levy BWP 10/night.
- Payment methods: MyZaka, Orange Money, FNB POS.

## Working rules for this repo

1. Deliver changes as COMPLETE files ready to paste and test. No diffs,
   no patch snippets, no partial edits.
2. Keep all existing views working: dashboard, collision/displacement
   engine, calendar, tape chart, finance (ADR, revenue chart, payment donut,
   CSV export), housekeeping matrix, guest CRM (stay history + lifetime
   value), folio/invoice modal, walk-in flow, reassign modal, early checkout.
3. The collision engine: paid ("Complete") bookings displace unpaid ones
   on the same room with overlapping dates; displaced stays are flagged.
4. Tape chart is currently hardcoded to 28 Aug - 06 Sep 2026 (dynamic
   window is on the roadmap, not yet built).
5. Housekeeping room statuses are still a static `hotelRooms` constant in
   app.js (Firestore-backed statuses are on the roadmap, not yet built).

## Roadmap (Phase 1 remaining)

- Housekeeping statuses into Firestore (sync to housekeeper phones).
- Dynamic tape chart (any date range, drag-to-assign).
- Staff Management view in Settings (approve `pending` staff without console).
- Night audit (close-of-day routine, business date rollover).
- Pilot at one real property.

## Firebase console one-time setup

- Authentication → Sign-in method: enable Google, Microsoft (Entra app
  registration, redirect URI
  `https://kgosi-sands-dashboard.firebaseapp.com/__/auth/handler`),
  Email/Password.
- Authentication → Settings → Authorized domains: add `127.0.0.1`
  (VS Code Live Server) and the production domain when deployed.
- After first login, set own `users` doc role to "admin" in the console.

## Changelog

- v1.4 (02 Dec 2026): first-login onboarding (name/surname/position/photo),
  job-driven roles + custom roles (`roles` collection) with role-based
  landing pages, admin staff management in Settings, editable My Profile
  with photo + PIN change, login screen scroll fix at 100% zoom.
- v1.3 (02 Dec 2026): live room status (`room_status` collection) synced with
  reservations — checkout auto-marks a room unattended, cleaning workflow
  unattended → in_progress → complete, walk-in/bot booking blocked on
  date-overlap or unclean rooms; folio "View in Finance" shortcut; tape chart
  and calendar show room-level occupancy and cleaning state.
- v1.2 (22 Nov 2026): guest ↔ reservation split; CRM stay history +
  lifetime value; Settings migration card; rules for both collections.
- v1.1 (22 Nov 2026): real Firebase Auth (Gmail/Outlook/PIN), role gate,
  security rules; fake login removed.
- v1.0: prototype with fake login and merged guest/stay docs.
- v1.5 (03 Dec 2026): housekeeping workspace — filter pills (all / needs
  cleaning / in progress / ready / occupied / departures & arrivals today),
  room cards show occupant + stay dates, next arrival, priority chip and
  last-updated time, all live-synced via `room_status`; housekeeping role now
  also gets Calendar + Tape Chart; login screen framed as Sign In / Sign Up
  tabs with email+PIN self sign-up (lands on onboarding, then pending
  approval); admins/managers can add a worker from Settings → Team & Roles
  (secondary Firebase app, so the new account can sign in immediately);
  `firestore.rules`: `isManager()` helper, users create also allowed for
  manager. Deploy the updated rules in the Firebase console.
- v1.6 (03 Dec 2026): audit trail — new `audit_logs` collection records every
  staff action (sign-in/out, sign-up, onboarding, view opens, bookings,
  check-in/out incl. early checkout, room reassign, folio opens, room status
  changes, finance/audit exports, role & staff changes, profile/PIN updates,
  migration) with uid, name, role, timestamp and date. Settings is now
  organized into sections: Team & Access (staff table with per-worker "Logs"
  button, add staff, custom roles), Activity Logs (staff picker, date-range
  picker, PDF + Excel export), System & Data. Reservation-creating buttons
  (Add Reservation / bot simulator) are hidden for finance and housekeeping
  roles — only front desk & management can book. Clean rooms now use a
  low-key icon button to report dirty. Tape chart and calendar both re-render
  on room_status changes (shared sync). Deploy the updated rules (audit_logs
  block) in the Firebase console.
- v1.7 (03 Dec 2026): resilient audit trail — audit writes that fail (rules not
  deployed / offline) are queued in localStorage (`kgosi_audit_queue_v1`) and
  auto-flushed on sign-in and every 30s; the Activity Logs card shows a Live /
  pending / read-blocked status chip, a clear error state with a Flush button,
  and a Self-test button that proves the write path. Also logs viewing and
  downloading guest payment proofs. All staff (incl. admin) are recorded.
- v1.8 (03 Dec 2026): one live room-sync system — new `hk_notifications`
  collection (clean-by schedules, 3-hourly overdue reminders, 8h pre-arrival
  "confirm still clean") surfaced in the bell dropdown and a Tasks &
  Reminders card on the housekeeping view. Walk-in booking: past dates are
  rejected, hard conflicts/occupancy show the exact reason, and a dirty room
  can only be booked with a mandatory clean-by date/time before check-in
  (writes room_status.clean_by + notifies housekeeping). The walk-in room
  list now refreshes live from room_status, so a room marked complete by
  housekeeping is immediately bookable. Deploy the updated rules
  (hk_notifications block) in the Firebase console.
