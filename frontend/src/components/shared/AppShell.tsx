'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { usePathname, useRouter } from 'next/navigation'
import { usePorCerrarConteo } from '@/hooks/usePorCerrarConteo'
import {
  LayoutDashboard,
  CalendarDays,
  Users,
  FileText,
  LogOut,
  Menu,
  X,
  ChevronRight,
  ChevronDown,
  Receipt,
  Settings2,
  Stethoscope,
  ClipboardList,
  Wallet,
  Building2,
  PieChart,
  HelpCircle,
  Package,
  Truck,
  ShoppingCart,
  Layers,
  ShoppingBag,
  Tag,
  Briefcase,
  PhoneCall,
  BarChart3,
} from 'lucide-react'

import { useAuthStore } from '@/store/authStore'
import { useSuperadminClinicaStore } from '@/store/superadminClinicaStore'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { cn } from '@/lib/utils'
import { NavigationProgress } from './NavigationProgress'
import { ImpersonationBanner } from './ImpersonationBanner'
import { AvisoSoloLecturaDialog, BienvenidaPruebaDialog, CuentaSuspendida, RUTA_PAGAR, SuscripcionBanner, useCuentaSuspendida } from './SuscripcionAviso'
import { ThemeApplier } from './ThemeApplier'
import { ConfirmarNumeroCliniqDialog } from './ConfirmarNumeroCliniqDialog'
import { AvisoAutorizacionesPrecio } from './AvisoAutorizacionesPrecio'
import { hasPermission, canAccess, isSuperAdmin, PERM } from '@/lib/permissions'
import { puedeEntrarAConfiguracion } from '@/components/configuracion/navegacion'
import { resolveMediaUrl } from '@/lib/utils/media'
import type { AuthUser } from '@/types/auth'

type NavItem = { href: string; label: string; icon: React.ElementType; badge?: number }
type NavGroup = { section: string; items: NavItem[]; icon: React.ElementType }
type NavEntry = NavItem | NavGroup

// Definición de todos los items de nav con su clave de permiso requerida.
// items sin permission se muestran siempre (ej: perfil, no aplica aquí).
const NAV = {
  dashboard:      { href: '/dashboard',      label: 'Dashboard',       icon: LayoutDashboard, perm: PERM.REPORTES_VER          },
  atenciones:     { href: '/atenciones',     label: 'Atenciones',      icon: Stethoscope,     perm: PERM.HISTORIA_NOTAS_CREAR  },
  agenda:         { href: '/agenda',         label: 'Agenda',          icon: CalendarDays,    perm: PERM.AGENDA_VER            },
  pacientes:      { href: '/pacientes',      label: 'Pacientes',       icon: Users,           perm: PERM.PACIENTES_VER         },
  reportes:       { href: '/reportes',       label: 'Reportes',        icon: BarChart3,       perm: PERM.REPORTES_VER          },
  catalogo:       { href: '/catalogo',       label: 'Catálogo',        icon: Layers,          perm: PERM.SERVICIOS_VER         },
  // Bandeja diaria ("Para hoy") y embudo de interesados.
  seguimiento:    { href: '/seguimiento',    label: 'Seguimiento',     icon: PhoneCall,       perm: PERM.SEGUIMIENTO_VER       },
  cotizaciones:   { href: '/cotizaciones',   label: 'Cotizaciones',    icon: ClipboardList,   perm: PERM.COTIZACIONES_VER      },
  // Ventas = cotizaciones aceptadas: mismo permiso, nadie pierde acceso.
  ventas:         { href: '/ventas',         label: 'Ventas',          icon: ShoppingBag,     perm: PERM.COTIZACIONES_VER      },
  cartera:        { href: '/cartera',        label: 'Cartera',         icon: Wallet,          perm: PERM.CARTERA_VER           },
  consentimientos:{ href: '/consentimientos',label: 'Consentimientos', icon: FileText,        perm: PERM.CONSENTIMIENTOS_VER   },
  cobros:         { href: '/ingresos',       label: 'Ingresos',        icon: Receipt,         perm: PERM.COBROS_VER            },
  resultados:     { href: '/resultados',     label: 'Resultados',      icon: PieChart,        perm: PERM.REPORTES_VER_FINANCIEROS },
  // El modelo sigue siendo Campana; en pantalla son promociones de precio
  // ("Campañas" queda para los envíos por WhatsApp, docs/plan-funnel-comercial.md).
  campanas:       { href: '/configuracion/campanas', label: 'Promociones', icon: Tag,         perm: PERM.CAMPANAS_GESTIONAR    },
  insumos:        { href: '/inventario',     label: 'Insumos',         icon: Package,         perm: PERM.INVENTARIO_VER        },
  compras:        { href: '/compras', label: 'Compras',    icon: ShoppingCart,    perm: PERM.PROVEEDORES_ORDENES_VER },
  proveedores:    { href: '/proveedores',    label: 'Proveedores',     icon: Truck,           perm: PERM.PROVEEDORES_VER       },
  configuracion:  { href: '/configuracion',  label: 'Configuración',   icon: Settings2,       perm: PERM.CLINICAS_EDITAR       },
}

function allow(user: AuthUser | null, item: typeof NAV[keyof typeof NAV]): boolean {
  if (item.href === '/dashboard')     return canAccess.dashboard(user)
  if (item.href === '/atenciones')    return canAccess.atenciones(user)
  if (item.href === '/configuracion') return puedeEntrarAConfiguracion(user)
  // Con solo "ver cobros", Resultados redirigía a Ingresos, que ya está en el
  // menú: dos entradas a la misma pantalla (QA-11).
  if (item.href === '/resultados') {
    return canAccess.resultadosPyL(user)
      || hasPermission(user, PERM.CAJA_GASTOS_VER)
      || hasPermission(user, PERM.CAJA_CIERRE_VER)
  }
  return hasPermission(user, item.perm)
}

// La bandeja de autorizaciones de precio no va en el menú (lo recargaba): se entra
// desde el aviso del dashboard y el botón de Cotizaciones.
function buildNav(user: AuthUser | null, badges: Record<string, number> = {}): NavEntry[] {
  const n = NAV
  const vis = (item: typeof NAV[keyof typeof NAV]) => allow(user, item)
  const conBadge = (item: NavItem): NavItem => (badges[item.href] ? { ...item, badge: badges[item.href] } : item)

  const atencionItems: NavItem[] = [n.atenciones, n.agenda, n.pacientes, n.reportes].filter(vis).map(conBadge)
  const comercialItems: NavItem[] = [n.seguimiento, n.cotizaciones, n.ventas, n.catalogo, n.campanas].filter(vis)
  const insumosItems: NavItem[]  = [n.insumos, n.compras, n.proveedores].filter(vis)
  const finanzasItems: NavItem[] = [n.resultados, n.cobros, n.cartera].filter(vis)

  const entries: NavEntry[] = []

  // La gestión de plataforma (clínicas, planes, usuarios internos) vive en
  // /console, fuera de este sidebar — ver AuthGuard/defaultRoute.

  if (vis(n.dashboard))  entries.push(n.dashboard)
  if (atencionItems.length) entries.push({ section: 'Atención', items: atencionItems, icon: Stethoscope })
  if (comercialItems.length) entries.push({ section: 'Comercial', items: comercialItems, icon: Briefcase })
  if (insumosItems.length)  entries.push({ section: 'Insumos',  items: insumosItems,  icon: Package     })
  if (finanzasItems.length) entries.push({ section: 'Finanzas', items: finanzasItems, icon: Wallet      })
  if (vis(n.configuracion)) entries.push(n.configuracion)

  return entries
}

// Con muchos permisos el sidebar se satura (roles admin llegan a 12+ items) —
// a partir de este umbral se agrupa por sección en un acordeón de un solo
// panel abierto, en vez de listar todo siempre expandido.
const COLLAPSE_THRESHOLD = 7

function countItems(entries: NavEntry[]): number {
  return entries.reduce((n, e) => n + ('section' in e ? e.items.length : 1), 0)
}

function isItemActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(href + '/')
}

function activeSection(entries: NavEntry[], pathname: string): string | null {
  for (const e of entries) {
    if ('section' in e && e.items.some((item) => isItemActive(pathname, item.href))) {
      return e.section
    }
  }
  return null
}

function NavBadge({ value }: { value?: number }) {
  if (!value) return null
  return (
    <span
      className="ml-auto inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-rose-500 px-1.5 text-[10px] font-bold leading-5 text-white tabular-nums"
      aria-label={`${value} pendientes`}
    >
      {value > 99 ? '99+' : value}
    </span>
  )
}

function NavLink({ href, label, icon: Icon, onClose, compact, badge }: NavItem & { onClose?: () => void; compact?: boolean }) {
  const pathname = usePathname()
  const active = pathname === href || pathname.startsWith(href + '/')

  if (compact) {
    return (
      <Link
        href={href}
        onClick={onClose}
        className={cn(
          'flex items-center rounded-lg pl-2 pr-2.5 py-1.5 text-sm font-medium transition-colors duration-150',
          active ? 'bg-white/[0.08] text-white' : 'text-white/60 hover:bg-white/[0.05] hover:text-white/90'
        )}
      >
        {label}
        <NavBadge value={badge} />
      </Link>
    )
  }

  return (
    <Link
      href={href}
      onClick={onClose}
      className={cn(
        'flex items-center gap-2.5 rounded-lg pl-2 pr-2.5 py-2 text-sm font-medium transition-all duration-150 group',
        active ? 'bg-white/[0.08] text-white' : 'text-white/60 hover:bg-white/[0.05] hover:text-white/90'
      )}
    >
      <div className={cn(
        'flex items-center justify-center h-7 w-7 rounded-md shrink-0 transition-all duration-150',
        active ? 'bg-rose-500/25 ring-1 ring-rose-400/20' : 'group-hover:bg-white/[0.05]'
      )}>
        <Icon className={cn(
          'h-3.5 w-3.5 transition-colors duration-150',
          active ? 'text-rose-300' : 'text-white/50 group-hover:text-white/80'
        )} />
      </div>
      <span className="flex-1">{label}</span>
      <NavBadge value={badge} />
    </Link>
  )
}

function NavGroupHeader({
  section, icon: Icon, open, active, onToggle, badge,
}: { section: string; icon: React.ElementType; open: boolean; active: boolean; onToggle: () => void; badge?: number }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={cn(
        'flex w-full items-center gap-2.5 rounded-lg pl-2 pr-2.5 py-2 text-sm font-medium transition-all duration-150 group',
        active ? 'text-white' : 'text-white/60 hover:bg-white/[0.05] hover:text-white/90'
      )}
    >
      <div className={cn(
        'flex items-center justify-center h-7 w-7 rounded-md shrink-0 transition-all duration-150',
        active ? 'bg-rose-500/25 ring-1 ring-rose-400/20' : 'group-hover:bg-white/[0.05]'
      )}>
        <Icon className={cn(
          'h-3.5 w-3.5 transition-colors duration-150',
          active ? 'text-rose-300' : 'text-white/50 group-hover:text-white/80'
        )} />
      </div>
      <span className="flex-1 text-left">{section}</span>
      {!open && <NavBadge value={badge} />}
      <ChevronDown className={cn('h-3.5 w-3.5 text-white/30 transition-transform duration-200', open && 'rotate-180')} />
    </button>
  )
}

function Sidebar({ onClose }: { onClose?: () => void }) {
  const { user, logout } = useAuthStore()
  const { clinicaActiva, _hydrated: clinicaHydrated } = useSuperadminClinicaStore()
  const router = useRouter()
  const pathname = usePathname()

  // Atenciones lleva lo que espera en Por cerrar.
  const { total: porCerrar } = usePorCerrarConteo()
  const allEntries = buildNav(user, { '/atenciones': porCerrar })
  const showAyuda = canAccess.ayudaCentro(user)
  const collapseSections = countItems(allEntries) + (showAyuda ? 1 : 0) > COLLAPSE_THRESHOLD

  const [openSection, setOpenSection] = useState<string | null>(null)

  useEffect(() => {
    if (collapseSections) setOpenSection(activeSection(allEntries, pathname))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, collapseSections])

  const toggleSection = (section: string) => {
    setOpenSection((cur) => (cur === section ? null : section))
  }

  const initials = user
    ? `${user.first_name?.[0] ?? ''}${user.last_name?.[0] ?? ''}`.toUpperCase()
    : '?'

  const rolLabel = user?.role_nombre ?? user?.rol ?? ''

  const handleLogout = async () => {
    await logout()
    router.replace('/login')
  }

  return (
    <div className="flex flex-col h-full relative overflow-hidden">

      {/* Glow top */}
      <div aria-hidden className="pointer-events-none absolute -top-16 -right-16 h-56 w-56 rounded-full"
        style={{ background: 'radial-gradient(circle, hsla(334,72%,60%,0.16) 0%, transparent 65%)' }} />
      {/* Glow bottom */}
      <div aria-hidden className="pointer-events-none absolute bottom-24 -left-12 h-40 w-40 rounded-full"
        style={{ background: 'radial-gradient(circle, hsla(334,60%,55%,0.08) 0%, transparent 70%)' }} />

      {/* ── Logo ── */}
      <div className="relative flex items-center justify-center shrink-0 px-5 pt-5 pb-4">
        <Image src="/brand/cliniq-logo-on-dark.svg" alt="CliniQ" width={128} height={40} className="h-auto w-[128px] object-contain" />
        {onClose && (
          <button onClick={onClose} className="absolute right-5 text-white/30 hover:text-white/70 lg:hidden transition-colors">
            <X className="h-4.5 w-4.5" />
          </button>
        )}
      </div>

      {/* ── Clínica pill ── */}
      {(isSuperAdmin(user) ? (clinicaHydrated && clinicaActiva?.nombre) : user?.clinica_nombre) && (
        <div className="px-4 pb-4 shrink-0">
          <div className="flex items-center gap-2 rounded-lg bg-white/[0.05] border border-white/[0.06] px-3 py-2">
            <div className="h-1.5 w-1.5 rounded-full bg-rose-400/70 shrink-0" />
            <p className="text-xs text-white/50 truncate font-medium">
              {isSuperAdmin(user) ? clinicaActiva?.nombre : user?.clinica_nombre}
            </p>
          </div>
        </div>
      )}

      <div className="mx-4 h-px bg-gradient-to-r from-transparent via-white/[0.08] to-transparent shrink-0" />

      {/* ── Nav ── */}
      <nav className={cn('sidebar-nav flex-1 overflow-y-auto pl-2 pr-3 py-3', collapseSections ? 'space-y-0.5' : 'space-y-4')}>
        {allEntries.map((entry) => {
          if ('section' in entry) {
            if (collapseSections) {
              const open = openSection === entry.section
              const sectionActive = entry.items.some((item) => isItemActive(pathname, item.href))
              return (
                <div key={entry.section}>
                  <NavGroupHeader
                    section={entry.section}
                    icon={entry.icon}
                    open={open}
                    active={sectionActive}
                    onToggle={() => toggleSection(entry.section)}
                    badge={entry.items.reduce((n, item) => n + (item.badge ?? 0), 0)}
                  />
                  {open && (
                    <div className="space-y-0.5 py-0.5 pl-9 pr-1">
                      {entry.items.map((item) => (
                        <NavLink key={item.href} {...item} onClose={onClose} compact />
                      ))}
                    </div>
                  )}
                </div>
              )
            }
            return (
              <div key={entry.section}>
                <p className="pl-2 pr-2.5 pb-1.5 text-[10px] text-white/35 uppercase tracking-[0.12em] font-semibold">
                  {entry.section}
                </p>
                <div className="space-y-0.5">
                  {entry.items.map((item) => (
                    <NavLink key={item.href} {...item} onClose={onClose} />
                  ))}
                </div>
              </div>
            )
          }
          return <NavLink key={entry.href} {...entry} onClose={onClose} />
        })}
      </nav>

      {showAyuda && (
        <div className="shrink-0 pl-2 pr-3 pb-1">
          <NavLink href="/ayuda" label="Centro de ayuda" icon={HelpCircle} onClose={onClose} />
        </div>
      )}

      <div className="mx-4 h-px bg-gradient-to-r from-transparent via-white/[0.08] to-transparent shrink-0" />

      {/* ── Usuario ── */}
      <div className="shrink-0 p-3 space-y-0.5">
        <Link
          href="/perfil"
          onClick={onClose}
          className="flex items-center gap-2.5 rounded-lg px-2.5 py-2.5 hover:bg-white/[0.05] transition-colors group"
        >
          <Avatar className="h-8 w-8 shrink-0 ring-1 ring-white/[0.12]">
            {user?.foto_perfil && <AvatarImage src={resolveMediaUrl(user.foto_perfil) ?? ''} />}
            <AvatarFallback className="bg-rose-500/20 text-rose-200 text-xs font-bold">{initials}</AvatarFallback>
          </Avatar>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-white/80 truncate leading-tight">{user?.nombre_completo}</p>
            <p className="text-[11px] text-white/45 truncate mt-0.5">{rolLabel}</p>
          </div>
          <ChevronRight className="h-3.5 w-3.5 text-white/15 group-hover:text-white/40 shrink-0 transition-colors" />
        </Link>

        <button
          onClick={handleLogout}
          className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm text-white/50 hover:text-red-300/80 hover:bg-red-500/[0.07] transition-colors group"
        >
          <div className="flex items-center justify-center h-7 w-7 rounded-md group-hover:bg-red-500/10 transition-colors shrink-0">
            <LogOut className="h-3.5 w-3.5" />
          </div>
          Cerrar sesión
        </button>
      </div>
    </div>
  )
}

const SIDEBAR_BG = 'bg-[#1a1118]'

function SuperadminClinicaGuard({ children }: { children: React.ReactNode }) {
  const { user } = useAuthStore()
  const { clinicaActiva, _hydrated } = useSuperadminClinicaStore()
  const pathname = usePathname()
  const router = useRouter()

  // Wait for Zustand persist to hydrate from localStorage before deciding to redirect
  const shouldRedirect = _hydrated && isSuperAdmin(user) && clinicaActiva === null && !pathname.startsWith('/console')

  useEffect(() => {
    if (shouldRedirect) router.replace('/console')
  }, [shouldRedirect, router])

  if (shouldRedirect) return null

  return <>{children}</>
}

function SuperadminClinicaBanner() {
  const { user } = useAuthStore()
  const { clinicaActiva, _hydrated, salirClinica } = useSuperadminClinicaStore()
  const router = useRouter()

  if (!isSuperAdmin(user) || !_hydrated || !clinicaActiva) return null

  function handleSalir() {
    salirClinica()
    router.replace('/console')
  }

  return (
    <div className="bg-violet-600 text-white px-4 py-2 flex items-center justify-between gap-4 text-sm shrink-0">
      <div className="flex items-center gap-2">
        <Building2 className="h-4 w-4 opacity-70" />
        <span className="opacity-80">Operando como:</span>
        <span className="font-semibold">{clinicaActiva.nombre}</span>
      </div>
      <button
        onClick={handleSalir}
        className="text-white/70 hover:text-white underline text-xs transition-colors"
      >
        Salir
      </button>
    </div>
  )
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const suspendida = useCuentaSuspendida()
  const pathname = usePathname()

  useEffect(() => {
    useSuperadminClinicaStore.persist.rehydrate()
  }, [])

  if (suspendida) {
    // Suspendida: solo la pantalla de reactivar y, desde ahí, la de pago.
    if (pathname.startsWith(RUTA_PAGAR)) {
      return <main className="min-h-screen bg-gray-50 px-4 py-8 sm:px-6">{children}</main>
    }
    return <CuentaSuspendida suscripcion={suspendida} />
  }

  return (
    <div className="flex min-h-screen bg-gray-50 overflow-x-hidden">
      <ThemeApplier />
      <ConfirmarNumeroCliniqDialog />
      <AvisoSoloLecturaDialog />
      <BienvenidaPruebaDialog />
      <AvisoAutorizacionesPrecio />
      <aside className={cn('hidden lg:flex lg:flex-col lg:fixed lg:inset-y-0 lg:left-0 lg:w-60 z-40', SIDEBAR_BG)}>
        <Sidebar />
      </aside>

      {mobileOpen && (
        <>
          <div className="fixed inset-0 bg-black/50 z-40 lg:hidden" onClick={() => setMobileOpen(false)} />
          <aside className={cn('fixed inset-y-0 left-0 w-64 z-50 lg:hidden flex flex-col', SIDEBAR_BG)}>
            <Sidebar onClose={() => setMobileOpen(false)} />
          </aside>
        </>
      )}

      <div className="min-w-0 flex-1 lg:ml-60 flex flex-col min-h-screen overflow-x-hidden">
        <header className="lg:hidden sticky top-0 z-30 flex items-center gap-3 bg-white border-b px-4 h-14 shadow-sm">
          <button onClick={() => setMobileOpen(true)} className="text-muted-foreground hover:text-foreground">
            <Menu className="h-5 w-5" />
          </button>
          <Image src="/brand/cliniq-logo-horizontal.svg" alt="CliniQ" width={112} height={35} className="h-auto w-[112px] object-contain" />
        </header>

        <NavigationProgress />
        <ImpersonationBanner />
        <SuperadminClinicaBanner />
        <SuscripcionBanner />
        <SuperadminClinicaGuard>
          <main className="min-w-0 flex-1 flex flex-col overflow-x-hidden px-4 py-6 sm:px-6 lg:px-8">
            {children}
          </main>
        </SuperadminClinicaGuard>
      </div>
    </div>
  )
}
