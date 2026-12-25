// Values come from wrangler.jsonc and from the Worker's secrets.
export const env = {
  get jwtSecret() {
    const secret = process.env.JWT_SECRET
    if (!secret || secret.length < 32) throw new Error('JWT_SECRET must be set to a unique value of at least 32 characters.')
    return secret
  },
  get jwtExpiresIn() { return process.env.JWT_EXPIRES_IN || '7d' },
  get corsOrigins() {
    return (process.env.CORS_ORIGIN || 'http://localhost:5173').split(',').map((origin) => origin.trim()).filter(Boolean)
  },
  get whatsappServiceUrl() { return (process.env.WHATSAPP_SERVICE_URL || '').replace(/\/$/, '') },
  get internalSecret() { return process.env.INTERNAL_SECRET || '' },
  get importEnabled() { return process.env.IMPORT_ENABLED === 'true' },
}
