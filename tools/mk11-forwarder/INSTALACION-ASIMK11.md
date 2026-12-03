# Instalación de ASIMK11 para el forwarder MK11

Paso 1 de 3 del tracking de MK11: ASIMK11 (de thethiny) redirige las llamadas
del API de WB al forwarder local, y este las reenvía a WB sin modificarlas
guardando copias en `captures/`.

## Dónde van los archivos (IMPORTANTE)

Los archivos NO van en la raíz del juego. Van junto al ejecutable:

```
D:\SteamLibrary\steamapps\common\Mortal Kombat 11\Binaries\Retail\
  MK11.exe            <- el loader carga lo que esté AQUÍ
  dinput8.dll         <- Ultimate ASI Loader (el que trae ASIMK11)
  ASIMK11.asi
  ASIMK11.ini
  ImGuiShared.asi
  X64TOC.asi
  libsodium.dll
  libzmq-v120-mt-4_3_4.dll
```

Si `ASIMK11.asi` y `dinput8.dll` quedan en la raíz del juego, Windows nunca los
carga (el juego corre desde Binaries\Retail) y no verás consola ni log alguno.
La carpeta `MKSwap`, si la usas, sí va en la raíz.

## Configuración mínima en ASIMK11.ini

```ini
[Settings]
bEnableConsoleWindow = true   ; sin esto no hay consola ni log visible
```

Y la sección de servidor/MITM apuntando al forwarder local:

```ini
szMITMUrl = http://127.0.0.1:12181/mitm
```

(El nombre exacto de la clave puede variar según la versión de ASIMK11; busca
la clave que apunte a la URL del servidor API de WB y cámbiala al forwarder.)

## Orden de arranque

1. Ejecutar `iniciar.bat` (deja la ventana abierta).
2. Lanzar MK11 desde Steam.
3. En la consola de ASIMK11 deberías ver el log de carga; en la ventana del
   forwarder aparecerán las llamadas `GET/POST /mitm/...`.
4. Juega una partida: en `captures/` deben aparecer los JSON de
   match_completed / matches-current / auth / access.

## Paso 2: partidas detectadas automáticamente (implemented)

El forwarder decodifica el formato binario `x-ag-binary` del cuerpo de
`POST /ssc/invoke/match_completed` y guarda cada partida en
`captures/mk11-matches.json` con: modo (clasificatoria 1v1, etc.),
personaje, victoria/derrota, EXP/koins ganados y los totales del perfil.
En la consola verás `PARTIDA MK11: ...` al terminar cada partida.

Endpoints para el overlay (paso 3):

- `GET /api/mk11-session` → sesión actual (partidas, victorias, derrotas,
  totales del perfil y últimas 50 partidas).
- `POST /api/mk11-reset` → vacía la lista de partidas detectadas.

La partida se identifica por su `transaction_id`, así que recargar no duplica.

## Avisos

- Los JSON de `captures/` incluyen cabeceras con tu token de sesión: no publiques
  capturas completas.
- Cargar ASIs en MK11 con el anticheat activo tiene riesgo de ban. Úsalo bajo tu
  propio riesgo y evita mods de desbloqueo (el Unlocker de ASIMK11 está marcado
  por su autor como causa de bans).
- Si el juego se actualizó, algunas direcciones del ini pueden necesitar
  actualización (ver hilo All-In-One de MKSecrets / repo thethiny/ASIMK11).
