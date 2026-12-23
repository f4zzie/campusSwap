# CampusSwap security design

CampusSwap has no server of its own: the Flutter app talks straight to Firebase Auth and Cloud Firestore, and uploads images to Cloudinary. That makes `firestore.rules` the only place where access is enforced, so every rule below is backed by an emulator test in `test_rules/`.

## Trust boundaries

```mermaid
flowchart LR
    subgraph Device["Student's phone (untrusted)"]
        App[Flutter app]
    end
    App -- "ID token" --> Auth[Firebase Auth]
    App -- "reads and writes, checked by firestore.rules" --> FS[(Cloud Firestore)]
    App -- "unsigned upload preset" --> CL[Cloudinary]
    Console[Firebase console / Admin SDK] -- "config/campus, reports, migration" --> FS
```

Anything the app sends can be forged by a modified client, so the rules check every field that matters. Only the console and the Admin SDK bypass them.

## What the rules protect

| Abuse | Control | Test file |
|---|---|---|
| Any signed-in student reads another student's email address or push tokens | Public profile holds neither; they live in `users/{uid}/private/account`, owner only | `firestore.hardening.test.mjs` (privacy) |
| A verified account from any email provider joins the marketplace | `isMember()`: verified email whose domain is in `config/campus`; missing config denies everything | hardening (campus) |
| A listing or chat photo points at a tracking pixel or another site | Image URLs must match `https://res.cloudinary.com/<cloud>/image/upload/...` | hardening (images) |
| Anyone writes fake or phishing notifications into any feed | Sender and recipient must both be participants of the referenced conversation or swap; text bounded; no system types | hardening (notifications) |
| Favourite count inflated without favouriting; seller sets own view count | Counter moves by one only with the matching favourite document (`existsAfter`); owner edits keep both counters; seller cannot add own views | hardening (counters) |
| Swap proposal names an arbitrary user as owner | Owner must be the listing's `sellerId`, listing active, participants exactly offerer and owner | hardening (swaps) |
| Users promote themselves or rewrite ratings | `role`, `rating`, `ratingCount` immutable from clients | `firestore.test.mjs` |

## Image uploads

Today the app uploads with an **unsigned** Cloudinary upload preset. Anyone who extracts the cloud name and preset name from the app can upload files to the account. The Firestore rules stop such files from being attached to listings or messages unless they are Cloudinary URLs, but they cannot tell whether the uploader was a CampusSwap student.

Recommended design (not implemented, because it needs a small backend):

```mermaid
sequenceDiagram
    participant App
    participant Fn as Cloud Function (callable)
    participant CL as Cloudinary
    App->>Fn: requestUploadSignature(purpose) with Firebase ID token
    Fn->>Fn: check verified campus member, rate limit per uid
    Fn-->>App: signature, timestamp, folder=uploads/{uid}, api_key
    App->>CL: upload with signature (API secret never leaves the server)
    CL-->>App: secure_url
    App->>App: store secure_url in the listing or message
```

With signed uploads, the Cloudinary preset can be switched to signed-only, uploads land in a per-user folder, and the rules can require that a stored URL contains `/uploads/<the writer's uid>/`. Until then, keep the unsigned preset restricted in the Cloudinary console to images, a 5 MB limit and a fixed folder.

## Deployment notes

These rules are **not deployed** by this change. Before deploying:

1. Create `config/campus` with the real campus domains.
2. Deploy the rules, then run `scripts/migrate_private_fields.mjs --apply` once.
3. Ship the app version from the same branch: older app versions write `email` and `fcmTokens` into the public profile and would be refused.

## Known gaps

- Repeat views by the same student still count (needs a server or a per-user view marker).
- Notifications are still written by the sender's client; a Cloud Function sender would remove that trust.
- `storage.rules` is kept for the Firebase Storage paths the app used before Cloudinary; the app no longer uses Storage.
