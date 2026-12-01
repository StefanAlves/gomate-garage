/// <reference types="vite/client" />
import { HeadContent, Link, Outlet, Scripts, createRootRoute, useRouterState } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { getCurrentStaff } from '~/server/auth.functions'
import appCss from '~/styles.css?url'

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      { title: 'Garage' },
    ],
    links: [
      // GoMate typefaces: Montserrat (display) + Inter (body).
      { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
      { rel: 'preconnect', href: 'https://fonts.gstatic.com', crossOrigin: 'anonymous' },
      {
        rel: 'stylesheet',
        href: 'https://fonts.googleapis.com/css2?family=Montserrat:wght@600;700;800;900&family=Inter:wght@400;500;600;700&display=swap',
      },
      { rel: 'stylesheet', href: appCss },
      { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
    ],
  }),
  // Who's signed in, for the top bar. Fetched once per page load: signing in
  // or out is a full page load anyway.
  loader: () => getCurrentStaff(),
  staleTime: Infinity,
  shouldReload: false,
  shellComponent: RootDocument,
  component: RootLayout,
})

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  )
}

function RootLayout() {
  const staff = Route.useLoaderData()
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  // Narrow screens collapse the nav behind a toggle; it closes on navigation.
  const [menuOpen, setMenuOpen] = useState(false)
  useEffect(() => setMenuOpen(false), [pathname])
  useEffect(() => {
    if (!menuOpen) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [menuOpen])
  const loading = useRouterState({ select: (s) => s.isLoading })
  // Same page, new search params (filters, sort, page): dim the old results.
  const refreshing = useRouterState({
    select: (s) => s.isLoading && s.location.pathname === s.resolvedLocation?.pathname,
  })
  // The sign-in page has no navigation: nothing behind it is reachable yet.
  if (!staff) return <main><Outlet /></main>
  return (
    <>
      {loading && <div className="nav-progress" role="progressbar" aria-label="Loading" />}
      <header className={menuOpen ? 'topbar open' : 'topbar'}>
        <Link to="/" className="brand">Garage</Link>
        <button
          type="button"
          className="menu-toggle ghost"
          aria-expanded={menuOpen}
          aria-controls="main-nav"
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          onClick={() => setMenuOpen((o) => !o)}
        >
          <span aria-hidden="true" className="menu-icon" />
        </button>
        <nav id="main-nav">
          <Link to="/customers" activeProps={{ className: 'active' }}>Customers</Link>
          <Link to="/cars" activeProps={{ className: 'active' }}>Cars</Link>
          <Link to="/fleet" activeProps={{ className: 'active' }}>Fleet</Link>
          <Link to="/calendar" activeProps={{ className: 'active' }}>Calendar</Link>
        </nav>
        <form method="post" action="/api/logout" className="signed-in">
          <span className="muted small">{staff.name}</span>
          <button type="submit" className="ghost small">Sign out</button>
        </form>
      </header>
      <main aria-busy={refreshing || undefined}>
        <Outlet />
      </main>
    </>
  )
}
