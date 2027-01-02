<p align="center">
  <img src="./docs/assets/logo.svg" alt="vuzon" width="200"/>
</p>

<div align="center">

<h3>
  <a href="#english">English</a> | <a href="#spanish">Español</a>
</h3>

</div>

<p align="center">
  <a href="https://github.com/KN990x/vuzon/stargazers">
    <img src="https://img.shields.io/github/stars/KN990x/vuzon?style=social" alt="GitHub stars"/>
  </a>
  &nbsp;
  <a href="https://github.com/KN990x/vuzon/issues">
    <img src="https://img.shields.io/github/issues/KN990x/vuzon" alt="GitHub issues"/>
  </a>
  &nbsp;
  <a href="./LICENSE">
    <img src="https://img.shields.io/github/license/KN990x/vuzon" alt="License"/>
  </a>
  &nbsp;
  <img src="https://img.shields.io/github/last-commit/KN990x/vuzon" alt="Last commit"/>
</p>

<p align="center">
  <a href="https://github.com/KN990x/vuzon/actions/workflows/ci.yml">
    <img src="https://github.com/KN990x/vuzon/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"/>
  </a>
  &nbsp;
  <a href="https://github.com/KN990x/vuzon/releases/latest">
    <img src="https://img.shields.io/github/v/release/KN990x/vuzon?label=release" alt="Latest release"/>
  </a>
  &nbsp;
  <a href="https://github.com/KN990x/vuzon/pkgs/container/vuzon">
    <img src="https://img.shields.io/badge/ghcr.io-kn990x%2Fvuzon-2496ED?logo=docker&logoColor=white" alt="Container image"/>
  </a>
  &nbsp;
  <img src="https://img.shields.io/badge/arch-amd64%20%7C%20arm64-lightgrey" alt="amd64 | arm64"/>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/frontend-React-61DAFB?logo=react&logoColor=white" alt="React"/>
  &nbsp;
  <img src="https://img.shields.io/badge/backend-Node.js%20%2B%20Express-339933?logo=nodedotjs&logoColor=white" alt="Node.js + Express"/>
  &nbsp;
  <img src="https://img.shields.io/badge/validation-Zod-3068B7?logo=zod&logoColor=white" alt="Zod"/>
  &nbsp;
  <img src="https://img.shields.io/badge/infra-Docker-2496ED?logo=docker&logoColor=white" alt="Docker"/>
  &nbsp;
  <img src="https://img.shields.io/badge/API-Cloudflare-F38020?logo=cloudflare&logoColor=white" alt="Cloudflare"/>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/hosted-Cloudflare%20Workers-F38020?logo=cloudflareworkers&logoColor=white" alt="Cloudflare Workers"/>
  &nbsp;
  <img src="https://img.shields.io/badge/API-Hono-E36002?logo=hono&logoColor=white" alt="Hono"/>
  &nbsp;
  <img src="https://img.shields.io/badge/database-D1-F38020?logo=cloudflare&logoColor=white" alt="Cloudflare D1"/>
  &nbsp;
  <img src="https://img.shields.io/badge/website-Astro-BC52EE?logo=astro&logoColor=white" alt="Astro"/>
</p>

<p align="center">
  <img src="./docs/assets/dashboard.png" alt="vuzon panel: alias list with destinations, catch-all card, and verified destinations" width="100%">
</p>

<a id="english"></a>

# vuzon

**vuzon** manages **email aliases on your own domain** with [Cloudflare Email Routing](https://developers.cloudflare.com/email-routing/). Give every service its own address (`netflix@yourdomain.com`, `shop@yourdomain.com`), see at a glance which ones are active, and **cut off the one that starts getting spam** — without digging through the Cloudflare dashboard. **Your mail never passes through vuzon**: each alias is a routing rule in your own Cloudflare account.

There are two ways to use it:

- **[app.vuzon.cc](https://app.vuzon.cc)** — free, in your browser, with nothing to install: sign in with Cloudflare, pick your domain and create aliases.
- **Self-hosted** — the same open-source panel as a single Docker image, for **personal use** on a **homelab or private network** with your own Cloudflare API token. It is single-user and is not meant to be exposed as a public multi-tenant service.

The rest of this README is about the **self-hosted** panel. The hosted service has its own guide at **[vuzon.cc](https://vuzon.cc/docs/)**.

---

## Features

**Aliases**

- **Create, pause, and delete** aliases on your domain — a pause keeps the rule for later. With the catch-all on, the mail of a paused or deleted alias goes there; **discard** it to cut it off.
- **Change an alias's destination** without deleting and recreating it.
- **Choose what happens to the mail**: forward it to a verified address, or **discard it** — handy to make an address look valid while receiving nothing.
- **Rename** a rule and **see every rule you own**, including the ones vuzon did not create: an Email Worker route shows its script, a fan-out shows all its addresses. Editing one of those replaces its action, so the panel asks first.
- **Random alias generator** (8 characters, `crypto.getRandomValues` — never `Math.random`, since a guessable alias defeats the point).
- **One-click copy** of the address you are about to create.
- **Search** to filter aliases as the list grows.

**Destination addresses**

- Add and remove destinations, with **verified / pending** status always visible.
- Only **verified** destinations can be picked for an alias — the server enforces it, not just the UI.

**Catch-all**

- **Pause it or change what it does** — forward the leftovers to a verified address, or discard them.
- What you **cannot** do is break it: the API always writes the "match everything" matcher and offers no delete, so the fallback rule cannot quietly stop catching mail.

**Interface**

- **English and Spanish**, switched from the account menu in the header (the translate icon on the sign-in and setup screens). English is the default; your choice is remembered in the browser.
- Error messages are localised too: the API answers with a machine-readable code and the panel writes the sentence in your language.

**Operations**

- **Single Docker image**, multi-arch **amd64 / arm64**, published to GHCR on every release.
- **No database.** All that lives on disk is three small files in the data volume: your panel credentials (hashed), the cookie signing key, and the session revocation mark. Back that volume up and treat it as secret.
- **Plain HTTP keeps working** for a homelab LAN; TLS-specific hardening (`COOKIE_SECURE`, HSTS) is opt-in.
- **Zone/account autodetection** from `DOMAIN`, so there are usually only two variables to set.
- **Credentials are set in the browser**, the first time you open the panel — not in a configuration file, and never in plain text. You can **change the username or the password** later from the account menu in the header; either change signs out every other session.
- Refuses to start with an obviously unsafe config (a template `CF_API_TOKEN`, an unwritable data directory) instead of coming up in a broken state.

> The self-hosted panel runs against **your** Cloudflare account with **your** API token: no backend in between, no telemetry, and no third-party services.

> **Heads-up:** the screenshot above shows the Spanish interface. The panel opens in **English** by default — use the account menu in the header to switch.

---

## Installation

### Docker Compose

**Quick install** (files from the [latest release](https://github.com/KN990x/vuzon/releases/latest), the same version as the `latest` image):

```bash
mkdir vuzon && cd vuzon
curl -fsSL -O https://github.com/KN990x/vuzon/releases/latest/download/docker-compose.yml \
  -o .env.example https://github.com/KN990x/vuzon/releases/latest/download/env.example
cp .env.example .env

# Fill in DOMAIN and CF_API_TOKEN
"${EDITOR:-nano}" .env

docker compose pull && docker compose up -d
```

Then **open the panel in a browser**: the first visit asks you to choose a username and a password (twice). They are stored on your server as a **scrypt hash** in the `vuzon-data` volume — there is no `AUTH_PASS` variable, and the password never exists in plain text anywhere.

<p align="center">
  <img src="./docs/assets/setup.png" alt="vuzon setup wizard: choose username and password on first visit" width="100%">
</p>

> **Finish the setup right away.** Until you do, the panel has no owner, so anyone who can reach it could claim it — the same trust-on-first-use model as Uptime Kuma or Nextcloud. The server repeats that warning in its log on every boot while it is unconfigured.

**`.env` ships with empty values on purpose** — vuzon **will not start** until you fill in `DOMAIN` and `CF_API_TOKEN`. Those two are the whole file; there is no session secret to generate by hand any more (the panel makes its own, in the data volume) and no password to write down in plain text.

**Manual:** put [`docker-compose.yml`](docker-compose.yml) and [`.env.example`](.env.example) in the same directory (attached to every release: [`docker-compose.yml`](https://github.com/KN990x/vuzon/releases/latest/download/docker-compose.yml) and [`env.example`](https://github.com/KN990x/vuzon/releases/latest/download/env.example), which GitHub serves without the leading dot), run **`cp .env.example .env`**, edit **`.env`**, then **`docker compose pull && docker compose up -d`**.

Open **http://localhost:8001** (or `http://<server-ip>:<port>` on your LAN). Another host port: **`VUZON_PORT`** in `.env`.

Problems: **`docker compose logs -f vuzon`** — startup errors name the exact variable to fix.

Login uses a signed **`vuzon_session`** cookie; the panel's own state (credential hash + signing key) lives in the **`vuzon-data`** volume. **Back that volume up** — losing it means losing the password, and the setup wizard reopens. To change your username or password later, use the account (person) icon in the header. For local image builds, pinning, and HTTP details, see **[CONTRIBUTING.md](CONTRIBUTING.md)**.

### Updating

```bash
docker compose pull && docker compose up -d
```

The image is rebuilt and published to GHCR on every release. Your `.env` is untouched; sessions survive the restart.

The shipped `docker-compose.yml` uses **`ghcr.io/kn990x/vuzon:latest`**, so `docker compose pull` brings the latest stable release. To stay on a fixed version, edit the `image:` line to a semver or major tag (e.g. `ghcr.io/kn990x/vuzon:2.1.0` or `:2`) — read the release notes before crossing a major (see the 1.x note below).

> **Updating from 1.x:** the panel credentials moved out of `.env`. `AUTH_USER` and `AUTH_PASS` are **ignored** from 2.0 on, so the first time you open the updated panel it shows the setup wizard and asks you to choose them again — this time stored hashed in the `vuzon-data` volume. Add that volume to your `docker-compose.yml` if you are reusing an older copy of the file, then delete `AUTH_USER`, `AUTH_PASS` and `SESSION_SECRET` from your `.env` — all three are ignored now. The panel generates its own signing key, so you get signed out once on the upgrade and then never again for this reason.

---

## Requirements

- **Docker** and **Docker Compose**
- A **Cloudflare** zone (domain) with **Email Routing** enabled for that zone.
- A Cloudflare **API token** with the permissions below (see **[Cloudflare API token](#cloudflare-api-token)**). Official guide: [Create API tokens](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/).

### Cloudflare API token

1. Open the Cloudflare dashboard → **My Profile** (avatar, top right) → **[API Tokens](https://dash.cloudflare.com/profile/api-tokens)**.
2. Click **Create Token** → **Create Custom Token**.
3. Under **Permissions**, add these rows (names match the English Cloudflare UI):

   | Scope | Permission | Why vuzon needs it |
   |-------|------------|-------------------|
   | **Account** → **Email Routing Addresses** | **Edit** | List, add, and remove destination addresses (`/accounts/.../email/routing/addresses`). |
   | **Zone** → **Email Routing Rules** | **Edit** | List, create, update, enable/disable, and delete routing rules (`/zones/.../email/routing/rules`). |
   | **Zone** → **Zone** | **Read** | On startup, resolve **`CF_ZONE_ID`** and **`CF_ACCOUNT_ID`** from **`DOMAIN`** via `GET /zones?name=...`. Skip this row only if you set both IDs manually in `.env`. |

4. Under **Account Resources**, choose the account that owns the zone (or **All accounts** if you accept broader access).
5. Under **Zone Resources**, restrict to **Specific zone** → your domain (recommended), or **All zones** for that account.
6. Create the token and copy the value into **`CF_API_TOKEN`** in `.env` (Cloudflare shows it **once**).

Use an **API token**, not the **Global API Key**. Prefer **least privilege** (one zone, one account) over “all zones” when possible.

---

## Environment variables

If **`.env`** exists next to `docker-compose.yml`, Compose passes it into the container (`env_file` with `required: false` on Compose **v2.24+**). Without a populated `.env`, the container may start but the process exits until **`CF_API_TOKEN`** and **`DOMAIN`** are set.

### Quick reference

Minimum: **`CF_API_TOKEN`** and **`DOMAIN`** — the panel login is not an environment variable, you choose it in the browser on the first visit. **`VUZON_PORT`** changes the **host** port (default **8001**); inside the container Compose sets **`PORT=8001`** — you usually omit **`PORT`** in `.env` for Docker.

| Variable | Purpose |
|----------|---------|
| **`CF_API_TOKEN`** | Cloudflare API token (Email Routing; see **Requirements**). |
| **`DOMAIN`** | Zone apex in Cloudflare; used to resolve zone/account if IDs are not set. |
| **`VUZON_PORT`** | Host TCP port mapped to the app (default **8001**). |
| **`VUZON_DATA_DIR`** | Where the panel keeps its credentials (hashed) and its session key. Must be writable and survive restarts. The Docker image sets **`/app/data`**, where Compose mounts the **`vuzon-data`** volume; from source it defaults to **`./data`**. |
| **`COOKIE_SECURE`** | Set to **`1`** so the session cookie is marked **`Secure`** (HTTPS / TLS-terminating proxy). **Off by default** so homelab HTTP (`http://localhost` / LAN IP) works. |
| **`VUZON_ALLOWED_HOSTS`** | Extra host names the **setup wizard** may be opened from, comma-separated (a leading dot also allows subdomains: `.example.net`). Only the first-run setup checks it: IP addresses, `localhost`, single-label names (`nas`), `.local`, `.lan`, `.home.arpa`, `.internal`, `.ts.net`, and your **`DOMAIN`** with its subdomains already work. Needed only if you set the panel up through another public name; it stops a malicious web page from claiming an unconfigured panel through DNS rebinding. |

**If autodetection from `DOMAIN` fails:** add both **`CF_ZONE_ID`** and **`CF_ACCOUNT_ID`** to your `.env` (they are not in the template — you only need them when the startup error asks for them). Autodetection also stops if two zones share the same name — the startup error says so.

**Behind a reverse proxy (nginx, Traefik, etc.):** set **`TRUST_PROXY`** so Express trusts `X-Forwarded-*`, sees the real client IP, and login rate limiting works correctly. Accepted values: a **hop count** (`1`, `2`, …), one of **`loopback`** / **`linklocal`** / **`uniquelocal`**, or an **IP/CIDR list** (`10.0.0.0/8`, `127.0.0.1, 192.168.1.0/24`). An unrecognised value leaves it **off** and logs a warning at startup. With TLS termination, also set **`COOKIE_SECURE=1`**. **Both off by default.**

> **Leave `TRUST_PROXY` off unless a trusted proxy is the only way to reach the panel.** With it on, anything that can connect directly can forge `X-Forwarded-For` and get a fresh login rate-limit quota per fake IP — which is the opposite of what you turned it on for. The default `docker-compose.yml` publishes the port on every interface: with a proxy in front, change its `ports:` line to `"127.0.0.1:${VUZON_PORT:-8001}:8001"` (proxy on the same host), or drop it when the proxy shares the Compose network.

**Local `pnpm start`:** **`PORT`** overrides **`VUZON_PORT`** for the listen port. The Docker image sets **`NODE_ENV=production`**; cookies stay usable over HTTP unless you set **`COOKIE_SECURE=1`**.

Other developer-oriented variables (`VUZON_PUBLIC_DIR`): **[CONTRIBUTING.md](CONTRIBUTING.md)**.

---

## Basic usage

1. **Enable Email Routing** on the zone (Cloudflare dashboard).
2. Add a **destination address** (a verification email is sent). It stays **Pending** until you click the link in that email.
3. Sign in to vuzon and create an **alias (rule)** with a lowercase local part and a **verified** destination — or hit the shuffle icon for a random one.
4. Later: **switch its destination** from the dropdown on the alias row, **pause** it with the toggle, open the **pencil** to change the action or rename it, or delete it.

vuzon only writes actions it fully understands — forward to one verified address, or discard. A rule using anything else is shown but not editable here, so routing you configured outside the panel is never overwritten by a guess.

---

## Security

**What you should do**

- Prefer **API tokens** with **least privilege** (one zone, one account), not the Global API Key.
- Choose a strong panel password in the setup wizard (minimum 12 characters; it is stored as a scrypt hash, never in the clear).
- If the panel is reachable from the internet, use **TLS** (reverse proxy), set **`COOKIE_SECURE=1`**, and sound network hygiene.

**What vuzon does**

- **Refuses to start** with an unwritable data directory or a template `CF_API_TOKEN` / `DOMAIN`.
- Panel credentials are compared in **constant time**; login is rate-limited to **10 attempts / 15 min**.
- **Logging out from a live session invalidates the cookie**, not just the browser copy — a cookie captured earlier stops working. (A logout sent without a valid session only clears the caller's own cookie, so it cannot be used to sign everyone else out.)
- **Sessions expire 7 days after sign-in, enforced by the server.** The cookie's own `maxAge` only asks the browser to forget it; the panel checks the age of every session on every request, so a cookie copied off the wire stops working on its own even if you never log out.
- Cloudflare's error text is **logged server-side and never returned to the browser**; upstream 401/403 are normalised to 502 so they can't be mistaken for your own session expiring.
- Strict **CSP**, `nosniff`, `Referrer-Policy`, and `Cache-Control: no-store` on every API response.
- The published **API token is never logged or returned**, and the container runs as a **non-root** user, read-only, with all capabilities dropped.

Found a security issue? **Do not open a public issue.** Report it privately via [GitHub Security Advisories](https://github.com/KN990x/vuzon/security/advisories/new) — see [SECURITY.md](SECURITY.md).

---

## Repository layout and licenses

| Path | What it is | License |
|---|---|---|
| `apps/selfhost-server`, `apps/selfhost-web` | The self-hosted panel (this README, the Docker image) | Apache-2.0 |
| `packages/core`, `packages/panel` | Shared Cloudflare client, Email Routing logic and panel UI | Apache-2.0 |
| `apps/cloud` | The hosted service at [app.vuzon.cc](https://app.vuzon.cc) (Cloudflare Worker) | [FSL-1.1-ALv2](apps/cloud/LICENSE.md) |
| `apps/site` | The website at [vuzon.cc](https://vuzon.cc) | Apache-2.0 |

Everything outside `apps/cloud` is [Apache-2.0](LICENSE). `apps/cloud` uses the Functional Source License: you can read, run and modify it for any purpose except offering a competing hosted service, and each version becomes Apache-2.0 two years after its release.

---

## Development

Clone the repo, run tests, and build without Docker: **[CONTRIBUTING.md](CONTRIBUTING.md)**.

---

<a id="spanish"></a>

# vuzon

**vuzon** gestiona **alias de correo en tu propio dominio** con [Cloudflare Email Routing](https://developers.cloudflare.com/email-routing/). Da a cada servicio su propia dirección (`netflix@tudominio.com`, `tienda@tudominio.com`), mira de un vistazo cuáles siguen activos y **corta el que empiece a recibir spam** — sin rebuscar en el panel de Cloudflare. **Tu correo nunca pasa por vuzon**: cada alias es una regla de enrutamiento en tu propia cuenta de Cloudflare.

Hay dos formas de usarlo:

- **[app.vuzon.cc](https://app.vuzon.cc)** — gratis, en el navegador y sin instalar nada: entras con Cloudflare, eliges tu dominio y creas alias.
- **Autoalojado** — el mismo panel de código abierto en una sola imagen Docker, para **uso personal** en **homelab o red privada** con tu propio token de la API de Cloudflare. Es de un solo usuario y no está pensado para exponerse como servicio público multiinquilino.

El resto de este README trata del panel **autoalojado**. El servicio tiene su propia guía en **[vuzon.cc](https://vuzon.cc/es/docs/)**.

---

## Características

**Alias**

- **Crear, pausar y borrar** alias de tu dominio — pausar conserva la regla para más adelante. Con el catch-all activo, el correo de un alias pausado o borrado va a él; **descártalo** para cortarlo.
- **Cambiar el destino de un alias** sin tener que borrarlo y volver a crearlo.
- **Elegir qué pasa con el correo**: reenviarlo a una dirección verificada, o **descartarlo** — útil para que una dirección parezca válida sin recibir nada.
- **Renombrar** una regla y **ver todas las que tienes**, incluidas las que no creó vuzon: una ruta a un Email Worker muestra su script, y un reenvío múltiple todas sus direcciones. Editar una de esas sustituye su acción, así que el panel pregunta antes.
- **Generador de alias aleatorios** (8 caracteres, `crypto.getRandomValues` — nunca `Math.random`: un alias predecible anula el propósito del panel).
- **Copiar con un clic** la dirección que estás a punto de crear.
- **Búsqueda** para filtrar los alias según crece la lista.

**Direcciones de destino**

- Añade y elimina destinos, con el estado **verificado / pendiente** siempre a la vista.
- Solo pueden elegirse destinos **verificados** para un alias — lo comprueba el servidor, no solo la interfaz.

**Catch-all**

- **Páusalo o cambia lo que hace**: reenviar el correo sobrante a una dirección verificada, o descartarlo.
- Lo que **no** puedes es romperlo: la API escribe siempre el matcher «todo» y no ofrece borrado, así que la regla de reserva no puede dejar de capturar correo sin que te enteres.

**Interfaz**

- **Inglés y español**, que se cambian en el menú de cuenta de la cabecera (en las pantallas de acceso y de instalación, con el icono de traducción). El idioma por defecto es el inglés; tu elección se recuerda en el navegador.
- Los mensajes de error también se traducen: la API responde con un código y es el panel quien escribe la frase en tu idioma.

**Operación**

- **Una sola imagen Docker**, multiarquitectura **amd64 / arm64**, publicada en GHCR con cada release.
- **Sin base de datos.** En disco solo hay tres ficheros pequeños en el volumen de datos: tus credenciales del panel (con hash), la clave de firma de la cookie y la marca de revocación de sesiones. Haz copia de ese volumen y trátalo como material secreto.
- **El HTTP plano sigue funcionando** en una LAN de homelab; lo específico de TLS (`COOKIE_SECURE`, HSTS) es opcional.
- **Autodetección de zona y cuenta** a partir de `DOMAIN`, así que normalmente solo hay dos variables que definir.
- **Las credenciales se eligen en el navegador**, la primera vez que abres el panel: ni en un fichero de configuración, ni nunca en texto plano. Después puedes **cambiar el usuario o la contraseña** desde el menú de cuenta de la cabecera; cualquiera de los dos cambios cierra el resto de sesiones.
- Se niega a arrancar con una configuración claramente insegura (`CF_API_TOKEN` de plantilla, directorio de datos no escribible) en vez de levantarse en un estado roto.

> El panel autoalojado funciona contra **tu** cuenta de Cloudflare con **tu** token de API: sin backend intermedio, sin telemetría y sin servicios de terceros.

---

## Instalación

### Docker Compose

**Instalación rápida** (archivos de la [última release](https://github.com/KN990x/vuzon/releases/latest), la misma versión que la imagen `latest`):

```bash
mkdir vuzon && cd vuzon
curl -fsSL -O https://github.com/KN990x/vuzon/releases/latest/download/docker-compose.yml \
  -o .env.example https://github.com/KN990x/vuzon/releases/latest/download/env.example
cp .env.example .env

# Rellena DOMAIN y CF_API_TOKEN
"${EDITOR:-nano}" .env

docker compose pull && docker compose up -d
```

Después, **abre el panel en el navegador**: la primera visita te pide elegir usuario y contraseña (repetida). Se guardan en tu servidor como **hash scrypt** en el volumen `vuzon-data` — no hay variable `AUTH_PASS`, y la contraseña no existe en texto plano en ningún sitio.

<p align="center">
  <img src="./docs/assets/setup.png" alt="Asistente de instalación de vuzon: elegir usuario y contraseña en la primera visita" width="100%">
</p>

> **Termina la instalación cuanto antes.** Hasta que lo hagas el panel no tiene dueño, así que cualquiera que llegue a él podría reclamarlo — el mismo modelo de confianza en el primer uso que Uptime Kuma o Nextcloud. El servidor repite ese aviso en su log en cada arranque mientras siga sin configurar.

**`.env` viene con los valores vacíos a propósito** — vuzon **no arranca** hasta que rellenes `DOMAIN` y `CF_API_TOKEN`. Esos dos son todo el fichero: ya no hay ningún secreto de sesión que generar a mano (el panel se crea el suyo, en el volumen de datos) ni contraseña que apuntar en texto plano.

**Manual:** coloca [`docker-compose.yml`](docker-compose.yml) y [`.env.example`](.env.example) en el mismo directorio (van adjuntos a cada release: [`docker-compose.yml`](https://github.com/KN990x/vuzon/releases/latest/download/docker-compose.yml) y [`env.example`](https://github.com/KN990x/vuzon/releases/latest/download/env.example), que GitHub sirve sin el punto inicial), ejecuta **`cp .env.example .env`**, edita **`.env`**, y luego **`docker compose pull && docker compose up -d`**.

Abre **http://localhost:8001** (o `http://<server-ip>:<port>` en tu LAN). Otro puerto del anfitrión: **`VUZON_PORT`** en `.env`.

Problemas: **`docker compose logs -f vuzon`** — los errores de arranque nombran la variable exacta que hay que corregir.

El inicio de sesión usa una cookie firmada **`vuzon_session`**; el estado propio del panel (hash de la credencial + clave de firma) vive en el volumen **`vuzon-data`**. **Haz copia de ese volumen**: perderlo es perder la contraseña, y el asistente de instalación se vuelve a abrir. Para cambiar el usuario o la contraseña más adelante, usa el icono de cuenta (la silueta de persona) de la cabecera. Para build local de imagen, pinning y detalles HTTP, ver **[CONTRIBUTING.md](CONTRIBUTING.md)**.

### Actualizar

```bash
docker compose pull && docker compose up -d
```

La imagen se reconstruye y publica en GHCR con cada release. Tu `.env` no se toca; las sesiones sobreviven al reinicio.

El `docker-compose.yml` que se distribuye usa **`ghcr.io/kn990x/vuzon:latest`**, así que `docker compose pull` trae la última release estable. Para fijar una versión, edita la línea `image:` a un tag semver o mayor (p. ej. `ghcr.io/kn990x/vuzon:2.1.0` o `:2`) — lee las notas de la release antes de cruzar una mayor (mira la nota sobre 1.x más abajo).

> **Actualizar desde 1.x:** las credenciales del panel han salido del `.env`. `AUTH_USER` y `AUTH_PASS` se **ignoran** a partir de 2.0, así que la primera vez que abras el panel actualizado verás el asistente de instalación pidiéndote elegirlas de nuevo — esta vez guardadas con hash en el volumen `vuzon-data`. Añade ese volumen a tu `docker-compose.yml` si reutilizas una copia antigua del fichero, y borra `AUTH_USER`, `AUTH_PASS` y `SESSION_SECRET` de tu `.env`: los tres se ignoran ahora. El panel genera su propia clave de firma, así que te desconectará una vez al actualizar y nunca más por este motivo.

---

## Requisitos

- **Docker** y **Docker Compose**
- Una **zona** (dominio) en **Cloudflare** con **Email Routing** habilitado para esa zona.
- Un **token de API** de Cloudflare con los permisos siguientes (ver **[Token de API de Cloudflare](#token-de-api-de-cloudflare)**). Guía oficial: [Crear tokens de API](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/).

### Token de API de Cloudflare

1. Abre el panel de Cloudflare → **My Profile** (avatar, arriba a la derecha) → **[API Tokens](https://dash.cloudflare.com/profile/api-tokens)**.
2. Pulsa **Create Token** → **Create Custom Token**.
3. En **Permissions**, añade estas filas (los nombres coinciden con la interfaz en inglés de Cloudflare):

   | Ámbito | Permiso | Para qué lo necesita vuzon |
   |--------|---------|----------------------------|
   | **Account** → **Email Routing Addresses** | **Edit** | Listar, añadir y quitar direcciones de destino (`/accounts/.../email/routing/addresses`). |
   | **Zone** → **Email Routing Rules** | **Edit** | Listar, crear, actualizar, habilitar/deshabilitar y borrar reglas de enrutamiento (`/zones/.../email/routing/rules`). |
   | **Zone** → **Zone** | **Read** | Al arrancar, resolver **`CF_ZONE_ID`** y **`CF_ACCOUNT_ID`** a partir de **`DOMAIN`** mediante `GET /zones?name=...`. Omite esta fila solo si defines ambos IDs manualmente en `.env`. |

4. En **Account Resources**, elige la cuenta propietaria de la zona (o **All accounts** si aceptas un acceso más amplio).
5. En **Zone Resources**, restringe a **Specific zone** → tu dominio (recomendado), o **All zones** de esa cuenta.
6. Crea el token y copia el valor en **`CF_API_TOKEN`** de `.env` (Cloudflare lo muestra **una sola vez**).

Usa un **token de API**, no la **Global API Key**. Prioriza **el menor privilegio posible** (una zona, una cuenta) frente a «todas las zonas» cuando puedas.

---

## Variables de entorno

Si existe **`.env`** junto a `docker-compose.yml`, Compose lo pasa al contenedor (`env_file` con `required: false` en Compose **v2.24+**). Sin un **`.env`** rellenado, el contenedor puede arrancar pero el proceso termina hasta que estén definidos **`CF_API_TOKEN`** y **`DOMAIN`**.

### Referencia rápida

Mínimo: **`CF_API_TOKEN`** y **`DOMAIN`** — el acceso al panel no es una variable de entorno, lo eliges en el navegador en la primera visita. **`VUZON_PORT`** cambia el puerto del **anfitrión** (por defecto **8001**); dentro del contenedor Compose define **`PORT=8001`** — en Docker sueles omitir **`PORT`** en `.env`.

| Variable | Propósito |
|----------|-----------|
| **`CF_API_TOKEN`** | Token de API de Cloudflare (Email Routing; ver **Requisitos**). |
| **`DOMAIN`** | Apex de la zona en Cloudflare; sirve para resolver zona/cuenta si no hay IDs. |
| **`VUZON_PORT`** | Puerto TCP del anfitrión asignado a la app (por defecto **8001**). |
| **`VUZON_DATA_DIR`** | Dónde guarda el panel sus credenciales (con hash) y su clave de sesión. Debe ser escribible y sobrevivir a los reinicios. La imagen Docker fija **`/app/data`**, donde Compose monta el volumen **`vuzon-data`**; desde el código fuente, por defecto **`./data`**. |
| **`COOKIE_SECURE`** | Pon **`1`** para marcar la cookie de sesión como **`Secure`** (HTTPS / proxy con TLS). **Desactivado por defecto** para que funcione el HTTP de homelab (`http://localhost` / IP en la LAN). |
| **`VUZON_ALLOWED_HOSTS`** | Nombres de host adicionales desde los que se puede abrir el **asistente de instalación**, separados por comas (un punto delante permite también los subdominios: `.example.net`). Solo lo comprueba la configuración inicial: las direcciones IP, `localhost`, los nombres de una sola etiqueta (`nas`), `.local`, `.lan`, `.home.arpa`, `.internal`, `.ts.net` y tu **`DOMAIN`** con sus subdominios ya funcionan. Solo hace falta si configuras el panel a través de otro nombre público; impide que una web maliciosa reclame un panel sin configurar mediante DNS rebinding. |

**Si la autodetección a partir de `DOMAIN` falla:** añade **`CF_ZONE_ID`** y **`CF_ACCOUNT_ID`** a tu `.env` (no están en la plantilla: solo hacen falta si el error de arranque te los pide). La autodetección también se detiene si hay dos zonas con el mismo nombre — el error de arranque lo indica.

**Detrás de un proxy inverso (nginx, Traefik, etc.):** define **`TRUST_PROXY`** para que Express confíe en `X-Forwarded-*`, vea la IP real del cliente y el rate limit de login sea correcto. Valores aceptados: un **número de saltos** (`1`, `2`, …), **`loopback`** / **`linklocal`** / **`uniquelocal`**, o una **lista de IP/CIDR** (`10.0.0.0/8`, `127.0.0.1, 192.168.1.0/24`). Un valor no reconocido lo deja **desactivado** y deja un aviso en el arranque. Con terminación TLS, también **`COOKIE_SECURE=1`**. **Ambos desactivados por defecto.**

> **Deja `TRUST_PROXY` desactivado salvo que el proxy de confianza sea la única vía de llegar al panel.** Con él activado, cualquiera que pueda conectarse directamente puede falsificar `X-Forwarded-For` y obtener una cuota nueva de rate limit de login por cada IP inventada, que es justo lo contrario de para lo que lo activaste. El `docker-compose.yml` por defecto publica el puerto en todas las interfaces: con un proxy delante, cambia su línea `ports:` por `"127.0.0.1:${VUZON_PORT:-8001}:8001"` (proxy en la misma máquina), o quítala si el proxy comparte la red de Compose.

**`pnpm start` en local:** **`PORT`** tiene prioridad sobre **`VUZON_PORT`** para el puerto de escucha. La imagen Docker fija **`NODE_ENV=production`**; las cookies siguen siendo usables por HTTP salvo que actives **`COOKIE_SECURE=1`**.

Otras variables orientadas a desarrollo (`VUZON_PUBLIC_DIR`): **[CONTRIBUTING.md](CONTRIBUTING.md)**.

---

## Uso básico

1. **Habilita Email Routing** en la zona (panel de Cloudflare).
2. Añade una **dirección de destino** (se envía un correo de verificación). Queda en **Pendiente** hasta que pulses el enlace de ese correo.
3. Inicia sesión en vuzon y crea un **alias (regla)** con una parte local en minúsculas y un destino **verificado** — o pulsa el icono de barajar para uno aleatorio.
4. Más adelante: **cambia su destino** desde el desplegable de la fila del alias, **pausa** con el interruptor, abre el **lápiz** para cambiar la acción o renombrarlo, o bórralo.

vuzon solo escribe acciones que entiende del todo: reenviar a una dirección verificada, o descartar. Una regla que use cualquier otra cosa se muestra pero no se edita aquí, así que el enrutamiento que hayas configurado fuera del panel nunca se sobrescribe a ciegas.

---

## Seguridad

**Lo que deberías hacer tú**

- Prioriza **tokens de API** con **el menor privilegio posible** (una zona, una cuenta), no la Global API Key.
- Elige una contraseña de panel fuerte en el asistente de instalación (mínimo 12 caracteres; se guarda como hash scrypt, nunca en claro).
- Si el panel es accesible desde internet, usa **TLS** (proxy inverso), activa **`COOKIE_SECURE=1`** y buenas prácticas de red.

**Lo que hace vuzon**

- **Se niega a arrancar** con un directorio de datos no escribible o un `CF_API_TOKEN` / `DOMAIN` de plantilla.
- Las credenciales del panel se comparan en **tiempo constante**; el login está limitado a **10 intentos / 15 min**.
- **Cerrar sesión con una sesión válida invalida la cookie**, no solo la copia del navegador: una cookie capturada antes deja de funcionar. (Un logout sin sesión válida solo borra la cookie de quien lo envía, así que no sirve para cerrar la sesión de nadie más.)
- **Las sesiones caducan a los 7 días del inicio de sesión, y lo comprueba el servidor.** El `maxAge` de la cookie solo le pide al navegador que la olvide; el panel verifica la antigüedad de cada sesión en cada petición, así que una cookie capturada deja de servir por sí sola aunque nunca cierres sesión.
- El texto de error de Cloudflare se **registra en el servidor y nunca se devuelve al navegador**; los 401/403 upstream se normalizan a 502 para que no se confundan con la caducidad de tu propia sesión.
- **CSP** estricta, `nosniff`, `Referrer-Policy` y `Cache-Control: no-store` en todas las respuestas de la API.
- El **token de API nunca se registra ni se devuelve**, y el contenedor se ejecuta como usuario **no root**, en solo lectura y sin capabilities.

¿Has encontrado un problema de seguridad? **No abras una issue pública.** Repórtalo en privado vía [GitHub Security Advisories](https://github.com/KN990x/vuzon/security/advisories/new) — ver [SECURITY.md](SECURITY.md).

---

## Estructura del repositorio y licencias

| Ruta | Qué es | Licencia |
|---|---|---|
| `apps/selfhost-server`, `apps/selfhost-web` | El panel autoalojado (este README, la imagen Docker) | Apache-2.0 |
| `packages/core`, `packages/panel` | Cliente de Cloudflare, lógica de Email Routing e interfaz del panel, compartidos | Apache-2.0 |
| `apps/cloud` | El servicio alojado en [app.vuzon.cc](https://app.vuzon.cc) (Worker de Cloudflare) | [FSL-1.1-ALv2](apps/cloud/LICENSE.md) |
| `apps/site` | La web [vuzon.cc](https://vuzon.cc) | Apache-2.0 |

Todo lo que está fuera de `apps/cloud` es [Apache-2.0](LICENSE). `apps/cloud` usa la Functional Source License: puedes leerlo, ejecutarlo y modificarlo con cualquier fin salvo ofrecer un servicio alojado que compita, y cada versión pasa a Apache-2.0 dos años después de publicarse.

---

## Desarrollo

Clona el repositorio, ejecuta tests y haz build sin Docker: **[CONTRIBUTING.md](CONTRIBUTING.md)**.
