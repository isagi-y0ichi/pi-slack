# Changelog

## [0.3.1] - 2026-12-29

### Security

- Approving a call in production takes two presses: Approve, then Confirm.
- Changing and testing an environment are now an Admin's. An Editor could point it at their own host and have a saved
  secret sent there, or turn production off. Editors given this before no longer have it.
- Changing a base URL, host, header, token source or its settings removes the saved secrets and the token. The page
  says so before you save.
- A call a person is asked about is refused when it is too large to show whole, instead of being shown cut. Its card
  shows the method, the full address and every header, and marks hidden and direction-changing characters.
- A connector's `read` that sends anything but GET or HEAD, or a method override header, counts as a change.
- Approve and Deny ignore a press on a card that moved in the last 0.7 seconds.
- Secrets are taken out of answers also when written with lower-case percent encoding, `\u` or HTML escapes, or
  encoded twice, and a secret that begins another leaves none of it behind.
- A tool's grant is read as it is at each call, so one taken back holds before the session is bound again.

## [0.3.0] - 2026-12-29

### Fixed

- Upgraded Pis could refuse stored approval requests: the changed schema now has a version and a migration.
- A call that is asked about tells observers before the request is stored, and again if it is found waiting.
