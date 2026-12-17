import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import express from 'express';
import { initSchema } from './db.ts';
import { authRouter } from './routes/authRoutes.ts';
import { cloudRouter } from './routes/cloudRoutes.ts';
import { publicIntegrationRouter } from './routes/publicIntegrationRoutes.ts';
import { superAdminRouter } from './routes/superAdminRoutes.ts';
import { tenantCoreRouter } from './routes/tenantCoreRoutes.ts';
import { tenantOpsRouter } from './routes/tenantOpsRoutes.ts';
import { seedDatabase } from './seed.ts';
import { initFirebase } from './firebase.ts';
import { syncFromFirestoreToLocal } from './sync.ts';

dotenv.config();

// Initialize schema and seed platform defaults
try {
  initSchema();
  seedDatabase();
} catch (initErr) {
  console.warn('[Database] Initialization warning:', initErr);
}

let cloudBootPromise: Promise<void> | null = null;
async function ensureCloudReady(): Promise<void> {
  if (!cloudBootPromise) {
    cloudBootPromise = (async () => {
      try {
        const status = await initFirebase();
        if (status.connected) {
          await syncFromFirestoreToLocal();
        }
      } catch (err) {
        console.warn('[Cloud] Startup sync warning:', err);
      }
    })();
  }
  await Promise.race([
    cloudBootPromise,
    new Promise<void>((resolve) => setTimeout(resolve, 2_500)),
  ]);
}

export const app = express();

app.set('trust proxy', true);
app.use(cookieParser());
app.use(express.json({ limit: '10mb' }));

// CORS and Security Headers
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Session-Token, X-Tenant-Id');
  }
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
});

// Health check endpoint for Vercel and monitoring
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    app: 'ACADEX — Institution Management System',
    developer: 'The Digital Studio',
    timestamp: new Date().toISOString(),
    environment: process.env.VERCEL ? 'vercel_serverless' : 'local_standalone',
  });
});

// Core API routes (ensure cloud DB is synced on cold start when configured)
app.use('/api', async (req, _res, next) => {
  if (req.path !== '/health') {
    await ensureCloudReady();
  }
  next();
});
app.use('/api', authRouter);
app.use('/api', superAdminRouter);
app.use('/api', tenantCoreRouter);
app.use('/api', tenantOpsRouter);
app.use('/api', publicIntegrationRouter);
app.use('/api', cloudRouter);

// Catch-all 404 for unmatched /api requests
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

export default app;
