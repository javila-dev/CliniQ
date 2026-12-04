import type { AuthUser } from '@/types/auth'

// ── Constantes de claves de permiso ───────────────────────────────────────────
// Fuente de verdad para el mapping feature → clave.
// Los nombres exactos los confirma GET /usuarios/permisos/.

export const PERM = {
  // Core / auditoría
  CORE_VER_LOG_ACCIONES:     'core.ver_log_acciones',

  // Reportes / dashboard
  REPORTES_VER:              'reportes.ver_operativos',
  REPORTES_VER_FINANCIEROS:  'reportes.ver_financieros',
  REPORTES_REGULARIZAR:      'reportes.paquetes.regularizar',

  // Agenda
  AGENDA_VER:                'agenda.citas.ver',
  AGENDA_CREAR:              'agenda.citas.crear',
  AGENDA_EDITAR:             'agenda.citas.editar',
  AGENDA_CAMBIAR_ESTADO:     'agenda.citas.cambiar_estado',
  AGENDA_CREAR_BLOQUEO:      'agenda.crear_bloqueo',
  AGENDA_APROBAR_BLOQUEO:    'agenda.aprobar_bloqueo',
  AGENDA_GESTIONAR_BLOQUEOS: 'agenda.bloqueos.gestionar',
  AGENDA_POR_CERRAR_TODOS:   'agenda.por_cerrar.ver_todos',

  // Pacientes
  PACIENTES_VER:             'pacientes.ver',
  PACIENTES_CREAR:           'pacientes.crear',
  PACIENTES_EDITAR:          'pacientes.editar',
  PACIENTES_DATOS_SENSIBLES_VER: 'pacientes.datos_sensibles.ver',
  PACIENTES_FOTO_CONTROL_CAMBIAR: 'pacientes.foto_control.cambiar',
  PACIENTES_FOTO_CONTROL_ELIMINAR: 'pacientes.foto_control.eliminar',

  // Historia clínica
  HISTORIA_VER:              'historia.ver',
  // Lo da el check "atiende pacientes" (User.es_profesional), no el rol.
  HISTORIA_NOTAS_CREAR:      'historia.notas.crear',
  // También del check "atiende pacientes": fotos en la atención y en evoluciones.
  HISTORIA_FOTOS_SUBIR:      'historia.fotos.subir',
  // El check "atiende pacientes" lo da; a otros roles (recepción) se lo asigna el admin.
  HISTORIA_EXAMENES_CARGAR:  'historia.examenes.cargar',

  // Antecedentes del paciente (claves reales del catálogo backend)
  PACIENTES_ANTECEDENTES_VER:    'pacientes.antecedentes.ver',
  PACIENTES_ANTECEDENTES_EDITAR: 'pacientes.antecedentes.editar',

  // Cobros
  COBROS_VER:                'cobros.ver',
  COBROS_CREAR:              'cobros.crear',
  COBROS_REGISTRAR_PAGO:     'cobros.registrar_pago',
  COBROS_ANULAR:             'cobros.anular',
  COBROS_CAMBIAR_PRECIO:     'cobros.cambiar_precio',

  // Consentimientos
  CONSENTIMIENTOS_VER:       'consentimientos.ver',
  CONSENTIMIENTOS_GESTIONAR: 'consentimientos.plantillas.gestionar',
  CONSENTIMIENTOS_GENERAR:   'consentimientos.generar',
  CONSENTIMIENTOS_REVOCAR:   'consentimientos.revocar',
  CONSENTIMIENTOS_PLANTILLAS_VER: 'consentimientos.plantillas.ver',

  // Inventario
  INVENTARIO_VER:                 'inventario.ver',
  INVENTARIO_INSUMOS_GESTIONAR:   'inventario.insumos.gestionar',
  INVENTARIO_CATEGORIAS_GESTIONAR: 'inventario.categorias.gestionar',
  INVENTARIO_AJUSTAR_STOCK:       'inventario.ajustar_stock',
  INVENTARIO_KARDEX_VER:          'inventario.kardex.ver',
  INVENTARIO_CONSUMO_REGISTRAR:   'inventario.consumo.registrar',
  INVENTARIO_CONSUMO_ELIMINAR:    'inventario.consumo.eliminar',

  // Proveedores
  PROVEEDORES_VER:                'proveedores.ver',
  PROVEEDORES_GESTIONAR:          'proveedores.gestionar',
  PROVEEDORES_ORDENES_VER:        'proveedores.ordenes.ver',
  PROVEEDORES_ORDENES_GESTIONAR:  'proveedores.ordenes.gestionar',
  PROVEEDORES_ORDENES_RECIBIR:    'proveedores.ordenes.recibir',

  // Usuarios / equipo
  USUARIOS_VER:              'usuarios.ver',
  USUARIOS_CREAR:            'usuarios.crear',
  USUARIOS_EDITAR:           'usuarios.editar',
  USUARIOS_ELIMINAR:         'usuarios.eliminar',

  // Roles
  ROLES_VER:                 'roles.ver',
  ROLES_CREAR:               'roles.crear',
  ROLES_EDITAR:              'roles.editar',
  ROLES_ELIMINAR:            'roles.eliminar',
  ROLES_ASIGNAR_PERMISOS:    'roles.asignar_permisos',

  // Configuración de clínica
  CLINICAS_VER:              'clinicas.ver',
  CLINICAS_EDITAR:           'clinicas.editar',

  // Servicios / catálogo (procedimientos, tratamientos)
  SERVICIOS_VER:             'servicios.ver',
  SERVICIOS_GESTIONAR:       'servicios.gestionar',

  // Sedes
  SEDES_VER:                 'sedes.ver',
  COLABORADORES_VER:         'colaboradores.ver',
  COLABORADORES_GESTIONAR:   'colaboradores.gestionar',
  SEDES_GESTIONAR:           'sedes.gestionar',

  // Campañas
  CAMPANAS_GESTIONAR:        'campanas.gestionar',

  // Cartera
  CARTERA_VER:               'cartera.ver',
  CARTERA_REGISTRAR_PAGO:    'cartera.registrar_pago',
  CARTERA_APROBAR_EXCEPCION: 'cartera.aprobar_excepcion',
  CARTERA_MODIFICAR_PLAZO:   'cartera.modificar_plazo',

  // Cotizaciones
  COTIZACIONES_VER:          'cotizaciones.ver',
  COTIZACIONES_GESTIONAR:    'cotizaciones.gestionar',
  COTIZACIONES_CAMBIAR_PRECIO: 'cotizaciones.cambiar_precio',
  COTIZACIONES_TERMINAR:     'cotizaciones.terminar',

  // Seguimiento (embudo comercial y retención)
  SEGUIMIENTO_VER:           'seguimiento.oportunidades.ver',
  SEGUIMIENTO_GESTIONAR:     'seguimiento.oportunidades.gestionar',
  // Quien atiende pacientes sin este permiso solo ve su propia actividad comercial.
  COMERCIAL_VER_SEDE:        'comercial.ver_sede',

  // Caja / egresos
  CAJA_GASTOS_VER:           'caja.gastos.ver',
  CAJA_GASTOS_REGISTRAR:     'caja.gastos.registrar',
  CAJA_GASTOS_EDITAR:        'caja.gastos.editar',
  CAJA_CAJAS_GESTIONAR:      'caja.cajas.gestionar',
  CAJA_CIERRE_VER:           'caja.cierre.ver',
  CAJA_CIERRE_REALIZAR:      'caja.cierre.realizar',
  CAJA_CATEGORIAS_VER:       'caja.categorias.ver',
  CAJA_CATEGORIAS_GESTIONAR: 'caja.categorias.gestionar',

  // Puesta en marcha / migración
  MIGRACION_GESTIONAR:       'migracion.gestionar',

  // Configuración / formas de pago
  FORMAS_PAGO_VER:           'configuracion.formas_pago.ver',
  FORMAS_PAGO_GESTIONAR:     'configuracion.formas_pago.gestionar',
} as const

export type PermKey = typeof PERM[keyof typeof PERM]

// ── Helpers de permisos ───────────────────────────────────────────────────────

export function isSuperAdmin(user: AuthUser | null | undefined): boolean {
  return user?.rol === 'superadmin'
}

export function isAdminOrSuperAdmin(user: AuthUser | null | undefined): boolean {
  return user?.rol === 'superadmin' || user?.rol === 'admin'
}

export function hasPermission(
  user: AuthUser | null | undefined,
  key: PermKey | string,
): boolean {
  if (isSuperAdmin(user)) return true
  return user?.permissions?.includes(key) ?? false
}

export function hasAnyPermission(
  user: AuthUser | null | undefined,
  keys: (PermKey | string)[],
): boolean {
  return keys.some((k) => hasPermission(user, k))
}

export function hasAllPermissions(
  user: AuthUser | null | undefined,
  keys: (PermKey | string)[],
): boolean {
  return keys.every((k) => hasPermission(user, k))
}

// ── Atributo de perfil — no es un rol, es si el usuario tiene perfil profesional ──

export function isProfesional(user: AuthUser | null | undefined): boolean {
  return user?.es_profesional === true
}

// Puede transicionar una cita a en_curso (iniciar atención clínica)
export function canIniciarAtencion(user: AuthUser | null | undefined): boolean {
  if (!user) return false
  if (['superadmin', 'admin'].includes(user.rol)) return true
  return user.es_profesional === true
}

// ── Acceso por feature ────────────────────────────────────────────────────────
// Cada entrada define si se puede acceder al feature/ruta correspondiente.

export const canAccess = {
  // /console (gestión de plataforma: clínicas, planes, usuarios internos, flags
  // globales): superadmin o equipo interno (is_staff). Nada que ver con permisos
  // de una clínica — es acceso a la consola, no a un feature dentro de una.
  console: (u: AuthUser | null | undefined) =>
    isSuperAdmin(u) || u?.is_staff === true,

  // Editar el centro de ayuda: superadmin o equipo interno (is_staff de Django).
  // Un gestor siempre puede entrar, aunque el flag global esté apagado
  // (necesita poder preparar contenido antes de activarlo para todas las clínicas).
  ayudaAdmin: (u: AuthUser | null | undefined) =>
    isSuperAdmin(u) || u?.is_staff === true,

  // Ver el centro de ayuda: cualquier autenticado, pero solo si un superadmin lo
  // activó globalmente (u?.centro_ayuda_habilitado) — o si ya es gestor de todos modos.
  ayudaCentro: (u: AuthUser | null | undefined) =>
    u?.centro_ayuda_habilitado === true || canAccess.ayudaAdmin(u),

  dashboard: (_u: AuthUser | null | undefined) => true,

  atenciones: (u: AuthUser | null | undefined) =>
    isProfesional(u) || isAdminOrSuperAdmin(u) || hasPermission(u, PERM.HISTORIA_NOTAS_CREAR)
    // Quien revisa lo que otros dejaron sin cerrar entra a Atenciones › Por cerrar.
    || hasPermission(u, PERM.AGENDA_POR_CERRAR_TODOS),

  agenda: (u: AuthUser | null | undefined) =>
    hasPermission(u, PERM.AGENDA_VER),

  pacientes: (u: AuthUser | null | undefined) =>
    hasPermission(u, PERM.PACIENTES_VER),

  historiaClinica: (u: AuthUser | null | undefined) =>
    hasPermission(u, PERM.HISTORIA_VER),

  cobros: (u: AuthUser | null | undefined) =>
    hasPermission(u, PERM.COBROS_VER),

  // Acceso al workspace de Resultados: basta con poder ver al menos una pestaña
  // (Ingresos, Egresos o Caja); el Resumen/P&L se restringe aparte.
  finanzas: (u: AuthUser | null | undefined) =>
    isAdminOrSuperAdmin(u)
    || hasPermission(u, PERM.COBROS_VER)
    || hasPermission(u, PERM.CAJA_GASTOS_VER)
    || hasPermission(u, PERM.CAJA_CIERRE_VER),

  // Pestaña Resumen (P&L consolidado): solo admin/superadmin.
  // Mismo permiso que exige el backend (/reportes/pyl/): un rol de gerencia
  // personalizado lo ve; el Profesional de sistema ya no lo trae por defecto.
  resultadosPyL: (u: AuthUser | null | undefined) =>
    isAdminOrSuperAdmin(u) || hasPermission(u, PERM.REPORTES_VER_FINANCIEROS),

  egresos: (u: AuthUser | null | undefined) =>
    hasPermission(u, PERM.CAJA_GASTOS_VER),

  cierreCaja: (u: AuthUser | null | undefined) =>
    hasPermission(u, PERM.CAJA_CIERRE_VER),

  cajasConfig: (u: AuthUser | null | undefined) =>
    hasPermission(u, PERM.CAJA_CAJAS_GESTIONAR),

  consentimientos: (u: AuthUser | null | undefined) =>
    hasPermission(u, PERM.CONSENTIMIENTOS_VER),

  inventario: (u: AuthUser | null | undefined) =>
    hasPermission(u, PERM.INVENTARIO_VER),

  proveedores: (u: AuthUser | null | undefined) =>
    hasPermission(u, PERM.PROVEEDORES_VER),

  compras: (u: AuthUser | null | undefined) =>
    hasPermission(u, PERM.PROVEEDORES_ORDENES_VER),

  // La pantalla lista colaboradores: entra quien ve colaboradores o usuarios
  // (el backend acepta los dos para el listado).
  equipo: (u: AuthUser | null | undefined) =>
    hasAnyPermission(u, [PERM.COLABORADORES_VER, PERM.USUARIOS_VER]),

  configuracion: (u: AuthUser | null | undefined) =>
    hasAnyPermission(u, [
      PERM.CLINICAS_EDITAR,
      PERM.USUARIOS_VER,
      PERM.ROLES_VER,
    ]),

  gestionUsuarios: (u: AuthUser | null | undefined) =>
    hasPermission(u, PERM.USUARIOS_VER),

  gestionRoles: (u: AuthUser | null | undefined) =>
    hasPermission(u, PERM.ROLES_VER),
} as const

/** Quien solo ve su actividad comercial ve las cotizaciones de otros profesionales
 *  en el listado del paciente, pero no las abre (decisión del 15/10/2026). */
export function puedeAbrirCotizacion(
  user: AuthUser | null | undefined,
  profesionalId: string | null | undefined,
): boolean {
  if (!user?.ve_solo_su_actividad_comercial) return true
  return profesionalId === user.id
}

// ── Ruta de aterrizaje post-login ─────────────────────────────────────────────

/** Quien no ve reportes no tiene nada que mirar en el Dashboard (antes veía
 *  "0 citas hoy"): aterriza en la primera pantalla de trabajo que tiene. */
export function veDashboard(user: AuthUser | null | undefined): boolean {
  return isAdminOrSuperAdmin(user) || hasPermission(user, PERM.REPORTES_VER)
}

export function defaultRoute(user: AuthUser): string {
  // Superadmin y el equipo interno (staff sin clínica) no tienen "su" clínica —
  // aterrizan en /console. Un usuario de clínica normal siempre trae clinica_id.
  if (!user.clinica_id) return '/console'
  if (veDashboard(user)) return '/dashboard'
  if (canAccess.agenda(user)) return '/agenda'
  if (canAccess.atenciones(user)) return '/atenciones'
  if (canAccess.pacientes(user)) return '/pacientes'
  // Roles de caja o comerciales (sin agenda ni pacientes): a su pantalla de trabajo
  // y no a un dashboard vacío.
  if (canAccess.cobros(user)) return '/ingresos'
  if (hasPermission(user, PERM.CARTERA_VER)) return '/cartera'
  if (hasPermission(user, PERM.SEGUIMIENTO_VER)) return '/seguimiento'
  if (hasPermission(user, PERM.COTIZACIONES_VER)) return '/cotizaciones'
  return '/dashboard'
}
