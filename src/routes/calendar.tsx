import { Link, createFileRoute, stripSearchParams } from '@tanstack/react-router'
import { stepDate, weekDates, type CalendarTask, type CalendarView, type TaskType } from '~/lib/calendar'
import { calendarSearchDefaults, calendarSearchSchema } from '~/lib/schemas'
import { whatsappUrl } from '~/lib/format'
import { getCalendar } from '~/server/calendar.functions'
import { Link as ButtonLink } from '~/components/ui/link'

export const Route = createFileRoute('/calendar')({
  validateSearch: calendarSearchSchema,
  search: { middlewares: [stripSearchParams(calendarSearchDefaults)] },
  pendingMs: Infinity, // keep the current day on screen while the next one loads
  loaderDeps: ({ search }) => search,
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
const d = (iso: string) => new Date(`${iso}T00:00:00Z`)

const typeLabel: Record<TaskType, string> = { rego: 'Rego', service: 'Service', transmission: 'Transmission' }

function Calendar() {
  const { view } = Route.useSearch()
  const { today, date, from, to, tasks, overdue } = Route.useLoaderData()

  const title = view === 'day' ? longDay.format(d(date)) : `${dayMonth.format(d(from))} – ${dayMonthYear.format(d(to))}`
  const nav = (target: string, v: CalendarView = view) => ({ view: v, date: target === today ? undefined : target })

  return (
    <div className="stack">
      <div className="row between wrap">
        <div className="row wrap">
          <h1>Calendar</h1>
          {overdue > 0 && <span className="badge urgent" title="Tasks overdue as of today">⚠ {overdue} overdue</span>}
        </div>
        <nav className="segmented" aria-label="View">
          {(['day', 'week'] as const).map((v) => (
            <Link key={v} to="/calendar" search={nav(date, v)} activeProps={{}} className={v === view ? 'active' : undefined}>
              {v === 'day' ? 'Day' : 'Week'}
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
      ) : (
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
      )}
    </div>
  )
}

function TaskList({ tasks }: { tasks: CalendarTask[] }) {
  return (
    <ul className="cal-tasks">
      {tasks.map((t) => <TaskItem key={`${t.type}-${t.car.id}`} task={t} />)}
    </ul>
  )
}

function TaskItem({ task: t }: { task: CalendarTask }) {
  const wa = t.car.renterPhone ? whatsappUrl(t.car.renterPhone) : null
  return (
    <li className={`panel cal-task type-${t.type}${t.overdue ? ' overdue' : ''}`}>
      <Link to="/cars/$carId" params={{ carId: String(t.car.id) }} search={t.type === 'service' ? { tab: 'maintenance' } : {}}>
        <strong>{typeLabel[t.type]}</strong>
        {t.estimated && <span className="muted small" title="Projected from the car's recent km per day"> est.</span>}
        {t.overdue && <span className="urgent small"> · overdue</span>}
        <div><span className="plate">{t.car.plate}</span> <span className="small">{t.car.name}</span></div>
      </Link>
      {t.car.renterName && (
        <div className="small">
          <Link to="/rentals/$rentalId" params={{ rentalId: String(t.car.rentalId) }}>{t.car.renterName}</Link>
          {t.car.renterPhone && <> · <a href={`tel:${t.car.renterPhone}`}>{t.car.renterPhone}</a></>}
          {wa && <> · <a href={wa} target="_blank" rel="noreferrer">WhatsApp</a></>}
        </div>
      )}
    </li>
  )
}
