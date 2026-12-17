import type { ContractView } from '~/lib/contract'
import { GARAGE } from '~/lib/contract'
import type { RentalDocumentKind } from '~/lib/schemas'

// The Car Rental Agreement, template v1 (SPECs/rental-contracts.md), from
// GoMate's paper agreement. Three A4 pages: details, rental terms, signatures.
// The wording is fixed here; the filled-in parts come from a ContractView
// (live for a draft, the frozen snapshot once signed). Changing the wording
// means a new template version, so signed Contracts keep the text they had.

type Images = Partial<Record<RentalDocumentKind, number>>

const img = (id: number | undefined, alt: string, className: string) =>
  id ? <img src={`/api/rental-documents/${id}`} alt={alt} className={className} /> : null

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="contract-field">
      <span className="contract-label">{label}:</span>
      <span>{value}</span>
    </div>
  )
}

function Clause({ n, title, items, children }: { n: number; title: string; items?: string[]; children?: React.ReactNode }) {
  return (
    <section className="contract-clause">
      <h3>{n}. {title}</h3>
      {items && <ul>{items.map((i) => <li key={i}>{i}</li>)}</ul>}
      {children}
    </section>
  )
}

const CLEANING: [string, string][] = [
  ['Light cleaning', '$0'],
  ['Additional cleaning', '$60'],
  ['Heavy cleaning', '$150'],
  ['Pet hair removal', '$100'],
  ['Smoke / odour treatment', '$200'],
  ['Professional stain removal', 'At cost'],
]

const INITIALS: [RentalDocumentKind, string][] = [
  ['contract_initial_payment', 'Payment'],
  ['contract_initial_late_payment', 'Late payment'],
  ['contract_initial_insurance', 'Insurance & excess'],
  ['contract_initial_return', 'Return'],
]

const Footer = () => <footer className="contract-footer">{GARAGE.name} | CAR RENTAL AGREEMENT</footer>

export function ContractDocument({ view: v, images, signedOn }: { view: ContractView; images: Images; signedOn: string | null }) {
  const signedDate = signedOn ? v.date : '____ / ____ / ______'
  return (
    <article className="contract" aria-label={`Car rental agreement ${v.number}`}>
      {/* ---- Page 1: details -------------------------------------------------------------- */}
      <div className="contract-page">
        <header className="contract-head">
          <div className="contract-logo">Go<span>Mate</span></div>
          <h1>CAR RENTAL AGREEMENT</h1>
          <p className="contract-sub">SHORT-TERM VEHICLE HIRE – NSW, AUSTRALIA</p>
          <p className="contract-sub">{GARAGE.phone} | {GARAGE.email} | Sydney, NSW, Australia | ABN: {GARAGE.abn}</p>
        </header>
        <div className="contract-numbers">
          <span className="contract-accent">AGREEMENT NO.</span><span>{v.number}</span>
          <span className="contract-strong">DATE</span><span>{v.date}</span>
        </div>

        <Clause n={1} title="LESSOR / OWNER">
          <Field label="Name / Business Name" value={GARAGE.name} />
          <Field label="Address" value={GARAGE.address} />
          <Field label="Phone" value={GARAGE.phone} />
          <Field label="Email" value={GARAGE.email} />
          <Field label="ABN" value={GARAGE.abn} />
        </Clause>

        <Clause n={2} title="HIRER / MAIN RENTER">
          <div className="contract-cols two">
            <div>
              <Field label="Full Name" value={v.hirer.name} />
              <Field label="Address" value={v.hirer.address} />
              <Field label="Phone" value={v.hirer.phone} />
              <Field label="Email" value={v.hirer.email} />
            </div>
            <div>
              <Field label="Date of Birth" value={v.hirer.dateOfBirth} />
              <Field label="Driver Licence Number" value={v.hirer.licence} />
              <Field label="Expiry Date" value={v.hirer.licenceExpiry} />
            </div>
          </div>
        </Clause>

        <Clause n={3} title="VEHICLE DETAILS">
          <div className="contract-cols four">
            <Field label="Make & Model" value={v.vehicle.makeModel} />
            <Field label="Year" value={v.vehicle.year} />
            <Field label="Registration" value={v.vehicle.plate} />
            <span />
            <Field label="Odometer at pickup" value={v.vehicle.odometer} />
            <Field label="Fuel level at pickup" value={v.vehicle.fuel} />
            <Field label="Colour" value={v.vehicle.colour} />
            <Field label="Transmission" value={v.vehicle.transmission} />
            <Field label="Keys provided" value={v.vehicle.keys} />
            <Field label="Accessories" value={v.vehicle.accessories} />
          </div>
        </Clause>

        <Clause n={4} title="RENTAL PERIOD & LOCATION">
          <div className="contract-cols four">
            <Field label="Pickup date / time" value={v.period.pickup} />
            <Field label="Return date / time" value={v.period.return} />
            <Field label="Pickup location" value={v.period.location} />
            <Field label="Return location" value={v.period.location} />
          </div>
          <p className="contract-note">Unless agreed otherwise in writing, the vehicle must be returned to the same location as pickup.</p>
        </Clause>

        <Clause n={5} title="PAYMENT SUMMARY">
          <div className="contract-summary">
            <div><strong>{v.payment.weeklyRent}</strong><span>Weekly rent{v.payment.dueOnCollection == null ? ` from ${v.payment.rentFrom}` : ''}</span></div>
            <div><strong>{v.payment.bond}</strong><span>Refundable bond</span></div>
            <div><strong>{v.payment.excess}</strong><span>Total excess</span></div>
            {v.payment.dueOnCollection != null && (
              <div><strong>{v.payment.dueOnCollection}</strong><span>{v.payment.dueLabel}</span></div>
            )}
          </div>
          <p className="contract-accent contract-center">Insurance is included, subject to the applicable policy terms and conditions.</p>
        </Clause>
        <Footer />
      </div>

      {/* ---- Page 2: rental terms -------------------------------------------------------------- */}
      <div className="contract-page">
        <h2 className="contract-page-title">RENTAL TERMS</h2>
        <p className="contract-note">Key responsibilities and charges.</p>
        <Clause n={6} title="PAYMENT" items={[
          v.clause6Rent,
          'Payment is due before the rental period starts.',
          'Payment by bank transfer, PayID or other agreed method.',
          "Bank or transfer fees are the Hirer's responsibility.",
        ]} />
        <Clause n={7} title="LATE PAYMENT" items={[
          'A reasonable administration fee may apply.',
          'Interest may be charged at a rate permitted by law.',
          'Rental may be suspended or terminated if payment remains overdue.',
          'Reasonable recovery costs may be payable by the Hirer.',
        ]} />
        <Clause n={8} title="CLEANING" items={['The vehicle must be returned reasonably clean, similar to its condition at pickup.']}>
          <table className="contract-table">
            <tbody>{CLEANING.map(([what, cost]) => <tr key={what}><td>{what}</td><td>{cost}</td></tr>)}</tbody>
          </table>
          <p className="contract-note">Actual costs may be recovered where reasonably incurred.</p>
        </Clause>
        <Clause n={9} title="FUEL" items={[
          'Vehicle is supplied with a full tank and must be returned full.',
          'Missing fuel is charged at cost plus a $25 refuelling fee.',
        ]} />
        <Clause n={10} title="INSURANCE & EXCESS" items={[
          'Comprehensive insurance applies subject to the policy terms.',
          'Standard excess: $2,500 per incident.',
          'Additional excess may apply: under 21 +$1,500; age 21–25 +$1,000; over 25 with licence held less than 2 years +$1,500.',
          `Total excess for this rental: ${v.payment.excess} per incident.`,
          'The Hirer may be responsible where insurance does not cover the loss, including certain breaches, unauthorised driving, negligence, driving under the influence or illegal use.',
        ]} />
        <Clause n={11} title="ACCIDENT / INCIDENT" items={[
          'Ensure safety and contact emergency services if required.',
          'Contact police and obtain an incident report for an accident, theft or damage.',
          'Notify the Lessor as soon as possible.',
          'Do not admit fault or make agreements with other parties.',
        ]} />
        <Clause n={12} title="RETURN OF VEHICLE" items={[
          'Return on the agreed date, time and location.',
          'A 30-minute grace period may be allowed.',
          'After that, a late return fee may apply.',
          'Return with a full tank and all keys, remote and accessories.',
        ]}>
          <p className="contract-strong contract-center">
            Late return: $5 per hour or part thereof, up to the daily rate.<br />
            More than 24 hours late = additional full-day charge.
          </p>
        </Clause>
        <Footer />
      </div>

      {/* ---- Page 3: agreement & signatures ------------------------------------------------- */}
      <div className="contract-page">
        <h2 className="contract-page-title">AGREEMENT & SIGNATURES</h2>
        <Clause n={13} title="TERMINATION" items={[
          'The Lessor may terminate the Agreement and repossess the vehicle if the Hirer breaches the Agreement, provides false information, uses the vehicle unlawfully or unsafely, or fails to pay when due.',
        ]} />
        <Clause n={14} title="USE OF VEHICLE" items={[
          'Lawful use only.',
          'Only the Hirer named above may drive the vehicle.',
          'No racing, speed testing, illegal activities or towing without written consent.',
          'No smoking inside the vehicle.',
          'No travel outside Australia without written consent.',
          'Passengers must not exceed seating capacity.',
          'Pets require written consent.',
          'Seatbelts must be worn.',
        ]} />
        <Clause n={15} title="HIRER RESPONSIBILITIES" items={[
          'Fines, tolls, parking and traffic infringements.',
          'Loss, damage or theft not covered by insurance.',
          'Damage caused by negligence, misuse or breach.',
          'Other costs properly payable under the Agreement.',
        ]} />
        <Clause n={16} title="GENERAL" items={[
          'This Agreement and the Vehicle Condition Report form the rental agreement.',
          'Variations should be agreed in writing.',
          'If one provision is unenforceable, the remaining provisions continue.',
          'Governed by the laws of New South Wales, Australia.',
        ]} />
        <Clause n={17} title="SIGNATURES">
          <p>I confirm that I have read and understood the terms of this Car Rental Agreement.</p>
          <div className="contract-signatures">
            <div>
              <span className="contract-label">Hirer / Main Driver</span>
              <div className="contract-sign-line">{v.hirer.name} {img(images.contract_signature, 'Hirer signature', 'contract-signature')}</div>
            </div>
            <div><span className="contract-label">Date</span><div>{signedDate}</div></div>
            <div>
              <span className="contract-label">Lessor / Owner</span>
              <div className="contract-sign-line">{v.lessor.staffName} {img(images.staff_signature, 'Lessor signature', 'contract-signature')}</div>
            </div>
            <div><span className="contract-label">Date</span><div>{signedDate}</div></div>
          </div>
        </Clause>
        <Clause n={18} title="INITIALS">
          <div className="contract-initials">
            {INITIALS.map(([kind, label]) => (
              <div key={kind}>
                <span className="contract-label">{label}</span>
                <span>Initial: {img(images[kind], `${label} initial`, 'contract-initial') ?? '______'}</span>
              </div>
            ))}
          </div>
          <p className="contract-accent contract-center">
            Vehicle Condition Report should be completed at pickup and return and kept with this Agreement.
          </p>
        </Clause>
        <Footer />
      </div>
    </article>
  )
}
