# Car Work Calendar

Status: built (2026-11-30, branch `feat/calendar`); Month view added 2026-11-30 (branch `feat/calendar-month`)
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
7. As staff, I want clicking an item to open the Car's page on the right tab, so that I can record the service or update the rego straight away.
8. As staff, I want a badge with how many tasks are overdue as of today, whatever day, week or month I'm viewing, so that I know something has slipped.
8a. As staff, I want clicking that badge to open a side panel listing every overdue task, oldest first, so that I can work through them and jump to each one.
9. As staff, I want a Calendar link in the main navigation, so that I can get to it in one click.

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
- **Overdue:** an item dated before today, or a Car already past a km target. With no km/day pace to place it, that item sits on today. The badge counts these as of today, whatever range is on screen, and is hidden at zero. Clicking it toggles the overdue panel. Overdue items also still appear on their original dates.

### Modules

- **Pure calendar module** (`src/lib/calendar.ts`): a function from (cars with their dates, maintenance due results, today) to a list of `{ date, type, carId, estimated }`. It also has helpers for the overdue count and for a range (day, or Monday-start week).
- **Server function:** loads the non-Sold Cars, their maintenance status (reusing `dueSoonList(today, 'all')` / `maintenanceStatus`), and the active Rental's Renter. It returns the items in the requested range plus the overdue count.
- **UI:**
  - Route `src/routes/calendar.tsx`. Search params are `view` (`day` | `week` | `month`, default `day`) and `date` (default today).
  - Day view lists that day's items.
  - Week view has 7 columns, Monday to Sunday, on desktop. On narrow screens it falls back to a list grouped by day with empty days collapsed.
  - Month view is a grid of whole Monday-start weeks (4 to 6 rows) covering the month. Days outside the month are dimmed but still show their tasks. Each cell shows up to 3 compact items (type and plate; `*` marks "est."; full detail in the tooltip) and "+N more". The day number and "+N more" open that day's Day view. Prev / next move a month, clamping to the last day of a shorter month (31 Jan → 28 Feb). On narrow screens it falls back to a list of the month's days that have work.
  - Overdue panel: the badge toggles a side panel (search param `overdue`, default off, kept while moving between dates and views; toggling it doesn't reload the data). It lists every overdue task oldest first, as the usual task card plus "Due <date> · N days ago" (or "Past its km due" for one placed on today with no pace) and a "Show on calendar" link to that day's Day view. It sits on the right on wide screens and above the calendar below 1100px. It closes with ✕ or by clicking the badge again.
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
  - month steps clamping to shorter months, leap years, and crossing years.

## Out of Scope

- Manual tasks (a possible later step).
- Fines, tolls, Rent and Instalments.
- Assigning tasks to staff.
- Listing Cars that have no dates.
