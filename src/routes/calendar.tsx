import { Link, createFileRoute, stripSearchParams } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { CALENDAR_VIEWS, datesBetween, stepDate, weekDates, type CalendarTask, type CalendarView, type TaskType } from '~/lib/calendar'
import { calendarSearchDefaults, calendarSearchSchema } from '~/lib/schemas'
import { whatsappUrl } from '~/lib/format'
import { getCalendar } from '~/server/calendar.functions'
import { Link as ButtonLink } from '~/components/ui/link'

export const Route = createFileRoute('/calendar')({
  validateSearch: calendarSearchSchema,
  search: { middlewares: [stripSearchParams(calendarSearchDefaults)] },
  pendingMs: Infinity, // keep the current view on screen while the next one loads
  // Opening or closing the overdue panel needs no reload: every overdue task comes with any view.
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

const typeLabel: Record<TaskType, string> = { rego: 'Rego', service: 'Service', transmission: 'Transmission' }
const viewLabel: Record<CalendarView, string> = { day: 'Day', week: 'Week', month: 'Month' }
/** Tasks shown in a month cell before the rest fold into "+N more". */
const MONTH_CELL_MAX = 3

function Calendar() {
  const { view, overdue: panelOpen } = Route.useSearch()
  const { today, date, from, to, tasks, overdue } = Route.useLoaderData()

  const title = view === 'day' ? longDay.format(d(date))
    : view === 'week' ? `${dayMonth.format(d(from))} – ${dayMonthYear.format(d(to))}`
    : monthYear.format(d(date))
  const nav = (target: string, v: CalendarView = view, open = panelOpen) => ({ view: v, date: target === today ? undefined : target, overdue: open })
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
        <div className="row tight">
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
            <TaskItem key={`${t.type}-${t.car.id}`} task={t}>
              <div className="small row wrap tight">
                <span className="urgent">{overdueLabel(t, today)}</span>
                <Link to="/calendar" search={nav(t.date, 'day')} activeProps={{}}>Show on calendar</Link>
              </div>
            </TaskItem>
          ))}
        </ul>
      </aside>
    )}
    </div>
  )
}

/** "Due 19 Nov 2026 · 11 days ago", or "Past its km due" for one placed on today with no pace. */
function overdueLabel(t: CalendarTask, today: string) {
  const days = Math.round((d(today).getTime() - d(t.date).getTime()) / 86_400_000)
  if (days <= 0) return t.estimated ? 'Past its km due' : 'Due today'
  return `Due ${dayMonthYear.format(d(t.date))} · ${days === 1 ? '1 day' : `${days} days`} ago${t.estimated ? ' (est.)' : ''}`
}

function TaskList({ tasks }: { tasks: CalendarTask[] }) {
  return (
    <ul className="cal-tasks">
      {tasks.map((t) => <TaskItem key={`${t.type}-${t.car.id}`} task={t} />)}
    </ul>
  )
}

function TaskItem({ task: t, children }: { task: CalendarTask; children?: ReactNode }) {
  const wa = t.car.renterPhone ? whatsappUrl(t.car.renterPhone) : null
  return (
    <li className={`panel cal-task type-${t.type}${t.overdue ? ' overdue' : ''}`}>
      <Link to="/cars/$carId" params={{ carId: String(t.car.id) }} search={t.type === 'service' ? { tab: 'maintenance' } : {}}>
        <strong>{typeLabel[t.type]}</strong>
        {t.estimated && <span className="muted small" title="Projected from the car's recent km per day"> est.</span>}
        {t.overdue && <span className="urgent small cal-overdue-tag"> · overdue</span>}
        <div><span className="plate">{t.car.plate}</span> <span className="small">{t.car.name}</span></div>
      </Link>
      {t.car.renterName && (
        <div className="small">
          <Link to="/rentals/$rentalId" params={{ rentalId: String(t.car.rentalId) }}>{t.car.renterName}</Link>
          {t.car.renterPhone && <> · <a href={`tel:${t.car.renterPhone}`}>{t.car.renterPhone}</a></>}
          {wa && <> · <a href={wa} target="_blank" rel="noreferrer">WhatsApp</a></>}
        </div>
      )}
      {children}
    </li>
  )
}

/**
 * Whole Monday-start weeks covering the month. Days outside the month are
 * dimmed but still show their tasks. Each cell lists up to MONTH_CELL_MAX
 * compact items; the day number and "+N more" open the Day view.
 */
function MonthGrid({ date, from, to, today, tasks, dayLink }: {
  date: string; from: string; to: string; today: string; tasks: CalendarTask[]
  dayLink: (day: string) => { view: CalendarView; date: string | undefined }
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
                  <li key={`${t.type}-${t.car.id}`}>
                    <Link
                      to="/cars/$carId" params={{ carId: String(t.car.id) }} search={t.type === 'service' ? { tab: 'maintenance' } : {}}
                      className={`cal-chip type-${t.type}${t.overdue ? ' overdue' : ''}`}
                      title={`${typeLabel[t.type]}${t.estimated ? ' (est.)' : ''}${t.overdue ? ' · overdue' : ''} · ${t.car.plate} ${t.car.name}${t.car.renterName ? ` · ${t.car.renterName}` : ''}`}
                    >
                      {typeLabel[t.type]}{t.estimated && '*'} <span className="plate">{t.car.plate}</span>
                    </Link>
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
