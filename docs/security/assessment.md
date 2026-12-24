# CampusSwap Firestore security assessment

**Scope:** `firestore.rules` and the Flutter data layer that writes to Firestore, as of commit `78256c3` (before) and `d1b5fe4` (after, merged in #1).
**Method:** source review of the rules and the repository code, then a test for each finding run on the Firebase Emulator Suite. The tests were committed on their own first (`d576abf`), and 23 of the 35 failed against the old rules. The fix followed in `a11389d`.
**Not covered:** the live Firebase project. These rules have not been deployed, and Cloudinary account settings were not inspected.

The design and the remaining gaps are in [`../security.md`](../security.md).

## Threat model

CampusSwap has no backend of its own. The Flutter app talks to Firestore directly, so anyone with an account can skip the app and send any read or write the rules allow, for example from a modified client or the REST API. Firestore rules are the only server-side control.

| Actor | Can do | Goal |
|---|---|---|
| Signed-in student with a verified email | Any request the rules allow | Read other students' data, mislead them, manipulate listings |
| Verified account from outside the campus | Same as above | Use a marketplace meant for one campus |
| Signed-out visitor | Nothing (all reads need sign-in) | — |

```mermaid
flowchart LR
    A[Modified client or REST call] -- "ID token" --> R{firestore.rules}
    App[CampusSwap app] -- "ID token" --> R
    R --> U[(users / users/private)]
    R --> L[(listings / favorites)]
    R --> S[(swaps)]
    R --> N[(notifications)]
    R --> C[(config/campus: console only)]
```

## Findings

Each row in the table at the end links a finding to its tests. Test names are the exact strings in `test_rules/firestore.hardening.test.mjs`.

### F1. Every student could read every other student's email address and push tokens

- **CWE-359** (exposure of private personal information), **OWASP A01:2021** Broken Access Control.
- **Original weakness:** `users/{uid}` was readable by any signed-in user and held `email` and `fcmTokens`. Firestore cannot hide fields from a read, so the whole document was exposed.
- **Reproduction:** with the old rules, a second user reads `users/alice` (the existing test "signed-in user reads another profile" passes) and the response contains `email` and `fcmTokens`.
- **Fix:** both fields moved to `users/{uid}/private/account`, which only the owner can read or write. The public profile may not contain them, and an older profile may only remove them. The app writes both documents in one batch, reads its own email from Firebase Auth, and moves the fields of older profiles at sign-in. `scripts/migrate_private_fields.mjs` does the same for all profiles with the Admin SDK.
- **Regression tests:** privacy section, 8 tests. Two of them ("a public profile may not carry an email address" and "… push tokens") passed against the old rules for an unrelated reason: the old create rule also required other fields. The tests that need the new private document failed before the fix. `test/auth_repository_test.dart` checks that the public JSON never carries either field.

### F2. No campus check, despite the README's claim

- **CWE-863** (incorrect authorization), **OWASP A01:2021**.
- **Original weakness:** the README promised a campus-email gate, but the rules only checked `email_verified`. A verified Gmail account could trade.
- **Reproduction:** "a verified non-campus address cannot create a listing" and "… cannot message" both succeeded under the old rules.
- **Fix:** `isMember()` requires a verified email whose domain is listed in `config/campus.allowedDomains`. Only the console or the Admin SDK can write that document. If it is missing, the `get()` fails and every trading write is denied; no domain is guessed.
- **Regression tests:** campus section, 5 tests, including "without config/campus nobody can create a listing (fails closed)".

### F3. Anyone could write any notification into anyone's feed

- **CWE-284** (improper access control), **OWASP A01:2021**. This enabled in-app phishing and spam.
- **Original weakness:** any verified user could create `notifications/{anyUid}/items/*` with any title, body and type.
- **Reproduction:** "an unrelated student cannot write into someone's feed" succeeded under the old rules.
- **Fix:** a notification must reference a conversation (type `message`) or a swap (swap types) whose participants include both the sender and the recipient. Text is limited to 100 and 300 characters, and the `system` and listing types cannot be sent by students.
- **Regression tests:** notifications section, 6 tests.

### F4. Counters could be changed without the matching action

- **CWE-840** (business logic error), **OWASP A04:2021** Insecure Design.
- **Original weakness:** any student could move `favoriteCount` by ±1 without favouriting. Sellers could set their own `viewCount` and `favoriteCount` to any value through the owner-edit path.
- **Reproduction:** "favoriteCount cannot move without a favourite document" and "the seller cannot set their own view count" both succeeded under the old rules.
- **Fix:** `favoriteCount` changes only in the same write that creates or deletes the student's own favourite document (`exists` / `existsAfter`). The owner-edit path keeps both counters unchanged, and only other students can add a view.
- **Regression tests:** counters section, 7 tests. Still open: one student can add repeat views, which needs a server-side record of views.

### F5. A swap proposal could name anyone as the owner

- **CWE-639** (authorization bypass through a user-controlled key), **OWASP A01:2021**.
- **Original weakness:** `ownerId` was only checked to differ from the proposer. A student could name a third party as owner of someone else's listing, or of a listing that does not exist, and so make a swap appear in that person's list.
- **Reproduction:** "a proposal cannot name someone else as the owner" succeeded under the old rules.
- **Fix:** the rule reads the listing. `ownerId` must equal its `sellerId`, the listing must be `active`, and the participants must be exactly the proposer and the owner.
- **Regression tests:** swaps section, 4 tests.

### F6. Image fields accepted any URL

- **CWE-20** (improper input validation). A stored URL could be a tracking pixel or point to another site.
- **Original weakness:** `imageUrls` and the chat `imageUrl` accepted any string.
- **Reproduction:** "a listing image must be a Cloudinary https URL" succeeded under the old rules with a non-Cloudinary URL.
- **Fix:** each URL, up to six per listing, must match `https://res.cloudinary.com/<cloud>/image/upload/…`.
- **Regression tests:** images section, 5 tests. Still open: uploads use an unsigned Cloudinary preset, so the rules cannot tell who uploaded a file. A signed-upload design is in `../security.md`.

## Verification

| Suite | Before the fix (`d576abf`) | After (`d1b5fe4`) |
|---|---|---|
| `firestore.hardening.test.mjs` | 12 passed, 23 failed | 35 passed |
| `firestore.test.mjs` (existing, updated to the new contract) | 62 passed | 62 passed |
| `storage.test.mjs` | 13 passed | 13 passed |
| `flutter analyze` and `flutter test` | n/a | passed in CI |

Main-branch CI run for the merge: [run 51395913606](https://github.com/f4zzie/campusSwap/actions/runs/51395913606).

Reproduce locally:

```sh
npm --prefix test_rules ci
npm --prefix test_rules test   # needs the Firebase CLI and Java 21
```

## Deployment status

Nothing has been deployed. Before deploying the rules:

1. Create `config/campus` with the real domains.
2. Deploy the rules.
3. Run `scripts/migrate_private_fields.mjs --apply`.
4. Release the matching app build, because older builds write the email address to the public profile and the new rules refuse it.
