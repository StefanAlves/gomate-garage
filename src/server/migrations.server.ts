import '@tanstack/react-start/server-only'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { createClient as createRemoteClient, LibsqlBatchError, type Client, type InStatement } from '@libsql/client/web'

export const sqlNow = `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`
const now = sqlNow

/*
 * Schema migrations, tracked in the one-row schema_version table (Turso does
 * not allow setting PRAGMA user_version; databases from before the table
 * still have their version read from it). Each entry runs once,
 * in order, inside a transaction. Never edit a shipped migration; add a new one.
 * They run from `npm run migrate` (scripts/migrate.ts), never when the server
 * starts, except for the tests' in-memory database.
 */
export const migrations: string[] = [
  // 1: original customer + car registry.
  `
  CREATE TABLE IF NOT EXISTS customers (
    id         INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    phone      TEXT NOT NULL,
    email      TEXT,
    tax_id     TEXT,
    address    TEXT,
    notes      TEXT,
    created_at TEXT NOT NULL DEFAULT (${now}),
    updated_at TEXT NOT NULL DEFAULT (${now})
  );
  CREATE TABLE IF NOT EXISTS cars (
    id          INTEGER PRIMARY KEY,
    plate       TEXT NOT NULL UNIQUE COLLATE NOCASE,
    make        TEXT NOT NULL,
    model       TEXT NOT NULL,
    year        INTEGER,
    color       TEXT,
    vin         TEXT UNIQUE,
    mileage_km  INTEGER,
    customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    notes       TEXT,
    created_at  TEXT NOT NULL DEFAULT (${now}),
    updated_at  TEXT NOT NULL DEFAULT (${now})
  );
  `,

  // 2: full customer profile + vehicle specs; a car's owner becomes optional
  //    (NULL = owned by the business). SQLite can't change columns in place,
  //    so both tables are rebuilt and the existing rows copied across.
  `
  CREATE TABLE customers_v2 (
    id                INTEGER PRIMARY KEY,
    first_name        TEXT NOT NULL,
    last_name         TEXT,
    company           TEXT,
    tax_id            TEXT,
    email             TEXT,
    phone             TEXT NOT NULL,
    landline          TEXT,
    street            TEXT,
    suburb            TEXT,
    state             TEXT,
    postcode          TEXT,
    newsletter_opt_in INTEGER NOT NULL DEFAULT 0,
    marketing_opt_in  INTEGER NOT NULL DEFAULT 0,
    preferred_contact TEXT NOT NULL DEFAULT '',  -- comma-separated CONTACT_METHODS
    tags              TEXT NOT NULL DEFAULT '',  -- comma-separated, lowercase
    licence_number    TEXT,
    licence_expiry    TEXT,                      -- YYYY-MM-DD
    passport_number   TEXT,
    notes             TEXT,
    created_at        TEXT NOT NULL DEFAULT (${now}),
    updated_at        TEXT NOT NULL DEFAULT (${now})
  );
  INSERT INTO customers_v2 (id, first_name, last_name, tax_id, email, phone, street, notes, created_at, updated_at)
  SELECT id,
         CASE WHEN instr(trim(name), ' ') > 0 THEN substr(trim(name), 1, instr(trim(name), ' ') - 1) ELSE trim(name) END,
         CASE WHEN instr(trim(name), ' ') > 0 THEN trim(substr(trim(name), instr(trim(name), ' ') + 1)) END,
         tax_id, email, phone, address, notes, created_at, updated_at
  FROM customers;

  CREATE TABLE cars_v2 (
    id                     INTEGER PRIMARY KEY,
    status                 TEXT NOT NULL DEFAULT 'ready',
    customer_id            INTEGER REFERENCES customers(id) ON DELETE RESTRICT,  -- NULL = business-owned
    plate                  TEXT NOT NULL UNIQUE COLLATE NOCASE,
    make                   TEXT NOT NULL,
    model                  TEXT NOT NULL,
    variant                TEXT,
    year                   INTEGER,
    color                  TEXT,
    vin                    TEXT UNIQUE,
    engine_number          TEXT,
    build_date             TEXT,     -- YYYY-MM
    compliance_date        TEXT,     -- YYYY-MM
    engine_type            TEXT,
    cylinders              INTEGER,
    fuel_type              TEXT,
    transmission           TEXT,
    body_style             TEXT,
    radio_pin              TEXT,
    mileage_km             INTEGER,
    next_service_date      TEXT,
    next_service_km        INTEGER,
    next_transmission_date TEXT,
    next_transmission_km   INTEGER,
    rego_expiry            TEXT,
    insurance_provider     TEXT,
    insurance_policy       TEXT,
    insurance_expiry       TEXT,
    ppsr_checked           INTEGER NOT NULL DEFAULT 0,
    written_off            INTEGER NOT NULL DEFAULT 0,
    notes                  TEXT,
    created_at             TEXT NOT NULL DEFAULT (${now}),
    updated_at             TEXT NOT NULL DEFAULT (${now})
  );
  INSERT INTO cars_v2 (id, customer_id, plate, make, model, year, color, vin, mileage_km, notes, created_at, updated_at)
  SELECT id, customer_id, plate, make, model, year, color, vin, mileage_km, notes, created_at, updated_at FROM cars;

  DROP TABLE cars;
  DROP TABLE customers;
  ALTER TABLE customers_v2 RENAME TO customers;
  ALTER TABLE cars_v2 RENAME TO cars;

  CREATE INDEX cars_customer_idx ON cars(customer_id);
  CREATE INDEX cars_created_idx ON cars(created_at);
  CREATE INDEX customers_name_idx ON customers(first_name COLLATE NOCASE, last_name COLLATE NOCASE);
  CREATE INDEX customers_created_idx ON customers(created_at);
  `,

  // 3: fleet section. Car statuses become GoMate's stock lifecycle
  //    (preparation → ready → out → sold / returned) with sale / rent listing
  //    as separate flags; adds fines & tolls (charges) and a per-car money ledger.
  //    Money is stored as integer cents.
  `
  ALTER TABLE cars ADD COLUMN for_rent            INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE cars ADD COLUMN weekly_rate_cents   INTEGER;
  ALTER TABLE cars ADD COLUMN for_sale            INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE cars ADD COLUMN asking_price_cents  INTEGER;
  ALTER TABLE cars ADD COLUMN min_price_cents     INTEGER;
  ALTER TABLE cars ADD COLUMN listing_description TEXT;
  ALTER TABLE cars ADD COLUMN features            TEXT NOT NULL DEFAULT '';  -- comma-separated CAR_FEATURES

  UPDATE cars SET for_sale = 1 WHERE status = 'for_sale';
  UPDATE cars SET status = CASE status
    WHEN 'in_service' THEN 'preparation'
    WHEN 'off_road'   THEN 'preparation'
    WHEN 'rented'     THEN 'out'
    WHEN 'for_sale'   THEN 'ready'
    ELSE status END;

  CREATE TABLE charges (
    id                INTEGER PRIMARY KEY,
    kind              TEXT NOT NULL CHECK (kind IN ('fine', 'toll')),
    car_id            INTEGER REFERENCES cars(id) ON DELETE RESTRICT,       -- NULL = vehicle unknown
    customer_id       INTEGER REFERENCES customers(id) ON DELETE RESTRICT,  -- NULL = unknown / business
    incurred_on       TEXT NOT NULL,   -- offence or travel date, YYYY-MM-DD
    due_on            TEXT,
    offence_type      TEXT,            -- fines only
    notice_number     TEXT,
    amount_cents      INTEGER NOT NULL DEFAULT 0 CHECK (amount_cents >= 0),
    payment_reference TEXT,
    status            TEXT NOT NULL DEFAULT 'not_paid',
    note              TEXT,
    created_at        TEXT NOT NULL DEFAULT (${now}),
    updated_at        TEXT NOT NULL DEFAULT (${now})
  );
  CREATE INDEX charges_kind_date_idx ON charges(kind, incurred_on);
  CREATE INDEX charges_car_idx ON charges(car_id);
  CREATE INDEX charges_customer_idx ON charges(customer_id);

  CREATE TABLE transactions (
    id           INTEGER PRIMARY KEY,
    car_id       INTEGER NOT NULL REFERENCES cars(id) ON DELETE RESTRICT,
    customer_id  INTEGER REFERENCES customers(id) ON DELETE RESTRICT,
    occurred_on  TEXT NOT NULL,        -- YYYY-MM-DD
    category     TEXT NOT NULL,        -- TRANSACTION_CATEGORIES
    amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),  -- direction comes from the category
    method       TEXT,                 -- PAYMENT_METHODS
    notes        TEXT,
    created_at   TEXT NOT NULL DEFAULT (${now}),
    updated_at   TEXT NOT NULL DEFAULT (${now})
  );
  CREATE INDEX transactions_date_idx ON transactions(occurred_on);
  CREATE INDEX transactions_car_idx ON transactions(car_id);
  CREATE INDEX transactions_customer_idx ON transactions(customer_id);
  `,

  // 4: photos of a customer's ID documents. One image per slot; the file
  //    itself lives on disk (see documents.server.ts), not in the database.
  `
  CREATE TABLE customer_documents (
    id            INTEGER PRIMARY KEY,
    customer_id   INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    kind          TEXT NOT NULL CHECK (kind IN ('licence_front', 'licence_back', 'passport')),
    file_name     TEXT NOT NULL UNIQUE,  -- random name under the uploads folder
    mime_type     TEXT NOT NULL,
    size_bytes    INTEGER NOT NULL,
    original_name TEXT,
    created_at    TEXT NOT NULL DEFAULT (${now}),
    UNIQUE (customer_id, kind)
  );
  `,

  // 5: every car belongs to the garage and has a fixed purpose (see
  //    docs/adr/0001-garage-owns-every-car.md). Drops ownership and the
  //    for_rent / for_sale flags; statuses become the per-purpose lifecycle.
  //    Cars flagged both or neither, and sold cars, become sale cars.
  `
  CREATE TABLE cars_v5 (
    id                     INTEGER PRIMARY KEY,
    purpose                TEXT NOT NULL CHECK (purpose IN ('rental', 'sale')),
    status                 TEXT NOT NULL DEFAULT 'preparation',
    plate                  TEXT NOT NULL UNIQUE COLLATE NOCASE,
    make                   TEXT NOT NULL,
    model                  TEXT NOT NULL,
    variant                TEXT,
    year                   INTEGER,
    color                  TEXT,
    vin                    TEXT UNIQUE,
    engine_number          TEXT,
    build_date             TEXT,     -- YYYY-MM
    compliance_date        TEXT,     -- YYYY-MM
    engine_type            TEXT,
    cylinders              INTEGER,
    fuel_type              TEXT,
    transmission           TEXT,
    body_style             TEXT,
    radio_pin              TEXT,
    mileage_km             INTEGER,
    next_service_date      TEXT,
    next_service_km        INTEGER,
    next_transmission_date TEXT,
    next_transmission_km   INTEGER,
    rego_expiry            TEXT,
    insurance_provider     TEXT,
    insurance_policy       TEXT,
    insurance_expiry       TEXT,
    ppsr_checked           INTEGER NOT NULL DEFAULT 0,
    written_off            INTEGER NOT NULL DEFAULT 0,
    notes                  TEXT,
    weekly_rate_cents      INTEGER,  -- rental cars
    asking_price_cents     INTEGER,  -- sale cars
    min_price_cents        INTEGER,  -- sale cars
    listing_description    TEXT,
    features               TEXT NOT NULL DEFAULT '',  -- comma-separated CAR_FEATURES
    created_at             TEXT NOT NULL DEFAULT (${now}),
    updated_at             TEXT NOT NULL DEFAULT (${now}),
    CHECK (
      (purpose = 'rental' AND status IN ('preparation', 'ready', 'rented')) OR
      (purpose = 'sale'   AND status IN ('preparation', 'ready', 'under_finance', 'sold'))
    )
  );
  WITH src AS (
    SELECT *, CASE WHEN for_rent = 1 AND for_sale = 0 AND status != 'sold' THEN 'rental' ELSE 'sale' END AS purpose
    FROM cars
  )
  INSERT INTO cars_v5 (id, purpose, status, plate, make, model, variant, year, color, vin, engine_number, build_date,
    compliance_date, engine_type, cylinders, fuel_type, transmission, body_style, radio_pin, mileage_km,
    next_service_date, next_service_km, next_transmission_date, next_transmission_km, rego_expiry,
    insurance_provider, insurance_policy, insurance_expiry, ppsr_checked, written_off, notes,
    weekly_rate_cents, asking_price_cents, min_price_cents, listing_description, features, created_at, updated_at)
  SELECT id, purpose,
    CASE status
      WHEN 'out' THEN CASE purpose WHEN 'rental' THEN 'rented' ELSE 'under_finance' END
      WHEN 'returned' THEN 'preparation'
      ELSE status END,
    plate, make, model, variant, year, color, vin, engine_number, build_date,
    compliance_date, engine_type, cylinders, fuel_type, transmission, body_style, radio_pin, mileage_km,
    next_service_date, next_service_km, next_transmission_date, next_transmission_km, rego_expiry,
    insurance_provider, insurance_policy, insurance_expiry, ppsr_checked, written_off, notes,
    weekly_rate_cents, asking_price_cents, min_price_cents, listing_description, features, created_at, updated_at
  FROM src;

  DROP TABLE cars;
  ALTER TABLE cars_v5 RENAME TO cars;
  CREATE INDEX cars_created_idx ON cars(created_at);
  CREATE INDEX cars_purpose_status_idx ON cars(purpose, status);
  `,

  // 6: Rentals (SPECs/rentals.md). A Rental ties a Customer to a Rental car
  //    with a Bond and a weekly Rent schedule; Rent and Bond money stays in the
  //    transactions ledger, linked by rental_id. `paid_by_renter` becomes
  //    `paid_by_customer` because Finance Sales use it too.
  `
  CREATE TABLE rentals (
    id            INTEGER PRIMARY KEY,
    customer_id   INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    car_id        INTEGER NOT NULL REFERENCES cars(id) ON DELETE RESTRICT,
    start_date    TEXT NOT NULL,     -- YYYY-MM-DD, the first week's due date
    bond_cents    INTEGER NOT NULL DEFAULT 0 CHECK (bond_cents >= 0),
    status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'returned')),
    returned_on   TEXT,
    return_reason TEXT,
    notes         TEXT,
    created_at    TEXT NOT NULL DEFAULT (${now}),
    updated_at    TEXT NOT NULL DEFAULT (${now}),
    CHECK ((status = 'active') = (returned_on IS NULL))
  );
  CREATE UNIQUE INDEX rentals_active_car_idx ON rentals(car_id) WHERE status = 'active';
  CREATE INDEX rentals_customer_idx ON rentals(customer_id);

  CREATE TABLE rental_rent_rates (
    id             INTEGER PRIMARY KEY,
    rental_id      INTEGER NOT NULL REFERENCES rentals(id) ON DELETE CASCADE,
    effective_from TEXT NOT NULL,    -- YYYY-MM-DD
    weekly_cents   INTEGER NOT NULL CHECK (weekly_cents > 0),
    UNIQUE (rental_id, effective_from)
  );

  CREATE TABLE rental_deductions (
    id           INTEGER PRIMARY KEY,
    rental_id    INTEGER NOT NULL REFERENCES rentals(id) ON DELETE CASCADE,
    kind         TEXT NOT NULL CHECK (kind IN ('rent_arrears', 'fine', 'toll', 'damage', 'other')),
    amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
    description  TEXT NOT NULL,
    charge_id    INTEGER REFERENCES charges(id) ON DELETE SET NULL
  );
  CREATE INDEX rental_deductions_rental_idx ON rental_deductions(rental_id);

  ALTER TABLE transactions ADD COLUMN rental_id INTEGER REFERENCES rentals(id) ON DELETE RESTRICT;
  CREATE INDEX transactions_rental_idx ON transactions(rental_id);

  UPDATE charges SET status = 'paid_by_customer' WHERE status = 'paid_by_renter';
  `,

  // 7: Finance Sales (SPECs/finance-sales.md). Deposit + n weekly Instalments
  //    for a Sale car; the last Instalment absorbs rounding, so only the
  //    regular amount is stored and the CHECK makes sure the parts add up.
  //    n = 0 is a cash sale (Deposit = price). Payments are sale_income rows
  //    carrying finance_sale_id.
  `
  CREATE TABLE finance_sales (
    id               INTEGER PRIMARY KEY,
    customer_id      INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    car_id           INTEGER NOT NULL REFERENCES cars(id) ON DELETE RESTRICT,
    agreed_on        TEXT NOT NULL,      -- YYYY-MM-DD, Deposit due; Instalment k due 7k days later
    price_cents      INTEGER NOT NULL CHECK (price_cents > 0),
    deposit_cents    INTEGER NOT NULL CHECK (deposit_cents >= 0),
    instalment_count INTEGER NOT NULL CHECK (instalment_count >= 0),
    instalment_cents INTEGER NOT NULL CHECK (instalment_cents >= 0),
    status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'defaulted')),
    closed_on        TEXT,
    default_reason   TEXT,
    notes            TEXT,
    created_at       TEXT NOT NULL DEFAULT (${now}),
    updated_at       TEXT NOT NULL DEFAULT (${now}),
    CHECK ((status = 'active') = (closed_on IS NULL)),
    CHECK (
      (instalment_count = 0 AND instalment_cents = 0 AND deposit_cents = price_cents) OR
      (instalment_count > 0 AND instalment_cents > 0 AND deposit_cents < price_cents
        AND price_cents - deposit_cents - (instalment_count - 1) * instalment_cents > 0)
    )
  );
  CREATE UNIQUE INDEX finance_sales_active_car_idx ON finance_sales(car_id) WHERE status = 'active';
  CREATE INDEX finance_sales_customer_idx ON finance_sales(customer_id);

  ALTER TABLE transactions ADD COLUMN finance_sale_id INTEGER REFERENCES finance_sales(id) ON DELETE RESTRICT;
  CREATE INDEX transactions_finance_sale_idx ON transactions(finance_sale_id);
  `,

  // 8: Rental Car maintenance (SPECs/maintenance.md). A service interval per
  //    car, an odometer history (the latest reading is cached in mileage_km)
  //    and services, whose cost is an `expense` row in the ledger. Rental cars'
  //    existing odometer values become their first reading.
  `
  ALTER TABLE cars ADD COLUMN service_interval_km INTEGER CHECK (service_interval_km > 0);
  ALTER TABLE cars ADD COLUMN service_interval_months INTEGER CHECK (service_interval_months > 0);

  CREATE TABLE services (
    id             INTEGER PRIMARY KEY,
    car_id         INTEGER NOT NULL REFERENCES cars(id) ON DELETE RESTRICT,
    serviced_on    TEXT NOT NULL,      -- YYYY-MM-DD
    km             INTEGER NOT NULL CHECK (km >= 0),
    description    TEXT NOT NULL,
    cost_cents     INTEGER NOT NULL DEFAULT 0 CHECK (cost_cents >= 0),
    transaction_id INTEGER REFERENCES transactions(id) ON DELETE SET NULL,
    created_at     TEXT NOT NULL DEFAULT (${now}),
    updated_at     TEXT NOT NULL DEFAULT (${now})
  );
  CREATE INDEX services_car_idx ON services(car_id, serviced_on);

  CREATE TABLE odometer_readings (
    id         INTEGER PRIMARY KEY,
    car_id     INTEGER NOT NULL REFERENCES cars(id) ON DELETE RESTRICT,
    read_on    TEXT NOT NULL,          -- YYYY-MM-DD
    km         INTEGER NOT NULL CHECK (km >= 0),
    rental_id  INTEGER REFERENCES rentals(id) ON DELETE SET NULL,
    service_id INTEGER REFERENCES services(id) ON DELETE CASCADE,  -- the reading a service wrote
    note       TEXT,
    created_at TEXT NOT NULL DEFAULT (${now}),
    updated_at TEXT NOT NULL DEFAULT (${now})
  );
  CREATE INDEX odometer_readings_car_idx ON odometer_readings(car_id, read_on);

  INSERT INTO odometer_readings (car_id, read_on, km, note)
  SELECT id, substr(updated_at, 1, 10), mileage_km, 'From the car record'
  FROM cars WHERE purpose = 'rental' AND mileage_km IS NOT NULL;
  `,

  // 9: staff sign-in (SPECs/deployment.md). Staff accounts are created from the
  //    command line (scripts/staff.ts); there is no sign-up page. A session is
  //    a random token in an httpOnly cookie; only its SHA-256 is stored, so a
  //    copy of the database can't be used to sign in. Five wrong passwords in
  //    a row lock the account for 15 minutes.
  `
  CREATE TABLE staff (
    id              INTEGER PRIMARY KEY,
    name            TEXT NOT NULL,
    email           TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash   TEXT NOT NULL,
    failed_logins   INTEGER NOT NULL DEFAULT 0,
    locked_until    TEXT,
    disabled_at     TEXT,
    created_at      TEXT NOT NULL DEFAULT (${now}),
    updated_at      TEXT NOT NULL DEFAULT (${now})
  );

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,         -- hex SHA-256 of the cookie value
    staff_id   INTEGER NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (${now})
  ) WITHOUT ROWID;
  CREATE INDEX sessions_staff_idx ON sessions(staff_id);
  `,

  // 10: the driver's licence card number (printed on the card, separate from
  //     the licence number; some states check it when verifying a licence).
  `
  ALTER TABLE customers ADD COLUMN licence_card_number TEXT;
  `,

  // 11: GPS tracker details per car, as entered in Traccar when adding the
  //     device: the IMEI (Traccar's "Identifier") and the tracker SIM's phone
  //     number. A tracker sits in one car at a time.
  `
  ALTER TABLE cars ADD COLUMN tracker_imei TEXT;
  ALTER TABLE cars ADD COLUMN tracker_phone TEXT;
  CREATE UNIQUE INDEX cars_tracker_imei_idx ON cars(tracker_imei) WHERE tracker_imei IS NOT NULL;
  `,

  // 12: the tracker SIM's APN (picked by carrier), for the one-tap setup texts.
  `
  ALTER TABLE cars ADD COLUMN tracker_apn TEXT;
  `,

  // 13: a snoozed payment follow-up on the calendar: hidden until its `until` date,
  //     with an optional note ("promised to pay Friday"). One per Rental or
  //     Finance Sale; snoozing again replaces it.
  `
  CREATE TABLE payment_snoozes (
    id              INTEGER PRIMARY KEY,
    rental_id       INTEGER UNIQUE REFERENCES rentals(id) ON DELETE CASCADE,
    finance_sale_id INTEGER UNIQUE REFERENCES finance_sales(id) ON DELETE CASCADE,
    until           TEXT NOT NULL,
    note            TEXT,
    created_at      TEXT NOT NULL DEFAULT (${now}),
    CHECK ((rental_id IS NULL) <> (finance_sale_id IS NULL))
  );
  `,

  // 14: Rental Contracts (SPECs/rental-contracts.md). A Rental starts Pending
  //     until its first Contract is signed, and can be Cancelled while Pending;
  //     one open (Pending or Active) Rental per Car. The Start Rental form now
  //     records the handover details printed on the Contract. A Contract is a
  //     live draft until signed, then a frozen JSON snapshot; agreement numbers
  //     come from a counter that continues the paper series (00033 next).
  //     Signature images and paper scans live in rental_documents, like
  //     customer_documents. Customers gain a date of birth.
  `
  ALTER TABLE customers ADD COLUMN date_of_birth TEXT;

  CREATE TABLE rentals_v14 (
    id                 INTEGER PRIMARY KEY,
    customer_id        INTEGER NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    car_id             INTEGER NOT NULL REFERENCES cars(id) ON DELETE RESTRICT,
    start_date         TEXT NOT NULL,     -- YYYY-MM-DD, the first week's due date
    bond_cents         INTEGER NOT NULL DEFAULT 0 CHECK (bond_cents >= 0),
    status             TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'returned', 'cancelled')),
    returned_on        TEXT,
    return_reason      TEXT,
    cancelled_on       TEXT,
    pickup_at          TEXT,              -- YYYY-MM-DDTHH:MM, garage time
    pickup_odometer_km INTEGER CHECK (pickup_odometer_km >= 0),
    fuel_level         TEXT CHECK (fuel_level IN ('full', 'three_quarters', 'half', 'quarter', 'empty')),
    keys_count         INTEGER CHECK (keys_count >= 0),
    accessories        TEXT,
    excess_cents       INTEGER CHECK (excess_cents >= 0),
    notes              TEXT,
    created_at         TEXT NOT NULL DEFAULT (${now}),
    updated_at         TEXT NOT NULL DEFAULT (${now}),
    CHECK ((status = 'returned') = (returned_on IS NOT NULL)),
    CHECK ((status = 'cancelled') = (cancelled_on IS NOT NULL))
  );
  INSERT INTO rentals_v14 (id, customer_id, car_id, start_date, bond_cents, status, returned_on, return_reason, notes,
    created_at, updated_at)
  SELECT id, customer_id, car_id, start_date, bond_cents, status, returned_on, return_reason, notes, created_at, updated_at
  FROM rentals;
  DROP TABLE rentals;
  ALTER TABLE rentals_v14 RENAME TO rentals;
  CREATE UNIQUE INDEX rentals_open_car_idx ON rentals(car_id) WHERE status IN ('pending', 'active');
  CREATE INDEX rentals_customer_idx ON rentals(customer_id);

  CREATE TABLE rental_contracts (
    id                 INTEGER PRIMARY KEY,
    rental_id          INTEGER NOT NULL REFERENCES rentals(id) ON DELETE CASCADE,
    number             INTEGER NOT NULL UNIQUE,
    template_version   TEXT NOT NULL,
    kind               TEXT NOT NULL CHECK (kind IN ('start', 'rent_change')),
    status             TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'signed', 'superseded')),
    rent_from          TEXT NOT NULL,     -- the rental_rent_rates.effective_from this Contract covers
    snapshot           TEXT,              -- JSON of everything printed, set at signing
    signed_at          TEXT,
    signed_ip          TEXT,
    signed_by_staff_id INTEGER REFERENCES staff(id) ON DELETE RESTRICT,
    signed_on_paper    INTEGER NOT NULL DEFAULT 0,
    created_at         TEXT NOT NULL DEFAULT (${now}),
    updated_at         TEXT NOT NULL DEFAULT (${now}),
    CHECK ((status = 'draft') = (signed_at IS NULL)),
    CHECK (status = 'draft' OR snapshot IS NOT NULL)
  );
  CREATE INDEX rental_contracts_rental_idx ON rental_contracts(rental_id);
  CREATE UNIQUE INDEX rental_contracts_one_draft_idx ON rental_contracts(rental_id) WHERE status = 'draft';
  CREATE UNIQUE INDEX rental_contracts_one_signed_idx ON rental_contracts(rental_id) WHERE status = 'signed';

  CREATE TABLE contract_numbers (
    id   INTEGER PRIMARY KEY CHECK (id = 1),
    next INTEGER NOT NULL
  );
  INSERT INTO contract_numbers (id, next) VALUES (1, 33);

  CREATE TABLE rental_documents (
    id            INTEGER PRIMARY KEY,
    rental_id     INTEGER NOT NULL REFERENCES rentals(id) ON DELETE CASCADE,
    contract_id   INTEGER REFERENCES rental_contracts(id) ON DELETE CASCADE,
    kind          TEXT NOT NULL CHECK (kind IN ('contract_signature', 'contract_initial_payment',
                    'contract_initial_late_payment', 'contract_initial_insurance', 'contract_initial_return',
                    'staff_signature', 'signed_contract_scan', 'paper_contract')),
    file_name     TEXT NOT NULL UNIQUE,
    mime_type     TEXT NOT NULL,
    size_bytes    INTEGER NOT NULL,
    original_name TEXT,
    created_at    TEXT NOT NULL DEFAULT (${now})
  );
  CREATE INDEX rental_documents_rental_idx ON rental_documents(rental_id);
  CREATE UNIQUE INDEX rental_documents_contract_kind_idx ON rental_documents(contract_id, kind) WHERE contract_id IS NOT NULL;
  `,

  // 15: an AirTag hidden in the car, as a fallback to the GPS tracker: its name
  //     in Find My, its serial number and where it's hidden. Reference only;
  //     Apple offers no API to read its location.
  `
  ALTER TABLE cars ADD COLUMN airtag_name TEXT;
  ALTER TABLE cars ADD COLUMN airtag_serial TEXT;
  ALTER TABLE cars ADD COLUMN airtag_location TEXT;
  `,
]

// ---- Runner -----------------------------------------------------------------

/**
 * Opens the database from the environment. An explicit DATABASE_PATH (a file,
 * or `:memory:`) always wins, so `npm run dev` and the tests never touch Turso
 * even when .env holds its credentials. Otherwise Turso when
 * TURSO_DATABASE_URL is set (Vercel), else data/garage.db. Kept here, free of
 * app imports, so scripts can use it too.
 *
 * Turso goes through the pure-HTTP client; the file client (which loads a
 * native SQLite engine) is only imported when a file is actually used, so a
 * serverless deploy never depends on that binary.
 */
export async function openClient(env: Record<string, string | undefined>): Promise<Client> {
  if (env.TURSO_DATABASE_URL && !env.DATABASE_PATH)
    return createRemoteClient({ url: env.TURSO_DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN })
  if (env.VERCEL && !env.DATABASE_PATH)
    throw new Error('TURSO_DATABASE_URL is not set for this deployment. Add it (and TURSO_AUTH_TOKEN) in Vercel → Project → Settings → Environment Variables, then redeploy.')
  const { createClient } = await import('@libsql/client')
  const path = env.DATABASE_PATH || 'data/garage.db'
  if (path === ':memory:') return createClient({ url: ':memory:' })
  const file = resolve(path)
  mkdirSync(dirname(file), { recursive: true })
  return createClient({ url: `file:${file}` })
}

export async function schemaVersion(client: Client) {
  const table = await client.execute(`SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'schema_version'`)
  const rs = table.rows.length
    ? await client.execute('SELECT version FROM schema_version WHERE id = 1')
    : await client.execute('PRAGMA user_version') // databases from before the table
  return Number(rs.rows[0]?.[0] ?? 0)
}

/** Statements that record `version` as the schema version (inside the caller's transaction). */
export function versionStatements(version: number): InStatement[] {
  return [
    `CREATE TABLE IF NOT EXISTS schema_version (id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL)`,
    {
      sql: 'INSERT INTO schema_version (id, version) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET version = excluded.version',
      args: [version],
    },
  ]
}

export const latestVersion = migrations.length

/**
 * Throws unless the schema is the version this code expects. With `migrate`
 * (tests only), brings it up to date instead.
 */
export async function checkSchema(client: Client, { migrate: run = false } = {}) {
  if (run) return void (await migrate(client))
  const current = await schemaVersion(client)
  if (current === latestVersion) return
  throw new Error(
    current < latestVersion
      ? `The database is at schema version ${current}; this code needs ${latestVersion}. Back it up, then run \`npm run migrate\`.`
      : `The database is at schema version ${current}, newer than this code (${latestVersion}). Deploy the newer code.`,
  )
}

/** Splits a migration into statements at top-level semicolons (not in strings or comments). */
export function splitStatements(sql: string): string[] {
  const out: string[] = []
  let start = 0
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i]
    if (ch === "'" || ch === '"') {
      i = sql.indexOf(ch, i + 1)
      if (i < 0) break
    } else if (ch === '-' && sql[i + 1] === '-') {
      i = sql.indexOf('\n', i)
      if (i < 0) break
    } else if (ch === '/' && sql[i + 1] === '*') {
      i = sql.indexOf('*/', i + 2) + 1
      if (i <= 0) break
    } else if (ch === ';') {
      out.push(sql.slice(start, i))
      start = i + 1
    }
  }
  out.push(sql.slice(start))
  const hasCode = (stmt: string) => stmt.replace(/--[^\n]*/g, '').trim() !== ''
  return out.filter(hasCode).map((stmt) => stmt.trim())
}

/**
 * Fails the statement (and with it the migration) when a foreign key is
 * broken. Evaluating json() on non-JSON is the only way to raise an error from
 * a plain SELECT; the runner turns it back into a readable message.
 */
const foreignKeyGuard = `SELECT CASE WHEN EXISTS (SELECT 1 FROM pragma_foreign_key_check) THEN json('broken foreign keys') END`

/**
 * Runs every migration after the database's schema version, up to `target`
 * (default: all). Each one is a single batch with foreign keys switched off
 * (table rebuilds drop tables that others reference), checked before it
 * commits.
 */
export async function migrate(client: Client, target = migrations.length) {
  for (let v = await schemaVersion(client); v < target; v++) {
    const body = splitStatements(migrations[v]!)
    const statements: InStatement[] = [...body, foreignKeyGuard, ...versionStatements(v + 1)]
    try {
      await client.migrate(statements)
    } catch (err) {
      if (err instanceof LibsqlBatchError && err.statementIndex === body.length)
        throw new Error(`Migration ${v + 1} left broken foreign keys`)
      throw err
    }
  }
}
