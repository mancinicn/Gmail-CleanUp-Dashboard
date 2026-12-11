# Repository engineering instructions

This is a public, reusable Gmail Manager project. Follow docs/personalization.md and docs/test-deployment.md.

- Never commit or request personal mailbox contents, actual rules, contact lists, private exclusions, OAuth credentials, project IDs, deployment IDs or personal spreadsheet IDs. Use only synthetic fixtures and generic examples. Do not use private context to populate public code or documentation.
- Personalization must occur after the individual user connects Gmail in their private installation. Default to deterministic discovery and observation, with explicit user approval before any automation.
- Keep source and runtime state separate. No runtime data in GitHub, CI artifacts or logs. Do not send data to external AI unless specifically opted in; never send Private-list messages.
- Keep deploy owner-specific, opt-in and manual. Never merge or deploy to production without approval. Use isolated test accounts for real mailbox tests.
- Preserve efficient, unrestricted bulk selections and one confirmation. Respect protections, recoverability and shared execution paths. Never permanently delete.
- Run the synthetic regression suite and report limitations honestly.
