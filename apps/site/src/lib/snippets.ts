/**
 * Multi-line code samples used from MDX docs pages.
 *
 * They live here (not inline in the MDX) because MDX strips the JSX
 * element's indentation from multi-line attribute expressions, which
 * silently corrupts indentation-sensitive snippets like YAML.
 */

/**
 * Reference docker-compose.yml, byte-identical to the one in the latest release tag
 * (`scripts/facts-check.ts` compares them).
 */
export const composeYaml = `services:
  vuzon:
    container_name: vuzon
    image: ghcr.io/kn990x/vuzon:latest
    env_file:
      - path: .env
        required: false
    environment:
      PORT: "8001"
    restart: unless-stopped
    init: true
    read_only: true
    tmpfs:
      - /tmp
    volumes:
      - vuzon-data:/app/data
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    ports:
      - "\${VUZON_PORT:-8001}:8001"
    # Healthcheck is declared in the Dockerfile; compose inherits it.

volumes:
  vuzon-data:`;

/**
 * Quick-install commands from the README. They download the files attached to the latest release
 * (the same version as the `latest` image), never `main`; GitHub serves `.env.example` as `env.example`.
 */
export const quickInstall = `$ mkdir vuzon && cd vuzon
$ curl -fsSL -O https://github.com/KN990x/vuzon/releases/latest/download/docker-compose.yml \\
    -o .env.example https://github.com/KN990x/vuzon/releases/latest/download/env.example
$ cp .env.example .env`;

export const envRequired = {
  en: `# The email domain you manage in Cloudflare, e.g. mydomain.dev
DOMAIN=

# Cloudflare API token (see the Cloudflare page)
CF_API_TOKEN=`,
  es: `# El dominio de correo que gestionas en Cloudflare, p. ej. midominio.dev
DOMAIN=

# Token de API de Cloudflare (ver la página Cloudflare)
CF_API_TOKEN=`,
};

export const envProxy = {
  en: `# Behind a TLS-terminating reverse proxy, one hop away
TRUST_PROXY=1
COOKIE_SECURE=1`,
  es: `# Detrás de un proxy inverso con TLS, a un salto
TRUST_PROXY=1
COOKIE_SECURE=1`,
};

export const backupCmd = `$ docker compose stop vuzon
$ docker run --rm -v vuzon_vuzon-data:/data -v "$PWD":/backup alpine \\
    tar czf /backup/vuzon-data.tgz -C /data .
$ docker compose start vuzon`;

export const restoreCmd = `$ docker compose stop vuzon
$ docker run --rm -v vuzon_vuzon-data:/data -v "$PWD":/backup alpine \\
    sh -c "rm -rf /data/* && tar xzf /backup/vuzon-data.tgz -C /data"
$ docker compose start vuzon`;
