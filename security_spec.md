# Security Specification — Smart Bridge Monitoring Firestore Rules

## 1. Data Invariants
1. **Default-Deny Global Gate**: Any unspecified collection path MUST be denied (`read, write: if false`).
2. **Admin-Only Mutations**: Only a verified Firebase Admin (`request.auth.token.email_verified == true` and either `request.auth.token.email == 'arhteeee@gmail.com'` or an existing `/admins/{uid}` document) may write to `bridge_status`, `latest_readings`, `sensor_history`, `thresholds`, `incident_logs`, or `operator_logs`.
3. **Immutable Audit Trail**: Documents in `sensor_history`, `incident_logs`, and `operator_logs` are append-only (`allow update, delete: if false`) and must enforce `createdAt == request.time`.
4. **No PII Exposure**: None of the bridge collections store user email, phone, or address. `/admins/{uid}` is strictly readable only by the owner UID or admin and never writable by clients.
5. **Strict Key & Size Bounds**: Every document write validates `hasAll` + `hasOnly` on create, `affectedKeys().hasOnly()` on action-based updates, `isValidId()` on single-document paths, and explicit `.size()` limits on every string.
6. **No Unscoped List Queries**: Every `allow list` rule validates explicit access (`isAdmin()`) or is denied on sensitive collections.

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Unauthenticated Write to `bridge_status/current`**: Anonymous user attempts to set `status: "DITUTUP"`.
2. **Unverified Email Spoof**: Signed-in user with `email: "arhteeee@gmail.com"` and `email_verified: false` tries to update `thresholds/default`.
3. **Shadow Field Injection on `bridge_status/current`**: Admin attempts to write extra ghost field `isVerified: true`.
4. **ID Poisoning**: Admin attempts to write `/latest_readings/../../admin$poison` or a 200-char document ID.
5. **Oversized String Exhaustion**: Admin attempts to write a 500-char `emergencyReason` (> 300 maxLength) on `bridge_status/current`.
6. **Tampering Audit Logs**: Admin attempts to `update` or `delete` an existing `/operator_logs/{id}` record.
7. **Forged Timestamp on `operator_logs`**: Admin attempts to create an operator log with a backdated client timestamp instead of `request.time`.
8. **Invalid Enum Status**: Admin attempts to write `status: "SAFE_HACKED"` to `bridge_status/current`.
9. **Invalid Threshold Inversion**: Admin attempts to save `deflectionWarnMm: 80` and `deflectionDangerMm: 20` (warn >= danger).
10. **Self-Assigned Admin Escalation**: Non-admin authenticated user attempts to create `/admins/{theirUid}` with `role: "admin"`.
11. **Non-Admin Reading Audit Logs**: Non-admin user attempts `list` or `get` on `/operator_logs`.
12. **Invalid Device ID**: Admin attempts to create `/latest_readings/ESP32-99` with `deviceId: "ESP32-99"` (violating `^ESP32-0[1-3]$`).
