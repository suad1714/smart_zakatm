import express, { NextFunction, Request, Response } from 'express';
import { attachSessionUser } from './middleware/auth';
import v1Router from './routes/v1';
import { serverConfig } from './config';

export function createApiApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    }),
  );

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  app.use(attachSessionUser);

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      version: 'v1',
      paymentMode: serverConfig.paymentMode,
    });
  });

  app.use('/api/v1', v1Router);

  // Centralized API error handler (prevents leaking stack traces to clients)
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (!req.path.startsWith('/api')) {
      next(err);
      return;
    }
    const syntaxErr = err as { type?: string; status?: number };
    if (syntaxErr?.type === 'entity.parse.failed') {
      res.status(400).json({
        error: { code: 'INVALID_JSON', message: 'Request body contains malformed JSON.' },
      });
      return;
    }
    res.status(500).json({
      error: { code: 'INTERNAL_SERVER_ERROR', message: 'An unexpected server error occurred.' },
    });
  });

  return app;
}

