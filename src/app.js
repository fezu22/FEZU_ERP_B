import cors from 'cors'
import express from 'express'

import { env } from './config/env.js'
import { first } from './db/client.js'
import { authRequired } from './middleware/auth.js'
import { errorHandler, notFound } from './middleware/errorHandler.js'
import { adminRouter } from './routes/admin.routes.js'
import { authRouter } from './routes/auth.routes.js'
import { chequesRouter } from './routes/cheques.routes.js'
import { claimsRouter } from './routes/claims.routes.js'
import { customersRouter } from './routes/customers.routes.js'
import { financeRouter } from './routes/finance.routes.js'
import { internalRouter } from './routes/internal.routes.js'
import { notificationsRouter } from './routes/notifications.routes.js'
import { ordersRouter } from './routes/orders.routes.js'
import { productsRouter } from './routes/products.routes.js'
import { purchasesRouter } from './routes/purchases.routes.js'
import { reportsRouter } from './routes/reports.routes.js'
import { returnsRouter } from './routes/returns.routes.js'
import { salesRouter } from './routes/sales.routes.js'
import { suppliersRouter } from './routes/suppliers.routes.js'
import { whatsappRouter } from './routes/whatsapp.routes.js'
import { workspaceRouter } from './routes/workspace.routes.js'

export function createApp() {
  const app = express()
  app.disable('x-powered-by')

  // The WhatsApp service calls these with a shared secret, never a browser.
  app.use('/internal', internalRouter)

  app.use(cors({
    origin: (origin, callback) => {
      if (!origin || env.corsOrigins.includes(origin)) return callback(null, true)
      return callback(new Error(`CORS: Origin ${origin} not allowed`))
    },
    credentials: true,
    // Browsers ask permission before each call. Remembering the answer saves a round trip.
    maxAge: 86400,
  }))
  app.use(express.json({ limit: '2mb' }))

  app.get('/', (_req, res) => {
    res.json({ message: 'Fezu ERP API is running', status: 'success' })
  })

  app.get('/api/health', async (_req, res) => {
    try {
      await first('SELECT count(*) AS total FROM meta')
      res.json({ status: 'ok', database: 'connected' })
    } catch (error) {
      console.error('Health check failed:', error.message)
      res.status(503).json({ status: 'unavailable', database: 'disconnected' })
    }
  })

  app.use('/api/auth', authRouter)

  const protectedApi = express.Router()
  protectedApi.use(authRequired)
  protectedApi.use('/workspace', workspaceRouter)
  protectedApi.use('/notifications', notificationsRouter)
  protectedApi.use('/whatsapp', whatsappRouter)
  protectedApi.use('/sales', salesRouter)
  protectedApi.use('/products', productsRouter)
  protectedApi.use('/purchases', purchasesRouter)
  protectedApi.use('/customers', customersRouter)
  protectedApi.use('/suppliers', suppliersRouter)
  protectedApi.use('/cheques', chequesRouter)
  protectedApi.use('/returns', returnsRouter)
  protectedApi.use('/orders', ordersRouter)
  protectedApi.use('/claims', claimsRouter)
  protectedApi.use('/finance', financeRouter)
  protectedApi.use('/reports', reportsRouter)
  protectedApi.use('/admin', adminRouter)
  app.use('/api', protectedApi)

  app.use(notFound)
  app.use(errorHandler)
  return app
}
