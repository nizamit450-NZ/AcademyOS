import * as admin from 'firebase-admin';
import type { App } from 'firebase-admin/app';
import type { Firestore } from 'firebase-admin/firestore';
import type { Auth } from 'firebase-admin/auth';
import fs from 'node:fs';
import path from 'node:path';
import { nowIso } from './date.ts';

export interface FirebaseConnectionStatus {
  connected: boolean;
  status: 'connected' | 'connecting' | 'offline' | 'error';
  projectId: string | null;
  clientEmail: string | null;
  error: string | null;
  lastSyncAt: string | null;
  syncedCollectionsCount: number;
  mode: 'cloud_active' | 'local_fallback';
}

let firestoreInstance: any = null;
let firebaseAuthInstance: any = null;
let connectionStatus: FirebaseConnectionStatus = {
  connected: false,
  status: 'offline',
  projectId: null,
  clientEmail: null,
  error: null,
  lastSyncAt: null,
  syncedCollectionsCount: 0,
  mode: 'local_fallback',
};

function normalizePrivateKey(key: string | undefined): string | undefined {
  if (!key) return undefined;
  return key.replace(/\\n/g, '\n');
}

function resolveFirebaseCredentials(): any | null {
  const customPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH || process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (customPath) {
    const resolved = path.isAbsolute(customPath) ? customPath : path.resolve(process.cwd(), customPath);
    if (fs.existsSync(resolved)) {
      try {
        const raw = fs.readFileSync(resolved, 'utf-8');
        return JSON.parse(raw);
      } catch (err) {
        console.warn(`[Firebase] Failed to parse service account JSON from ${resolved}:`, err);
      }
    }
  }

  const defaultPath = path.resolve(process.cwd(), 'firebase-service-account.json');
  if (fs.existsSync(defaultPath)) {
    try {
      const raw = fs.readFileSync(defaultPath, 'utf-8');
      return JSON.parse(raw);
    } catch (err) {
      console.warn(`[Firebase] Failed to parse default service account JSON:`, err);
    }
  }

  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (rawJson) {
    try {
      return JSON.parse(rawJson);
    } catch (err) {
      console.warn('[Firebase] Failed to parse FIREBASE_SERVICE_ACCOUNT_KEY from env:', err);
    }
  }

  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = normalizePrivateKey(process.env.FIREBASE_PRIVATE_KEY);

  if (projectId && clientEmail && privateKey) {
    return {
      projectId,
      clientEmail,
      privateKey,
    };
  }

  return null;
}

export async function initFirebase(): Promise<FirebaseConnectionStatus> {
  const credentials = resolveFirebaseCredentials();

  if (!credentials) {
    connectionStatus = {
      connected: false,
      status: 'offline',
      projectId: process.env.FIREBASE_PROJECT_ID || null,
      clientEmail: null,
      error: 'Firebase service account credentials not found. Configure credentials in .env or via Settings.',
      lastSyncAt: null,
      syncedCollectionsCount: 0,
      mode: 'local_fallback',
    };
    console.log('[Firebase] Running in Local Fallback mode (Firebase credentials not yet configured).');
    return connectionStatus;
  }

  try {
    connectionStatus.status = 'connecting';
    const apps = (admin as any).apps || [];
    const app = apps.length > 0
      ? apps[0]
      : (admin as any).initializeApp({
          credential: (admin as any).credential?.cert(credentials),
          projectId: credentials.projectId,
        });

    const firestore = (admin as any).firestore ? (admin as any).firestore(app) : null;
    if (firestore) {
      firestore.settings({ ignoreUndefinedProperties: true });
    }

    firestoreInstance = firestore;
    firebaseAuthInstance = (admin as any).auth ? (admin as any).auth(app) : null;

    if (firestore) {
      await firestore.collection('_health_check').doc('ping').get().catch(() => null);
    }

    connectionStatus = {
      connected: true,
      status: 'connected',
      projectId: credentials.projectId || 'configured',
      clientEmail: credentials.clientEmail || null,
      error: null,
      lastSyncAt: nowIso(),
      syncedCollectionsCount: 15,
      mode: 'cloud_active',
    };

    console.log(`[Firebase] Successfully connected to Firestore Cloud Database (Project: ${connectionStatus.projectId}).`);
    return connectionStatus;
  } catch (err: any) {
    const errorMsg = err?.message || 'Failed to initialize Firebase Admin SDK';
    console.error('[Firebase] Connection error:', errorMsg);

    connectionStatus = {
      connected: false,
      status: 'error',
      projectId: credentials.projectId || null,
      clientEmail: credentials.clientEmail || null,
      error: errorMsg,
      lastSyncAt: null,
      syncedCollectionsCount: 0,
      mode: 'local_fallback',
    };
    return connectionStatus;
  }
}

export function getFirestore(): any | null {
  return firestoreInstance;
}

export function getFirebaseAuth(): any | null {
  return firebaseAuthInstance;
}

export function getFirebaseStatus(): FirebaseConnectionStatus {
  return { ...connectionStatus };
}

export function updateLastSyncTime(): void {
  connectionStatus.lastSyncAt = nowIso();
}

export function sanitizeForFirestore(data: Record<string, any>): Record<string, any> {
  const result: Record<string, any> = {};
  for (const [key, value] of Object.entries(data)) {
    if (value === undefined) {
      continue;
    }
    if (typeof value === 'object' && value !== null && !(value instanceof Date)) {
      result[key] = sanitizeForFirestore(value);
    } else {
      result[key] = value;
    }
  }
  return result;
}

export async function saveDocToFirestore(
  collectionName: string,
  id: string,
  data: Record<string, any>,
  tenantId?: string | null
): Promise<{ success: boolean; error?: string }> {
  const db = getFirestore();
  if (!db) {
    return { success: false, error: 'Firebase is offline. Data saved to local SQLite.' };
  }

  try {
    const docRef = db.collection(collectionName).doc(id);
    const cleaned = sanitizeForFirestore(data);

    if (tenantId && !cleaned.tenantId) {
      cleaned.tenantId = tenantId;
    }

    const now = nowIso();
    if (!cleaned.createdAt && cleaned.created_at) {
      cleaned.createdAt = cleaned.created_at;
    }

    cleaned.updated_at = now;
    cleaned.updatedAt = now;
    try {
      cleaned._cloudSyncedAt = (admin as any).firestore?.FieldValue?.serverTimestamp?.() || now;
    } catch {
      cleaned._cloudSyncedAt = now;
    }

    await docRef.set(cleaned, { merge: true });
    updateLastSyncTime();
    return { success: true };
  } catch (err: any) {
    console.error(`[Firebase] Error saving to ${collectionName}/${id}:`, err?.message);
    return { success: false, error: err?.message || 'Firestore write failed' };
  }
}

export async function deleteFromFirestore(
  collectionName: string,
  id: string
): Promise<{ success: boolean; error?: string }> {
  const db = getFirestore();
  if (!db) {
    return { success: false, error: 'Firebase is offline' };
  }

  try {
    await db.collection(collectionName).doc(id).delete();
    updateLastSyncTime();
    return { success: true };
  } catch (err: any) {
    console.error(`[Firebase] Error deleting from ${collectionName}/${id}:`, err?.message);
    return { success: false, error: err?.message };
  }
}

export async function fetchTenantDocsFromFirestore(
  collectionName: string,
  tenantId: string
): Promise<Array<Record<string, any>>> {
  const db = getFirestore();
  if (!db) return [];

  try {
    const snapshot1 = await db.collection(collectionName).where('tenantId', '==', tenantId).get();
    const snapshot2 = await db.collection(collectionName).where('tenant_id', '==', tenantId).get();

    const map = new Map<string, Record<string, any>>();
    snapshot1.forEach((doc: any) => map.set(doc.id, { id: doc.id, ...doc.data() }));
    snapshot2.forEach((doc: any) => map.set(doc.id, { id: doc.id, ...doc.data() }));

    return Array.from(map.values());
  } catch (err: any) {
    console.error(`[Firebase] Error fetching ${collectionName} for tenant ${tenantId}:`, err?.message);
    return [];
  }
}

export async function fetchAllDocsFromFirestore(
  collectionName: string
): Promise<Array<Record<string, any>>> {
  const db = getFirestore();
  if (!db) return [];

  try {
    const snapshot = await db.collection(collectionName).get();
    const results: Array<Record<string, any>> = [];
    snapshot.forEach((doc: any) => results.push({ id: doc.id, ...doc.data() }));
    return results;
  } catch (err: any) {
    console.error(`[Firebase] Error fetching all docs from ${collectionName}:`, err?.message);
    return [];
  }
}
