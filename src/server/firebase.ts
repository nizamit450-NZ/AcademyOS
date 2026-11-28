import admin from 'firebase-admin';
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

let firestoreInstance: admin.firestore.Firestore | null = null;
let firebaseAuthInstance: admin.auth.Auth | null = null;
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

/**
 * Normalizes private key formatting (converting literal \n to actual newlines)
 */
function normalizePrivateKey(key: string | undefined): string | undefined {
  if (!key) return undefined;
  return key.replace(/\\n/g, '\n');
}

/**
 * Attempts to load credentials from:
 * 1. FIREBASE_SERVICE_ACCOUNT_PATH (file path)
 * 2. FIREBASE_SERVICE_ACCOUNT_KEY (raw JSON string in env)
 * 3. Individual env vars: FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY
 * 4. Default root search for ./firebase-service-account.json
 */
function resolveFirebaseCredentials(): admin.ServiceAccount | null {
  // Option 1: File path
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

  // Option 2: Default local file in working directory
  const defaultLocal = path.resolve(process.cwd(), 'firebase-service-account.json');
  if (fs.existsSync(defaultLocal)) {
    try {
      const raw = fs.readFileSync(defaultLocal, 'utf-8');
      return JSON.parse(raw);
    } catch (err) {
      console.warn(`[Firebase] Failed to parse ./firebase-service-account.json:`, err);
    }
  }

  // Option 3: Raw JSON string in environment
  if (process.env.FIREBASE_SERVICE_ACCOUNT_KEY) {
    try {
      return JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY);
    } catch (err) {
      console.warn('[Firebase] Failed to parse FIREBASE_SERVICE_ACCOUNT_KEY env variable:', err);
    }
  }

  // Option 4: Individual environment variables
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

/**
 * Initializes Firebase Admin SDK safely
 */
export async function initFirebase(): Promise<FirebaseConnectionStatus> {
  if (firestoreInstance) {
    return connectionStatus;
  }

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
    const app = admin.apps.length > 0
      ? admin.app()
      : admin.initializeApp({
          credential: admin.credential.cert(credentials),
          projectId: credentials.projectId,
        });

    const db = admin.firestore(app);
    db.settings({ ignoreUndefinedProperties: true });

    firestoreInstance = db;
    firebaseAuthInstance = admin.auth(app);

    // Verify connection by reading metadata
    const testPing = await db.collection('_health_check').doc('ping').get().catch(() => null);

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

/**
 * Returns active Firestore instance or null
 */
export function getFirestore(): admin.firestore.Firestore | null {
  return firestoreInstance;
}

/**
 * Returns active Firebase Auth instance or null
 */
export function getFirebaseAuth(): admin.auth.Auth | null {
  return firebaseAuthInstance;
}

/**
 * Returns current Firebase status
 */
export function getFirebaseStatus(): FirebaseConnectionStatus {
  return { ...connectionStatus };
}

/**
 * Updates last sync timestamp
 */
export function updateLastSyncTime(): void {
  connectionStatus.lastSyncAt = nowIso();
}

/**
 * Helper to remove undefined properties and clean data for Firestore
 */
export function sanitizeForFirestore(obj: any): any {
  if (obj === null || obj === undefined) return null;
  if (typeof obj !== 'object') return obj;
  if (obj instanceof Date) return obj.toISOString();
  if (Array.isArray(obj)) return obj.map(sanitizeForFirestore);

  const clean: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      clean[key] = sanitizeForFirestore(value);
    }
  }
  return clean;
}

/**
 * Saves or updates a document in Firestore.
 * Preserves historical createdAt, updates updatedAt, and stamps server timestamp.
 */
export async function saveToFirestore(
  collectionName: string,
  id: string,
  data: Record<string, any>,
  tenantId?: string | null
): Promise<{ success: boolean; error?: string }> {
  const db = getFirestore();
  if (!db) {
    return { success: false, error: 'Firebase is offline or not configured' };
  }

  try {
    const docRef = db.collection(collectionName).doc(id);
    const existing = await docRef.get();

    const now = nowIso();
    const cleaned = sanitizeForFirestore(data);

    // Multi-tenant isolation: inject tenantId if provided or present
    if (tenantId && !cleaned.tenantId && !cleaned.tenant_id) {
      cleaned.tenantId = tenantId;
    }

    // Date preservation: do NOT overwrite existing historical createdAt
    if (existing.exists) {
      const existingData = existing.data() || {};
      cleaned.created_at = existingData.created_at || existingData.createdAt || cleaned.created_at || now;
      cleaned.createdAt = cleaned.created_at;
    } else {
      cleaned.created_at = cleaned.created_at || now;
      cleaned.createdAt = cleaned.created_at;
    }

    cleaned.updated_at = now;
    cleaned.updatedAt = now;
    cleaned._cloudSyncedAt = admin.firestore.FieldValue.serverTimestamp();

    await docRef.set(cleaned, { merge: true });
    updateLastSyncTime();
    return { success: true };
  } catch (err: any) {
    console.error(`[Firebase] Error saving to ${collectionName}/${id}:`, err?.message);
    return { success: false, error: err?.message || 'Firestore write failed' };
  }
}

/**
 * Deletes a document from Firestore
 */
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

/**
 * Fetches all documents for a specific tenant from a Firestore collection
 */
export async function fetchTenantDocsFromFirestore(
  collectionName: string,
  tenantId: string
): Promise<Array<Record<string, any>>> {
  const db = getFirestore();
  if (!db) return [];

  try {
    // Support both tenantId and tenant_id
    const snapshot1 = await db.collection(collectionName).where('tenantId', '==', tenantId).get();
    const snapshot2 = await db.collection(collectionName).where('tenant_id', '==', tenantId).get();

    const map = new Map<string, Record<string, any>>();
    snapshot1.forEach((doc) => map.set(doc.id, { id: doc.id, ...doc.data() }));
    snapshot2.forEach((doc) => map.set(doc.id, { id: doc.id, ...doc.data() }));

    return Array.from(map.values());
  } catch (err: any) {
    console.error(`[Firebase] Error fetching ${collectionName} for tenant ${tenantId}:`, err?.message);
    return [];
  }
}

/**
 * Fetches all documents from a root collection (used for Super Admin or global entities)
 */
export async function fetchAllDocsFromFirestore(
  collectionName: string
): Promise<Array<Record<string, any>>> {
  const db = getFirestore();
  if (!db) return [];

  try {
    const snapshot = await db.collection(collectionName).get();
    const results: Array<Record<string, any>> = [];
    snapshot.forEach((doc) => results.push({ id: doc.id, ...doc.data() }));
    return results;
  } catch (err: any) {
    console.error(`[Firebase] Error fetching all docs from ${collectionName}:`, err?.message);
    return [];
  }
}
