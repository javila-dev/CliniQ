'use client'

import * as React from 'react'
import { cn } from '@/lib/utils'

const COUNTRY_CODES = [
  { code: '+57',  flag: '🇨🇴', label: 'CO' },
  { code: '+1',   flag: '🇺🇸', label: 'US' },
  { code: '+52',  flag: '🇲🇽', label: 'MX' },
  { code: '+54',  flag: '🇦🇷', label: 'AR' },
  { code: '+56',  flag: '🇨🇱', label: 'CL' },
  { code: '+51',  flag: '🇵🇪', label: 'PE' },
  { code: '+58',  flag: '🇻🇪', label: 'VE' },
  { code: '+593', flag: '🇪🇨', label: 'EC' },
  { code: '+502', flag: '🇬🇹', label: 'GT' },
  { code: '+34',  flag: '🇪🇸', label: 'ES' },
  { code: '+44',  flag: '🇬🇧', label: 'GB' },
  { code: '+55',  flag: '🇧🇷', label: 'BR' },
]

interface PhoneInputProps {
  value?: string
  onChange?: (value: string) => void
  placeholder?: string
  className?: string
  error?: boolean
  disabled?: boolean
  id?: string
}

export function PhoneInput({
  value = '',
  onChange,
  placeholder = '3001234567',
  className,
  error,
  disabled,
  id,
}: PhoneInputProps) {
  // Parsea el valor: "+57 3001234567" → { dialCode: "+57", number: "3001234567" }.
  // También "+573001234567" (sin espacio) y los guardados sin indicativo
  // ("300 123 4567"), que se muestran como de Colombia. Uno sin "+" de 12
  // dígitos que empieza por 57 ("573001234567") ya trae el indicativo de
  // Colombia: se separa para no guardarlo después como "+57 573001234567".
  const parse = (v: string) => {
    const texto = (v ?? '').trim()
    const conEspacio = COUNTRY_CODES.find(c => texto.startsWith(c.code + ' '))
    if (conEspacio) return { dialCode: conEspacio.code, number: texto.slice(conEspacio.code.length + 1).replace(/\D/g, '') }
    if (texto.startsWith('+')) {
      const pegado = [...COUNTRY_CODES]
        .sort((a, b) => b.code.length - a.code.length)
        .find(c => texto.replace(/\s/g, '').startsWith(c.code))
      if (pegado) return { dialCode: pegado.code, number: texto.replace(/\s/g, '').slice(pegado.code.length).replace(/\D/g, '') }
    }
    const digitos = texto.replace(/\D/g, '')
    if (digitos.length === 12 && digitos.startsWith('57')) return { dialCode: '+57', number: digitos.slice(2) }
    return { dialCode: '+57', number: digitos }
  }

  const parsed = parse(value)
  const [dialCode, setDialCode] = React.useState(parsed.dialCode)
  const [number, setNumber] = React.useState(parsed.number)
  // Lo último que emitió este campo: si `value` cambia por fuera (el formulario
  // carga los datos después de montar), se vuelve a parsear.
  const emitido = React.useRef(value)
  React.useEffect(() => {
    if (value === emitido.current) return
    emitido.current = value
    const p = parse(value)
    setDialCode(p.dialCode)
    setNumber(p.number)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value])

  const emit = (dc: string, num: string) => {
    emitido.current = num ? `${dc} ${num}` : ''
    onChange?.(emitido.current)
  }

  const handleDialCode = (e: React.ChangeEvent<HTMLSelectElement>) => {
    setDialCode(e.target.value)
    emit(e.target.value, number)
  }

  const handleNumber = (e: React.ChangeEvent<HTMLInputElement>) => {
    const num = e.target.value.replace(/\D/g, '')
    setNumber(num)
    emit(dialCode, num)
  }

  return (
    <div className={cn('flex', className)}>
      <select
        value={dialCode}
        onChange={handleDialCode}
        disabled={disabled}
        className={cn(
          'h-9 rounded-l-md rounded-r-none border border-r-0 bg-muted px-2 text-sm text-foreground',
          'focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-0',
          'disabled:cursor-not-allowed disabled:opacity-50',
          error && 'border-destructive',
        )}
      >
        {COUNTRY_CODES.map(c => (
          <option key={c.code} value={c.code}>
            {c.flag} {c.code}
          </option>
        ))}
      </select>
      <input
        id={id}
        type="tel"
        inputMode="numeric"
        value={number}
        onChange={handleNumber}
        placeholder={placeholder}
        disabled={disabled}
        className={cn(
          'flex h-9 w-full min-w-0 rounded-r-md rounded-l-none border border-input bg-background px-3 py-1 text-sm shadow-sm',
          'transition-colors placeholder:text-muted-foreground',
          'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
          'disabled:cursor-not-allowed disabled:opacity-50',
          error && 'border-destructive focus-visible:ring-destructive/30',
        )}
      />
    </div>
  )
}
