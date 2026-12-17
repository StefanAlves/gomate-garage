import { z } from 'zod'
import { SIM_APN_VALUES } from './tracking'
import { financePlan } from './finance'

// Shared, isomorphic schemas: used for form validation in the browser,
// search-param validation on routes, and input validation in server functions.

// ---- Option lists ------------------------------------------------------------

/** What a car is kept for. Chosen when the car is added and never changed (see GLOSSARY.md). */
export const CAR_PURPOSES = ['rental', 'sale'] as const
/** Where a car is in its lifecycle (the Stock board columns). */
export const CAR_STATUSES = ['preparation', 'ready', 'rented', 'under_finance', 'sold'] as const
/** Statuses staff set by hand. The others follow from a Rental or Finance Sale. */
export const MANUAL_CAR_STATUSES = ['preparation', 'ready'] as const
export const STATUSES_BY_PURPOSE = {
  rental: ['preparation', 'ready', 'rented'],
  sale: ['preparation', 'ready', 'under_finance', 'sold'],
} as const satisfies Record<(typeof CAR_PURPOSES)[number], readonly (typeof CAR_STATUSES)[number][]>
export const FUEL_TYPES = ['petrol', 'diesel', 'hybrid', 'electric'] as const
/** Stored as these labels. The column is free text, so older values survive. */
export const TRANSMISSIONS = ['Automatic', 'Manual'] as const
export const COLOURS = [
  'White', 'Black', 'Silver', 'Grey', 'Red', 'Blue', 'Green', 'Yellow', 'Orange',
  'Brown', 'Gold', 'Beige', 'Maroon', 'Navy', 'Purple', 'Other',
] as const
export const CONTACT_METHODS = ['email', 'sms', 'whatsapp', 'phone'] as const
export const AU_STATES = ['ACT', 'NSW', 'NT', 'QLD', 'SA', 'TAS', 'VIC', 'WA'] as const

export type CarPurpose = (typeof CAR_PURPOSES)[number]
export type CarStatus = (typeof CAR_STATUSES)[number]
export type ManualCarStatus = (typeof MANUAL_CAR_STATUSES)[number]
export type FuelType = (typeof FUEL_TYPES)[number]
export type ContactMethod = (typeof CONTACT_METHODS)[number]
export type AuState = (typeof AU_STATES)[number]

export const CAR_FEATURES = [
  'full_service_history', 'logbook', 'recently_serviced', 'cold_ac', 'extra_key', 'apple_carplay',
  'bluetooth', 'reverse_camera', 'new_tyres', 'new_brakes', 'automatic', 'cruise_control', 'sunroof',
] as const
export const CHARGE_KINDS = ['fine', 'toll'] as const
export const CHARGE_STATUSES = ['not_paid', 'transferred', 'business_paid', 'paid_by_customer'] as const
export const TRANSACTION_CATEGORIES = [
  'initial_investment', 'expense', 'rental_income', 'sale_income', 'bond_received', 'bond_returned', 'bond_applied',
] as const
export const PAYMENT_METHODS = ['cash', 'card', 'bank_transfer', 'other'] as const
export const PERIODS = ['today', 'week', 'month', '30d', 'year', 'all'] as const
export const DOCUMENT_KINDS = ['licence_front', 'licence_back', 'passport'] as const
export const RENTAL_STATUSES = ['pending', 'active', 'returned', 'cancelled'] as const
/** Fuel gauge at pickup, printed on the Contract. */
export const FUEL_LEVELS = ['full', 'three_quarters', 'half', 'quarter', 'empty'] as const
export const CONTRACT_STATUSES = ['draft', 'signed', 'superseded'] as const
/** The four clauses the Customer initials on the Contract. */
export const CONTRACT_INITIALS = ['payment', 'late_payment', 'insurance', 'return'] as const
export const RENTAL_DOCUMENT_KINDS = [
  'contract_signature', 'contract_initial_payment', 'contract_initial_late_payment', 'contract_initial_insurance',
  'contract_initial_return', 'staff_signature', 'signed_contract_scan', 'paper_contract',
] as const
export const FINANCE_STATUSES = ['active', 'completed', 'defaulted'] as const
export const DEDUCTION_KINDS = ['rent_arrears', 'fine', 'toll', 'damage', 'other'] as const
/** Deductions staff type in at Return; the others come from Arrears and linked fines / tolls. */
export const MANUAL_DEDUCTION_KINDS = ['damage', 'other'] as const

export type CarFeature = (typeof CAR_FEATURES)[number]
export type ChargeKind = (typeof CHARGE_KINDS)[number]
export type ChargeStatus = (typeof CHARGE_STATUSES)[number]
export type TransactionCategory = (typeof TRANSACTION_CATEGORIES)[number]
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]
export type Period = (typeof PERIODS)[number]
export type DocumentKind = (typeof DOCUMENT_KINDS)[number]
export type RentalStatus = (typeof RENTAL_STATUSES)[number]
export type FuelLevel = (typeof FUEL_LEVELS)[number]
export type ContractStatus = (typeof CONTRACT_STATUSES)[number]
export type ContractInitial = (typeof CONTRACT_INITIALS)[number]
export type RentalDocumentKind = (typeof RENTAL_DOCUMENT_KINDS)[number]
export type FinanceStatus = (typeof FINANCE_STATUSES)[number]
export type DeductionKind = (typeof DEDUCTION_KINDS)[number]

// ---- Field helpers -----------------------------------------------------------

const optionalText = (max: number) =>
  z.string().trim().max(max).transform((v) => (v === '' ? null : v)).nullable().default(null)

const optionalInt = (min: number, max: number) =>
  z.union([z.literal(''), z.coerce.number().int().min(min).max(max)])
    .transform((v) => (v === '' ? null : v)).nullable().default(null)

/** `<input type="date">` value (YYYY-MM-DD) or empty. */
const optionalDate = z.union([z.literal(''), z.iso.date('Invalid date')])
  .transform((v) => v || null).nullable().default(null)

/**
 * "MM/YYYY" typed by the user, stored as "YYYY-MM". The stored form is also
 * accepted because the server re-validates what the browser already parsed.
 */
const optionalMonth = z.union([
  z.literal(''),
  z.string().trim().regex(/^(0?[1-9]|1[0-2])\/\d{4}$|^\d{4}-(0[1-9]|1[0-2])$/, 'Use MM/YYYY'),
]).transform((v) => {
  if (!v) return null
  if (v.includes('-')) return v
  const [m = '', y = ''] = v.split('/')
  return `${y}-${m.padStart(2, '0')}`
}).nullable().default(null)

/**
 * Dollar amount, at most 2 decimals. Kept in dollars here (the server converts
 * to cents) so re-validating the browser's output on the server is a no-op.
 */
const optionalMoney = z.union([
  z.literal(''),
  z.coerce.number('Enter an amount').min(0, 'Must be 0 or more').max(10_000_000)
    .refine((n) => Math.abs(Math.round(n * 100) - n * 100) < 1e-6, 'At most 2 decimals'),
]).transform((v) => (v === '' ? null : v)).nullable().default(null)

/** Unchecked checkboxes are absent from FormData; checked ones send "on". */
const checkbox = z.preprocess((v) => v === true || v === 'on' || v === 'true' || v === '1', z.boolean()).default(false)

const optionalId = z.union([z.literal(''), z.coerce.number().int().positive()])
  .transform((v) => (v === '' ? null : v)).nullable().default(null)

const optionalEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z.union([z.literal(''), z.enum(values)]).transform((v) => (v === '' ? null : v)).nullable().default(null)

/** A repeated form field (checkbox group): absent, one value, or many. */
const multi = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess((v) => (v == null || v === '' ? [] : Array.isArray(v) ? v : [v]), z.array(z.enum(values)))
    .transform((v) => [...new Set(v)])
    .default([])

// ---- Customers ---------------------------------------------------------------

export const customerInputSchema = z.object({
  firstName: z.string().trim().min(1, 'First name is required').max(60),
  lastName: optionalText(60),
  company: optionalText(120),
  taxId: optionalText(30),
  email: z.union([z.literal(''), z.email('Invalid email')]).transform((v) => v || null).nullable().default(null),
  phone: z.string().trim().min(6, 'Mobile is required').max(30).regex(/^[+\d][\d\s()-]*$/, 'Invalid phone number'),
  landline: z.union([z.literal(''), z.string().trim().max(30).regex(/^[+\d][\d\s()-]*$/, 'Invalid phone number')])
    .transform((v) => v || null).nullable().default(null),
  street: optionalText(160),
  suburb: optionalText(80),
  state: optionalEnum(AU_STATES),
  postcode: z.union([z.literal(''), z.string().trim().regex(/^\d{4}$/, 'Postcode is 4 digits')])
    .transform((v) => v || null).nullable().default(null),
  newsletterOptIn: checkbox,
  marketingOptIn: checkbox,
  preferredContact: multi(CONTACT_METHODS),
  /** Comma-separated in the form; stored lowercase, de-duplicated. */
  tags: z.union([z.string(), z.array(z.string())]).default('')
    .transform((v) => [...new Set((Array.isArray(v) ? v : v.split(',')).map((t) => t.trim().toLowerCase()).filter(Boolean))])
    .pipe(z.array(z.string().max(30, 'Tags are at most 30 characters')).max(20, 'At most 20 tags')),
  licenceNumber: optionalText(30),
  licenceExpiry: optionalDate,
  licenceCardNumber: optionalText(30),
  passportNumber: optionalText(30),
  dateOfBirth: optionalDate,
  notes: optionalText(2000),
})
export type CustomerInput = z.input<typeof customerInputSchema>
export type CustomerValues = z.output<typeof customerInputSchema>

// ---- Cars --------------------------------------------------------------------

const currentYear = new Date().getFullYear()

/** Vehicle details (the Specifications tab). Purpose and status are set elsewhere. */
export const carInputSchema = z.object({
  plate: z
    .string()
    .trim()
    .min(2, 'Registration is required')
    .max(15)
    .regex(/^[A-Za-z0-9 -]+$/, 'Only letters, digits, spaces and dashes')
    .transform((v) => v.toUpperCase().replace(/\s+/g, ' ')),
  make: z.string().trim().min(1, 'Make is required').max(60),
  model: z.string().trim().min(1, 'Model is required').max(60),
  variant: optionalText(60),
  year: optionalInt(1900, currentYear + 1),
  /** Free text so older values survive; the form offers COLOURS. */
  color: optionalText(40),
  vin: z.union([z.literal(''), z.string().trim().toUpperCase().regex(/^[A-HJ-NPR-Z0-9]{17}$/, 'VIN must be 17 characters (no I, O, Q)')])
    .transform((v) => v || null).nullable().default(null),
  engineNumber: optionalText(40),
  buildDate: optionalMonth,
  complianceDate: optionalMonth,
  engineType: optionalText(60),
  cylinders: optionalInt(1, 16),
  fuelType: optionalEnum(FUEL_TYPES),
  transmission: optionalText(40),
  bodyStyle: optionalText(40),
  radioPin: optionalText(20),
  mileageKm: optionalInt(0, 5_000_000),
  nextServiceDate: optionalDate,
  nextServiceKm: optionalInt(0, 5_000_000),
  nextTransmissionDate: optionalDate,
  nextTransmissionKm: optionalInt(0, 5_000_000),
  regoExpiry: optionalDate,
  insuranceProvider: optionalText(80),
  insurancePolicy: optionalText(60),
  insuranceExpiry: optionalDate,
  ppsrChecked: checkbox,
  writtenOff: checkbox,
  notes: optionalText(2000),
})
export type CarInput = z.input<typeof carInputSchema>
export type CarValues = z.output<typeof carInputSchema>

/** Adding a car: details plus its fixed purpose and a starting status. */
export const newCarInputSchema = carInputSchema.extend({
  purpose: z.enum(CAR_PURPOSES, 'Choose rental or sale'),
  status: z.enum(MANUAL_CAR_STATUSES).default('preparation'),
})
export type NewCarValues = z.output<typeof newCarInputSchema>

/**
 * The car's Stock tab: status, prices and listing. `status` is only sent while
 * the car is in Preparation or Ready. Only the prices for the car's purpose are
 * saved (weekly rate for rental cars, asking / minimum for sale cars).
 */
export const carStockInputSchema = z.object({
  status: z.enum(MANUAL_CAR_STATUSES).optional(),
  weeklyRate: optionalMoney,
  askingPrice: optionalMoney,
  minPrice: optionalMoney,
  mileageKm: optionalInt(0, 5_000_000),
  listingDescription: optionalText(4000),
  features: multi(CAR_FEATURES),
}).refine((v) => v.askingPrice == null || v.minPrice == null || v.minPrice <= v.askingPrice, {
  path: ['minPrice'], message: 'Minimum price is above the asking price',
})
export type CarStockValues = z.output<typeof carStockInputSchema>

export const idSchema = z.object({ id: z.coerce.number().int().positive() })
export const updateCustomerSchema = idSchema.extend({ values: customerInputSchema })
export const updateCarSchema = idSchema.extend({ values: carInputSchema })
export const updateCarStockSchema = idSchema.extend({ values: carStockInputSchema })

// ---- GPS tracker ---------------------------------------------------------------

export const carTrackerInputSchema = z.object({
  /** 15 digits on the tracker's label; spaces and dashes are dropped. */
  trackerImei: z.string().transform((v) => v.replace(/[\s-]/g, ''))
    .pipe(z.union([z.literal(''), z.string().regex(/^\d{15}$/, 'An IMEI is 15 digits')]))
    .transform((v) => v || null).nullable().default(null),
  trackerPhone: z.union([z.literal(''), z.string().trim().max(30).regex(/^[+\d][\d\s()-]*$/, 'Invalid phone number')])
    .transform((v) => v || null).nullable().default(null),
  trackerApn: optionalEnum(SIM_APN_VALUES),
})
export type CarTrackerValues = z.output<typeof carTrackerInputSchema>
export const updateCarTrackerSchema = idSchema.extend({ values: carTrackerInputSchema })

// ---- AirTag --------------------------------------------------------------------

export const carAirtagInputSchema = z.object({
  /** As shown in Find My, e.g. "ABC123 AirTag". */
  airtagName: optionalText(60),
  /** Serial number; spaces dropped, upper-cased. */
  airtagSerial: z.string().transform((v) => v.replace(/\s/g, '').toUpperCase())
    .pipe(z.union([z.literal(''), z.string().regex(/^[A-Z0-9]{8,14}$/, 'A serial number is 8 to 14 letters and digits')]))
    .transform((v) => v || null).nullable().default(null),
  /** Where it's hidden, e.g. "under the boot carpet". */
  airtagLocation: optionalText(200),
})
export type CarAirtagValues = z.output<typeof carAirtagInputSchema>
export const updateCarAirtagSchema = idSchema.extend({ values: carAirtagInputSchema })

// ---- Fines & tolls -------------------------------------------------------------

export const chargeInputSchema = z.object({
  kind: z.enum(CHARGE_KINDS),
  incurredOn: z.iso.date('Date is required'),
  dueOn: optionalDate,
  /** Empty = vehicle unknown. */
  carId: optionalId,
  /** Empty = customer unknown (or the business). */
  customerId: optionalId,
  offenceType: optionalText(120),
  noticeNumber: optionalText(40),
  amount: optionalMoney.transform((v) => v ?? 0),
  paymentReference: optionalText(60),
  status: z.enum(CHARGE_STATUSES).default('not_paid'),
  note: optionalText(500),
})
export type ChargeValues = z.output<typeof chargeInputSchema>
export const updateChargeSchema = idSchema.extend({ values: chargeInputSchema })

// ---- Transactions (per-car money ledger) ----------------------------------------

export const transactionInputSchema = z.object({
  carId: z.coerce.number('Choose a vehicle').int().positive('Choose a vehicle'),
  customerId: optionalId,
  occurredOn: z.iso.date('Date is required'),
  category: z.enum(TRANSACTION_CATEGORIES, 'Choose a category'),
  amount: optionalMoney.refine((v) => v != null && v > 0, 'Enter an amount above 0').transform((v) => v!),
  method: optionalEnum(PAYMENT_METHODS),
  notes: optionalText(500),
})
export type TransactionValues = z.output<typeof transactionInputSchema>
export const updateTransactionSchema = idSchema.extend({ values: transactionInputSchema })

// ---- Rentals ---------------------------------------------------------------------

const requiredMoney = (message: string) =>
  optionalMoney.refine((v) => v != null && v > 0, message).transform((v) => v!)
const phonePattern = /^[+\d][\d\s()-]*$/

/**
 * Picking the Customer for a Rental or Finance Sale: either an existing one
 * (`customerId`) or a walk-in created on the spot from a name and mobile.
 */
const inlineCustomerFields = {
  customerMode: z.enum(['existing', 'new']).default('existing'),
  customerId: optionalId,
  firstName: optionalText(60),
  lastName: optionalText(60),
  phone: optionalText(30),
}
export type InlineCustomer = { customerMode: 'existing' | 'new'; customerId: number | null; firstName: string | null; lastName: string | null; phone: string | null }

function checkInlineCustomer(v: InlineCustomer, ctx: z.RefinementCtx) {
  if (v.customerMode === 'existing') {
    if (v.customerId == null) ctx.addIssue({ code: 'custom', path: ['customerId'], message: 'Choose a customer' })
    return
  }
  if (!v.firstName) ctx.addIssue({ code: 'custom', path: ['firstName'], message: 'First name is required' })
  if (!v.phone || v.phone.length < 6) ctx.addIssue({ code: 'custom', path: ['phone'], message: 'Mobile is required' })
  else if (!phonePattern.test(v.phone)) ctx.addIssue({ code: 'custom', path: ['phone'], message: 'Invalid phone number' })
}

export const startRentalInputSchema = z.object({
  carId: z.coerce.number('Choose a car').int().positive('Choose a car'),
  ...inlineCustomerFields,
  startDate: z.iso.date('Start date is required'),
  weeklyRent: requiredMoney('Enter the weekly rent'),
  bond: optionalMoney.transform((v) => v ?? 0),
  /** Handover details, printed on the Contract. */
  pickupTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Pickup time is required'),
  pickupOdometerKm: optionalInt(0, 5_000_000).refine((v) => v != null, 'Enter the odometer (km)').transform((v) => v!),
  fuelLevel: z.enum(FUEL_LEVELS, 'Choose the fuel level'),
  keysCount: optionalInt(0, 10).refine((v) => v != null, 'Enter the number of keys').transform((v) => v!),
  accessories: optionalText(200),
  /** Total excess per incident: the standard excess plus any additional excess (age, licence). */
  excess: optionalMoney.refine((v) => v != null, 'Enter the total excess').transform((v) => v!),
  notes: optionalText(2000),
}).superRefine(checkInlineCustomer)
export type StartRentalValues = z.output<typeof startRentalInputSchema>

/** A drawn signature or initial from the signing pad: a PNG data URL. */
const signatureImage = z.string()
  .regex(/^data:image\/png;base64,[A-Za-z0-9+/]+=*$/, 'Sign in the box')
  .max(700_000, 'Signature is too large')

/** Signing a Contract on a staff device: the Customer's four initials and signature, then the staff member's. */
export const signContractSchema = z.object({
  contractId: z.coerce.number().int().positive(),
  initials: z.object({ payment: signatureImage, late_payment: signatureImage, insurance: signatureImage, return: signatureImage }),
  customerSignature: signatureImage,
  staffSignature: signatureImage,
  /** How the money due on collection was paid. Only asked for the first Contract. */
  method: optionalEnum(PAYMENT_METHODS),
})
export type SignContractValues = z.output<typeof signContractSchema>

/** A photo or scan of a paper Contract: signing on paper, or the paperwork of a Rental from before Contracts. */
export const rentalDocumentUploadSchema = z.object({
  rentalId: z.coerce.number().int().positive(),
  /** Set when marking that Contract signed on paper. */
  contractId: optionalId,
  method: optionalEnum(PAYMENT_METHODS),
  file: z.instanceof(File, { message: 'Choose a photo' })
    .refine((f) => f.size > 0, 'Choose a photo')
    .refine((f) => f.size <= 10 * 1024 * 1024, 'Photo must be 10 MB or smaller')
    .refine((f) => ['image/jpeg', 'image/png', 'image/webp'].includes(f.type), 'Use a JPEG, PNG or WebP photo'),
})

export const rentPaymentInputSchema = z.object({
  paidOn: z.iso.date('Date is required'),
  amount: requiredMoney('Enter an amount above 0'),
  method: optionalEnum(PAYMENT_METHODS),
  notes: optionalText(500),
})
export type RentPaymentValues = z.output<typeof rentPaymentInputSchema>
export const recordRentPaymentSchema = idSchema.extend({ values: rentPaymentInputSchema })

export const rentChangeInputSchema = z.object({
  effectiveFrom: z.iso.date('Date is required'),
  weeklyRent: requiredMoney('Enter the weekly rent'),
})
export type RentChangeValues = z.output<typeof rentChangeInputSchema>
export const adjustRentSchema = idSchema.extend({ values: rentChangeInputSchema })

export const returnRentalInputSchema = z.object({
  returnedOn: z.iso.date('Return date is required'),
  reason: optionalText(500),
  /** Fines and tolls from the settlement preview to take out of the Bond. */
  chargeIds: z.array(z.coerce.number().int().positive()).max(200).default([]),
  extras: z.array(z.object({
    kind: z.enum(MANUAL_DEDUCTION_KINDS),
    description: z.string().trim().min(1, 'Describe the deduction').max(200),
    amount: requiredMoney('Enter an amount above 0'),
  })).max(20).default([]),
  refundMethod: optionalEnum(PAYMENT_METHODS),
})
export type ReturnRentalValues = z.output<typeof returnRentalInputSchema>
export const returnRentalSchema = idSchema.extend({ values: returnRentalInputSchema })
export const settlementPreviewSchema = idSchema.extend({ returnedOn: z.iso.date() })

// ---- Finance Sales -----------------------------------------------------------------

const cents = (dollars: number) => Math.round(dollars * 100)
const planErrors = {
  deposit_over_price: ['deposit', 'The deposit is more than the price'],
  cash_sale_needs_full_deposit: ['deposit', 'With no instalments (a cash sale) the deposit must be the full price'],
  nothing_to_pay: ['instalmentCount', 'The deposit covers the price; set instalments to 0 for a cash sale'],
  instalments_too_large: ['instalmentAmount', 'These instalments add up to more than the price'],
} as const

/**
 * Starting a Finance Sale. `instalmentAmount` empty = split evenly; the last
 * Instalment absorbs rounding either way (see lib/finance.ts).
 */
export const startFinanceSaleInputSchema = z.object({
  carId: z.coerce.number('Choose a car').int().positive('Choose a car'),
  ...inlineCustomerFields,
  agreedOn: z.iso.date('Agreement date is required'),
  price: requiredMoney('Enter the sale price'),
  deposit: optionalMoney.transform((v) => v ?? 0),
  depositMethod: optionalEnum(PAYMENT_METHODS),
  instalmentCount: z.coerce.number('Enter the number of instalments').int('Whole weeks only').min(0, 'Must be 0 or more').max(520, 'At most 520 weeks'),
  instalmentAmount: optionalMoney,
  notes: optionalText(2000),
}).superRefine((v, ctx) => {
  checkInlineCustomer(v, ctx)
  const out = financePlan(cents(v.price), cents(v.deposit), v.instalmentCount, v.instalmentAmount == null ? null : cents(v.instalmentAmount))
  if (!out.ok) {
    const [path, message] = planErrors[out.error]
    ctx.addIssue({ code: 'custom', path: [path], message })
  }
})
export type StartFinanceSaleValues = z.output<typeof startFinanceSaleInputSchema>

export const financePaymentInputSchema = rentPaymentInputSchema
export const recordFinancePaymentSchema = idSchema.extend({ values: financePaymentInputSchema })

export const defaultFinanceSaleInputSchema = z.object({
  defaultedOn: z.iso.date('Date is required'),
  reason: z.string().trim().min(1, 'Give a reason').max(500),
})
export type DefaultFinanceSaleValues = z.output<typeof defaultFinanceSaleInputSchema>
export const defaultFinanceSaleSchema = idSchema.extend({ values: defaultFinanceSaleInputSchema })

// ---- List search params --------------------------------------------------------

export const PAGE_SIZES = [25, 50, 100] as const
const pageSearch = {
  q: z.string().trim().max(100).optional().catch(undefined),
  page: z.coerce.number().int().min(1).default(1).catch(1),
  size: z.coerce.number().pipe(z.union([z.literal(25), z.literal(50), z.literal(100)])).default(25).catch(25),
}

export const CUSTOMER_SORTS = ['recent', 'oldest', 'name_asc', 'name_desc'] as const
export const customerListSearchSchema = z.object({
  ...pageSearch,
  sort: z.enum(CUSTOMER_SORTS).default('recent').catch('recent'),
})
export const customerListSearchDefaults = customerListSearchSchema.parse({})

export const CAR_SORTS = ['urgent', 'rego_expiry', 'plate', 'recent', 'make_asc'] as const
export const carListSearchSchema = z.object({
  ...pageSearch,
  sort: z.enum(CAR_SORTS).default('urgent').catch('urgent'),
  purpose: z.enum(CAR_PURPOSES).optional().catch(undefined),
  status: z.enum(CAR_STATUSES).optional().catch(undefined),
  /** Only cars whose rego has expired, is missing or expires within 30 days. */
  attention: z.boolean().optional().catch(undefined),
})
export const carListSearchDefaults = carListSearchSchema.parse({})

const periodParam = z.enum(PERIODS).default('all').catch('all')

/** Stock board/table. */
export const STOCK_SORTS = ['longest', 'value', 'rego'] as const
export const stockSearchSchema = z.object({
  view: z.enum(['board', 'table']).default('board').catch('board'),
  purpose: z.enum(['all', ...CAR_PURPOSES]).default('all').catch('all'),
  sort: z.enum(STOCK_SORTS).default('longest').catch('longest'),
  q: z.string().trim().max(100).optional().catch(undefined),
})
export const stockSearchDefaults = stockSearchSchema.parse({})

export const chargeListSearchSchema = z.object({
  ...pageSearch,
  status: z.enum(CHARGE_STATUSES).optional().catch(undefined),
  customer: z.coerce.number().int().positive().optional().catch(undefined),
})
export const chargeListSearchDefaults = chargeListSearchSchema.parse({})
export const chargeListInputSchema = chargeListSearchSchema.extend({ kind: z.enum(CHARGE_KINDS) })

export const transactionListSearchSchema = z.object({
  ...pageSearch,
  period: periodParam,
  car: z.coerce.number().int().positive().optional().catch(undefined),
  category: z.enum(TRANSACTION_CATEGORIES).optional().catch(undefined),
  method: z.enum(PAYMENT_METHODS).optional().catch(undefined),
})
export const transactionListSearchDefaults = transactionListSearchSchema.parse({})

export const RENTAL_SORTS = ['arrears', 'start', 'recent'] as const
export const rentalListSearchSchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  status: z.enum([...RENTAL_STATUSES, 'all']).default('active').catch('active'),
  show: z.enum(['all', 'behind']).default('all').catch('all'),
  sort: z.enum(RENTAL_SORTS).default('arrears').catch('arrears'),
})
export const rentalListSearchDefaults = rentalListSearchSchema.parse({})

export const financeListSearchSchema = z.object({
  q: z.string().trim().max(100).optional().catch(undefined),
  status: z.enum([...FINANCE_STATUSES, 'all']).default('active').catch('active'),
  show: z.enum(['all', 'overdue']).default('all').catch('all'),
  sort: z.enum(RENTAL_SORTS).default('arrears').catch('arrears'),
})
export const financeListSearchDefaults = financeListSearchSchema.parse({})

// ---- Maintenance (Rental cars) ---------------------------------------------------

const requiredKm = optionalInt(0, 5_000_000).refine((v) => v != null, 'Enter the odometer (km)').transform((v) => v!)

/** Every N km and every M months, whichever comes first; either may be left blank. */
export const serviceIntervalInputSchema = z.object({
  km: optionalInt(500, 200_000),
  months: optionalInt(1, 60),
})
export type ServiceIntervalValues = z.output<typeof serviceIntervalInputSchema>
export const setServiceIntervalSchema = idSchema.extend({ values: serviceIntervalInputSchema })

export const odometerReadingInputSchema = z.object({
  readOn: z.iso.date('Date is required'),
  km: requiredKm,
  note: optionalText(200),
  /** Staff confirm a reading that's out of order with the history (a typo fix or a replaced odometer). */
  correction: checkbox,
})
export type OdometerReadingValues = z.output<typeof odometerReadingInputSchema>
/** `id` is the car. */
export const recordReadingSchema = idSchema.extend({ values: odometerReadingInputSchema })

export const serviceInputSchema = z.object({
  servicedOn: z.iso.date('Date is required'),
  km: requiredKm,
  description: z.string().trim().min(1, 'Say what was done').max(500),
  cost: optionalMoney.transform((v) => v ?? 0),
  method: optionalEnum(PAYMENT_METHODS),
  correction: checkbox,
})
export type ServiceValues = z.output<typeof serviceInputSchema>
/** `id` is the car. */
export const recordServiceSchema = idSchema.extend({ values: serviceInputSchema })

export const maintenanceListSearchSchema = z.object({
  show: z.enum(['due', 'all']).default('due').catch('due'),
})
export const maintenanceListSearchDefaults = maintenanceListSearchSchema.parse({})

export const calendarSearchSchema = z.object({
  view: z.enum(['day', 'week', 'month']).default('week').catch('week'),
  /** The day shown, or any day in the week or month shown; today when absent. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
  /** The overdue side panel is open. */
  overdue: z.boolean().default(false).catch(false),
  /** Show Rent and Instalments on their future due dates (follow-ups always show). */
  upcoming: z.boolean().default(true).catch(true),
  /** Text filter over plate, car, customer or renter, phone and type. */
  q: z.string().trim().max(100).optional().catch(undefined),
})
export const calendarSearchDefaults = { view: 'week', overdue: false, upcoming: true } as const

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date')
export const paymentAccountSchema = z.object({ type: z.enum(['rent', 'instalment']), id: z.coerce.number().int().positive() })
/** Hide a payment follow-up until a later day. */
export const snoozePaymentSchema = paymentAccountSchema.extend({
  until: isoDay,
  note: z.string().trim().max(200).transform((v) => v || null).nullable().default(null),
})

export const newRentalSearchSchema = z.object({
  car: z.coerce.number().int().positive().optional().catch(undefined),
  customer: z.coerce.number().int().positive().optional().catch(undefined),
})

export const overviewSearchSchema = z.object({ period: periodParam })

// ---- Detail page tabs ----------------------------------------------------------

export const CUSTOMER_TABS = ['contact', 'rentals', 'finance', 'bookings', 'invoices', 'comms'] as const
export const customerTabSearchSchema = z.object({ tab: z.enum(CUSTOMER_TABS).default('contact').catch('contact') })

export const CAR_TABS = ['specs', 'stock', 'rentals', 'finance', 'maintenance', 'history', 'location', 'fines', 'money', 'reminders', 'invoices', 'log'] as const
export const carTabSearchSchema = z.object({
  // Fines and tolls share one tab; old ?tab=tolls links land on it.
  tab: z.preprocess((t) => (t === 'tolls' ? 'fines' : t), z.enum(CAR_TABS)).default('specs').catch('specs'),
})

/** Turn a ZodError into { field: message } for forms. */
export function fieldErrors(error: z.ZodError) {
  const out: Record<string, string> = {}
  for (const i of error.issues) {
    // Array fields report the index last (e.g. ["tags", 2]); show the error on the field.
    const key = i.path.findLast((p) => typeof p === 'string')
    out[String(key ?? 'form')] ??= i.message
  }
  return out
}


// ---- Customer documents -------------------------------------------------------

/** Photos people take on their phones; HEIC is converted to JPEG by iOS when picked in a browser. */
export const DOCUMENT_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024

export const documentUploadSchema = z.object({
  customerId: z.coerce.number().int().positive(),
  kind: z.enum(DOCUMENT_KINDS),
  file: z.instanceof(File, { message: 'Choose a photo' })
    .refine((f) => f.size > 0, 'Choose a photo')
    .refine((f) => f.size <= MAX_DOCUMENT_BYTES, 'Photo must be 10 MB or smaller')
    .refine((f) => (DOCUMENT_MIME_TYPES as readonly string[]).includes(f.type), 'Use a JPEG, PNG or WebP photo'),
})
