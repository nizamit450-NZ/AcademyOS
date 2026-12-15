import * as admin from 'firebase-admin';
import { db as sqliteDb, nowIso } from './db.ts';
import {
  getFirestore,
  getFirebaseStatus,
  saveDocToFirestore,
  deleteFromFirestore,
  sanitizeForFirestore,
  updateLastSyncTime,
} from './firebase.ts';

// Collections to sync between Local SQLite and Firestore
export const SYNC_COLLECTIONS = [
  'tenants',
  'users',
  'teachers',
  'courses',
  'batches',
  'batch_students',
  'admissions',
  'students',
  'fee_assignments',
  'payments',
  'payment_adjustments',
  'expenses',
  'attendance_sessions',
  'attendance_records',
  'timetable_entries',
  'notices',
  'notifications',
  'tenant_branding',
  'tenant_theme_settings',
  'tenant_settings',
  'tenant_memberships',
  'tenant_invitations',
  'tenant_subscriptions',
  'password_reset_tokens',
  'email_outbox',
  'sessions',
  'platform_settings',
  'subscription_plans',
] as const;

export type SyncCollectionName = typeof SYNC_COLLECTIONS[number];

/**
 * Maps a SQLite table row to a clean Firestore document
 */
function mapSqliteToFirestoreDoc(table: string, row: Record<string, any>): Record<string, any> {
  const doc: Record<string, any> = { ...row };

  // Normalize tenantId
  if (row.tenant_id && !row.tenantId) {
    doc.tenantId = row.tenant_id;
  }

  // Ensure consistent dates
  if (row.created_at && !row.createdAt) {
    doc.createdAt = row.created_at;
  }
  if (row.updated_at && !row.updatedAt) {
    doc.updatedAt = row.updated_at;
  }

  // Parse JSON fields where appropriate for clean Firestore inspection
  if (typeof doc.days_of_week_json === 'string') {
    try { doc.days_of_week = JSON.parse(doc.days_of_week_json); } catch {}
  }
  if (typeof doc.status_history_json === 'string') {
    try { doc.status_history = JSON.parse(doc.status_history_json); } catch {}
  }
  if (typeof doc.features_json === 'string') {
    try { doc.features = JSON.parse(doc.features_json); } catch {}
  }
  if (typeof doc.permissions_json === 'string') {
    try { doc.permissions = JSON.parse(doc.permissions_json); } catch {}
  }

  return sanitizeForFirestore(doc);
}

/**
 * Migrates all existing SQLite data to Firebase Firestore (Idempotent).
 * Uses batched writes, preserving all existing IDs, historical dates, and relationships.
 */
export async function migrateAllToFirestore(): Promise<{
  success: boolean;
  migratedCounts: Record<string, number>;
  totalRecords: number;
  error?: string;
}> {
  const firestore = getFirestore();
  if (!firestore) {
    return {
      success: false,
      migratedCounts: {},
      totalRecords: 0,
      error: 'Firebase Firestore is not initialized or offline.',
    };
  }

  const counts: Record<string, number> = {};
  let total = 0;

  try {
    for (const table of SYNC_COLLECTIONS) {
      let rows: Array<Record<string, any>> = [];
      try {
        rows = sqliteDb.prepare(`SELECT * FROM ${table}`).all() as Array<Record<string, any>>;
      } catch (err: any) {
        console.warn(`[Sync] Table ${table} not found or query failed:`, err?.message);
        continue;
      }

      if (rows.length === 0) {
        counts[table] = 0;
        continue;
      }

      // Batch in chunks of 400 (Firestore max batch is 500)
      const chunkSize = 400;
      for (let i = 0; i < rows.length; i += chunkSize) {
        const chunk = rows.slice(i, i + chunkSize);
        const batch = firestore.batch();

        for (const row of chunk) {
          const docId = String(row.id || row.tenant_id);
          if (!docId) continue;

          const docRef = firestore.collection(table).doc(docId);
          const mapped = mapSqliteToFirestoreDoc(table, row);
          try {
            mapped._cloudMigratedAt = (admin as any).firestore?.FieldValue?.serverTimestamp?.() || nowIso();
          } catch {
            mapped._cloudMigratedAt = nowIso();
          }

          batch.set(docRef, mapped, { merge: true });
        }

        await batch.commit();
      }

      counts[table] = rows.length;
      total += rows.length;
    }

    updateLastSyncTime();
    console.log(`[Sync] Successfully migrated ${total} records across ${Object.keys(counts).length} collections to Firestore.`);
    return {
      success: true,
      migratedCounts: counts,
      totalRecords: total,
    };
  } catch (err: any) {
    console.error('[Sync] Migration error:', err);
    return {
      success: false,
      migratedCounts: counts,
      totalRecords: total,
      error: err?.message || 'Data migration to Firestore failed',
    };
  }
}

/**
 * Pulls changes from Firestore into SQLite.
 * Ensures any edits made in the Firebase Console are reflected in the local engine
 * and never overwritten with stale local data.
 */
export async function syncFromFirestoreToLocal(targetTenantId?: string): Promise<{
  success: boolean;
  syncedCounts: Record<string, number>;
  error?: string;
}> {
  const firestore = getFirestore();
  if (!firestore) {
    return {
      success: false,
      syncedCounts: {},
      error: 'Firebase is not connected.',
    };
  }

  const counts: Record<string, number> = {};

  try {
    const snapshots = await Promise.all(
      SYNC_COLLECTIONS.map(async (table) => {
        let query: any = firestore.collection(table);
        if (targetTenantId && !['platform_settings', 'subscription_plans', 'users', 'tenants'].includes(table)) {
          query = query.where('tenantId', '==', targetTenantId);
        }
        const snapshot = await query.get();
        return { table, snapshot };
      })
    );

    for (const { table, snapshot } of snapshots) {
      if (snapshot.empty) {
        counts[table] = 0;
        continue;
      }

      let updatedForTable = 0;

      // Upsert each document into SQLite if newer or missing
      const pkCol = ['tenant_branding', 'tenant_theme_settings', 'tenant_settings'].includes(table) ? 'tenant_id' : 'id';
      sqliteDb.transaction(() => {
        for (const doc of snapshot.docs) {
          const cloudData = doc.data();
          const docId = doc.id;

          const localExisting = sqliteDb.prepare(`SELECT * FROM ${table} WHERE ${pkCol} = ?`).get(docId) as
            | Record<string, any>
            | undefined;

          // Compare updated_at
          const cloudUpdatedAt = cloudData.updated_at || cloudData.updatedAt || cloudData.created_at || cloudData.createdAt || '';
          const localUpdatedAt = localExisting?.updated_at || localExisting?.updatedAt || localExisting?.created_at || localExisting?.createdAt || '';

          // If local does not exist or cloud is newer or equal, update local
          if (!localExisting || (cloudUpdatedAt && cloudUpdatedAt >= localUpdatedAt)) {
            upsertRowIntoSqlite(table, pkCol, docId, cloudData, localExisting);
            updatedForTable++;
          }
        }
      })();

      counts[table] = updatedForTable;
    }

    updateLastSyncTime();
    return {
      success: true,
      syncedCounts: counts,
    };
  } catch (err: any) {
    console.error('[Sync] Error pulling from Firestore to local:', err);
    return {
      success: false,
      syncedCounts: counts,
      error: err?.message,
    };
  }
}

/**
 * Dynamically upserts a Firestore document into a SQLite table
 */
function upsertRowIntoSqlite(
  table: string,
  pkCol: string,
  docId: string,
  cloudData: Record<string, any>,
  localExisting?: Record<string, any>
): void {
  // Get table column names from SQLite schema
  const columnsInfo = sqliteDb.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  const validColNames = new Set(columnsInfo.map((c) => c.name));

  const fieldsToInsert: Record<string, any> = {};

  for (const col of validColNames) {
    if (col === pkCol) {
      fieldsToInsert[col] = docId;
      continue;
    }

    // Direct match
    if (cloudData[col] !== undefined) {
      let val = cloudData[col];
      // Convert objects or arrays to JSON string if column ends with _json
      if (typeof val === 'object' && val !== null) {
        val = JSON.stringify(val);
      }
      fieldsToInsert[col] = val;
    }
    // Match camelCase alternative
    else {
      const camel = col.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
      if (cloudData[camel] !== undefined) {
        let val = cloudData[camel];
        if (typeof val === 'object' && val !== null) {
          val = JSON.stringify(val);
        }
        fieldsToInsert[col] = val;
      } else if (localExisting && localExisting[col] !== undefined) {
        fieldsToInsert[col] = localExisting[col];
      }
    }
  }

  // Ensure tenant_id is preserved
  if (validColNames.has('tenant_id') && !fieldsToInsert.tenant_id) {
    fieldsToInsert.tenant_id = cloudData.tenantId || cloudData.tenant_id || localExisting?.tenant_id || '';
  }

  // Ensure dates are preserved
  if (validColNames.has('created_at')) {
    fieldsToInsert.created_at =
      cloudData.created_at || cloudData.createdAt || localExisting?.created_at || nowIso();
  }
  if (validColNames.has('updated_at')) {
    fieldsToInsert.updated_at =
      cloudData.updated_at || cloudData.updatedAt || nowIso();
  }

  const cols = Object.keys(fieldsToInsert);
  const placeholders = cols.map(() => '?').join(', ');
  const updateClauses = cols.filter((c) => c !== pkCol).map((c) => `${c} = excluded.${c}`).join(', ');

  const sql = `
    INSERT INTO ${table} (${cols.join(', ')})
    VALUES (${placeholders})
    ON CONFLICT(${pkCol}) DO UPDATE SET ${updateClauses}
  `;

  sqliteDb.prepare(sql).run(...cols.map((c) => fieldsToInsert[c]));
}

export async function pushTablesToFirestore(tables: SyncCollectionName[]): Promise<void> {
  const firestore = getFirestore();
  if (!firestore) return;
  try {
    for (const table of tables) {
      const rows = sqliteDb.prepare(`SELECT * FROM ${table}`).all() as Array<Record<string, any>>;
      if (rows.length === 0) continue;
      const chunkSize = 400;
      for (let i = 0; i < rows.length; i += chunkSize) {
        const batch = firestore.batch();
        for (const row of rows.slice(i, i + chunkSize)) {
          const docId = String(row.id || row.tenant_id);
          if (!docId) continue;
          batch.set(firestore.collection(table).doc(docId), mapSqliteToFirestoreDoc(table, row), { merge: true });
        }
        await batch.commit();
      }
    }
    updateLastSyncTime();
  } catch (err) {
    console.warn('[Sync] Background push warning:', err);
  }
}

/**
 * Synchronizes a single record to Firestore immediately.
 * Called on any create, update, or status change.
 */
export async function syncRecordToCloud(
  table: string,
  id: string,
  data?: Record<string, any>,
  tenantId?: string | null
): Promise<{ success: boolean; error?: string }> {
  let row = data;
  if (!row) {
    try {
      row = sqliteDb.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as Record<string, any>;
    } catch (err: any) {
      console.warn(`[Sync] Could not read record ${table}/${id} from SQLite:`, err?.message);
    }
  }

  if (!row) {
    return { success: false, error: 'Record not found for cloud sync' };
  }

  const mapped = mapSqliteToFirestoreDoc(table, row);
  const status = getFirebaseStatus();
  if (!status.connected) {
    // Firebase is in offline fallback mode - local write succeeded
    return { success: true };
  }

  return saveDocToFirestore(table, id, mapped, tenantId || row.tenant_id);
}

/**
 * Deletes a single record from Firestore immediately.
 */
export async function deleteRecordFromCloud(
  table: string,
  id: string
): Promise<{ success: boolean; error?: string }> {
  const status = getFirebaseStatus();
  if (!status.connected) {
    return { success: true };
  }
  return deleteFromFirestore(table, id);
}
