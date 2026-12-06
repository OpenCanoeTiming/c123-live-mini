import type { FastifyHelmetOptions } from '@fastify/helmet'

/**
 * Security headers of the single-origin site (docs/ARCHITECTURE.md "Security headers"). Every
 * source is `self`: scripts, styles, fonts, images and `connect-src`, which covers the public
 * reads and the event stream. No inline style or script is allowed; the client sets styles through
 * the CSSOM, which the policy does not restrict. HSTS only in production mode.
 */
export function securityHeaderOptions(): FastifyHelmetOptions {
  const production = process.env.NODE_ENV === 'production'
  return {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'"],
        'font-src': ["'self'"],
        'img-src': ["'self'"],
        'connect-src': ["'self'"],
        'object-src': ["'none'"],
        'base-uri': ["'self'"],
        'form-action': ["'self'"],
        'frame-ancestors': ["'none'"],
      },
    },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    strictTransportSecurity: production ? { maxAge: 15552000, includeSubDomains: true } : false,
  }
}
