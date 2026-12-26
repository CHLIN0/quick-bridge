# Contributing to Quick Bridge

Start with a reproducible issue for changes to session routing, authentication or delivery. Include macOS, Node, Swift and Quick versions, UI language, expected behavior, actual behavior and synthetic reproduction steps. Do not attach private chats, account details, session files, credentials or raw logs.

Run `npm ci --ignore-scripts` and `npm test` on macOS. Include regression tests for delivery and recovery changes. Keep stdout reserved for ACP. Never retry an ambiguous submission automatically. Live testing is optional, uses the signed-in account and can consume quota. Use synthetic inputs only.

## ACP Registry status

This is a source install for local ACP clients. The bridge checks the existing Quick Desktop login. It does not implement a browser OAuth flow or an interactive terminal login. Do not label a session check as a completed sign-in flow.

Before requesting a listing:

1. Confirm with maintainers whether [Desktop-managed sign-in qualifies](https://github.com/agentclientprotocol/registry/blob/main/AUTHENTICATION.md). If not, keep local installation until a supported authentication flow exists.
2. Verify the supported SDK, clean installation, signed-out behavior, login recovery, cancellation and a follow-up after restart. Use [issue 157](https://github.com/agentclientprotocol/registry/issues/157) as background on testing beyond initialization.
3. Provide a versioned distribution for supported macOS targets with integrity checks. Verify redistribution requirements before shipping dependencies.
4. Validate the [icon](docs/registry/icon.svg) and agent.json against the [Registry contribution guide](https://github.com/agentclientprotocol/registry/blob/main/CONTRIBUTING.md). Submit a registry entry only when its URLs are live and tested.
