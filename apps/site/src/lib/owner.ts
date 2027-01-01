/**
 * The "View owner details" button of the legal notice and the privacy policy: its switch, the
 * Worker secrets it reads and its texts.
 *
 * The details themselves (name, tax id, address, phone) are personal data and this repository is
 * public: they live only in the Worker's secrets and only leave through `OWNER_DETAILS_PATH`, when
 * the button is pressed. Never write them, or anything that looks like them, in code or tests.
 *
 * Shared by the website, the Worker (apps/cloud/src/worker/owner.ts) and the deploy scripts, so
 * the page and the route cannot disagree. Keep it free of imports: Node runs it as it is.
 */

/**
 * The switch. Off: the pages say what they always said, without a button, and the route is a 404
 * even if the secrets are set. On: `deploy:worker` refuses to deploy while a secret is missing.
 * Turning it on also means updating `LEGAL_UPDATED_AT` (legal.ts).
 */
export const OWNER_DETAILS_PUBLISHED: boolean = false;

/** On the website host only. Under `/api/`, so it already reaches the Worker. */
export const OWNER_DETAILS_PATH = '/api/owner';

/** Field of the route's response → Worker secret that holds it. */
export const OWNER_SECRETS = {
  name: 'TITULAR_NOMBRE',
  taxId: 'TITULAR_NIF',
  address: 'TITULAR_DIRECCION',
  phone: 'TITULAR_TELEFONO',
} as const;

export type OwnerDetails = Record<keyof typeof OWNER_SECRETS, string>;

/** Who the owner is, as the legal texts say it once the switch is on. */
export const OWNER_TEXTS = {
  en: {
    notice:
      'KN990x is the trade name used by the owner of this website, a self-employed independent developer based in Spain.',
    controller:
      'The controller of the personal data processed by vuzon (app.vuzon.cc) and this website is their owner, a self-employed independent developer based in Spain who works under the trade name KN990x.',
    provider: 'It is provided by KN990x, the trade name of a self-employed independent developer based in Spain.',
  },
  es: {
    notice:
      'vuzon.cc y vuzon (app.vuzon.cc) los publica KN990x, nombre comercial de un desarrollador independiente, profesional autónomo con residencia en España.',
    controller:
      'El responsable de los datos personales que se tratan en vuzon (app.vuzon.cc) y en esta web es KN990x, nombre comercial de un desarrollador independiente, profesional autónomo con residencia en España.',
    provider:
      'Lo ofrece KN990x, nombre comercial de un desarrollador independiente, profesional autónomo con residencia en España.',
  },
} as const;

export const OWNER_LABELS = {
  en: {
    show: 'View owner details',
    loading: 'Loading…',
    error: 'The details could not be loaded. Try again or request them at',
    name: 'Name',
    tradeName: 'Trade name',
    taxId: 'Tax ID (NIF)',
    address: 'Address',
    phone: 'Phone',
    email: 'Email',
  },
  es: {
    show: 'Ver datos del titular',
    loading: 'Cargando…',
    error: 'No se han podido cargar. Vuelve a intentarlo o pídelos en',
    name: 'Nombre',
    tradeName: 'Nombre comercial',
    taxId: 'NIF',
    address: 'Dirección',
    phone: 'Teléfono',
    email: 'Correo',
  },
} as const;
