import type { AuState, FuelLevel, PaymentMethod } from './schemas'
import { fuelLevelLabel, methodLabel } from './format'

// The Car Rental Agreement (SPECs/rental-contracts.md): turns a Rental, its
// Customer and Car into the text printed on the Contract. Pure, so the live
// view of a draft and the snapshot frozen at signing come from the same code
// and can't drift. The fixed wording lives in contract-template.tsx.

export const CONTRACT_TEMPLATE_VERSION = 'v1'

export const GARAGE = {
  name: 'GoMate Pty Ltd',
  abn: '62149178160',
  address: '47A Green St, Kogarah NSW 2217',
  phone: '0450 819 123',
  email: 'admgomate@gmail.com',
} as const

export interface ContractCustomer {
  firstName: string
  lastName: string | null
  phone: string
  email: string | null
  street: string | null
  suburb: string | null
  state: AuState | null
  postcode: string | null
  dateOfBirth: string | null
  licenceNumber: string | null
  licenceExpiry: string | null
}

export interface ContractInput {
  number: number
  templateVersion: string
  /** The Contract's date: today for a draft, the signing day once signed. */
  issuedOn: string
  /** The Rental's first Contract (money is due on collection) or a re-issue after a Rent change. */
  first: boolean
  rent: { effectiveFrom: string; weeklyCents: number }
  rental: {
    startDate: string
    pickupAt: string | null
    bondCents: number
    excessCents: number | null
    pickupOdometerKm: number | null
    fuelLevel: FuelLevel | null
    keysCount: number | null
    accessories: string | null
  }
  customer: ContractCustomer
  car: { make: string; model: string; variant: string | null; year: number | null; plate: string; color: string | null; transmission: string | null }
  staffName: string
  /** How the money due on collection was paid; known once signed. */
  method: PaymentMethod | null
}

/** Everything printed on a Contract. Frozen as JSON when it's signed. */
export interface ContractView {
  templateVersion: string
  number: string
  date: string
  hirer: { name: string; address: string; phone: string; email: string; dateOfBirth: string; licence: string; licenceExpiry: string }
  vehicle: {
    makeModel: string; year: string; plate: string; colour: string; transmission: string
    odometer: string; fuel: string; keys: string; accessories: string
  }
  period: { pickup: string; return: string; location: string }
  payment: {
    weeklyRent: string
    bond: string
    excess: string
    /** Null on a Contract re-issued for a Rent change. */
    dueOnCollection: string | null
    dueLabel: string
    /** When this Contract's Rent applies from. */
    rentFrom: string
  }
  clause6Rent: string
  lessor: { staffName: string }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "2026-09-09" → "09 Sep 2026". Written by hand: some locales print "Sept". */
export function contractDate(iso: string | null) {
  if (!iso) return '-'
  const [y, m, d] = iso.slice(0, 10).split('-')
  return `${d} ${MONTHS[Number(m) - 1]} ${y}`
}

/** "2026-09-09T14:05" → "09 Sep 2026, 2:05 pm". */
function contractDateTime(at: string | null, fallbackDate: string) {
  if (!at) return contractDate(fallbackDate)
  const [h = 0, min = 0] = at.slice(11, 16).split(':').map(Number)
  const clock = `${h % 12 || 12}:${String(min).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`
  return `${contractDate(at)}, ${clock}`
}

/** Whole dollars when there are no cents: "$165", "$2,500", "$165.50". */
export function contractMoney(cents: number) {
  return new Intl.NumberFormat('en-AU', {
    style: 'currency', currency: 'AUD', minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100)
}

export function contractAddress(c: Pick<ContractCustomer, 'street' | 'suburb' | 'state' | 'postcode'>) {
  const place = [c.suburb, c.state, c.postcode].filter(Boolean).join(' ')
  return [c.street, place].filter(Boolean).join(', ')
}

export const formatContractNumber = (n: number) => String(n).padStart(5, '0')

/** Customer details a Contract can't be made without, in words for the Start Rental form. */
export function missingCustomerFields(c: ContractCustomer): string[] {
  const missing: string[] = []
  if (!c.street || !c.suburb || !c.state || !c.postcode) missing.push('address')
  if (!c.dateOfBirth) missing.push('date of birth')
  if (!c.licenceNumber) missing.push('licence number')
  if (!c.licenceExpiry) missing.push('licence expiry')
  return missing
}

export function buildContractView(i: ContractInput): ContractView {
  const { customer: c, car, rental: r } = i
  const weeklyRent = contractMoney(i.rent.weeklyCents)
  return {
    templateVersion: i.templateVersion,
    number: formatContractNumber(i.number),
    date: contractDate(i.issuedOn),
    hirer: {
      name: c.lastName ? `${c.firstName} ${c.lastName}` : c.firstName,
      address: contractAddress(c),
      phone: c.phone,
      email: c.email ?? '-',
      dateOfBirth: contractDate(c.dateOfBirth),
      licence: c.licenceNumber ?? '-',
      licenceExpiry: contractDate(c.licenceExpiry),
    },
    vehicle: {
      makeModel: [car.make, car.model, car.variant].filter(Boolean).join(' '),
      year: car.year != null ? String(car.year) : '-',
      plate: car.plate,
      colour: car.color ?? '-',
      transmission: car.transmission ?? '-',
      odometer: r.pickupOdometerKm != null ? `${r.pickupOdometerKm.toLocaleString('en-AU')} km` : '-',
      fuel: r.fuelLevel ? fuelLevelLabel[r.fuelLevel] : '-',
      keys: r.keysCount != null ? String(r.keysCount) : '-',
      accessories: r.accessories ?? 'None',
    },
    period: { pickup: contractDateTime(r.pickupAt, r.startDate), return: '-', location: GARAGE.address },
    payment: {
      weeklyRent,
      bond: contractMoney(r.bondCents),
      excess: r.excessCents != null ? contractMoney(r.excessCents) : '-',
      dueOnCollection: i.first ? contractMoney(r.bondCents + i.rent.weeklyCents) : null,
      dueLabel: i.method ? `Due on collection (${methodLabel[i.method]})` : 'Due on collection',
      rentFrom: contractDate(i.rent.effectiveFrom),
    },
    clause6Rent: `Rental: ${weeklyRent} per week.`,
    lessor: { staffName: i.staffName },
  }
}
