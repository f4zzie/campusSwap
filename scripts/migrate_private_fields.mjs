// Moves `email` and `fcmTokens` out of every public profile (users/{uid}) into
// users/{uid}/private/account, which only the account holder can read.
//
// Run once, after deploying the matching firestore.rules:
//
//   GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json \
//     node scripts/migrate_private_fields.mjs            # dry run: counts only
//   ... node scripts/migrate_private_fields.mjs --apply  # writes
//
// Needs `firebase-admin` (npm install firebase-admin). It prints counts only,
// never email addresses or tokens. Safe to re-run: profiles already moved are
// skipped, and tokens are merged with arrayUnion.

import { initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

const apply = process.argv.includes('--apply');
initializeApp({ credential: applicationDefault() });
const db = getFirestore();

let scanned = 0;
let toMove = 0;
let moved = 0;
for (const snap of (await db.collection('users').get()).docs) {
  scanned++;
  const data = snap.data();
  if (!('email' in data) && !('fcmTokens' in data)) continue;
  toMove++;
  if (!apply) continue;
  const tokens = Array.isArray(data.fcmTokens) ? data.fcmTokens.filter((t) => typeof t === 'string') : [];
  const batch = db.batch();
  batch.set(snap.ref.collection('private').doc('account'), {
    email: typeof data.email === 'string' ? data.email : '',
    fcmTokens: FieldValue.arrayUnion(...tokens),
  }, { merge: true });
  batch.update(snap.ref, { email: FieldValue.delete(), fcmTokens: FieldValue.delete() });
  await batch.commit();
  moved++;
}
console.log(`profiles scanned: ${scanned}; with private fields: ${toMove}; moved: ${moved}${apply ? '' : ' (dry run, pass --apply to write)'}`);
