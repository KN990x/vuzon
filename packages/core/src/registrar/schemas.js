import { z } from 'zod';

/**
 * Cloudflare Registrar API (beta) shapes, as the panel reads them. Tolerant on purpose:
 * unknown fields pass through, so an additive change on Cloudflare's side breaks nothing.
 *
 *   GET  /accounts/{a}/registrar/domain-search?q=&limit=
 *   POST /accounts/{a}/registrar/domain-check            { domains: string[] } (≤ 20)
 *   POST /accounts/{a}/registrar/registrations           { domain_name } → 201 done / 202 running
 *   GET  /accounts/{a}/registrar/registrations/{domain}/registration-status
 */

/** A registrable domain name as the panel accepts it: lowercase, at least one dot. */
export const domainNameSchema = z.string({
  required_error: 'domain.invalid',
  invalid_type_error: 'domain.invalid',
})
  .trim()
  .toLowerCase()
  .min(3, 'domain.invalid')
  .max(253, 'domain.invalid')
  .regex(
    /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/,
    'domain.invalid',
  );

/** Prices travel as decimal STRINGS with their currency — never as floats. */
export const cloudflarePricingSchema = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/),
  registration_cost: z.string(),
  renewal_cost: z.string(),
}).passthrough();

export const cloudflareDomainCheckItemSchema = z.object({
  name: z.string(),
  registrable: z.boolean(),
  tier: z.string().nullish(),
  pricing: cloudflarePricingSchema.nullish(),
  reason: z.string().nullish(),
}).passthrough();

/** `domain-check` and `domain-search` both answer a list of these, bare or under `domains`. */
export const cloudflareDomainListSchema = z.union([
  z.array(cloudflareDomainCheckItemSchema),
  z.object({ domains: z.array(cloudflareDomainCheckItemSchema) }).passthrough()
    .transform((value) => value.domains),
]);

export const cloudflareRegistrationSchema = z.object({
  domain_name: z.string().optional(),
  state: z.string().optional(),
  status: z.string().optional(),
}).passthrough();

/** Panel input: search. */
export const domainSearchInputSchema = z.object({
  q: z.string({ required_error: 'domain_query.invalid', invalid_type_error: 'domain_query.invalid' })
    .trim()
    .min(1, 'domain_query.invalid')
    .max(253, 'domain_query.invalid'),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

/** Panel input: check up to 20 domains at once (Cloudflare's own limit). */
export const domainCheckInputSchema = z.object({
  domains: z.array(domainNameSchema, { invalid_type_error: 'domain.invalid' })
    .min(1, 'domain_check.count')
    .max(20, 'domain_check.count'),
});

/**
 * Panel input: register a domain. `expectedPrice` is the price the user confirmed on
 * screen; a different price at purchase time stops the purchase (`registrar.price_changed`).
 */
export const registrationInputSchema = z.object({
  domain: domainNameSchema,
  expectedPrice: z.object({
    currency: z.string().regex(/^[A-Z]{3}$/, 'price.invalid'),
    amount: z.string().regex(/^\d+(?:\.\d+)?$/, 'price.invalid'),
  }, { required_error: 'price.invalid', invalid_type_error: 'price.invalid' }),
});
