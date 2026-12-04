const DOCUMENSO_URL = process.env.NEXT_PUBLIC_DOCUMENSO_URL ?? 'http://localhost:3000'

/** Enlace público de firma de Documenso: se abre sin sesión de CliniQ ni de Documenso. */
export function urlFirmaDocumenso(signingToken: string): string {
  return `${DOCUMENSO_URL.replace(/\/+$/, '')}/sign/${signingToken}`
}
