# Car Work Calendar

Status: built (2026-11-30, branch `feat/calendar`); Month view added 2026-11-30 (branch `feat/calendar-month`); payment tasks added 2026-12-01
Date: 2026-11-30
Related: GLOSSARY.md, SPECs/maintenance.md

## Problem Statement

The work each Car needs is spread across several places. Rego expiry is on the Car record and flagged in the cars list. Service due is on the Maintenance tab and the `/fleet/maintenance` list. Transmission service is a hand-typed field on the Car. No single view answers "what car work is due today, or this week?", so staff have to check several pages to plan their day.

## Solution

A calendar at `/calendar` showing the car work the app already knows about, by Day, Week or Month. Every item comes from existing data, so nothing new needs entering. Each item links to the place where the work gets recorded. A badge shows how many items are overdue as of today.

## User Stories

1. As staff, I want to open the calendar on today and see every car task due today, so that I can plan my day.
2. As staff, I want to switch to a Week view (Monday to Sunday), so that I can plan the week ahead.
2a. As staff, I want a Month view, so that I can see the shape of the month and spot busy days early.
3. As staff, I want prev / next / today controls, so that I can move through days, weeks and months.
4. As staff, I want to see rego expiries, services due and transmission services due, so that no car work is missed.
5. As staff, I want a service that will fall due by km to show on its projected date, marked "est.", so that a fast-driving Renter's Car shows up before the date-based due.
6. As staff, I want each item to show the task type, plate, and make and model, plus the Renter's name and phone when the Car is rented, so that I can call them to bring it in.
7. As staff, I want clicking an item to open a side drawer with its details and actions (record or snooze a payment; open the Car's page on the right tab for car work), so that the calendar stays easy to scan and I can act without leaving it.
8. As staff, I want a badge with how many tasks are overdue as of today, whatever day, week or month I'm viewing, so that I know something has slipped.
8a. As staff, I want clicking that badge to open a side panel listing every overdue task, oldest first, so that I can work through them and jump to each one.
9. As staff, I want a Calendar link in the main navigation, so that I can get to it in one click.
10. As staff, I want every Customer behind on Rent or Instalments to show on today as a follow-up, with how much is unpaid, since when, and their phone and WhatsApp, so that I can chase them every day until they pay.
11. As staff, I want upcoming Rent and Instalments shown on their due dates (on by default, and I can turn them off), so that I can see who should pay on a given day, or hide them to focus on follow-ups.
11a. As staff, I want to type in a filter box (a plate, a customer or renter, a phone, or a type like "rego") and see only the matching items, so that I can find someone's payments or a car's work quickly.
12a. As staff, I want to record a week's Rent or an Instalment from the calendar in one tap, with no amount to type, so that logging the usual payment takes no effort.
12. As staff, I want to snooze a payment follow-up until a later day with a short note ("promised to pay Friday"), so that I don't chase someone who has already agreed when they'll pay.

## Implementation Decisions

### Domain

- **Derived only.** There is no Task record, and items are computed on each request from existing data. Recording a service or updating a rego date moves the item, so there is no "done" state.
- **Cars:** every Car except Sold ones, matching the existing rego attention rule.
- **Task types:**
  - **Rego:** placed on `rego_expiry`.
  - **Service, Rental Cars:** placed on the earlier of `nextDueOn` and the projected km date. The projected date is today + `kmLeft / kmPerDay`, using `maintenanceDue` in `src/lib/maintenance.ts`. The item is marked "est." when the km projection decides the date. With no usable km/day, only `nextDueOn` counts.
  - **Service, Sale Cars:** placed on the hand-typed `next_service_date`.
  - **Transmission:** placed on the earlier of `next_transmission_date` and the projected km date for `next_transmission_km`, using the same km/day rule. Projection needs readings, so in practice only Rental Cars have it. A Sale Car uses the date alone.
- **No date, no item.** Cars with no rego date, no service interval, or blank transmission fields are left off. Other pages already flag these.
- **Payment tasks** (Rent on a Rental, Deposit and Instalments on a Finance Sale; `paymentTasks` in `src/lib/calendar.ts`). Payments cover the oldest dues first, as on the Finance Sale schedule.
  - **Follow-up:** whatever is still unpaid from before today, plus anything due today, is one task per Rental or Finance Sale placed on today. It is overdue when any of it fell due before today, and shows the amount and "Unpaid since <oldest unpaid due date>". It moves to each new today until paid, so today's Day view is the daily chase list.
  - **Upcoming:** each later due date of an active Rental or Finance Sale, for its unpaid amount. Weeks already paid ahead are left off.
  - **Returned Rentals** still owed money get a follow-up: their non-Rent deductions fall due on the Return date and Bond kept counts as paid, matching the Rental's `owedCents`. Completed and Defaulted Finance Sales get none.
  - **Text filter:** a search box (search param `q`, debounced like the list pages, kept while moving between dates and views) filters client-side, so typing doesn't reload. Every word must match the plate, car name, customer or renter name, phone, or type (`matchesQuery` in `src/lib/calendar.ts`); case and spaces are ignored, so "dn 76" finds DN76DQ. It applies to the overdue badge and panel too, and the empty states say nothing matches. As you type it suggests up to 8 plates (with the car), customers and renters (with their plates) from the loaded tasks, word starts first (`filterSuggestions`); picking one applies it at once. Free text still works, and Esc or ✕ clears it.
  - **Upcoming payments filter:** plain future dues are hidden when the search param `upcoming` is off (default on; turning it off puts `upcoming=false` in the URL). It's filtered client-side, so toggling doesn't reload. Follow-ups, snoozed ones and payments due today always show.
  - **Snooze** (table `payment_snoozes`, migration 13: one row per Rental or Finance Sale, `until` and an optional note). A snoozed follow-up sits on its `until` day instead of today, marked 💤 with the note, and isn't counted overdue until then. On that day it's back to a normal overdue follow-up. Snoozing again replaces the earlier snooze; Unsnooze deletes it. Quick picks are tomorrow, 3 days and 1 week, or any later date. A snooze doesn't lift early if more falls due meanwhile, and paying in full removes the follow-up whatever the snooze says.
  - **Cards and drawer**: a payment card shows the plate, the amount and the customer's name (one line, cut with an ellipsis if too long) (green edge; red edge when overdue; dashed and 💤 when snoozed). Car work shows its type, plate and car. No red text: overdue shows in the card's border, not its text. Clicking any card or month chip opens a drawer from the right (modal `<dialog>`; Esc, ✕ or the backdrop closes it) with the status, car, customer or renter with phone and WhatsApp, the actions for that type, and a link to the Rental, Finance Sale or Car. Recording, snoozing or unsnoozing closes the drawer and reloads.
  - **Record payment** in the drawer of every payment task (follow-up, snoozed or upcoming) is a one-tap quick action: it always records one weekly Rent or one Instalment (`paymentCents`: the Rent in effect today, or the Instalment capped at the remaining balance; for a returned Rental, what's left owing). The only fields are the date (default today) and method (default Bank transfer); no amount to edit and no notes. Odd amounts and notes go through the full form on the Rental or Finance Sale page, which also defaults to Bank transfer. It records through the same server functions, so a Finance Sale still refuses more than its balance. On save the calendar reloads: the follow-up shrinks by one payment, or goes when it's covered.
  - Payment items link to the Rental or Finance Sale (where payments are recorded) and show the Customer with phone and WhatsApp. On a day they come before car work.
- **Overdue:** an item dated before today, or a Car already past a km target. With no km/day pace to place it, that item sits on today. The badge counts these as of today, whatever range is on screen, and is hidden at zero. Clicking it toggles the overdue panel. Overdue items also still appear on their original dates.

### Modules

- **Pure calendar module** (`src/lib/calendar.ts`): a function from (cars with their dates, maintenance due results, today) to a list of `{ date, type, carId, estimated }`. It also has helpers for the overdue count and for a range (day, or Monday-start week).
- **Server function:** loads the non-Sold Cars, their maintenance status (reusing `dueSoonList(today, 'all')` / `maintenanceStatus`), and the active Rental's Renter. It returns the items in the requested range plus the overdue count.
- **UI:**
  - Route `src/routes/calendar.tsx`. Search params are `view` (`day` | `week` | `month`, default `week`) and `date` (default today).
  - Day view lists that day's items.
  - Week view has 7 columns, Monday to Sunday, on desktop. On narrow screens it falls back to a list grouped by day with empty days collapsed.
  - Month view is a grid of whole Monday-start weeks (4 to 6 rows) covering the month. Days outside the month are dimmed but still show their tasks. Each cell shows up to 3 compact items (type and plate; `*` marks "est."; full detail in the tooltip) and "+N more". The day number and "+N more" open that day's Day view. Prev / next move a month, clamping to the last day of a shorter month (31 Jan → 28 Feb). On narrow screens it falls back to a list of the month's days that have work.
  - Overdue panel: the badge toggles a side panel (search param `overdue`, default off, kept while moving between dates and views; toggling it doesn't reload the data). It lists every overdue task oldest first, as the usual task card plus how many days overdue; clicking one opens its drawer, which has the full "Due <date> · N days ago" (or "Past its km due") and a "Show day" link to that day's Day view. It sits on the right on wide screens and above the calendar below 1100px. It closes with ✕ or by clicking the badge again.
  - Item links:
    - Service goes to `/cars/$carId?tab=maintenance`.
    - Rego and transmission go to `/cars/$carId` (Specs tab).
  - A "Calendar" link in the main nav in `src/routes/__root.tsx`.

## Testing Decisions

- Pure tests:
  - a service placed by date vs. by projected km, including "est.";
  - no km/day estimate means the date only;
  - a Sale Car uses the hand-typed service date;
  - Sold Cars are excluded;
  - missing dates produce no item;
  - the overdue count ignores the viewed range;
  - Monday-start week ranges across month and year boundaries;
  - month ranges as whole weeks (4-week and 6-week months, a month running into the next year);
  - month steps clamping to shorter months, leap years, and crossing years;
  - payments: one follow-up on today for everything unpaid, dated from the oldest unpaid due; due today is not overdue; paid-ahead weeks left off; closed accounts show only what's still owed; a snoozed follow-up moves to its snooze day and returns overdue on that day; snoozing again replaces, and unsnoozing restores.

## Out of Scope

- Manual tasks (a possible later step).
- Fines and tolls.
- A history of calls or snoozes per Customer (only the current snooze is kept).
- Assigning tasks to staff.
- Listing Cars that have no dates.
