# Front de desarrollo nativo en Windows con Turbopack (sin Docker).
#
# Dentro de Docker, Next leía el código a través de la máquina virtual de WSL2 y
# revisaba los archivos cada 800 ms: cada página nueva tardaba minutos en compilar.
# Aquí Turbopack detecta los cambios por su cuenta y compila en segundos.
#
# El backend sigue en Docker (puerto 8003). Uso, desde la carpeta frontend:
#   .\dev-local.ps1            # puerto 3000
#   .\dev-local.ps1 -Port 3100 # otro puerto
# La primera vez (o si cambian las dependencias): pnpm install

param([int]$Port = 3000)

Set-Location $PSScriptRoot

# Las mismas que usaba el contenedor. .env.local trae NEXT_PUBLIC_API_URL relativa
# (/api/v1), que aquí no tiene ruta; las variables del proceso tienen prioridad.
$env:NEXT_PUBLIC_API_URL = 'http://localhost:8003/api/v1'
$env:NEXT_PUBLIC_BACKEND_ORIGIN = 'http://localhost:8003'
$env:BACKEND_URL = 'http://localhost:8003'

if (-not (Test-Path node_modules\.bin\next.CMD)) {
    pnpm install --frozen-lockfile
}

npx next dev --turbopack -p $Port
