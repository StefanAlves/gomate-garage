import { Link, createFileRoute, stripSearchParams, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState, type ReactNode } from 'react'
import {
  CALENDAR_VIEWS, datesBetween, isPaymentTask, isUpcomingPayment, overdueSince, stepDate, taskKey, weekDates,
  type CalendarTask, type CalendarView, type PaymentTask, type TaskType,
} from '~/lib/calendar'
import { addDays } from '~/lib/period'
import { calendarSearchDefaults, calendarSearchSchema, type PaymentMethod, type RentPaymentValues } from '~/lib/schemas'
import { formatMoney, labelOptions, methodLabel, whatsappUrl } from '~/lib/format'
import { clearSnooze, getCalendar, snoozePayment } from '~/server/calendar.functions'
import { recordFinancePayment } from '~/server/finance.functions'
import { recordRentPayment } from '~/server/rentals.functions'
import { Link as ButtonLink } from '~/components/ui/link'

export const Route = createFileRoute('/calendar')({
  validateSearch: calendarSearchSchema,
  search: { middlewares: [stripSearchParams(calendarSearchDefaults)] },
  pendingMs: Infinity, // keep the current view on screen while the next one loads
  // Opening or closing the overdue panel, or showing upcoming payments, needs no
  // reload: every overdue task and every payment in range comes with any view.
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

const typeLabel: Record<TaskType, string> = { rego: 'Rego', service: 'Service', transmission: 'Transmission', rent: 'Rent', instalment: 'Instalment' }
const viewLabel: Record<CalendarView, string> = { day: 'Day', week: 'Week', month: 'Month' }
/** Tasks shown in a month cell before the rest fold into "+N more". */
const MONTH_CELL_MAX = 3

function Calendar() {
  const { view, overdue: panelOpen, upcoming } = Route.useSearch()
  const { today, date, from, to, tasks: all, overdue } = Route.useLoaderData()
  const tasks = upcoming ? all : all.filter((t) => !isUpcomingPayment(t, today))

  const title = view === 'day' ? longDay.format(d(date))
    : view === 'week' ? `${dayMonth.format(d(from))} – ${dayMonthYear.format(d(to))}`
    : monthYear.format(d(date))
  const nav = (target: string, v: CalendarView = view, open = panelOpen, up = upcoming) =>
    ({ view: v, date: target === today ? undefined : target, overdue: open, upcoming: up })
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
              className={`badge urgent cal-overdue-toggle${showPanel ? ' open' : ''}`}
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
        <div className="row tight wrap">
          <Link
            to="/calendar" search={nav(date, view, panelOpen, !upcoming)} activeProps={{}} replace
            className={`cal-filter${upcoming ? ' on' : ''}`} role="switch" aria-checked={upcoming}
            title="Rent and Instalments on their due dates. Follow-ups for unpaid ones always show."
          >
            <span aria-hidden="true" className="cal-filter-box">{upcoming ? '✓' : ''}</span> Upcoming payments
          </Link>
          <ButtonLink variant="outline" size="sm" to="/calendar" search={nav(stepDate(view, date, -1))} aria-label={`Previous ${view}`}>‹</ButtonLink>
          <ButtonLink variant="outline" size="sm" to="/calendar" search={nav(today)}>Today</ButtonLink>
          <ButtonLink variant="outline" size="sm" to="/calendar" search={nav(stepDate(view, date, 1))} aria-label={`Next ${view}`}>›</ButtonLink>
        </div>
      </div>

      {view === 'day' ? (
        tasks.length === 0 ? <div className="panel muted">Nothing due on this day.</div> : <TaskList tasks={tasks} />
      ) : view === 'week' ? (
        <div className="cal-week">
          {weekDates(from).map((day) => {
            const dayTasks = tasks.filter((t) => t.date === day)
            return (
              <section key={day} className={`cal-day${day === today ? ' today' : ''}${dayTasks.length ? '' : ' empty'}`} aria-label={longDay.format(d(day))}>
                <Link to="/calendar" search={nav(day, 'day')} activeProps={{}} className="cal-day-head">
                  <span className="muted small">{weekday.format(d(day))}</span> {dayMonth.format(d(day))}
                </Link>
                {dayTasks.length ? <TaskList tasks={dayTasks} /> : <p className="muted small">—</p>}
              </section>
            )
          })}
          {tasks.length === 0 && <div className="panel muted cal-week-empty">Nothing due this week.</div>}
        </div>
      ) : (
        <MonthGrid date={date} from={from} to={to} today={today} tasks={tasks} dayLink={(day) => nav(day, 'day')} />
      )}
    </div>
    {showPanel && (
      <aside id="cal-overdue" className="cal-overdue stack" aria-label="Overdue tasks">
        <div className="row between">
          <h2 className="cal-title">Overdue <span className="muted small">({overdue.length})</span></h2>
          <ButtonLink variant="outline" size="sm" to="/calendar" search={nav(date, view, false)} aria-label="Close overdue tasks">✕</ButtonLink>
        </div>
        <p className="muted small">As of today, oldest first.</p>
        <ul className="cal-tasks">
          {overdue.map((t) => (
            <TaskItem key={taskKey(t)} task={t}>
              {!isPaymentTask(t) && (
                <div className="small row wrap tight">
                  <span className="urgent">{overdueLabel(t, today)}</span>
                  <Link to="/calendar" search={nav(t.date, 'day')} activeProps={{}}>Show on calendar</Link>
                </div>
              )}
            </TaskItem>
          ))}
        </ul>
      </aside>
    )}
    </div>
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

function TaskList({ tasks }: { tasks: CalendarTask[] }) {
  return (
    <ul className="cal-tasks">
      {tasks.map((t) => <TaskItem key={taskKey(t)} task={t} />)}
    </ul>
  )
}

/** Where a task gets done: the Car's page for car work, the Rental or Finance Sale for a payment. */
function TaskLink({ task: t, className, title, children }: { task: CalendarTask; className?: string; title?: string; children: ReactNode }) {
  if (t.type === 'rent') return <Link to="/rentals/$rentalId" params={{ rentalId: String(t.accountId) }} className={className} title={title}>{children}</Link>
  if (t.type === 'instalment') return <Link to="/finance-sales/$saleId" params={{ saleId: String(t.accountId) }} className={className} title={title}>{children}</Link>
  return (
    <Link to="/cars/$carId" params={{ carId: String(t.car.id) }} search={t.type === 'service' ? { tab: 'maintenance' } : {}} className={className} title={title}>
      {children}
    </Link>
  )
}

function Contact({ phone }: { phone: string }) {
  const wa = whatsappUrl(phone)
  return <> · <a href={`tel:${phone}`}>{phone}</a>{wa && <> · <a href={wa} target="_blank" rel="noreferrer">WhatsApp</a></>}</>
}

function TaskItem({ task: t, children }: { task: CalendarTask; children?: ReactNode }) {
  return (
    <li className={`panel cal-task type-${t.type}${t.overdue ? ' overdue' : ''}${isPaymentTask(t) && t.snoozedUntil ? ' snoozed' : ''}`}>
      <TaskLink task={t}>
        <strong>{typeLabel[t.type]}</strong>
        {isPaymentTask(t) && <> <span className="num">{formatMoney(t.amountCents)}</span> {t.overdue || t.snoozedUntil ? 'unpaid' : 'due'}</>}
        {t.estimated && <span className="muted small" title="Projected from the car's recent km per day"> est.</span>}
        {t.overdue && <span className="urgent small cal-overdue-tag"> · overdue</span>}
        <div><span className="plate">{t.car.plate}</span> <span className="small">{t.car.name}</span></div>
      </TaskLink>
      {isPaymentTask(t) ? (
        <div className="small">
          <Link to="/customers/$customerId" params={{ customerId: String(t.customer.id) }}>{t.customer.name}</Link>
          {t.customer.phone && <Contact phone={t.customer.phone} />}
        </div>
      ) : t.car.renterName && (
        <div className="small">
          <Link to="/rentals/$rentalId" params={{ rentalId: String(t.car.rentalId) }}>{t.car.renterName}</Link>
          {t.car.renterPhone && <Contact phone={t.car.renterPhone} />}
        </div>
      )}
      {isPaymentTask(t) && <FollowUp task={t} />}
      {children}
    </li>
  )
}

/**
 * Under every payment task: Record payment. Under a follow-up, also how long
 * it's been unpaid and Snooze; under a snoozed one, until when, the note, and
 * Unsnooze.
 */
function FollowUp({ task: t }: { task: PaymentTask }) {
  const { today } = Route.useLoaderData()
  const router = useRouter()
  const snooze = useServerFn(snoozePayment)
  const unsnooze = useServerFn(clearSnooze)
  const recordRent = useServerFn(recordRentPayment)
  const recordInstalment = useServerFn(recordFinancePayment)
  const [open, setOpen] = useState<'pay' | 'snooze' | null>(null)
  const [until, setUntil] = useState(() => addDays(today, 1))
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const account = { type: t.type, id: t.accountId }
  const followUp = t.snoozedUntil == null && t.date === today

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
    setBusy(false)
    setOpen(null)
    setNote('')
  }
  const quick = [['Tomorrow', 1], ['3 days', 3], ['1 week', 7]] as const
  const toggle = (which: 'pay' | 'snooze') => () => { setOpen(open === which ? null : which); setError(null) }

  return (
    <div className="small stack cal-follow-up">
      {t.snoozedUntil && (
        <span className="muted">
          💤 Snoozed until {dayMonthYear.format(d(t.snoozedUntil))}{t.snoozeNote && <> · “{t.snoozeNote}”</>}
          {t.since && <> · unpaid since {dayMonthYear.format(d(t.since))}</>}
        </span>
      )}
      {followUp && t.since && <span className="urgent">{overdueLabel(t, today)}</span>}
      <div className="row wrap tight">
        <button type="button" className={`small${open === 'pay' ? '' : ' ghost'}`} onClick={toggle('pay')} aria-expanded={open === 'pay'}>Record payment</button>
        {followUp && <button type="button" className={`small${open === 'snooze' ? '' : ' ghost'}`} onClick={toggle('snooze')} aria-expanded={open === 'snooze'}>Snooze…</button>}
        {t.snoozedUntil && (
          <button type="button" className="ghost small" disabled={busy} onClick={async () => {
            setBusy(true)
            await unsnooze({ data: account })
            await router.invalidate()
            setBusy(false)
          }}>Unsnooze</button>
        )}
      </div>
      {open === 'pay' && (
        <QuickPayment
          task={t} today={today}
          record={(values) => t.type === 'rent'
            ? recordRent({ data: { id: t.accountId, values } })
            : recordInstalment({ data: { id: t.accountId, values } })}
          onDone={async () => {
            setOpen(null)
            await router.invalidate()
          }}
          onCancel={() => setOpen(null)}
        />
      )}
      {open === 'snooze' && (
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
          {error && <p className="urgent">{error}</p>}
          <div className="row tight">
            <button type="submit" className="small" disabled={busy}>{busy ? 'Snoozing…' : `Snooze until ${dayMonth.format(d(until))}`}</button>
            <button type="button" className="ghost small" disabled={busy} onClick={() => { setOpen(null); setError(null) }}>Cancel</button>
          </div>
        </form>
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
function QuickPayment({ task: t, today, record, onDone, onCancel }: {
  task: PaymentTask
  today: string
  record: (values: RentPaymentValues) => Promise<{ ok: true } | { ok: false; errors: Record<string, string> }>
  onDone: () => Promise<void>
  onCancel: () => void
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
      {error && <p className="urgent">{error}</p>}
      <div className="row tight">
        <button type="submit" className="small" disabled={busy || !paidOn}>
          {busy ? 'Recording…' : `Record ${formatMoney(t.paymentCents)} ${t.type === 'rent' ? 'rent' : 'instalment'}`}
        </button>
        <button type="button" className="ghost small" disabled={busy} onClick={onCancel}>Cancel</button>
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
function MonthGrid({ date, from, to, today, tasks, dayLink }: {
  date: string; from: string; to: string; today: string; tasks: CalendarTask[]
  dayLink: (day: string) => { view: CalendarView; date: string | undefined; overdue: boolean; upcoming: boolean }
}) {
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
                  <li key={taskKey(t)}>
                    <TaskLink task={t} className={`cal-chip type-${t.type}${t.overdue ? ' overdue' : ''}${isPaymentTask(t) && t.snoozedUntil ? ' snoozed' : ''}`} title={chipTitle(t)}>
                      {isPaymentTask(t) && t.snoozedUntil && '💤 '}{typeLabel[t.type]}{t.estimated && '*'} <span className="plate">{t.car.plate}</span>
                    </TaskLink>
                  </li>
                ))}
              </ul>
            )}
            {more > 0 && <Link to="/calendar" search={dayLink(day)} activeProps={{}} className="cal-more small">+{more} more</Link>}
          </section>
        )
      })}
      {inMonth.length === 0 && <div className="panel muted cal-month-empty">Nothing due this month.</div>}
    </div>
  )
}
