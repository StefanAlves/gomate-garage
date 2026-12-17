import { Link, createFileRoute, stripSearchParams, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  CALENDAR_VIEWS, datesBetween, filterSuggestions, isPaymentTask, isUpcomingPayment, matchesQuery, overdueSince, stepDate, taskKey, weekDates,
  type CalendarTask, type CalendarView, type PaymentTask, type TaskType,
} from '~/lib/calendar'
import { addDays } from '~/lib/period'
import { calendarSearchDefaults, calendarSearchSchema, type PaymentMethod, type RentPaymentValues } from '~/lib/schemas'
import { formatMoney, labelOptions, methodLabel, whatsappUrl } from '~/lib/format'
import { clearSnooze, getCalendar, snoozePayment } from '~/server/calendar.functions'
import { recordFinancePayment } from '~/server/finance.functions'
import { recordRentPayment } from '~/server/rentals.functions'
import { Link as ButtonLink } from '~/components/ui/link'
import { useSearchText } from '~/components/list-toolbar'
import { ComboBox, Input, ListBox, ListBoxItem, Popover } from 'react-aria-components/ComboBox'

export const Route = createFileRoute('/calendar')({
  validateSearch: calendarSearchSchema,
  search: { middlewares: [stripSearchParams(calendarSearchDefaults)] },
  pendingMs: Infinity, // keep the current view on screen while the next one loads
  // Opening or closing the overdue panel, showing upcoming payments or filtering
  // by text needs no reload: every overdue task and every payment in range comes with any view.
  loaderDeps: ({ search: { view, date } }) => ({ view, date }),
  loader: ({ deps }) => getCalendar({ data: deps }),
  head: () => ({ meta: [{ title: 'Calendar · Garage' }] }),
  component: Calendar,
})

// Fixed locale + UTC so server and client render identical text.
const fmt = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-AU', { ...opts, timeZone: 'UTC' })
const longDay = fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
const dayMonth = fmt({ day: 'numeric', month: 'short' })
const dayMonthYear = fmt({ day: 'numeric', month: 'short', year: 'numeric' })
const weekday = fmt({ weekday: 'short' })
const monthYear = fmt({ month: 'long', year: 'numeric' })
const d = (iso: string) => new Date(`${iso}T00:00:00Z`)

const typeLabel: Record<TaskType, string> = {
  rego: 'Rego', service: 'Service', transmission: 'Transmission', contract: 'Contract to sign', rent: 'Rent', instalment: 'Instalment',
}
type CalendarSearch = { view: CalendarView; date: string | undefined; overdue: boolean; upcoming: boolean; q: string | undefined }
const viewLabel: Record<CalendarView, string> = { day: 'Day', week: 'Week', month: 'Month' }
/** Tasks shown in a month cell before the rest fold into "+N more". */
const MONTH_CELL_MAX = 3

/** A task's identity on screen: a Rental's follow-up and its later dues share an account. */
const selKey = (t: CalendarTask) => `${taskKey(t)}@${t.date}`

function Calendar() {
  const { view, overdue: panelOpen, upcoming, q } = Route.useSearch()
  const { today, date, from, to, tasks: loaded, overdue: allOverdue } = Route.useLoaderData()
  const all = q ? loaded.filter((t) => matchesQuery(t, q)) : loaded
  const overdue = q ? allOverdue.filter((t) => matchesQuery(t, q)) : allOverdue
  const tasks = upcoming ? all : all.filter((t) => !isUpcomingPayment(t, today))
  const [selected, setSelected] = useState<string | null>(null)
  const open = selected == null ? null : [...loaded, ...allOverdue].find((t) => selKey(t) === selected) ?? null
  const select = (t: CalendarTask) => setSelected(selKey(t))

  const title = view === 'day' ? longDay.format(d(date))
    : view === 'week' ? `${dayMonth.format(d(from))} – ${dayMonthYear.format(d(to))}`
    : monthYear.format(d(date))
  const nav = (target: string, v: CalendarView = view, open = panelOpen, up = upcoming) =>
    ({ view: v, date: target === today ? undefined : target, overdue: open, upcoming: up, q })
  const showPanel = panelOpen && overdue.length > 0

  return (
    <div className={`cal-layout${showPanel ? ' with-panel' : ''}`}>
    <div className="stack cal-main">
      <div className="row between wrap">
        <div className="row wrap">
          <h1>Calendar</h1>
          {overdue.length > 0 && (
            <Link
              to="/calendar" search={nav(date, view, !panelOpen)} activeProps={{}}
              className={`badge cal-overdue-toggle${showPanel ? ' open' : ''}`}
              aria-expanded={showPanel} aria-controls="cal-overdue"
              title={showPanel ? 'Hide overdue tasks' : 'Show overdue tasks'}
            >
              ⚠ {overdue.length} overdue
            </Link>
          )}
        </div>
        <nav className="segmented" aria-label="View">
          {CALENDAR_VIEWS.map((v) => (
            <Link key={v} to="/calendar" search={nav(date, v)} activeProps={{}} className={v === view ? 'active' : undefined}>
              {viewLabel[v]}
            </Link>
          ))}
        </nav>
      </div>

      <div className="row between wrap">
        <h2 className="cal-title">{title}</h2>
        <div className="row tight wrap cal-controls">
          <CalendarFilter q={q} tasks={[...loaded, ...allOverdue]} />
          <Link
            to="/calendar" search={nav(date, view, panelOpen, !upcoming)} activeProps={{}} replace
            className={`cal-filter${upcoming ? ' on' : ''}`} role="switch" aria-checked={upcoming}
            title="Rent and Instalments on their due dates. Follow-ups for unpaid ones always show."
          >
            <span aria-hidden="true" className="cal-filter-box">{upcoming ? '✓' : ''}</span> Upcoming payments
          </Link>
          <div className="row tight">
            <ButtonLink variant="outline" size="sm" to="/calendar" search={nav(stepDate(view, date, -1))} aria-label={`Previous ${view}`}>‹</ButtonLink>
            <ButtonLink variant="outline" size="sm" to="/calendar" search={nav(today)}>Today</ButtonLink>
            <ButtonLink variant="outline" size="sm" to="/calendar" search={nav(stepDate(view, date, 1))} aria-label={`Next ${view}`}>›</ButtonLink>
          </div>
        </div>
      </div>

      {view === 'day' ? (
        tasks.length === 0 ? <div className="panel muted">{q ? `Nothing matches “${q}” on this day.` : 'Nothing due on this day.'}</div> : <TaskList tasks={tasks} onSelect={select} />
      ) : view === 'week' ? (
        <div className="cal-week">
          {weekDates(from).map((day) => {
            const dayTasks = tasks.filter((t) => t.date === day)
            return (
              <section key={day} className={`cal-day${day === today ? ' today' : ''}${dayTasks.length ? '' : ' empty'}`} aria-label={longDay.format(d(day))}>
                <Link to="/calendar" search={nav(day, 'day')} activeProps={{}} className="cal-day-head">
                  <span className="muted small">{weekday.format(d(day))}</span> {dayMonth.format(d(day))}
                </Link>
                {dayTasks.length ? <TaskList tasks={dayTasks} onSelect={select} /> : <p className="muted small">—</p>}
              </section>
            )
          })}
          {tasks.length === 0 && <div className="panel muted cal-week-empty">{q ? `Nothing matches “${q}” this week.` : 'Nothing due this week.'}</div>}
        </div>
      ) : (
        <MonthGrid date={date} from={from} to={to} today={today} tasks={tasks} dayLink={(day) => nav(day, 'day')} onSelect={select} />
      )}
    </div>
    {showPanel && (
      <aside id="cal-overdue" className="cal-overdue stack" aria-label="Overdue tasks">
        <div className="row between">
          <h2 className="cal-title">Overdue <span className="muted small">({overdue.length})</span></h2>
          <ButtonLink variant="outline" size="sm" to="/calendar" search={nav(date, view, false)} aria-label="Close overdue tasks">✕</ButtonLink>
        </div>
        <p className="muted small">As of today, oldest first.</p>
        <TaskList tasks={overdue} onSelect={select} showAge />
      </aside>
    )}
    {open && (
      <TaskDrawer
        key={selKey(open)} task={open} onClose={() => setSelected(null)}
        dayLink={nav(open.date, 'day')}
      />
    )}
    </div>
  )
}

/**
 * The text filter with autocomplete: suggests plates, customers and renters
 * from the loaded tasks. Free text still works; picking a suggestion applies
 * it straight away.
 */
function CalendarFilter({ q, tasks }: { q: string | undefined; tasks: CalendarTask[] }) {
  const [value, setValue, commit] = useSearchText('/calendar', q, 250)
  const items = filterSuggestions(tasks, value).map((s) => ({ id: `${s.kind}:${s.value}`, ...s }))
  return (
    <ComboBox
      aria-label="Filter" className="cal-search search-field"
      inputValue={value} onInputChange={setValue} items={items}
      allowsCustomValue allowsEmptyCollection={false} menuTrigger="input" selectedKey={null}
      onSelectionChange={(id) => {
        const hit = items.find((i) => i.id === id)
        if (hit) commit(hit.value)
      }}
    >
      <Input placeholder="Filter: plate, customer, rego…" onKeyDown={(e) => { if (e.key === 'Escape' && value && !e.defaultPrevented) commit('') }} />
      {value && (
        <button type="button" className="search-clear" aria-label="Clear filter" onClick={() => commit('')}>
          <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 3l6 6M9 3l-6 6" /></svg>
        </button>
      )}
      <Popover className="select-popover cal-suggest" placement="bottom start">
        <ListBox className="select-list">
          {(i: (typeof items)[number]) => (
            <ListBoxItem id={i.id} textValue={i.value} className="select-option cal-suggest-item">
              <span className="cal-suggest-value">{i.kind === 'Plate' ? <span className="plate">{i.value}</span> : i.value}</span>
              <span className="muted small">{i.kind} · {i.detail}</span>
            </ListBoxItem>
          )}
        </ListBox>
      </Popover>
    </ComboBox>
  )
}

const daysAgo = (today: string, iso: string) => Math.round((d(today).getTime() - d(iso).getTime()) / 86_400_000)
const plural = (n: number) => (n === 1 ? '1 day' : `${n} days`)

/**
 * "Due 19 Nov 2026 · 11 days ago", or "Past its km due" for one placed on
 * today with no pace. A payment follow-up: "Unpaid since 19 Nov 2026 · 11 days".
 */
function overdueLabel(t: CalendarTask, today: string) {
  const since = overdueSince(t)
  const days = daysAgo(today, since)
  if (isPaymentTask(t)) return `Unpaid since ${dayMonthYear.format(d(since))} · ${plural(days)}`
  if (days <= 0) return t.estimated ? 'Past its km due' : 'Due today'
  return `Due ${dayMonthYear.format(d(t.date))} · ${plural(days)} ago${t.estimated ? ' (est.)' : ''}`
}

/** Overdue panel: "11 days" for a payment unpaid that long, or for car work that far past due. */
function shortAge(t: CalendarTask, today: string) {
  const days = daysAgo(today, overdueSince(t))
  return days > 0 ? plural(days) : null
}

function TaskList({ tasks, onSelect, showAge = false }: { tasks: CalendarTask[]; onSelect: (t: CalendarTask) => void; showAge?: boolean }) {
  return (
    <ul className="cal-tasks">
      {tasks.map((t) => <li key={selKey(t)}><TaskCard task={t} onSelect={onSelect} showAge={showAge} /></li>)}
    </ul>
  )
}

const stateClass = (t: CalendarTask) =>
  `type-${t.type}${t.overdue ? ' overdue' : ''}${isPaymentTask(t) && t.snoozedUntil ? ' snoozed' : ''}`

/**
 * A card that opens the task's drawer. A payment shows the plate, the amount
 * and the customer (cut short with an ellipsis); car work shows its type, plate and car.
 */
function TaskCard({ task: t, onSelect, showAge }: { task: CalendarTask; onSelect: (t: CalendarTask) => void; showAge: boolean }) {
  const { today } = Route.useLoaderData()
  const age = showAge ? shortAge(t, today) : null
  return (
    <button type="button" className={`cal-task ${stateClass(t)}`} onClick={() => onSelect(t)} aria-haspopup="dialog" title={chipTitle(t)}>
      {isPaymentTask(t) ? (
        <>
          <span className="cal-pay-line">
            <span className="plate">{t.car.plate}</span>
            <span className="num cal-amount">{t.snoozedUntil && '💤 '}{formatMoney(t.amountCents)}</span>
          </span>
          <span className="cal-card-name small">{t.customer.name}</span>
        </>
      ) : (
        <>
          <span><strong>{typeLabel[t.type]}</strong>{t.estimated && <span className="muted small" title="Projected from the car's recent km per day"> est.</span>}</span>
          <span><span className="plate">{t.car.plate}</span> <span className="small">{t.car.name}</span></span>
        </>
      )}
      {age && <span className="muted small">{age}</span>}
    </button>
  )
}

/** Where a task gets done: the Car's page for car work, the Rental or Finance Sale for a payment. */
function TaskLink({ task: t, children }: { task: CalendarTask; children: ReactNode }) {
  if (t.type === 'rent') return <ButtonLink variant="outline" size="sm" to="/rentals/$rentalId" params={{ rentalId: String(t.accountId) }}>{children}</ButtonLink>
  if (t.type === 'instalment') return <ButtonLink variant="outline" size="sm" to="/finance-sales/$saleId" params={{ saleId: String(t.accountId) }}>{children}</ButtonLink>
  if (t.type === 'contract' && t.car.rentalId != null)
    return <ButtonLink variant="outline" size="sm" to="/rentals/$rentalId" params={{ rentalId: String(t.car.rentalId) }}>{children}</ButtonLink>
  return (
    <ButtonLink variant="outline" size="sm" to="/cars/$carId" params={{ carId: String(t.car.id) }} search={t.type === 'service' ? { tab: 'maintenance' } : {}}>
      {children}
    </ButtonLink>
  )
}

function Contact({ phone }: { phone: string }) {
  const wa = whatsappUrl(phone)
  return <> · <a href={`tel:${phone}`}>{phone}</a>{wa && <> · <a href={wa} target="_blank" rel="noreferrer">WhatsApp</a></>}</>
}

/**
 * Side drawer for one task: its details and what can be done about it. A
 * payment: record it, snooze or unsnooze the follow-up. Car work: who has the
 * car and a way to the Car's page.
 */
function TaskDrawer({ task: t, onClose, dayLink }: {
  task: CalendarTask
  onClose: () => void
  dayLink: CalendarSearch
}) {
  const { today } = Route.useLoaderData()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])
  const status = isPaymentTask(t)
    ? t.snoozedUntil ? `Snoozed until ${dayMonthYear.format(d(t.snoozedUntil))}`
      : t.since ? overdueLabel(t, today)
      : t.date === today ? 'Due today' : `Due ${dayMonthYear.format(d(t.date))}`
    : t.overdue ? overdueLabel(t, today)
    : `Due ${dayMonthYear.format(d(t.date))}${t.estimated ? ' (est.)' : ''}`

  return (
    <dialog
      ref={ref} className={`cal-drawer ${stateClass(t)}`} aria-labelledby="cal-drawer-title"
      onClose={onClose}
      // A click on the backdrop lands on the dialog itself.
      onClick={(e) => { if (e.target === e.currentTarget) ref.current?.close() }}
    >
      <div className="stack">
        <div className="row between">
          <h2 id="cal-drawer-title" className="cal-title">{typeLabel[t.type]}{isPaymentTask(t) && t.since && !t.snoozedUntil ? ' unpaid' : ''}</h2>
          <button type="button" className="ghost small" onClick={() => ref.current?.close()} aria-label="Close">✕</button>
        </div>

        <div className="stack tight">
          {isPaymentTask(t) && <div className="cal-drawer-amount num">{formatMoney(t.amountCents)}</div>}
          <div className="cal-drawer-status small">{status}</div>
          {isPaymentTask(t) && t.snoozedUntil && t.since && <div className="muted small">Unpaid since {dayMonthYear.format(d(t.since))}</div>}
          {isPaymentTask(t) && t.snoozeNote && <div className="small">“{t.snoozeNote}”</div>}
        </div>

        <dl className="dl cal-drawer-facts">
          <dt>Car</dt>
          <dd><span className="plate">{t.car.plate}</span> {t.car.name}</dd>
          {isPaymentTask(t) ? (
            <>
              <dt>Customer</dt>
              <dd>
                <Link to="/customers/$customerId" params={{ customerId: String(t.customer.id) }}>{t.customer.name}</Link>
                {t.customer.phone && <Contact phone={t.customer.phone} />}
              </dd>
            </>
          ) : t.car.renterName && (
            <>
              <dt>{t.type === 'contract' ? 'Customer' : 'Renter'}</dt>
              <dd>
                <Link to="/rentals/$rentalId" params={{ rentalId: String(t.car.rentalId) }}>{t.car.renterName}</Link>
                {t.car.renterPhone && <Contact phone={t.car.renterPhone} />}
              </dd>
            </>
          )}
        </dl>

        {isPaymentTask(t) && <PaymentActions task={t} onDone={() => ref.current?.close()} />}

        <div className="row tight wrap">
          <TaskLink task={t}>{t.type === 'rent' || t.type === 'contract' ? 'Open rental' : t.type === 'instalment' ? 'Open finance sale' : 'Open car'}</TaskLink>
          {t.date !== today && <ButtonLink variant="outline" size="sm" to="/calendar" search={dayLink}>Show day</ButtonLink>}
        </div>
      </div>
    </dialog>
  )
}

/**
 * In a payment's drawer: Record payment, always shown. A follow-up can also be
 * snoozed; a snoozed one unsnoozed. Each closes the drawer when done, since the
 * task moves or goes.
 */
function PaymentActions({ task: t, onDone }: { task: PaymentTask; onDone: () => void }) {
  const { today } = Route.useLoaderData()
  const router = useRouter()
  const snooze = useServerFn(snoozePayment)
  const unsnooze = useServerFn(clearSnooze)
  const recordRent = useServerFn(recordRentPayment)
  const recordInstalment = useServerFn(recordFinancePayment)
  const [snoozing, setSnoozing] = useState(false)
  const [until, setUntil] = useState(() => addDays(today, 1))
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const account = { type: t.type, id: t.accountId }
  const followUp = t.snoozedUntil == null && t.date === today && t.since != null

  const save = async () => {
    setBusy(true)
    setError(null)
    const res = await snooze({ data: { ...account, until, note } })
    if (!res.ok) {
      setError(res.error)
      setBusy(false)
      return
    }
    await router.invalidate()
    onDone()
  }
  const quick = [['Tomorrow', 1], ['3 days', 3], ['1 week', 7]] as const

  return (
    <div className="stack cal-actions">
      <section className="stack tight">
        <h3 className="cal-drawer-h">Record payment</h3>
        <QuickPayment
          task={t} today={today}
          record={(values) => t.type === 'rent'
            ? recordRent({ data: { id: t.accountId, values } })
            : recordInstalment({ data: { id: t.accountId, values } })}
          onDone={async () => {
            await router.invalidate()
            onDone()
          }}
        />
      </section>

      {followUp && (
        <section className="stack tight">
          <h3 className="cal-drawer-h">Follow up later</h3>
          {!snoozing ? (
            <div><button type="button" className="ghost small" onClick={() => setSnoozing(true)}>Snooze…</button></div>
          ) : (
            <form className="cal-snooze stack" onSubmit={(e) => { e.preventDefault(); void save() }}>
              <div className="row wrap tight">
                {quick.map(([label, days]) => (
                  <button key={days} type="button" className={`small${until === addDays(today, days) ? '' : ' ghost'}`} onClick={() => setUntil(addDays(today, days))}>
                    {label}
                  </button>
                ))}
                <input type="date" aria-label="Snooze until" value={until} min={addDays(today, 1)} onChange={(e) => setUntil(e.target.value)} required />
              </div>
              <input type="text" aria-label="Note" placeholder="Note, e.g. promised to pay Friday" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
              {error && <p className="field-error">{error}</p>}
              <div className="row tight">
                <button type="submit" className="small" disabled={busy}>{busy ? 'Snoozing…' : `Snooze until ${dayMonth.format(d(until))}`}</button>
                <button type="button" className="ghost small" disabled={busy} onClick={() => { setSnoozing(false); setError(null) }}>Cancel</button>
              </div>
            </form>
          )}
        </section>
      )}

      {t.snoozedUntil && (
        <div>
          <button type="button" className="ghost small" disabled={busy} onClick={async () => {
            setBusy(true)
            await unsnooze({ data: account })
            await router.invalidate()
            onDone()
          }}>Unsnooze</button>
        </div>
      )}
    </div>
  )
}

const methodOptions = labelOptions(methodLabel)

/**
 * One-tap payment: always the weekly Rent or the Instalment (the task's
 * `paymentCents`), dated today and by bank transfer unless changed. Odd
 * amounts and notes go through the full form on the Rental or Finance Sale.
 */
function QuickPayment({ task: t, today, record, onDone }: {
  task: PaymentTask
  today: string
  record: (values: RentPaymentValues) => Promise<{ ok: true } | { ok: false; errors: Record<string, string> }>
  onDone: () => Promise<void>
}) {
  const [paidOn, setPaidOn] = useState(today)
  const [method, setMethod] = useState<PaymentMethod>('bank_transfer')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      const res = await record({ paidOn, amount: t.paymentCents / 100, method, notes: null })
      if (!res.ok) {
        setError(Object.values(res.errors)[0] ?? 'Could not record the payment')
        return
      }
      await onDone()
    } catch {
      setError('Could not record the payment. Try again.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <form className="cal-pay stack" onSubmit={(e) => { e.preventDefault(); void submit() }}>
      <div className="row wrap tight">
        <input type="date" aria-label="Paid on" value={paidOn} max={today} onChange={(e) => setPaidOn(e.target.value)} required />
        <select aria-label="Method" value={method} onChange={(e) => setMethod(e.target.value as PaymentMethod)}>
          {methodOptions.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
      </div>
      {error && <p className="field-error">{error}</p>}
      <div>
        <button type="submit" className="small" disabled={busy || !paidOn}>
          {busy ? 'Recording…' : `Record ${formatMoney(t.paymentCents)} ${t.type === 'rent' ? 'rent' : 'instalment'}`}
        </button>
      </div>
    </form>
  )
}

function chipTitle(t: CalendarTask) {
  if (isPaymentTask(t)) {
    const state = t.snoozedUntil ? 'unpaid · snoozed' : t.overdue ? 'unpaid · overdue' : 'due'
    return `${typeLabel[t.type]} ${formatMoney(t.amountCents)} ${state} · ${t.customer.name} · ${t.car.plate} ${t.car.name}${t.snoozeNote ? ` · “${t.snoozeNote}”` : ''}`
  }
  return `${typeLabel[t.type]}${t.estimated ? ' (est.)' : ''}${t.overdue ? ' · overdue' : ''} · ${t.car.plate} ${t.car.name}${t.car.renterName ? ` · ${t.car.renterName}` : ''}`
}

/**
 * Whole Monday-start weeks covering the month. Days outside the month are
 * dimmed but still show their tasks. Each cell lists up to MONTH_CELL_MAX
 * compact items; the day number and "+N more" open the Day view.
 */
function MonthGrid({ date, from, to, today, tasks, dayLink, onSelect }: {
  date: string; from: string; to: string; today: string; tasks: CalendarTask[]
  dayLink: (day: string) => CalendarSearch
  onSelect: (t: CalendarTask) => void
}) {
  const { q } = Route.useSearch()
  const month = date.slice(0, 7)
  const inMonth = tasks.filter((t) => t.date.startsWith(month))
  return (
    <div className="cal-month" role="grid" aria-label={monthYear.format(d(date))}>
      {weekDates(from).map((day) => <div key={day} className="cal-month-wd muted small" role="columnheader">{weekday.format(d(day))}</div>)}
      {datesBetween(from, to).map((day) => {
        const dayTasks = tasks.filter((t) => t.date === day)
        const outside = !day.startsWith(month)
        const shown = dayTasks.slice(0, MONTH_CELL_MAX)
        const more = dayTasks.length - shown.length
        const cls = ['cal-cell', day === today && 'today', outside && 'outside', !dayTasks.length && 'empty', dayTasks.some((t) => t.overdue) && 'has-overdue'].filter(Boolean).join(' ')
        return (
          <section key={day} className={cls} role="gridcell" aria-label={longDay.format(d(day))}>
            <Link to="/calendar" search={dayLink(day)} activeProps={{}} className="cal-cell-head">
              <span className="cal-cell-num">{Number(day.slice(8))}</span>
              <span className="cal-cell-full muted small">{longDay.format(d(day))}</span>
            </Link>
            {shown.length > 0 && (
              <ul className="cal-chips">
                {shown.map((t) => (
                  <li key={selKey(t)}>
                    <button type="button" className={`cal-chip ${stateClass(t)}`} title={chipTitle(t)} onClick={() => onSelect(t)} aria-haspopup="dialog">
                      {isPaymentTask(t)
                        ? <>{t.snoozedUntil && '💤 '}<span className="plate">{t.car.plate}</span> {formatMoney(t.amountCents)}</>
                        : <>{typeLabel[t.type]}{t.estimated && '*'} <span className="plate">{t.car.plate}</span></>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {more > 0 && <Link to="/calendar" search={dayLink(day)} activeProps={{}} className="cal-more small">+{more} more</Link>}
          </section>
        )
      })}
      {inMonth.length === 0 && <div className="panel muted cal-month-empty">{q ? `Nothing matches “${q}” this month.` : 'Nothing due this month.'}</div>}
    </div>
  )
}
