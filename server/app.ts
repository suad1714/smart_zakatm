import express, { NextFunction, Request, Response } from 'express';
import { attachSessionUser, isOriginAllowedForHost } from './middleware/auth';
import v1Router from './routes/v1';
import { serverConfig } from './config';
import { logSecurityEvent } from './services/auth/auditService';

function isCorsOriginAllowed(origin: string, expectedHost: string): boolean {
  if (isOriginAllowedForHost(origin, expectedHost)) return true;
  if (serverConfig.nodeEnv !== 'production') {
    if (origin === 'http://localhost:3000' || origin === 'http://127.0.0.1:3000') {
      return true;
    }
  }
  return false;
}

function buildContentSecurityPolicy(): string {
  const isProd = serverConfig.nodeEnv === 'production';
  const scriptSrc = isProd
    ? "script-src 'self' https://apis.google.com https://www.gstatic.com"
    : "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://apis.google.com https://www.gstatic.com";
  const connectSrc = isProd
    ? "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://accounts.google.com"
    : "connect-src 'self' ws: wss: https://*.googleapis.com https://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://accounts.google.com";

  return [
    "default-src 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "form-action 'self'",
    "frame-ancestors 'self' https://aistudio.google.com https://*.googleusercontent.com",
    scriptSrc,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https:",
    connectSrc,
    "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com",
  ].join('; ');
}

export function createApiApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Enforce HTTPS in production (excluding internal health probes)
  app.use((req, res, next) => {
    if (
      serverConfig.nodeEnv === 'production' &&
      req.headers['x-forwarded-proto'] === 'http' &&
      req.path !== '/api/health'
    ) {
      const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
      let safeHost = rawHost && /^[a-zA-Z0-9.-]+(:\d+)?$/.test(rawHost) ? rawHost : '';
      if (!safeHost) {
        try {
          safeHost = new URL(serverConfig.appUrl).host;
        } catch {
          safeHost = 'localhost';
        }
      }
      res.redirect(301, `https://${safeHost}${req.originalUrl}`);
      return;
    }
    next();
  });

  // Security headers across all HTML and API responses
  const cspHeader = buildContentSecurityPolicy();
  app.use((req, res, next) => {
    res.setHeader('Content-Security-Policy', cspHeader);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    if (serverConfig.nodeEnv === 'production' || req.secure || req.headers['x-forwarded-proto'] === 'https') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  // Restrictive CORS verification on API endpoints
  app.use('/api', (req, res, next) => {
    const origin = String(req.headers.origin || '').trim();
    if (!origin) {
      next();
      return;
    }
    const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    if (!isCorsOriginAllowed(origin, expectedHost)) {
      logSecurityEvent({
        event: 'CORS_ORIGIN_BLOCKED',
        severity: 'high',
        path: req.originalUrl,
        ip: req.ip || req.socket.remoteAddress || 'unknown',
        details: { origin },
      });
      res.status(403).json({
        error: {
          code: 'CORS_FORBIDDEN',
          message: 'Origin is not allowed by CORS policy.',
        },
      });
      return;
    }

    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
    if (req.method.toUpperCase() === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    }),
  );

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

