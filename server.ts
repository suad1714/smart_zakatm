import express from 'express';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  assertProductionGuardrails,
  logStartupConfigurationNotice,
  serverConfig,
} from './server/config';
import { getDb, startAutomatedBackupScheduler } from './server/db/sqlite/client';
import { createApiApp } from './server/app';

async function startServer() {
  assertProductionGuardrails();
  logStartupConfigurationNotice();

  // Initialize SQLite relational database & automated daily backup scheduler
  getDb();
  startAutomatedBackupScheduler();

  const app = createApiApp();

  if (serverConfig.nodeEnv !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const httpServer = app.listen(serverConfig.port, '0.0.0.0', () => {
    console.log(`Smart Zakat server listening on http://0.0.0.0:${serverConfig.port}`);
  });
  httpServer.requestTimeout = 30_000;
  httpServer.headersTimeout = 15_000;
}

startServer().catch((err) => {
  console.error('Failed to start Smart Zakat server:', err instanceof Error ? err.message : 'Unknown error');
  process.exit(1);
});
