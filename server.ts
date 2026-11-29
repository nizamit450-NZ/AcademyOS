import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { app } from './src/server/app.ts';

dotenv.config();

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(expressStaticFallback(distDir));
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`ACADEX — Institution Management System server running on http://0.0.0.0:${port}`);
  });
}

function expressStaticFallback(distDir: string) {
  const express = require('express');
  const router = express.Router();
  router.use(express.static(distDir));
  router.get('*', (_req: any, res: any) => {
    const indexFile = path.join(distDir, 'index.html');
    if (fs.existsSync(indexFile)) {
      res.sendFile(indexFile);
    } else {
      res.status(404).send('Build output missing. Please run `npm run build` first.');
    }
  });
  return router;
}

if (!process.env.VERCEL) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

export default app;
