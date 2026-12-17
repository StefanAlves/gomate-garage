// Who had a car on a given day, so a fine or toll can be passed on to them.
// Pure: dates are YYYY-MM-DD strings in the garage's day.

export interface HolderRental { customerId: number; startDate: string; returnedOn: string | null; status?: string }
export interface HolderSale { customerId: number; agreedOn: string; status: string; closedOn: string | null }

/**
 * The Customer holding the car on `date`: the renter whose Rental spans it
 * (start and return days included), else the Finance Sale buyer from the agreed
 * day on (until the day a defaulted sale closed; a completed sale is theirs for
 * good). On a hand-over day the Rental that started latest wins.
 */
export function holderOn(date: string, rentals: HolderRental[], sales: HolderSale[]): number | null {
  const rental = rentals
    // A Pending or Cancelled Rental never put the car in the Customer's hands.
    .filter((r) => r.status !== 'pending' && r.status !== 'cancelled')
    .filter((r) => r.startDate <= date && (r.returnedOn == null || date <= r.returnedOn))
    .sort((a, b) => b.startDate.localeCompare(a.startDate))[0]
  if (rental) return rental.customerId
  const sale = sales
    .filter((s) => s.agreedOn <= date && (s.status !== 'defaulted' || s.closedOn == null || date <= s.closedOn))
    .sort((a, b) => b.agreedOn.localeCompare(a.agreedOn))[0]
  return sale?.customerId ?? null
}
