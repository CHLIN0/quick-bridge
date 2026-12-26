# Standalone migration

Keep the macOS driver and ACP adapter independent of the upstream gateway. Preserve the existing session location and provider instance ID. No new server, login or public release.

1. Copy only the macOS runtime, tests and upstream license.
2. Pin and install the ACP SDK independently.
3. Verify tests, doctor and stdio initialization with the checkout as the only source.
4. Change only the existing T3 command argument and verify the loaded provider with a synthetic turn.
5. Preserve the old checkout for rollback and review the local repository.

Future distribution should use a documented local ACP command first. Consider the ACP Registry after packaging, privacy review and installation testing. Do not submit a new T3 core provider.
