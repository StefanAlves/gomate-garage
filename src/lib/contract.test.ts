import { describe, expect, it } from 'vitest'
import { buildContractView, contractDate, missingCustomerFields, type ContractInput } from './contract'

const input = (over: Partial<ContractInput> = {}): ContractInput => ({
  number: 33,
  templateVersion: 'v1',
  issuedOn: '2026-09-09',
  first: true,
  rent: { effectiveFrom: '2026-09-09', weeklyCents: 16500 },
  rental: {
    startDate: '2026-09-09', pickupAt: '2026-09-09T10:30', bondCents: 40000, excessCents: 250000,
    pickupOdometerKm: 285116, fuelLevel: 'full', keysCount: 1, accessories: null,
  },
  customer: {
    firstName: 'Sam', lastName: 'Taylor', phone: '0400 000 000', email: 'sam@example.com',
    street: '1 Example St', suburb: 'Kogarah', state: 'NSW', postcode: '2217',
    dateOfBirth: '2001-06-12', licenceNumber: '12345678', licenceExpiry: '2030-02-11',
  },
  car: { make: 'Honda', model: 'Jazz', variant: 'VTi', year: 2004, plate: 'ABC123', color: 'Silver', transmission: 'Automatic' },
  staffName: 'Alex Staff',
  method: null,
  ...over,
})

describe('contract view', () => {
  it('prints the same weekly Rent in the payment summary and in clause 6', () => {
    const view = buildContractView(input())
    expect(view.payment.weeklyRent).toBe('$165')
    expect(view.clause6Rent).toBe('Rental: $165 per week.')
  })

  it('makes due on collection the Bond plus the first week, with the method once it is known', () => {
    expect(buildContractView(input()).payment).toMatchObject({ dueOnCollection: '$565', dueLabel: 'Due on collection' })
    expect(buildContractView(input({ method: 'cash' })).payment.dueLabel).toBe('Due on collection (Cash)')
  })

  it('has nothing due on collection on a Contract re-issued for a Rent change', () => {
    const view = buildContractView(input({ first: false, rent: { effectiveFrom: '2026-10-07', weeklyCents: 19000 } }))
    expect(view.payment.dueOnCollection).toBeNull()
    expect(view.payment.rentFrom).toBe('07 Oct 2026')
    expect(view.clause6Rent).toBe('Rental: $190 per week.')
  })

  it('writes dates like 09 Sep 2026 and pads the agreement number to 5 digits', () => {
    expect(contractDate('2026-09-09')).toBe('09 Sep 2026')
    const view = buildContractView(input())
    expect(view.number).toBe('00033')
    expect(view.date).toBe('09 Sep 2026')
    expect(view.hirer.dateOfBirth).toBe('12 Jun 2001')
    expect(view.period.pickup).toBe('09 Sep 2026, 10:30 am')
    expect(view.period.return).toBe('-')
  })

  it('builds Make & Model from make, model and variant, and fills the hirer and vehicle', () => {
    const view = buildContractView(input())
    expect(view.vehicle).toMatchObject({
      makeModel: 'Honda Jazz VTi', year: '2004', plate: 'ABC123', colour: 'Silver', transmission: 'Automatic',
      odometer: '285,116 km', fuel: 'Full', keys: '1', accessories: 'None',
    })
    expect(buildContractView(input({ car: { ...input().car, variant: null } })).vehicle.makeModel).toBe('Honda Jazz')
    expect(view.hirer).toMatchObject({ name: 'Sam Taylor', address: '1 Example St, Kogarah NSW 2217', licence: '12345678', licenceExpiry: '11 Feb 2030' })
    expect(view.lessor.staffName).toBe('Alex Staff')
  })
})

describe('missing customer fields', () => {
  const complete = input().customer
  it('needs the address, date of birth, licence number and expiry', () => {
    expect(missingCustomerFields(complete)).toEqual([])
    expect(missingCustomerFields({ ...complete, street: null })).toEqual(['address'])
    expect(missingCustomerFields({ ...complete, postcode: null })).toEqual(['address'])
    expect(missingCustomerFields({ ...complete, dateOfBirth: null })).toEqual(['date of birth'])
    expect(missingCustomerFields({ ...complete, licenceNumber: null })).toEqual(['licence number'])
    expect(missingCustomerFields({ ...complete, licenceExpiry: null })).toEqual(['licence expiry'])
  })
})
