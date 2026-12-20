import {
  Building2, CalendarClock, Workflow, Stethoscope, FileSignature, Wallet, ShieldCheck, MessageCircle, PhoneCall,
} from 'lucide-react'
import type { AuthUser } from '@/types/auth'
import { hasPermission, PERM } from '@/lib/permissions'

// Mapa de Configuración: el menú lateral muestra categorías y cada categoría
// agrupa ajustes que se ven como pestañas (o secciones) dentro de su página.
// Lo usan el layout, el resumen y el buscador.

export interface AjusteConfig {
  href: string
  label: string
  description: string
  /** Palabras con las que alguien buscaría este ajuste (solo para el buscador). */
  keywords?: string
  perm?: string
}

export interface CategoriaConfig {
  id: string
  label: string
  description: string
  icon: React.ElementType
  ajustes: AjusteConfig[]
}

export const CATEGORIAS: CategoriaConfig[] = [
  {
    id: 'clinica',
    label: 'Clínica',
    description: 'Identidad, sedes y tu plan',
    icon: Building2,
    ajustes: [
      {
        href: '/configuracion/clinica',
        label: 'Datos',
        description: 'Logo, nombre, NIT y teléfono.',
        keywords: 'identidad logo nombre nit telefono contacto datos de la clinica',
        perm: PERM.CLINICAS_EDITAR,
      },
      {
        href: '/configuracion/sedes',
        label: 'Sedes',
        description: 'Sucursales, horarios de atención y contacto.',
        keywords: 'sucursal horario direccion ciudad apertura cierre',
        perm: PERM.SEDES_VER,
      },
      {
        href: '/configuracion/cabinas-y-equipos',
        label: 'Cabinas y equipos',
        description: 'Cabinas, consultorios y equipos que no pueden estar en dos citas a la vez.',
        keywords: 'cabinas consultorios salas equipos laser aparatos espacios agenda cruce',
        perm: PERM.SEDES_VER,
      },
      {
        href: '/configuracion/plan',
        label: 'Plan',
        description: 'Lo que incluye tu plan y cuánto llevas usado este mes.',
        keywords: 'plan whatsapp envios limite cupo consumo mensajes usuarios sedes add-on addon modulos prueba',
        perm: PERM.CLINICAS_EDITAR,
      },
    ],
  },
  {
    id: 'whatsapp',
    label: 'WhatsApp',
    description: 'Número de envío y consumo de mensajes',
    icon: MessageCircle,
    ajustes: [
      {
        href: '/configuracion/whatsapp',
        label: 'Número de envío',
        description: 'Envía los mensajes desde el número de tu clínica, uno general o uno por sede.',
        keywords: 'whatsapp numero propio business coexistencia meta sede principal conectar mensajes pacientes',
        perm: PERM.CLINICAS_EDITAR,
      },
      {
        href: '/configuracion/whatsapp/consumo',
        label: 'Consumo y envíos',
        description: 'Mensajes enviados este mes y los que no se pudieron enviar.',
        keywords: 'whatsapp consumo cupo envios mes fallidos no enviados errores mensajes',
        perm: PERM.CLINICAS_EDITAR,
      },
    ],
  },
  {
    id: 'agenda',
    label: 'Agenda y pacientes',
    description: 'Turnos, recordatorios y autoregistro',
    icon: CalendarClock,
    ajustes: [
      {
        href: '/configuracion/agenda',
        label: 'Agenda y recordatorios',
        description: 'Frecuencia de turnos, profesionales por procedimiento y recordatorios.',
        keywords: 'turnos intervalo citas recordatorio whatsapp confirmar anticipacion filtrar profesionales procedimiento',
        perm: PERM.CLINICAS_EDITAR,
      },
      {
        href: '/configuracion/registro-pacientes',
        label: 'Registro de pacientes',
        description: 'Formulario y link para que los pacientes se registren solos.',
        keywords: 'autoregistro formulario link qr publico datos personales salud eps',
        perm: PERM.CLINICAS_EDITAR,
      },
    ],
  },
  {
    id: 'comercial',
    label: 'Comercial',
    description: 'Seguimiento a interesados y cotizaciones',
    icon: PhoneCall,
    // Dos secciones apiladas en una sola página (sin pestañas).
    ajustes: [
      {
        href: '/configuracion/comercial#seguimiento',
        label: 'Seguimiento',
        description: 'Cuándo avisar que un paciente ya debió agendar su sesión.',
        keywords: 'seguimiento para hoy paquetes atrasados sesiones tolerancia dias compra frecuencia ritmo aviso',
        perm: PERM.CLINICAS_EDITAR,
      },
      {
        href: '/configuracion/comercial#cotizaciones',
        label: 'Cotizaciones',
        description: 'Aceptación y compromiso de pago al aceptar una cotización.',
        keywords: 'compromiso de pago cartera cuotas cotizacion aceptacion firma documento mora deuda otros documentos',
        perm: PERM.CLINICAS_EDITAR,
      },
    ],
  },
  {
    id: 'recepcion',
    label: 'Recepción',
    description: 'Lo que pasa cuando llega el paciente',
    icon: Workflow,
    ajustes: [
      {
        href: '/configuracion/recepcion',
        label: 'Pasos de recepción',
        description: 'Pasos antes de atender: llegada por código, pago, firma de asistencia y aviso al profesional.',
        keywords: 'llegada checkin check-in otp codigo whatsapp verificacion pago firma asistencia flujo pasos preparar paciente iniciar atencion mora deuda cuotas vencidas bloqueo dias de gracia aviso profesional paciente listo whatsapp',
        perm: PERM.CLINICAS_EDITAR,
      },
      {
        href: '/configuracion/biometria',
        label: 'Verificación facial',
        description: 'La foto de control del paciente y qué tanto debe parecerse a ella al llegar.',
        keywords: 'facial rostro foto de control identidad umbral confianza verificacion biometrica',
        perm: PERM.CLINICAS_EDITAR,
      },
    ],
  },
  {
    id: 'atencion',
    label: 'Atención clínica',
    description: 'Lo que ve y usa el profesional al atender',
    icon: Stethoscope,
    ajustes: [
      {
        href: '/configuracion/atencion',
        label: 'Pantalla del profesional',
        description: 'Qué pestañas se muestran en la historia del paciente.',
        keywords: 'pestañas profesional atencion historia clinica nota consulta secciones modulos estetico vista sencilla completa tabla hoja paquete',
        perm: PERM.CLINICAS_EDITAR,
      },
      {
        href: '/configuracion/tipos-historia',
        label: 'Tipos de historia',
        description: 'Las secciones y campos que se llenan al atender según la disciplina, y la valoración de la cotización.',
        keywords: 'tipos historia clinica medica cosmetologia nutricion valoracion comercial secciones campos obligatorios formulario pestañas plantilla disciplina',
        perm: PERM.CLINICAS_EDITAR,
      },
      {
        href: '/configuracion/plantillas-ordenes',
        label: 'Plantillas de órdenes',
        description: 'Plantillas reutilizables para órdenes médicas, laboratorios e imágenes.',
        keywords: 'ordenes medicas laboratorio imagenes recetas',
        perm: PERM.CLINICAS_EDITAR,
      },
    ],
  },
  {
    id: 'documentos',
    label: 'Consentimientos',
    description: 'Documentos que firman los pacientes',
    icon: FileSignature,
    ajustes: [
      {
        href: '/configuracion/consentimientos',
        label: 'Consentimientos',
        description: 'Sube PDFs, mapea campos de firma y asócialos a procedimientos.',
        keywords: 'firma pdf plantillas documenso campos consentimiento informado',
        perm: PERM.CONSENTIMIENTOS_PLANTILLAS_VER,
      },
    ],
  },
  {
    id: 'finanzas',
    label: 'Finanzas',
    description: 'Medios de pago y caja física',
    icon: Wallet,
    ajustes: [
      {
        href: '/configuracion/formas-pago',
        label: 'Formas de pago',
        description: 'Los medios de pago que se usan al cobrar y al declarar el plan de pagos de una cotización.',
        keywords: 'medio de pago efectivo transferencia tarjeta credito cuotas financiamiento',
        perm: PERM.FORMAS_PAGO_VER,
      },
      {
        href: '/configuracion/cajas',
        label: 'Cajas y categorías',
        description: 'Responsable de la caja de cada sede y el catálogo de categorías de gasto.',
        keywords: 'caja fondo inicial categorias gasto egresos responsable',
        perm: PERM.CAJA_CAJAS_GESTIONAR,
      },
    ],
  },
  {
    id: 'equipo',
    label: 'Equipo',
    description: 'Quién puede hacer qué',
    icon: ShieldCheck,
    ajustes: [
      {
        href: '/configuracion/usuarios',
        label: 'Usuarios',
        description: 'Crea y gestiona las cuentas del equipo.',
        keywords: 'equipo personal colaboradores invitar profesional recepcion cuentas',
        perm: PERM.USUARIOS_VER,
      },
      {
        href: '/configuracion/grupos-atencion',
        label: 'Grupos de atención',
        description: 'Profesionales que se asignan en bloque a los procedimientos.',
        keywords: 'grupos atencion profesionales procedimientos asignar especialidades esteticistas medicos',
        // Mismo permiso que exige guardar (antes "Ver usuarios" mostraba la
        // pantalla y el guardado fallaba).
        perm: PERM.COLABORADORES_GESTIONAR,
      },
      {
        href: '/configuracion/roles',
        label: 'Roles y permisos',
        description: 'Define roles personalizados y sus privilegios.',
        keywords: 'permisos acceso privilegios',
        perm: PERM.ROLES_VER,
      },
      {
        href: '/configuracion/log-acciones',
        label: 'Registro de actividad',
        description: 'Quién hizo qué y cuándo en el sistema.',
        keywords: 'auditoria historial registro cambios actividad log acciones inicios de sesion',
        perm: PERM.CORE_VER_LOG_ACCIONES,
      },
    ],
  },
]

/** Ruta del ajuste sin el #ancla (las secciones apiladas comparten página). */
export const rutaDe = (href: string) => href.split('#')[0]

/** Categorías con solo los ajustes que el usuario puede ver; las vacías se omiten. */
export function categoriasVisibles(user: AuthUser | null | undefined): CategoriaConfig[] {
  return CATEGORIAS
    .map((c) => ({ ...c, ajustes: c.ajustes.filter((a) => !a.perm || hasPermission(user, a.perm)) }))
    .filter((c) => c.ajustes.length > 0)
}

// Sedes, plantillas de consentimiento y formas de pago de solo lectura los tiene
// casi todo el equipo (para los selectores de otras pantallas): por sí solos no
// abren Configuración. Sí la abren si además se pueden gestionar.
const SOLO_CONSULTA: Record<string, string> = {
  [PERM.SEDES_VER]: PERM.SEDES_GESTIONAR,
  [PERM.CONSENTIMIENTOS_PLANTILLAS_VER]: PERM.CONSENTIMIENTOS_GESTIONAR,
  [PERM.FORMAS_PAGO_VER]: PERM.FORMAS_PAGO_GESTIONAR,
}

/** True si el usuario tiene al menos un ajuste de Configuración que puede usar.
 *  Reemplaza a canAccess.configuracion (solo clinicas.editar, usuarios.ver o
 *  roles.ver): con otros permisos de configuración el menú no aparecía o la
 *  página devolvía al Dashboard sin explicación. */
export function puedeEntrarAConfiguracion(user: AuthUser | null | undefined): boolean {
  return categoriasVisibles(user).some((c) => c.ajustes.some((a) => {
    if (!a.perm) return true
    const gestion = SOLO_CONSULTA[a.perm]
    return !gestion || hasPermission(user, gestion)
  }))
}

/** Categoría a la que pertenece una ruta (incluye subrutas como /consentimientos/nuevo). */
export function categoriaDeRuta(categorias: CategoriaConfig[], pathname: string): CategoriaConfig | undefined {
  return categorias.find((c) => c.ajustes.some((a) => {
    const ruta = rutaDe(a.href)
    return pathname === ruta || pathname.startsWith(`${ruta}/`)
  }))
}

/** Pestañas de la categoría: una por ruta distinta (las secciones apiladas no generan pestañas). */
export function pestanasDe(categoria: CategoriaConfig): AjusteConfig[] {
  const vistas = new Set<string>()
  return categoria.ajustes.filter((a) => {
    const ruta = rutaDe(a.href)
    if (vistas.has(ruta)) return false
    vistas.add(ruta)
    return true
  })
}

/** Minúsculas y sin tildes, para que "recepcion" encuentre "Recepción". */
function normalizar(texto: string) {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

export function buscarAjustes(categorias: CategoriaConfig[], consulta: string) {
  const palabras = normalizar(consulta).split(/\s+/).filter(Boolean)
  return categorias.flatMap((c) =>
    c.ajustes
      .filter((a) => {
        const texto = normalizar(`${a.label} ${a.description} ${a.keywords ?? ''} ${c.label}`)
        return palabras.every((p) => texto.includes(p))
      })
      .map((ajuste) => ({ ajuste, categoria: c })),
  )
}
