# Secrets

Each secret the workflows and the worker read: what it opens, and what replacing it involves. This
file holds names only. No value belongs here. Change it in the same commit as a workflow or worker
change that adds, removes or renames a secret.

`GITHUB_TOKEN` is not listed: GitHub issues one to each run.

## Held outside the repository

No workflow names these, so they are kept by hand:

- The Cloudflare account that runs the worker, and the domain it serves.
- The Expo project. It holds the Apple and Google push credentials the worker sends through.
  `EXPO_ACCESS_TOKEN` is one part of that, not all of it.
- The Google Cloud project behind Drive sign-in (`src/shared/native/googleDrive.ts`).
- The GitHub account that owns the repository, and the account `AUTOMERGE_PAT` is made from.

## Identifiers stored as secrets

These are not credentials. Replacing one is a settings change, not a rotation:

- `FASTLANE_TEAM_ID`, `ASC_KEY_ID`, `ASC_ISSUER_ID`, `MATCH_GIT_URL`, `ANDROID_KEY_ALIAS`,
  `INTERVALS_CLIENT_ID`.
- `ANDROID_RELEASE_CERT_SHA256` is the digest of the release certificate. It changes when the
  Android keystore does, since the release build checks the APK against it
  (`.github/workflows/build-android.yml`, "Check signing certificate").

## Worker (`oauth-proxy`, set with `wrangler secret put`)

**INTERVALS_CLIENT_SECRET.** The token exchange at sign-in (`oauth.ts`). Replace it in the
intervals.icu OAuth application and in the worker, together. New sign-ins fail until both hold the
same value.

**WEBHOOK_SECRET.** Checked against the secret in each intervals.icu webhook delivery
(`webhook.ts`). `WEBHOOK_SECRET_PREVIOUS` is accepted beside it while it is set, so a rotation loses
no alerts. Rotate in two steps:

1. Set `WEBHOOK_SECRET_PREVIOUS` to the current value, then set `WEBHOOK_SECRET` to the new one.
2. Put the new value in the intervals.icu webhook settings. Once deliveries carry it, delete
   `WEBHOOK_SECRET_PREVIOUS`.

**EXPO_ACCESS_TOKEN.** Sends push messages and reads their receipts (`receipts.ts`, `webhook.ts`,
`link/worker.ts`). Create it with push rights only. Replace it in Expo, then in the worker. Pushes
fail until the worker holds the new token.

**WEBHOOK_SHAPE_ATHLETE.** Not a credential. It names the athlete whose deliveries the log
describes during a capture (`webhookShape.ts`). Set it only for a capture and delete it after,
with `wrangler secret delete WEBHOOK_SHAPE_ATHLETE`.

## Android (repository secrets)

**ANDROID_KEYSTORE_BASE64, ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_PASSWORD.** The upload keystore,
its base64 encoding, and its passwords. The production release build reads them
(`build-android.yml`, "Setup signing"). Other builds sign with the debug key and read none of them.
The same key signs the APK offered for direct install. Play App Signing is enrolled, so Google
holds the app's signing key and the upload key can be reset in the Play Console. An athlete who
installed the direct APK cannot update it over a build signed with another key and must reinstall,
so take the app's own backup before any change to this key.

**GOOGLE_SERVICES_JSON.** The Firebase configuration for Android builds, base64 encoded. An empty
value builds with a stub, where the build allows one (`.github/actions/write-google-services-stub`).
Replace it from the Firebase console.

## iOS (repository secrets)

**ASC_API_KEY.** The private key of the App Store Connect API key, read by fastlane for uploads and
store checks (`config/fastlane/Fastfile`). Create a new key in App Store Connect and set the secret
with its `ASC_KEY_ID` and `ASC_ISSUER_ID`. Revoke the old key once the new one passes a run. Until
the values match, the next upload or store check fails.

**IOS_DISTRIBUTION_CERT_P12, IOS_DISTRIBUTION_CERT_PASSWORD.** The distribution certificate and its
password, imported into the build's keychain (`build-ios.yml`). They are replaced through the match
repository and the Apple developer account. Builds fail until the match repository holds the
certificate the secrets name.

**MATCH_PASSWORD.** Decrypts the match repository, which holds the signing certificates and
profiles. Changing it means re-encrypting that repository with fastlane match, in the same change
as this secret.

**MATCH_SSH_PRIVATE_KEY.** The key the build uses to clone the match repository
(`build-ios.yml`, "Setup SSH for Match"). Authorise the new public key on that repository, set this
secret, then remove the old key.

## Play (repository secrets)

**GOOGLE_PLAY_SERVICE_ACCOUNT_JSON.** The service account key for Play uploads and the store drift
check. The workflows write it to a file that `SUPPLY_JSON_KEY` points to, and fastlane reads that
file (`release.yml`, `store-drift.yml`).
Create a new key for the service account in Google Cloud, set the secret, then delete the old key.

## Repository token

**AUTOMERGE_PAT.** A personal access token of the account that arms Dependabot auto-merge and asks
Dependabot to rebase (`dependabot-refresh.yml`). The auto-merge workflow falls back to
`GITHUB_TOKEN` when it is unset. The refresh workflow does not. Create a new token with the access
the old one had, set it, then revoke the old one.

## Order when a value leaks

The order follows what the value lets someone do:

1. `EXPO_ACCESS_TOKEN`, `INTERVALS_CLIENT_SECRET` and `WEBHOOK_SECRET`. Each lets someone act as
   the worker: send pushes, complete sign-in, or forge deliveries.
2. `ASC_API_KEY` and `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`. Each lets someone upload a build.
3. The Android keystore and the match secrets. Each changes what installed copies and the signing
   repository need, so they take the longest.
4. `AUTOMERGE_PAT`.
