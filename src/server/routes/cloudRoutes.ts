import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { requireAuth, requireSuperAdmin } from '../auth.ts';
import { getFirebaseStatus, initFirebase } from '../firebase.ts';
import { migrateAllToFirestore, syncFromFirestoreToLocal } from '../sync.ts';

export const cloudRouter = express.Router();

/**
 * Public/Authenticated status of Firebase Cloud Database
 */
cloudRouter.get('/cloud/status', (req, res) => {
  const status = getFirebaseStatus();
  res.json(status);
});

/**
 * Trigger manual cloud synchronization
 */
cloudRouter.post('/cloud/sync', requireAuth, async (req, res) => {
  const tenantId = req.auth?.platformRole === 'super_admin' ? undefined : req.auth?.tenantId || undefined;
  const result = await syncFromFirestoreToLocal(tenantId);
  const status = getFirebaseStatus();
  res.json({
    ...result,
    cloudStatus: status,
  });
});

/**
 * Super Admin: One-click migration of all SQLite data to Firestore
 */
cloudRouter.post('/cloud/migrate', requireSuperAdmin, async (req, res) => {
  const result = await migrateAllToFirestore();
  const status = getFirebaseStatus();
  res.json({
    ...result,
    cloudStatus: status,
  });
});

/**
 * Super Admin: Save or update Firebase service account credentials
 */
cloudRouter.post('/cloud/credentials', requireSuperAdmin, async (req, res) => {
  const { serviceAccountJson, projectId, clientEmail, privateKey } = req.body || {};

  try {
    const envPath = path.resolve(process.cwd(), '.env');
    let envContent = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf-8') : '';

    if (serviceAccountJson) {
      // Save JSON file directly to workspace
      const targetFilePath = path.resolve(process.cwd(), 'firebase-service-account.json');
      const parsed = typeof serviceAccountJson === 'string' ? JSON.parse(serviceAccountJson) : serviceAccountJson;
      fs.writeFileSync(targetFilePath, JSON.stringify(parsed, null, 2), 'utf-8');

      // Update .env reference
      if (!envContent.includes('FIREBASE_SERVICE_ACCOUNT_PATH=')) {
        envContent += '\nFIREBASE_SERVICE_ACCOUNT_PATH="./firebase-service-account.json"\n';
      }
      fs.writeFileSync(envPath, envContent, 'utf-8');
      process.env.FIREBASE_SERVICE_ACCOUNT_PATH = './firebase-service-account.json';
    } else if (projectId && clientEmail && privateKey) {
      // Update individual env vars
      const updateEnvVar = (key: string, value: string) => {
        const regex = new RegExp(`^${key}=.*$`, 'm');
        if (regex.test(envContent)) {
          envContent = envContent.replace(regex, `${key}="${value}"`);
        } else {
          envContent += `\n${key}="${value}"\n`;
        }
        process.env[key] = value;
      };

      updateEnvVar('FIREBASE_PROJECT_ID', projectId);
      updateEnvVar('FIREBASE_CLIENT_EMAIL', clientEmail);
      updateEnvVar('FIREBASE_PRIVATE_KEY', privateKey.replace(/\n/g, '\\n'));
      fs.writeFileSync(envPath, envContent, 'utf-8');
    }

    // Re-initialize Firebase
    const status = await initFirebase();
    res.json({
      success: status.connected,
      status,
      message: status.connected
        ? 'Firebase credentials configured and connected successfully.'
        : `Credentials saved, but connection failed: ${status.error}`,
    });
  } catch (err: any) {
    res.status(400).json({
      success: false,
      error: `Failed to configure credentials: ${err?.message}`,
    });
  }
});
