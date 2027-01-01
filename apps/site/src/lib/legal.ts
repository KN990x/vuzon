import type { Locale } from '../i18n';
import { CLOUD } from './cloudFacts';
import { OWNER_DETAILS_PUBLISHED, OWNER_TEXTS } from './owner';
import { APP_URL } from './product';

/**
 * Legal texts of vuzon.cc and vuzon (app.vuzon.cc): legal notice, privacy, cookies, terms and
 * accessibility.
 * One source, sections as data, one page component that renders them.
 *
 * The texts describe what vuzon really does (apps/cloud: `migrations/`, `oauth/config.ts`).
 * If the app starts storing something else, asks for another permission or keeps data longer,
 * this file changes BEFORE that is deployed.
 */
export const LEGAL_UPDATED_AT = '2026-12-22';

/**
 * Owner of vuzon.cc and vuzon, and data controller (GDPR art. 13: identity and contact).
 *
 * The owner is the individual who publishes as KN990x; the real name, tax id and address are
 * NOT in this repository. They are given on request (`DATA_ON_REQUEST`) until the switch in
 * owner.ts is on; then the texts below change to `OWNER_TEXTS` and a button shows the details,
 * which the Worker reads from its secrets. Spanish law applies. Never add the real name here, and
 * never "we", "team" or "company": KN990x is one person.
 *
 * **If vuzon starts charging** (a paid plan, a fee on purchases), LSSI-CE art. 10 requires the
 * name, tax id and address on the legal notice: come back to this file first.
 */
export const LEGAL_OWNER = {
  name: 'KN990x',
  /**
   * KN990x's contact address (Zoho Mail, EU), the same as kn990x.dev: vuzon is a KN990x
   * project, so it uses KN990x's mail instead of its own address on vuzon.cc.
   */
  legalEmail: 'hello@kn990x.dev',
  description: {
    en: 'an individual resident in Spain who publishes vuzon under the pseudonym KN990x',
    es: 'una persona física con residencia en España que publica vuzon bajo el seudónimo KN990x',
  },
};

export const DATA_ON_REQUEST = {
  en: `The owner's full identification details are provided on request by writing to ${LEGAL_OWNER.legalEmail}.`,
  es: `Los datos identificativos completos del titular se facilitan a quien los solicite escribiendo a ${LEGAL_OWNER.legalEmail}.`,
};

export const LEGAL_DOC_KEYS = ['notice', 'privacy', 'cookies', 'terms', 'accessibility'] as const;
export type LegalDocKey = (typeof LEGAL_DOC_KEYS)[number];

export type LegalSection = {
  title: string;
  paragraphs?: string[];
  items?: string[];
  /** Ends with the "View owner details" button (OwnerDetails.astro). */
  ownerDetails?: boolean;
};

export type LegalDocument = {
  key: LegalDocKey;
  /** Locale-less path, e.g. "/privacy/". */
  path: string;
  title: string;
  description: string;
  sections: LegalSection[];
};

const app = APP_URL.replace(/\/$/, '');

/** Who provides the service, in the terms of use. */
const provider = {
  en: OWNER_DETAILS_PUBLISHED ? OWNER_TEXTS.en.provider : `It is provided by ${LEGAL_OWNER.name}, ${LEGAL_OWNER.description.en}.`,
  es: OWNER_DETAILS_PUBLISHED ? OWNER_TEXTS.es.provider : `Lo ofrece ${LEGAL_OWNER.name}, ${LEGAL_OWNER.description.es}.`,
};

const documents: Record<Locale, Record<LegalDocKey, LegalDocument>> = {
  en: {
    notice: {
      key: 'notice',
      path: '/legal/',
      title: 'Legal notice',
      description: 'Who publishes vuzon.cc and vuzon, how to contact them and the general terms of this website.',
      sections: [
        {
          title: 'Owner',
          paragraphs: [
            OWNER_DETAILS_PUBLISHED
              ? OWNER_TEXTS.en.notice
              : `vuzon.cc and vuzon (${app}) are published by ${LEGAL_OWNER.description.en}, an independent developer. ${DATA_ON_REQUEST.en}`,
            `Contact email: ${LEGAL_OWNER.legalEmail}`,
          ],
          ownerDetails: OWNER_DETAILS_PUBLISHED,
        },
        {
          title: 'Purpose',
          paragraphs: [
            'This website presents vuzon, a free panel for Cloudflare Email Routing at app.vuzon.cc, with its documentation and the open-source code to self-host it. The app has its own terms of use.',
            'vuzon is free. Nothing on this website is sold, and the optional Ko-fi button is a voluntary donation.',
          ],
        },
        {
          title: 'Intellectual property',
          paragraphs: [
            'The code of vuzon is public in KN990x/vuzon: everything is under the Apache-2.0 license except the hosted service (apps/cloud), which uses the Functional Source License (FSL-1.1-ALv2) and becomes Apache-2.0 two years after each release. Unless stated otherwise, the texts, design and brand elements of this website belong to KN990x.',
            'Cloudflare and Email Routing are trademarks of Cloudflare, Inc. vuzon is an independent project, not affiliated with or endorsed by Cloudflare.',
          ],
        },
        {
          title: 'Liability',
          paragraphs: [
            'The documentation is kept in line with the product, but may contain errors or describe a version other than yours. Check the release notes of your version.',
            'External links lead to third-party services whose content, policies and availability KN990x does not control.',
          ],
        },
        {
          title: 'Applicable law',
          paragraphs: [
            'This website is governed by Spanish law, without prejudice to the mandatory consumer protection rules of your country of residence.',
          ],
        },
      ],
    },
    privacy: {
      key: 'privacy',
      path: '/privacy/',
      title: 'Privacy policy',
      description:
        'What vuzon and vuzon.cc store about you, why, for how long and how to delete it. No email address, no aliases, never your mail.',
      sections: [
        {
          title: 'Controller',
          paragraphs: [
            OWNER_DETAILS_PUBLISHED
              ? `${OWNER_TEXTS.en.controller} Contact: ${LEGAL_OWNER.legalEmail}.`
              : `The controller of the personal data processed by vuzon (${app}) and this website is the owner of the vuzon project, ${LEGAL_OWNER.description.en}. Contact: ${LEGAL_OWNER.legalEmail}. ${DATA_ON_REQUEST.en}`,
          ],
          ownerDetails: OWNER_DETAILS_PUBLISHED,
        },
        {
          title: 'In short',
          items: [
            'Your mail never passes through vuzon: Cloudflare receives it and forwards it to your inbox.',
            'vuzon does not store your email address, your aliases or your destination addresses. They live in your Cloudflare account and are read live.',
            'What it stores is the minimum to keep you signed in and act on your Cloudflare account, with the access tokens encrypted.',
            'The self-hosted version runs on your own server and sends nothing to vuzon.',
          ],
        },
        {
          title: 'What vuzon processes',
          items: [
            'Your Cloudflare user id: an opaque identifier Cloudflare gives when you sign in. Cloudflare does not give vuzon your name or email address. With it, the dates you signed up and last signed in, and whether the account is active or suspended.',
            'The permissions you granted and the Cloudflare access and refresh tokens, encrypted with AES-256-GCM and keys kept outside the database.',
            'The domains you add: Cloudflare zone id, account id and domain name.',
            'Sessions: a SHA-256 hash of the session cookie (never the cookie itself), its dates and a hash of your browser’s user agent.',
            'An activity log: which action, on which Cloudflare id or, for a purchase, which domain, with what result and when. It contains no email addresses.',
            'If you buy a domain: the domain, the Cloudflare account it is bought in, the registration and renewal price quoted by Cloudflare, and the state of the purchase with its dates. No contact or payment details: Cloudflare keeps those.',
            'Usage of the daily limits: a hash of your Cloudflare user id, the action (new destination address or domain purchase) and when.',
            'Technical data of each request (such as the IP address), processed by Cloudflare as hosting provider to serve and protect the service. vuzon’s own logs record only technical events (route, status, error codes): never IP addresses, cookies, tokens, email addresses or user ids.',
          ],
          paragraphs: [
            'When you add a destination address, vuzon passes it to Cloudflare, which sends the verification email; vuzon does not keep it. Your aliases and rules are read from Cloudflare each time you open the panel.',
          ],
        },
        {
          title: 'Purposes and legal basis',
          items: [
            'Providing the service you ask for — signing you in and managing Email Routing and, if you choose, buying a domain in your Cloudflare account: performance of the terms of use you accept (GDPR art. 6.1.b).',
            'Keeping the service secure, preventing abuse and watching its capacity: legitimate interest (art. 6.1.f).',
          ],
        },
        {
          title: 'Retention',
          items: [
            `Sessions: ${CLOUD.sessionIdleDays} days without use, ${CLOUD.sessionMaxDays} days at most.`,
            `Sign-in state: ${CLOUD.signInMinutes} minutes, single use.`,
            `Activity log: ${CLOUD.auditRetentionDays} days.`,
            'Tokens: until you disconnect Cloudflare or delete your account.',
            `Domain prices you ask for but never confirm: ${CLOUD.quoteRetentionHours} hours.`,
            'Cloudflare user id, sign-up and last sign-in dates, whether the account is active or suspended, domains and purchases sent to Cloudflare: until you delete your account.',
            `Usage of the daily limits: ${CLOUD.quotaWindowHours} hours, removed by the daily cleanup (so up to twice that), even if you delete your account before.`,
            'Service logs: up to 7 days, in Cloudflare Workers Logs.',
            'Daily counters contain no personal data.',
          ],
        },
        {
          title: 'Processors and transfers',
          paragraphs: [
            'vuzon runs on Cloudflare (Workers, D1 and Durable Objects), which acts as processor. Cloudflare may process data outside the European Economic Area under the safeguards of its data processing addendum (standard contractual clauses and the EU-US Data Privacy Framework).',
            'Your relationship with Cloudflare as the owner of your Cloudflare account — including any domain you register through vuzon, which Cloudflare registers and bills under its own agreement — is governed by Cloudflare’s own terms and privacy policy.',
            `If you write to ${LEGAL_OWNER.legalEmail} or to the support address, your message and your email address are kept in Zoho Mail (Zoho Corporation, data centre in the European Union), as processor, only to answer you and for as long as the conversation needs.`,
          ],
        },
        {
          title: 'Cookies and local storage',
          items: [
            `vuzon: \`__Host-vuzon_session\` (keeps you signed in) and, only while you sign in, \`__Host-vuzon_oauth\` (${CLOUD.signInMinutes} minutes). Both are strictly necessary.`,
            'The panel remembers your language and the last domain you opened in your browser (localStorage). The app keeps its own files and the offline page in the browser cache (Cache Storage), with no personal data, so it opens fast and can be installed.',
            'vuzon.cc remembers your language and the domain you try the demo with (localStorage) and uses Cloudflare Web Analytics, which sets no cookies. The Ko-fi widget only loads if you open it.',
            'No advertising or tracking cookies. Details in the cookie policy.',
          ],
        },
        {
          title: 'Your rights',
          paragraphs: [
            '“Disconnect Cloudflare” revokes vuzon’s access and deletes the tokens; “Delete my account” deletes everything vuzon stores about you, except the usage of the daily limits, which expires on its own. You can also revoke vuzon from your Cloudflare dashboard at any time.',
            `You may request access, rectification, erasure, restriction, portability or objection by writing to ${LEGAL_OWNER.legalEmail}, and lodge a complaint with your data protection authority (in Spain, the AEPD).`,
          ],
        },
        {
          title: 'Automated decisions',
          paragraphs: ['vuzon makes no automated decisions with legal or similarly significant effects.'],
        },
      ],
    },
    cookies: {
      key: 'cookies',
      path: '/cookies/',
      title: 'Cookie policy',
      description: 'The cookies and local storage that vuzon.cc and vuzon use: only the strictly necessary ones, so no consent banner.',
      sections: [
        {
          title: 'In short',
          paragraphs: [
            'vuzon uses no advertising, analytics or tracking cookies. It only uses what is strictly necessary for the service you ask for, which needs no consent (LSSI-CE art. 22.2), so there is no cookie banner.',
          ],
        },
        {
          title: 'vuzon (app.vuzon.cc)',
          items: [
            '`__Host-vuzon_session`: keeps you signed in. First party, HttpOnly, Secure. It lasts as long as the session.',
            `\`__Host-vuzon_oauth\`: only while you sign in with Cloudflare, to check that the answer belongs to your request. It lasts ${CLOUD.signInMinutes} minutes.`,
            'localStorage: the language of the panel and the last domain you opened. It stays in your browser.',
            'Cache Storage: the app’s own files (code, styles, icons) and the offline page, saved by its service worker so it opens fast and can be installed. No personal data, and nothing about your aliases or your Cloudflare account.',
          ],
        },
        {
          title: 'vuzon.cc',
          items: [
            'localStorage: your language and, if you try the demo, the domain you typed (`vuzon-demo-domain`). It stays in your browser.',
            'Cloudflare Web Analytics counts visits without cookies and without identifying you.',
            'The Ko-fi widget only loads when you open the support button; from then on, Ko-fi applies its own policies.',
          ],
        },
        {
          title: 'Managing them',
          paragraphs: [
            'You can delete cookies and local storage from your browser settings at any time. Without the session cookie, vuzon asks you to sign in again.',
            'If vuzon ever adds a cookie that is not strictly necessary, it will ask for your consent first, with accept and reject at the same level.',
          ],
        },
      ],
    },
    terms: {
      key: 'terms',
      path: '/terms/',
      title: 'Terms of use',
      description:
        'The terms of vuzon: a free service that manages Cloudflare Email Routing in your own Cloudflare account, provided as is.',
      sections: [
        {
          title: 'The service',
          paragraphs: [
            `vuzon (${app}) is a free panel to manage Cloudflare Email Routing — aliases, catch-all and destination addresses — in your own Cloudflare account, and optionally to buy a domain through Cloudflare Registrar. ${provider.en} Contact: ${LEGAL_OWNER.legalEmail}.`,
            'By signing in you accept these terms. If you do not accept them, do not use vuzon; the self-hosted version is available under the Apache-2.0 license.',
          ],
        },
        {
          title: 'Your Cloudflare account',
          items: [
            'You need a Cloudflare account and are responsible for it, for the domains you manage and for complying with Cloudflare’s terms.',
            'vuzon acts on your account only with the permissions you authorize and only on your instructions in the panel. You can revoke them at any time.',
            'Your mail is received and forwarded by Cloudflare. vuzon does not handle it and is not responsible for its delivery.',
          ],
        },
        {
          title: 'Buying domains',
          items: [
            'Domains are registered by Cloudflare Registrar, in your Cloudflare account and in your name, under Cloudflare’s domain registration agreement, which you accept with Cloudflare.',
            'Cloudflare charges the payment method of your Cloudflare account. vuzon adds no fee and does not take part in the payment.',
            'Registrations are not refundable. Renewal is managed in your Cloudflare account.',
          ],
        },
        {
          title: 'Acceptable use',
          items: [
            'Do not use vuzon for spam, phishing, fraud or any illegal activity, or to access accounts or domains that are not yours.',
            'Do not try to break, overload or get around the limits of the service.',
            'Accounts that break these rules may be suspended. Their aliases keep working in Cloudflare.',
          ],
        },
        {
          title: 'Availability and changes',
          paragraphs: [
            'vuzon is provided “as is”, without any guarantee of availability. If it stops, your aliases keep working: they are rules in your Cloudflare account, manageable from the Cloudflare dashboard or the self-hosted panel.',
            'The service and these terms may change. Material changes are announced on vuzon.cc before they apply. The service may also end; if so, with reasonable notice.',
          ],
        },
        {
          title: 'Liability',
          paragraphs: [
            'To the extent permitted by law, vuzon is not liable for indirect damages, lost mail or lost data arising from the use of the service, from Cloudflare or from changes you make to your account. Nothing in these terms limits rights you have as a consumer under the law.',
          ],
        },
        {
          title: 'Open source',
          paragraphs: [
            'The Email Routing logic and the panel of vuzon are the open code of KN990x/vuzon, under the Apache-2.0 license. The code of the service itself (apps/cloud) is in the same repository under the Functional Source License (FSL-1.1-ALv2).',
          ],
        },
        {
          title: 'Applicable law',
          paragraphs: [
            'These terms are governed by Spanish law, without prejudice to the mandatory consumer protection rules of your country of residence.',
          ],
        },
      ],
    },
    accessibility: {
      key: 'accessibility',
      path: '/accessibility/',
      title: 'Accessibility',
      description: 'The accessibility goal of vuzon.cc and vuzon, and how to report a barrier.',
      sections: [
        {
          title: 'Commitment',
          paragraphs: [
            'vuzon aims to be usable by everyone: semantic HTML, keyboard navigation with a visible focus, text contrast of at least 4.5:1, underlined links in running text and motion that respects “reduce motion”.',
          ],
        },
        {
          title: 'Target standard',
          paragraphs: [
            'The reference is WCAG 2.2 level AA. The pages of vuzon.cc are checked with axe, with no violations of WCAG 2 A/AA at the date of this page.',
          ],
        },
        {
          title: 'Known limitations',
          items: [
            'The sign-in and permission screens belong to Cloudflare, and the support widget to Ko-fi: their accessibility does not depend on vuzon.',
            'The decorative animations of the home page are hidden from screen readers and stop with “reduce motion”.',
          ],
        },
        {
          title: 'Report a problem',
          paragraphs: [
            `If you find a barrier, write to ${LEGAL_OWNER.legalEmail} with the address of the page, what happened and, if you like, the device or assistive technology you use.`,
          ],
        },
      ],
    },
  },
  es: {
    notice: {
      key: 'notice',
      path: '/legal/',
      title: 'Aviso legal',
      description: 'Quién publica vuzon.cc y vuzon, cómo contactar y las condiciones generales de esta web.',
      sections: [
        {
          title: 'Titular',
          paragraphs: [
            OWNER_DETAILS_PUBLISHED
              ? OWNER_TEXTS.es.notice
              : `vuzon.cc y vuzon (${app}) los publica ${LEGAL_OWNER.description.es}, desarrollador independiente. ${DATA_ON_REQUEST.es}`,
            `Email de contacto: ${LEGAL_OWNER.legalEmail}`,
          ],
          ownerDetails: OWNER_DETAILS_PUBLISHED,
        },
        {
          title: 'Objeto',
          paragraphs: [
            'Esta web presenta vuzon, un panel gratuito para Cloudflare Email Routing en app.vuzon.cc, con su documentación y el código abierto para autoalojarlo. La app tiene sus propias condiciones de uso.',
            'vuzon es gratuito. En esta web no se vende nada, y el botón opcional de Ko-fi es una donación voluntaria.',
          ],
        },
        {
          title: 'Propiedad intelectual',
          paragraphs: [
            'El código de vuzon es público, en KN990x/vuzon: todo tiene licencia Apache-2.0 salvo el servicio alojado (apps/cloud), que usa la Functional Source License (FSL-1.1-ALv2) y pasa a Apache-2.0 dos años después de cada versión. Salvo que se indique lo contrario, los textos, el diseño y los elementos de marca de esta web pertenecen a KN990x.',
            'Cloudflare y Email Routing son marcas de Cloudflare, Inc. vuzon es un proyecto independiente, sin relación ni respaldo de Cloudflare.',
          ],
        },
        {
          title: 'Responsabilidad',
          paragraphs: [
            'La documentación se mantiene al día con el producto, pero puede tener errores o describir una versión distinta de la tuya. Consulta las notas de la versión que uses.',
            'Los enlaces externos llevan a servicios de terceros cuyos contenidos, políticas y disponibilidad no controla KN990x.',
          ],
        },
        {
          title: 'Ley aplicable',
          paragraphs: [
            'Esta web se rige por la ley española, sin perjuicio de las normas imperativas de protección de los consumidores de tu país de residencia.',
          ],
        },
      ],
    },
    privacy: {
      key: 'privacy',
      path: '/privacy/',
      title: 'Política de privacidad',
      description:
        'Qué guardan vuzon y vuzon.cc de ti, para qué, cuánto tiempo y cómo borrarlo. Ni tu email, ni tus alias, ni nunca tu correo.',
      sections: [
        {
          title: 'Responsable',
          paragraphs: [
            OWNER_DETAILS_PUBLISHED
              ? `${OWNER_TEXTS.es.controller} Contacto: ${LEGAL_OWNER.legalEmail}.`
              : `El responsable de los datos personales que se tratan en vuzon (${app}) y en esta web es el titular del proyecto vuzon, ${LEGAL_OWNER.description.es}. Contacto: ${LEGAL_OWNER.legalEmail}. ${DATA_ON_REQUEST.es}`,
          ],
          ownerDetails: OWNER_DETAILS_PUBLISHED,
        },
        {
          title: 'En resumen',
          items: [
            'Tu correo nunca pasa por vuzon: lo recibe Cloudflare y lo reenvía a tu buzón.',
            'vuzon no guarda tu dirección de correo, ni tus alias, ni tus direcciones de destino. Viven en tu cuenta de Cloudflare y se leen en el momento.',
            'Lo que guarda es lo mínimo para mantenerte dentro y actuar en tu cuenta de Cloudflare, con los tokens de acceso cifrados.',
            'La versión autoalojada funciona en tu propio servidor y no envía nada a vuzon.',
          ],
        },
        {
          title: 'Qué trata vuzon',
          items: [
            'Tu id de usuario de Cloudflare: un identificador opaco que da Cloudflare al entrar. Cloudflare no le da a vuzon tu nombre ni tu email. Junto a él, las fechas de alta y de último acceso, y si la cuenta está activa o suspendida.',
            'Los permisos que concediste y los tokens de acceso y de renovación de Cloudflare, cifrados con AES-256-GCM y con las claves fuera de la base de datos.',
            'Los dominios que añades: id de zona y de cuenta de Cloudflare y nombre del dominio.',
            'Sesiones: un hash SHA-256 de la cookie de sesión (nunca la cookie), sus fechas y un hash del user agent de tu navegador.',
            'Un registro de actividad: qué acción, sobre qué id de Cloudflare o, en una compra, qué dominio, con qué resultado y cuándo. No contiene direcciones de correo.',
            'Si compras un dominio: el dominio, la cuenta de Cloudflare en la que se compra, el precio de registro y de renovación que dio Cloudflare y el estado de la compra con sus fechas. Ni datos de contacto ni de pago: esos los guarda Cloudflare.',
            'Uso de los límites diarios: un hash de tu id de usuario de Cloudflare, la acción (dirección de destino nueva o compra de dominio) y cuándo.',
            'Datos técnicos de cada petición (como la dirección IP), que trata Cloudflare como proveedor de alojamiento para servir y proteger el servicio. Los registros propios de vuzon solo anotan eventos técnicos (ruta, estado, códigos de error): nunca direcciones IP, cookies, tokens, direcciones de correo ni ids de usuario.',
          ],
          paragraphs: [
            'Cuando añades una dirección de destino, vuzon se la pasa a Cloudflare, que manda el correo de verificación; vuzon no la guarda. Tus alias y reglas se leen de Cloudflare cada vez que abres el panel.',
          ],
        },
        {
          title: 'Finalidades y base jurídica',
          items: [
            'Prestar el servicio que pides — darte acceso y gestionar Email Routing y, si lo eliges, comprar un dominio en tu cuenta de Cloudflare: ejecución de las condiciones de uso que aceptas (art. 6.1.b RGPD).',
            'Mantener el servicio seguro, prevenir abusos y vigilar su capacidad: interés legítimo (art. 6.1.f).',
          ],
        },
        {
          title: 'Conservación',
          items: [
            `Sesiones: ${CLOUD.sessionIdleDays} días sin uso, ${CLOUD.sessionMaxDays} días como máximo.`,
            `Estado del acceso: ${CLOUD.signInMinutes} minutos, de un solo uso.`,
            `Registro de actividad: ${CLOUD.auditRetentionDays} días.`,
            'Tokens: hasta que desconectes Cloudflare o borres tu cuenta.',
            `Precios de dominios que pides y no llegas a confirmar: ${CLOUD.quoteRetentionHours} horas.`,
            'Id de usuario de Cloudflare, fechas de alta y de último acceso, si la cuenta está activa o suspendida, dominios y compras enviadas a Cloudflare: hasta que borres tu cuenta.',
            `Uso de los límites diarios: ${CLOUD.quotaWindowHours} horas, lo borra la limpieza diaria (así que hasta el doble), aunque borres antes tu cuenta.`,
            'Registros del servicio: hasta 7 días, en Cloudflare Workers Logs.',
            'Los contadores diarios no contienen datos personales.',
          ],
        },
        {
          title: 'Encargados y transferencias',
          paragraphs: [
            'vuzon funciona sobre Cloudflare (Workers, D1 y Durable Objects), que actúa como encargado del tratamiento. Cloudflare puede tratar datos fuera del Espacio Económico Europeo con las garantías de su acuerdo de tratamiento de datos (cláusulas contractuales tipo y el Marco de Privacidad de Datos UE-EE. UU.).',
            'Tu relación con Cloudflare como titular de tu cuenta de Cloudflare — incluido cualquier dominio que registres desde vuzon, que Cloudflare registra y cobra con su propio acuerdo — se rige por las condiciones y la política de privacidad de Cloudflare.',
            `Si escribes a ${LEGAL_OWNER.legalEmail} o a la dirección de soporte, tu mensaje y tu dirección de correo se guardan en Zoho Mail (Zoho Corporation, centro de datos en la Unión Europea), como encargado, solo para contestarte y durante el tiempo que necesite la conversación.`,
          ],
        },
        {
          title: 'Cookies y almacenamiento local',
          items: [
            `vuzon: \`__Host-vuzon_session\` (te mantiene dentro) y, solo mientras entras, \`__Host-vuzon_oauth\` (${CLOUD.signInMinutes} minutos). Las dos son estrictamente necesarias.`,
            'El panel recuerda en tu navegador el idioma y el último dominio que abriste (localStorage). La app guarda sus propios archivos y la página sin conexión en la caché del navegador (Cache Storage), sin datos personales, para abrir rápido y poder instalarse.',
            'vuzon.cc recuerda tu idioma y el dominio con el que pruebas la demo (localStorage) y usa Cloudflare Web Analytics, que no pone cookies. El widget de Ko-fi solo se carga si lo abres.',
            'Ninguna cookie de publicidad ni de seguimiento. Los detalles, en la política de cookies.',
          ],
        },
        {
          title: 'Tus derechos',
          paragraphs: [
            '«Desconectar Cloudflare» revoca el acceso de vuzon y borra los tokens; «Borrar mi cuenta» borra todo lo que vuzon guarda de ti, salvo el uso de los límites diarios, que caduca solo. También puedes revocar vuzon desde tu panel de Cloudflare cuando quieras.',
            `Puedes pedir acceso, rectificación, supresión, limitación, portabilidad u oposición escribiendo a ${LEGAL_OWNER.legalEmail}, y reclamar ante la autoridad de protección de datos (en España, la AEPD).`,
          ],
        },
        {
          title: 'Decisiones automatizadas',
          paragraphs: ['vuzon no toma decisiones automatizadas con efectos jurídicos o igual de significativos.'],
        },
      ],
    },
    cookies: {
      key: 'cookies',
      path: '/cookies/',
      title: 'Política de cookies',
      description: 'Las cookies y el almacenamiento local que usan vuzon.cc y vuzon: solo los estrictamente necesarios, así que sin banner de consentimiento.',
      sections: [
        {
          title: 'En resumen',
          paragraphs: [
            'vuzon no usa cookies de publicidad, de analítica ni de seguimiento. Solo usa lo estrictamente necesario para el servicio que pides, que no necesita consentimiento (art. 22.2 LSSI-CE); por eso no hay banner de cookies.',
          ],
        },
        {
          title: 'vuzon (app.vuzon.cc)',
          items: [
            '`__Host-vuzon_session`: te mantiene dentro. Propia, HttpOnly y Secure. Dura lo que dura la sesión.',
            `\`__Host-vuzon_oauth\`: solo mientras entras con Cloudflare, para comprobar que la respuesta es la de tu petición. Dura ${CLOUD.signInMinutes} minutos.`,
            'localStorage: el idioma del panel y el último dominio que abriste. Se queda en tu navegador.',
            'Cache Storage: los archivos de la propia app (código, estilos, iconos) y la página sin conexión, que guarda su service worker para abrir rápido y poder instalarse. Sin datos personales, y nada de tus alias ni de tu cuenta de Cloudflare.',
          ],
        },
        {
          title: 'vuzon.cc',
          items: [
            'localStorage: tu idioma y, si pruebas la demo, el dominio que escribiste (`vuzon-demo-domain`). Se queda en tu navegador.',
            'Cloudflare Web Analytics cuenta las visitas sin cookies y sin identificarte.',
            'El widget de Ko-fi solo se carga cuando abres el botón de apoyo; a partir de ahí, Ko-fi aplica sus propias políticas.',
          ],
        },
        {
          title: 'Cómo gestionarlas',
          paragraphs: [
            'Puedes borrar las cookies y el almacenamiento local desde los ajustes de tu navegador cuando quieras. Sin la cookie de sesión, vuzon te pide entrar otra vez.',
            'Si vuzon añadiera alguna cookie que no sea estrictamente necesaria, te pedirá antes el consentimiento, con aceptar y rechazar al mismo nivel.',
          ],
        },
      ],
    },
    terms: {
      key: 'terms',
      path: '/terms/',
      title: 'Condiciones de uso',
      description:
        'Las condiciones de vuzon: un servicio gratuito que gestiona Cloudflare Email Routing en tu propia cuenta de Cloudflare, tal cual.',
      sections: [
        {
          title: 'El servicio',
          paragraphs: [
            `vuzon (${app}) es un panel gratuito para gestionar Cloudflare Email Routing — alias, catch-all y direcciones de destino — en tu propia cuenta de Cloudflare y, si quieres, comprar un dominio con Cloudflare Registrar. ${provider.es} Contacto: ${LEGAL_OWNER.legalEmail}.`,
            'Al entrar aceptas estas condiciones. Si no las aceptas, no uses vuzon; la versión autoalojada está disponible con licencia Apache-2.0.',
          ],
        },
        {
          title: 'Tu cuenta de Cloudflare',
          items: [
            'Necesitas una cuenta de Cloudflare y eres responsable de ella, de los dominios que gestionas y de cumplir las condiciones de Cloudflare.',
            'vuzon actúa en tu cuenta solo con los permisos que autorizas y solo por lo que le pides en el panel. Puedes revocarlos cuando quieras.',
            'Tu correo lo recibe y lo reenvía Cloudflare. vuzon no lo maneja y no responde de su entrega.',
          ],
        },
        {
          title: 'Compra de dominios',
          items: [
            'Los dominios los registra Cloudflare Registrar, en tu cuenta de Cloudflare y a tu nombre, con el acuerdo de registro de dominios de Cloudflare, que aceptas con Cloudflare.',
            'Cloudflare cobra al método de pago de tu cuenta de Cloudflare. vuzon no añade ningún recargo ni interviene en el pago.',
            'Los registros no se reembolsan. La renovación se gestiona en tu cuenta de Cloudflare.',
          ],
        },
        {
          title: 'Uso aceptable',
          items: [
            'No uses vuzon para spam, phishing, fraude ni ninguna actividad ilegal, ni para acceder a cuentas o dominios que no son tuyos.',
            'No intentes romper, saturar o saltarte los límites del servicio.',
            'Las cuentas que incumplan estas reglas pueden suspenderse. Sus alias siguen funcionando en Cloudflare.',
          ],
        },
        {
          title: 'Disponibilidad y cambios',
          paragraphs: [
            'vuzon se ofrece «tal cual», sin garantía de disponibilidad. Si deja de funcionar, tus alias siguen funcionando: son reglas en tu cuenta de Cloudflare, que puedes gestionar desde el panel de Cloudflare o con el panel autoalojado.',
            'El servicio y estas condiciones pueden cambiar. Los cambios importantes se anuncian en vuzon.cc antes de aplicarse. El servicio también puede terminar; en ese caso, con un aviso razonable.',
          ],
        },
        {
          title: 'Responsabilidad',
          paragraphs: [
            'En la medida en que la ley lo permita, vuzon no responde de daños indirectos, correo perdido o datos perdidos derivados del uso del servicio, de Cloudflare o de cambios que hagas en tu cuenta. Nada de estas condiciones limita los derechos que te reconoce la ley como consumidor.',
          ],
        },
        {
          title: 'Código abierto',
          paragraphs: [
            'La lógica de Email Routing y el panel de vuzon son el código abierto de KN990x/vuzon, con licencia Apache-2.0. El código del propio servicio (apps/cloud) está en el mismo repositorio con la Functional Source License (FSL-1.1-ALv2).',
          ],
        },
        {
          title: 'Ley aplicable',
          paragraphs: [
            'Estas condiciones se rigen por la ley española, sin perjuicio de las normas imperativas de protección de los consumidores de tu país de residencia.',
          ],
        },
      ],
    },
    accessibility: {
      key: 'accessibility',
      path: '/accessibility/',
      title: 'Accesibilidad',
      description: 'El objetivo de accesibilidad de vuzon.cc y vuzon, y cómo comunicar una barrera.',
      sections: [
        {
          title: 'Compromiso',
          paragraphs: [
            'vuzon quiere poder usarse por cualquiera: HTML semántico, navegación por teclado con el foco visible, contraste de texto de al menos 4,5:1, enlaces subrayados dentro del texto y animaciones que respetan «reducir movimiento».',
          ],
        },
        {
          title: 'Estándar de referencia',
          paragraphs: [
            'La referencia es WCAG 2.2 nivel AA. Las páginas de vuzon.cc se revisan con axe, sin fallos de WCAG 2 A/AA a la fecha de esta página.',
          ],
        },
        {
          title: 'Limitaciones conocidas',
          items: [
            'Las pantallas de acceso y de permisos son de Cloudflare, y el widget de apoyo es de Ko-fi: su accesibilidad no depende de vuzon.',
            'Las animaciones decorativas de la portada están ocultas para los lectores de pantalla y se paran con «reducir movimiento».',
          ],
        },
        {
          title: 'Comunicar un problema',
          paragraphs: [
            `Si encuentras una barrera, escribe a ${LEGAL_OWNER.legalEmail} con la dirección de la página, qué ha pasado y, si quieres, el dispositivo o la tecnología de apoyo que usas.`,
          ],
        },
      ],
    },
  },
};

export function legalDocument(locale: Locale, key: LegalDocKey): LegalDocument {
  return documents[locale][key];
}
