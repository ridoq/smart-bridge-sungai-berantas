import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');
const rulesText = fs.readFileSync(rulesPath, 'utf8');
const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8'));

test('firestore.rules enforces rules_version 2 and global default-deny', () => {
  assert.match(rulesText, /rules_version\s*=\s*'2';/);
  assert.match(rulesText, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
});

test('every collection in firebase-blueprint.json has an explicit match block', () => {
  const collectionNames = Object.keys(blueprint.firestore).map((p) => p.split('/')[1]);
  for (const col of collectionNames) {
    assert.match(
      rulesText,
      new RegExp(`match /${col}/\\{`),
      `Missing match block for collection /${col}`
    );
  }
});

test('Dirty Dozen security invariants are enforced in rules', () => {
  // 1 & 2: verified email required for admin checks
  assert.match(rulesText, /request\.auth\.token\.email_verified == true/);
  // 3: shadow fields blocked via hasOnly + affectedKeys().hasOnly
  assert.match(rulesText, /data\.keys\(\)\.hasOnly\(/);
  assert.match(rulesText, /affectedKeys\(\)\.hasOnly\(/);
  // 4: ID poisoning guard
  assert.match(rulesText, /function isValidId\(id\)/);
  assert.match(rulesText, /id\.matches\('\^\[a-zA-Z0-9_\\\\-\]\+\$'\)/);
  // 5: string size limits enforced
  assert.match(rulesText, /emergencyReason\.size\(\) <= 300/);
  // 6: audit collections are append-only (no update/delete)
  assert.match(rulesText, /match \/operator_logs\/\{logId\}[\s\S]*?allow update, delete: if false;/);
  assert.match(rulesText, /match \/incident_logs\/\{incidentId\}[\s\S]*?allow update, delete: if false;/);
  assert.match(rulesText, /match \/sensor_history\/\{recordId\}[\s\S]*?allow update, delete: if false;/);
  // 7: strict server timestamp enforcement
  assert.match(rulesText, /data\.createdAt == request\.time/);
  assert.match(rulesText, /data\.updatedAt == request\.time/);
  // 9: threshold monotonicity enforced
  assert.match(rulesText, /data\.deflectionWarnMm < data\.deflectionDangerMm/);
  assert.match(rulesText, /data\.vibrationWarnG < data\.vibrationDangerG/);
  assert.match(rulesText, /data\.freqDropWarnPct < data\.freqDropDangerPct/);
  // 10: admins collection blocks client writes
  assert.match(rulesText, /match \/admins\/\{uid\}[\s\S]*?allow list, create, update, delete: if false;/);
  // 12: strict ESP32 device ID pattern
  assert.match(rulesText, /\^ESP32-0\[1-3\]\$/);
});
