# Firestore Security Specification (`security_spec.md`)

## Data Invariants
1. Default-deny catch-all (`match /{document=**} { allow read, write: if false; }`) rejects any unlisted path.
2. Only the bootstrapped Super Admin (`request.auth.token.email == 'almapk08@gmail.com' && request.auth.token.email_verified == true`) or a verified user registered in `/admins/{uid}` may read or write platform collections.
3. Unverified emails (`email_verified != true`) are always rejected.
4. Every document write enforces `hasAll` required keys and `hasOnly` allowed keys to block shadow/ghost fields.
5. Every document enforces `ownerUid == request.auth.uid` on create and immutability (`ownerUid`, `id`, `createdAt`) on update.
6. All `createdAt` and `updatedAt` timestamps must match `request.time`.
7. Subcollection `/tenants/{tenantId}/students/{studentId}` enforces the Master Gate (`exists(/databases/$(database)/documents/tenants/$(tenantId))`) and path binding (`incoming().tenantId == tenantId`).
8. All `allow list` rules explicitly restrict `resource.data.ownerUid == request.auth.uid` without `get()` or `exists()`.

## Dirty Dozen Attack Payloads (All Must Return PERMISSION_DENIED)
1. **Unauthenticated read on `/tenants/{id}`**: `auth = null` -> DENIED.
2. **Email spoofing without verification**: `email = 'almapk08@gmail.com'`, `email_verified = false` -> DENIED.
3. **Non-admin authenticated user**: `email = 'attacker@gmail.com'`, `email_verified = true` -> DENIED.
4. **Shadow field injection on `/tenants/{id}` create**: includes extra `isSuperAdmin: true` -> DENIED (`keys().hasOnly(...)`).
5. **Oversized document ID poisoning**: `tenantId` > 128 chars or contains `$` / spaces -> DENIED (`isValidId()`).
6. **Oversized string DoS on `/tenants/{id}`**: `name` > 160 chars -> DENIED (`size() <= 160`).
7. **Invalid tenant status transition / enum injection**: `status: 'hacked'` -> DENIED (`in [...]`).
8. **Fake `ownerUid` spoofing**: `ownerUid: 'other_uid'` != `request.auth.uid` -> DENIED.
9. **Client-forged timestamp**: `createdAt` != `request.time` -> DENIED.
10. **Immutable field mutation on update**: modifying `id`, `slug`, or `createdAt` on `/tenants/{id}` -> DENIED (`affectedKeys().hasOnly(...)` + equality checks).
11. **Orphaned student write**: creating `/tenants/missing_id/students/stu1` when parent tenant does not exist -> DENIED (`exists(...)` Master Gate).
12. **Blanket list query by non-owner**: listing `/tenants` where `ownerUid != request.auth.uid` -> DENIED.
