# Rental Contracts

Status: agreed, not built
Date: 2026-12-02
Related: GLOSSARY.md, SPECs/rentals.md (prerequisite), SPECs/open-questions.md (moves "contracts" out of Deferred for Rentals)

## Problem Statement

Every Rental needs a signed Car Rental Agreement, but the app doesn't produce one. Staff fill in a separate document by hand, copying the Customer, Car and money details already in the app. The copies drift apart: in the current paper template, the weekly Rent on page 1 ($190) disagrees with clause 6 ($165). Nothing in the app shows whether a Rental has a signed contract, and the signed copy isn't stored with the Rental.

## Solution

The app makes the **Contract** from the Rental's data and makes signing part of starting a Rental.

- Starting a Rental creates it as **Pending**. The Car is held for it, but no money is recorded and the Car isn't Rented yet.
- The Contract is a print-ready HTML page built from the GoMate template, filled from the Rental, the Customer and the Car.
- The Customer signs **in person on a staff device**: four initials and a full signature. The logged-in staff member signs for the garage.
- Signing freezes the Contract and starts the Rental: the Bond and first week's Rent are recorded, and the Car becomes Rented.
- If no device is available, staff print the Contract, get it signed on paper and upload a photo. That completes the Rental the same way.
- A Rent adjustment produces a new Contract to sign. The old one stays visible, marked **Superseded**.
- Staff save or share the Contract as a PDF from the browser (Print → Save as PDF, or the phone's Share sheet, e.g. to WhatsApp).

## User Stories

1. As staff, I want starting a Rental to create a Pending Rental with a Contract, so that no Rental starts without a signed agreement.
2. As staff, I want the Contract filled from the Customer, Car and Rental, so that I never retype details and the numbers can't disagree.
3. As staff, I want to record the handover details (odometer, fuel level, keys, accessories, pickup time, total excess) on the Start Rental form, so that they appear on the Contract.
4. As staff, I want the app to tell me which Customer details are missing (address, date of birth, licence number and expiry) before a Contract can be made, so that I fix them first.
5. As staff, I want an unsigned Contract to always show current data, so that fixing a typo on the Customer fixes the Contract.
6. As staff, I want to hand my phone or tablet to the Customer so they can read the Contract, initial the four key clauses and sign, so that signing takes a minute at the counter.
7. As staff, I want my own name and signature on the Contract as Lessor / Owner, so that it shows who issued it.
8. As staff, I want signing to record the Bond and the first week's Rent (with the payment method I choose) and mark the Car Rented, so that one action completes the handover.
9. As staff, I want the Rental to start on the signing day if it's signed after the planned start date, so that the Customer isn't charged for days they didn't have the Car.
10. As staff, I want to print the Contract, have it signed on paper and upload a photo to complete the Rental, so that a dead tablet doesn't stop a Rental.
11. As staff, I want to cancel a Pending Rental, so that a Customer who walks away frees the Car.
12. As staff, I want to see Pending Rentals on the calendar and the Car to show a "Pending contract" badge, so that unsigned Rentals aren't forgotten.
13. As staff, I want a Rent adjustment to create a new Contract awaiting signature, while the new Rent still applies from its date, so that the paperwork follows the price.
14. As staff, I want old Contracts kept and marked Superseded, so that I can see what the Customer agreed to at any time.
15. As staff, I want to save or share a Contract as a PDF, so that I can send the Customer their copy.
16. As staff, I want to upload the paper contract for a Rental started before this feature, so that older Rentals can have their paperwork too.

## Implementation Decisions

### Domain

- **Contract**: the Car Rental Agreement for a Rental. A Rental has one or more Contracts. At most one is the current one; earlier signed ones are Superseded.
- **Contract states**: `draft` (made, not signed), `signed`, `superseded`. A draft is a live view of current data; a signed Contract is frozen.
- **Rental states**: add `pending` and `cancelled` to the existing `active` | `returned`.
  - `pending` → `active` when its first Contract is signed (on the device or on paper).
  - `pending` → `cancelled` by staff. No money is recorded, and it's kept for history.
  - A Pending Rental never expires on its own.
- **Starting a Rental** creates the Rental as `pending` with a draft Contract. It records no Bond and no Rent, and the Car stays **Ready** with a "Pending contract" badge.
- **One Rental per Car**: the rule now covers `pending` as well as `active`.
- **Signing the first Contract** happens in one transaction. It:
  - freezes the Contract;
  - moves the Rental's start date to the signing day if that's later than the planned date;
  - records the Bond (`bond_received`) and the first week's Rent (`rental_income`) with the method staff choose;
  - sets the Rental `active` and the Car Rented.
- **Rent adjustment** works as today: the new rate applies from its effective date whether or not it's signed. It also creates a new draft Contract. When that one is signed, the previous signed Contract becomes `superseded`.
- **Rentals that existed before this feature** get no Contract and show no warning. Staff can still upload a paper contract to them.

### The Contract template (in code)

- One template, written in code with a version number (`v1`). Each Contract stores the version it used. There's no editing of the wording in the app.
- Garage details are fixed in code:
  - GoMate Pty Ltd, ABN 62149178160
  - 47A Green St, Kogarah NSW 2217
  - 0450 819 123
  - admgomate@gmail.com (used everywhere; the paper template's info@ address is dropped)
- Pickup and return location are always 47A Green St, Kogarah NSW 2217.
- The template is governed by NSW law.
- The cleaning table, fuel fee ($25), late-return fee ($5/hour) and the additional-excess rules are printed as fixed wording.
- **Fixes to the paper template**:
  - The weekly Rent in clause 6 comes from the Rental, so it always matches the payment summary.
  - "Due on collection" = Bond + first week's Rent, followed by the payment method chosen at signing.
  - Dates are written like "09 Sep 2026".
  - "Make & Model" is built from the Car's make, model and variant.
  - Driver 2 is removed: only the renting Customer drives (matches SPECs/rentals.md).
  - The Vehicle Condition Report wording stays, but the report itself is out of scope (below).

### Contract fields

- **Agreement number**: a running number, 5 digits zero-padded, starting at **00033** (after the last paper agreement). Every Contract, including one re-issued after a Rent change, gets the next number.
- **Hirer**: full name, address, phone, email, date of birth, licence number and expiry, all from the Customer.
- **Vehicle**: make/model/variant, year, plate, colour and transmission from the Car. Odometer, fuel level, keys and accessories from the Rental's handover details.
- **Period**: the pickup date and time; the return date shows "-" (Rentals are open-ended).
- **Payment summary**: weekly Rent, Bond, total excess, due on collection.
- **Signatures**:
  - The Customer's four initials (Payment, Late payment, Insurance & excess, Return) and signature, with the date.
  - The staff member's name (from their staff account) and signature, with the date.
- **Required before a Contract can be made**: the Customer's address, date of birth, licence number and licence expiry. The Start Rental form lists what's missing.

### Signing

- In person, on a staff device that's logged in. A full-screen signing view shows the Contract, then four initial pads and a signature pad (canvas, touch or mouse), then the staff member signs.
- Recorded with the signature: signed-at timestamp (Australia/Sydney), the IP address, and the staff member.
- Signature and initial images are PNGs in the existing private document storage (Vercel Blob or `data/uploads/` locally), served only through the authenticated documents route.
- **Freezing**: at signing, the filled-in Contract is stored as a snapshot of everything shown on it, plus the template version. A signed Contract renders from that snapshot, never from current data.
- **Paper signing**: "Mark as signed on paper" requires an uploaded photo or scan of the signed Contract. It then freezes and completes the Contract the same way, with no drawn signatures.
- Signing through a link the Customer opens on their own phone is out of scope. It needs a public page and extra security.

### Output

- `/rentals/:id/contracts/:contractId` renders the Contract as A4 print-ready HTML (print CSS, page breaks between the three sections).
- "Save as PDF" uses the browser's print dialog. On a phone, "Share" uses the Web Share API, where it's available, to send it on (e.g. WhatsApp).
- No PDFs are made on the server.

### Schema

- `customers`: add `date_of_birth` (YYYY-MM-DD, nullable).
- `rentals`:
  - Widen `status` to `pending` | `active` | `returned` | `cancelled`. SQLite can't change a CHECK constraint in place, so this means rebuilding the table.
  - The partial unique index on `car_id` becomes `WHERE status IN ('pending', 'active')`.
  - Add the handover columns:
    - `pickup_at` (date and time)
    - `pickup_odometer_km`
    - `fuel_level` (`full` | `three_quarters` | `half` | `quarter` | `empty`)
    - `keys_count`
    - `accessories`
    - `excess_cents`
  - Add `cancelled_on`.
- `rental_contracts`:
  - `id`, `rental_id`
  - `number` (unique integer, printed zero-padded)
  - `template_version`
  - `status` (`draft` | `signed` | `superseded`)
  - `snapshot` (JSON, set at signing)
  - `signed_at`, `signed_ip`, `signed_by_staff_id`
  - `signed_on_paper`
  - timestamps
- Signature images, initials and paper scans: a `rental_documents` table (or a generalised `documents` table) with kinds `contract_signature`, `contract_initial_payment`, `contract_initial_late_payment`, `contract_initial_insurance`, `contract_initial_return`, `staff_signature`, `signed_contract_scan`, `paper_contract`. It links to the Rental and, where relevant, the Contract.
- Agreement numbers come from a one-row counter seeded so the first Contract is 00033.

### Modules

- **Contract data module** (server-only, the main test seam):
  - `contractFor(rentalId)`
  - `missingContractFields(rentalId)`
  - `contractView(contractId)`: from live data for a draft, from the snapshot otherwise
  - `signContract(contractId, { signatures, method, staffId, ip, now })`
  - `markSignedOnPaper(contractId, { scan, method, staffId, now })`
  - `cancelPendingRental(rentalId)`
- **Contract view builder**: a pure function that turns (Rental, Customer, Car, rates, staff, template version) into the Contract's fields. It's used both for the live draft and for the snapshot, so the two can't drift.
- **Rentals module changes**:
  - `startRental` creates a `pending` Rental and a draft Contract instead of an active Rental with money.
  - `adjustRent` also creates a new draft Contract.
  - Lists and summaries handle `pending` and `cancelled`.
  - Rent due to date ignores Pending and Cancelled Rentals.
- **Timezone**: switch the garage's day from Australia/Melbourne to Australia/Sydney everywhere. They're the same zone, so nothing visible changes.
- **UI**:
  - Start Rental form gains the handover fields and the total excess, and lists the Customer details that are missing.
  - The Customer form gains a date of birth.
  - The Rental page shows a Contracts section: the current Contract, drafts awaiting signature (with a warning), and Superseded ones. It has buttons to Sign, Mark as signed on paper, Print/Share, and Cancel (Pending only).
  - A full-screen signing view.
  - The Car shows a "Pending contract" badge.
  - The calendar lists Pending Rentals.

## Testing Decisions

- Contract view builder: Rent in the summary and clause 6 always match; due on collection = Bond + first week; date format; make/model/variant composition.
- `missingContractFields`: each required Customer field missing.
- Signing:
  - Records the Bond and first-week transactions, activates the Rental and marks the Car Rented, all in one transaction.
  - Signing late moves the start date.
  - A signed Contract renders from its snapshot after the Customer or Rental changes.
- Rent adjustment: creates a draft. Signing it supersedes the previous one. The new rate applies from its date whether or not it's signed.
- One Rental per Car covers Pending: you can't start a second Rental on a Car with a Pending one.
- Cancelling a Pending Rental records no money and frees the Car. You can't cancel an Active one.
- Agreement numbers: sequential and unique, starting at 33, and re-issues get new numbers.
- Paper signing needs an uploaded scan.
- Migration: existing Rentals keep their status and get no Contract.

## Out of Scope

- Signing remotely through a link sent to the Customer.
- PDFs made on the server, and emailing the Contract from the app.
- Additional drivers (Driver 2).
- Calculating the excess automatically from the Car, the driver's age or how long the licence has been held. Staff type the total.
- Editing the Contract wording in the app.
- The Vehicle Condition Report, damage photos and inspection checklists.
- Contracts for Finance Sales. The design leaves room for them.
