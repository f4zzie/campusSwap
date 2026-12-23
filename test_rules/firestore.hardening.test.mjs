// CampusSwap — security hardening tests for the Firestore rules.
//
// Each case below describes an abuse the rules must stop (or the legitimate
// flow that must keep working once it is stopped). They were written before the
// rules change and failed against the previous rules.
//
//   npm --prefix test_rules run test:hardening

import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';
import {
  doc,
  setDoc,
  getDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';
import { readFileSync } from 'node:fs';

const PROJECT = 'campusswap-2c21f';
const T0 = Timestamp.fromDate(new Date('2020-01-01T00:00:00Z'));
const IMG = 'https://res.cloudinary.com/demo-cloud/image/upload/v1/campusswap/a.jpg';

const rows = [];
let pass = 0;
let fail = 0;
async function test(section, name, fn) {
  try {
    await fn();
    rows.push(['PASS', section, name, '']);
    pass++;
  } catch (e) {
    rows.push(['FAIL', section, name, e.message || String(e)]);
    fail++;
  }
}

const env = await initializeTestEnvironment({
  projectId: `${PROJECT}-hardening`,
  firestore: {
    rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8'),
    host: '127.0.0.1',
    port: 8080,
  },
});

const verified = (uid, email) =>
  env.authenticatedContext(uid, { email, email_verified: true }).firestore();

const alice = verified('alice', 'alice@uni.edu'); // seller
const bob = verified('bob', 'bob@uni.edu'); // buyer
const carol = verified('carol', 'carol@uni.edu'); // unrelated student
const mallory = verified('mallory', 'mallory@gmail.com'); // verified, but not a campus address

const publicProfile = (uid, extra = {}) => ({
  id: uid,
  displayName: 'Test User',
  university: 'Uni',
  rating: 0,
  ratingCount: 0,
  role: 'user',
  createdAt: serverTimestamp(),
  ...extra,
});

const listing = (sellerId, extra = {}) => ({
  id: 'L',
  sellerId,
  sellerName: 'Alice',
  title: 'A valid listing title',
  description: 'A sufficiently long description of the item.',
  price: 100,
  category: 'textbooks',
  condition: 'good',
  type: 'swap',
  campus: 'Main',
  favoriteCount: 0,
  imageUrls: [IMG],
  status: 'active',
  searchKeywords: [],
  viewCount: 0,
  createdAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
  ...extra,
});

const swap = (extra = {}) => ({
  id: 's',
  listingId: 'h_listing',
  listingTitle: 'T',
  offererId: 'bob',
  ownerId: 'alice',
  participantIds: ['bob', 'alice'],
  offeredListingId: null,
  offeredListingTitle: null,
  message: 'Wanna swap?',
  status: 'pending',
  createdAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
  ...extra,
});

const notif = (extra = {}) => ({
  id: 'n',
  title: 'Bob',
  body: 'Is it still available?',
  type: 'message',
  relatedId: 'h_conv',
  read: false,
  createdAt: serverTimestamp(),
  ...extra,
});

const campusConfig = { allowedDomains: ['uni.edu'] };

await env.withSecurityRulesDisabled(async (ctx) => {
  const db = ctx.firestore();
  await setDoc(doc(db, 'config/campus'), campusConfig);
  await setDoc(doc(db, 'users/alice'), publicProfile('alice', { createdAt: T0 }));
  await setDoc(doc(db, 'users/alice/private/account'), { email: 'alice@uni.edu', fcmTokens: [] });
  await setDoc(doc(db, 'listings/h_listing'), listing('alice', { createdAt: T0, updatedAt: T0 }));
  await setDoc(doc(db, 'listings/h_counts'), listing('alice', { createdAt: T0, updatedAt: T0 }));
  await setDoc(doc(db, 'conversations/h_conv'), {
    id: 'h_conv', listingId: 'h_listing', listingTitle: 'T', buyerId: 'bob', buyerName: 'Bob',
    sellerId: 'alice', sellerName: 'Alice', participantIds: ['bob', 'alice'], lastMessage: '',
    lastMessageAt: T0, unreadBy: [], unreadCounts: {}, createdAt: T0,
  });
  await setDoc(doc(db, 'swaps/h_swap'), swap({ createdAt: T0, updatedAt: T0 }));
});

// ============================================================================
// PROFILE PRIVACY: email and push tokens are not readable by other students
// ============================================================================
await test('privacy', 'a public profile may not carry an email address', () =>
  assertFails(setDoc(doc(bob, 'users/bob'), publicProfile('bob', { email: 'bob@uni.edu' }))));
await test('privacy', 'a public profile may not carry push tokens', () =>
  assertFails(setDoc(doc(bob, 'users/bob'), publicProfile('bob', { fcmTokens: ['t'] }))));
await test('privacy', 'a public profile without private fields is accepted', () =>
  assertSucceeds(setDoc(doc(bob, 'users/bob'), publicProfile('bob'))));
await test('privacy', 'owner writes their own private account document', () =>
  assertSucceeds(setDoc(doc(bob, 'users/bob/private/account'), { email: 'bob@uni.edu', fcmTokens: [] })));
await test('privacy', 'owner reads their own private account document', () =>
  assertSucceeds(getDoc(doc(alice, 'users/alice/private/account'))));
await test('privacy', 'another student cannot read the private account document', () =>
  assertFails(getDoc(doc(bob, 'users/alice/private/account'))));
await test('privacy', 'another student cannot write the private account document', () =>
  assertFails(setDoc(doc(bob, 'users/alice/private/account'), { email: 'x@uni.edu', fcmTokens: ['t'] })));
await test('privacy', 'a profile cannot add an email back later', () =>
  assertFails(updateDoc(doc(alice, 'users/alice'), { email: 'alice@uni.edu' })));

// ============================================================================
// CAMPUS MEMBERSHIP: only addresses in config/campus may trade
// ============================================================================
await test('campus', 'a campus address creates a listing', () =>
  assertSucceeds(setDoc(doc(alice, 'listings/h_new1'), listing('alice'))));
await test('campus', 'a verified non-campus address cannot create a listing', () =>
  assertFails(setDoc(doc(mallory, 'listings/h_new2'), listing('mallory'))));
await test('campus', 'a verified non-campus address cannot message', () =>
  assertFails(setDoc(doc(mallory, 'conversations/h_mc'), {
    id: 'h_mc', listingId: 'h_listing', listingTitle: 'T', buyerId: 'mallory', buyerName: 'M',
    sellerId: 'alice', sellerName: 'Alice', participantIds: ['mallory', 'alice'], lastMessage: '',
    lastMessageAt: serverTimestamp(), unreadBy: [], unreadCounts: {}, createdAt: serverTimestamp(),
  })));
await test('campus', 'clients cannot read or change the campus configuration', async () => {
  await assertFails(getDoc(doc(alice, 'config/campus')));
  await assertFails(setDoc(doc(mallory, 'config/campus'), { allowedDomains: ['gmail.com'] }));
});
await test('campus', 'without config/campus nobody can create a listing (fails closed)', async () => {
  await env.withSecurityRulesDisabled((ctx) => deleteDoc(doc(ctx.firestore(), 'config/campus')));
  try {
    await assertFails(setDoc(doc(alice, 'listings/h_new3'), listing('alice')));
  } finally {
    await env.withSecurityRulesDisabled((ctx) => setDoc(doc(ctx.firestore(), 'config/campus'), campusConfig));
  }
});

// ============================================================================
// IMAGES: only Cloudinary delivery URLs
// ============================================================================
await test('images', 'a listing image must be a Cloudinary https URL', () =>
  assertFails(setDoc(doc(alice, 'listings/h_img1'), listing('alice', { imageUrls: ['https://evil.example/track.gif'] }))));
await test('images', 'a later image in the list is checked too', () =>
  assertFails(setDoc(doc(alice, 'listings/h_img2'), listing('alice', { imageUrls: [IMG, IMG, 'javascript:alert(1)'] }))));
await test('images', 'an owner edit cannot swap in a foreign image', () =>
  assertFails(updateDoc(doc(alice, 'listings/h_listing'), {
    imageUrls: ['http://res.cloudinary.com/demo-cloud/image/upload/a.jpg'], updatedAt: serverTimestamp(),
  })));
await test('images', 'a chat photo must be a Cloudinary https URL', () =>
  assertFails(setDoc(doc(bob, 'conversations/h_conv/messages/h_m1'), {
    id: 'h_m1', senderId: 'bob', text: '', imageUrl: 'https://evil.example/x.jpg', sentAt: serverTimestamp(),
  })));
await test('images', 'a Cloudinary chat photo is accepted', () =>
  assertSucceeds(setDoc(doc(bob, 'conversations/h_conv/messages/h_m2'), {
    id: 'h_m2', senderId: 'bob', text: '', imageUrl: IMG, sentAt: serverTimestamp(),
  })));

// ============================================================================
// NOTIFICATIONS: only between people who share the conversation or swap
// ============================================================================
await test('notifications', 'a participant notifies the other participant', () =>
  assertSucceeds(setDoc(doc(bob, 'notifications/alice/items/h_n1'), notif())));
await test('notifications', 'an unrelated student cannot write into someone\'s feed', () =>
  assertFails(setDoc(doc(carol, 'notifications/alice/items/h_n2'), notif())));
await test('notifications', 'a notification must point at a shared conversation or swap', () =>
  assertFails(setDoc(doc(bob, 'notifications/alice/items/h_n3'), notif({ relatedId: null }))));
await test('notifications', 'a swap notification must name a swap both share', async () => {
  await assertSucceeds(setDoc(doc(bob, 'notifications/alice/items/h_n4'), notif({ type: 'swapRequest', relatedId: 'h_swap' })));
  await assertFails(setDoc(doc(carol, 'notifications/alice/items/h_n5'), notif({ type: 'swapRequest', relatedId: 'h_swap' })));
});
await test('notifications', 'system-only types cannot be sent by students', () =>
  assertFails(setDoc(doc(bob, 'notifications/alice/items/h_n6'), notif({ type: 'system' }))));
await test('notifications', 'notification text is bounded', () =>
  assertFails(setDoc(doc(bob, 'notifications/alice/items/h_n7'), notif({ body: 'x'.repeat(301) }))));

// ============================================================================
// COUNTERS: favourites follow a real favourite; owners cannot inflate views
// ============================================================================
await test('counters', 'favoriteCount cannot move without a favourite document', () =>
  assertFails(updateDoc(doc(bob, 'listings/h_counts'), { favoriteCount: 1 })));
await test('counters', 'favouriting writes the favourite and the counter together', async () => {
  const b = writeBatch(bob);
  b.set(doc(bob, 'users/bob/favorites/h_counts'), { savedAt: serverTimestamp() });
  b.update(doc(bob, 'listings/h_counts'), { favoriteCount: 1 });
  await assertSucceeds(b.commit());
});
await test('counters', 'unfavouriting removes the favourite and decrements', async () => {
  const b = writeBatch(bob);
  b.delete(doc(bob, 'users/bob/favorites/h_counts'));
  b.update(doc(bob, 'listings/h_counts'), { favoriteCount: 0 });
  await assertSucceeds(b.commit());
});
await test('counters', 'cannot decrement without having favourited', () =>
  assertFails(updateDoc(doc(carol, 'listings/h_counts'), { favoriteCount: -1 })));
await test('counters', 'the seller cannot set their own view count', () =>
  assertFails(updateDoc(doc(alice, 'listings/h_counts'), { viewCount: 1000, updatedAt: serverTimestamp() })));
await test('counters', 'the seller cannot add views to their own listing', () =>
  assertFails(updateDoc(doc(alice, 'listings/h_counts'), { viewCount: 1 })));
await test('counters', 'another student registers one view', () =>
  assertSucceeds(updateDoc(doc(bob, 'listings/h_counts'), { viewCount: 1 })));

// ============================================================================
// SWAPS: the owner named in a proposal must own the listing
// ============================================================================
await test('swaps', 'a proposal for the real owner is accepted', () =>
  assertSucceeds(setDoc(doc(bob, 'swaps/h_s1'), swap())));
await test('swaps', 'a proposal cannot name someone else as the owner', () =>
  assertFails(setDoc(doc(bob, 'swaps/h_s2'), swap({ ownerId: 'carol', participantIds: ['bob', 'carol'] }))));
await test('swaps', 'a proposal for a listing that does not exist is rejected', () =>
  assertFails(setDoc(doc(bob, 'swaps/h_s3'), swap({ listingId: 'no_such_listing' }))));
await test('swaps', 'participants must be exactly the offerer and the owner', () =>
  assertFails(setDoc(doc(bob, 'swaps/h_s4'), swap({ participantIds: ['bob', 'carol'] }))));

await env.cleanup();

console.log('\n================ CampusSwap rules hardening results ================\n');
let lastSection = '';
for (const [status, section, name, err] of rows) {
  if (section !== lastSection) {
    console.log(`\n  ${section.toUpperCase()}`);
    lastSection = section;
  }
  console.log(`${status === 'PASS' ? '  ✓' : '  ✗'} ${name}${err ? '  <-- ' + err.split('\n')[0] : ''}`);
}
console.log(`\n  ${pass} passed, ${fail} failed, ${pass + fail} total\n`);
process.exit(fail === 0 ? 0 : 1);
