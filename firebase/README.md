# Firestore rules

This repo owns the Firestore security rules for both gym apps. gym-tracker
and public-gym-app share one Firebase project, and a project has one set of
rules, so a rules change for either app is made and tested here.

| Data | App | Who may use it |
| --- | --- | --- |
| `users/<uid>/…` | gym-tracker | the owner |
| `publicUsers/<uid>/…` | public-gym-app | the owner and each listed client |

An account reaches only the data stored under its own uid, and only with a
verified email.

## Files

- `firestore.rules`: the live rules, with a placeholder (`…@example.com`) in
  place of each real email. This repo is public, so a real email never goes
  in it, or in a commit message, branch name, issue or pull request. Anything
  else in this file matches the live rules, so explanations go in this README.
- `allowlist.private.json` (ignored by Git): the real email for each
  placeholder.

  ```json
  {
    "owner@example.com": "<the owner's email>",
    "client@example.com": "<the client's email>"
  }
  ```

- `firestore.live.rules` (ignored by Git): the rules with the real emails,
  written by `node firebase/fill-rules.js`. The script stops if an email is
  missing, and it never deploys.
- `firebase.json` names `firestore.live.rules`, so a deploy can't publish the
  placeholders, which would lock everyone out.
- `firebase.test.json` names `firestore.rules`, for the emulator.

## Test

`cd tests && npm run test:rules` (Java 21+) starts the Firestore emulator and
checks who can read and write each app's documents. CI runs it as
`kit / firestore rules`. When an app starts saving a new kind of document, add
it to `APPS` in `tests/rules/rules.js`. For a new listed account, add a
placeholder to `firestore.rules`, the real email to `allowlist.private.json`,
and the placeholder to that app's `listed` and to `VISITORS` in `rules.js`.

## Deploying

Nothing deploys these rules: not CI, and not a merge. An agent never deploys
them without Josh's OK for that deploy, since a wrong one can lock people out
of their data. An edit in the Firebase console changes only the live rules, so
make the same change here.
