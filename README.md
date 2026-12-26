# Quick Bridge

An independent, experimental macOS ACP agent for Amazon Quick Desktop. ACP (Agent Client Protocol) lets a client such as T3 Code send prompts and receive replies over standard input and output. This project is unaffiliated with AWS and T3 Code.

**Status** · Source install only · macOS · English Quick UI · One turn at a time

[Contributing and Registry status](CONTRIBUTING.md) · [Report a bug](https://github.com/CHLIN0/quick-bridge/issues)

## Run locally

Use Node 22 or newer and Xcode Command Line Tools. Open /Applications/Amazon Quick.app, sign in yourself, select the intended account, and leave an English chat window open in the background with an empty draft. The launching host needs macOS Accessibility permission. Grant it only to a trusted host.

```sh
git clone https://github.com/CHLIN0/quick-bridge.git
cd quick-bridge
npm ci --ignore-scripts
npm test
npm run doctor
node macos/plus.mjs --plan
```

The offline tests include Swift type checking. Doctor checks the visible session. The optional plan check opens the account menu. Neither sends a chat. Only run npm run test:live intentionally. It sends three prompts and can consume quota.

## T3 Code

In Settings → Providers add a local ACP command. Name it Quick Desktop, use the absolute path from node -p 'process.execPath' as executable, and add the absolute path to macos/plus.mjs as a single argument. Select default. Avoid starting the protocol with npm because its banner can corrupt stdout. Optional second argument --require-plus requires the English Plus plan label on each turn. Paid usage has not been independently verified.

The configured client starts Node, which launches a short-lived Swift helper. No separate gateway or network listener is required. Sign-in stays in Desktop. The original quick-acp gateway, shell and file tools are excluded.

## Operating limits

- Use only prompts suitable for the active Quick cloud account. Quick may use its own connected tools. T3 tool configurations are ignored. Resource mentions send display names only. Inspect generated answers before acting.
- Keep Quick running in the background. The driver can change the chat displayed inside Quick. A focused window, existing draft or another in-flight request can block submission. Avoid switching accounts or chats during a turn.
- Expect one plain text response at a time. UI changes, multiline prompts, rich responses and locked screens may break automation. If a result is uncertain, check Quick before trying again.
- Keep the existing ~/Library/Application Support/Quick-acp/sessions directory for compatibility. It stores chat IDs, counters and attempt markers, without transcripts. Session recovery requires the client to load the same ACP session. A new session starts a new chat. A confirmed pre-send failure permits manual retry. An uncertain send blocks replay of that turn.
- To roll back, restore the previous local command argument in T3 Settings or disable Quick Desktop. No other providers need to change.

## Provenance and releases

Extracted from the local macOS extension developed against [Quick-acp](https://github.com/ana52070/Quick-acp/tree/2d351f03c54bdb577753783afa0f0ddb360f9cfe). The upstream MIT license is retained. The ACP SDK 0.4.5 (Apache-2.0) is pinned to the tested version. Migrate to the renamed @agentclientprotocol/sdk and retest before public distribution. The repository is public. The npm manifest blocks accidental publication.

See [migration plan](docs/plans/standalone.md), [T3 local ACP setup](https://github.com/pingdotgg/t3code/blob/main/docs/user/providers-acp.md), [T3 contribution policy](https://github.com/pingdotgg/t3code/blob/main/CONTRIBUTING.md) and [ACP Registry contributions](https://github.com/agentclientprotocol/registry/blob/main/CONTRIBUTING.md).
