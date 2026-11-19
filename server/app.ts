import express from 'express';
import { attachSessionUser } from './middleware/auth';
import authRoutes from './routes/v1/auth';
import publicRoutes from './routes/v1/public';
import donorRoutes from './routes/v1/donor';
import autopayRoutes from './routes/v1/autopay';
import plannerRoutes from './routes/v1/planner';
import assistantRoutes from './routes/v1/assistant';
import adminRoutes from './routes/v1/admin';
import webhookRoutes from './routes/v1/webhooks';
import volunteerRoutes from './routes/v1/volunteers';
import bloodRoutes from './routes/v1/blood';
import notificationRoutes from './routes/v1/notifications';

export function createApiApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(attachSessionUser);

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', version: 'v1' });
  });

  app.use('/api/v1/auth', authRoutes);
  app.use('/api/v1/public', publicRoutes);
  app.use('/api/v1/donor', donorRoutes);
  app.use('/api/v1/autopay', autopayRoutes);
  app.use('/api/v1/planner', plannerRoutes);
  app.use('/api/v1/assistant', assistantRoutes);
  app.use('/api/v1/admin', adminRoutes);
  app.use('/api/v1/webhooks', webhookRoutes);
  app.use('/api/v1/volunteers', volunteerRoutes);
  app.use('/api/v1/blood', bloodRoutes);
  app.use('/api/v1/notifications', notificationRoutes);

  return app;
}
