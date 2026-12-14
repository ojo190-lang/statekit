# Workspace instructions

At the beginning of a new chat, ask whether to run `scripts/run-warm.py`.
Do not run it without confirmation.

Use the public `Machine.send` and `snapshot` seams for state-machine behavior.
Keep state and context atomic, do not guess `unknown`, and use vertical slices.
Follow red-green-review: do not refactor before a behavior test is green.

## Secret and confidential-data policy

- Do not read or include `.env`, `.env.*`, `*.key`, `*.pem`, `*.p12`, `*.pfx`,
  `*.secret`, `secrets.*`, or `**/secrets.*` files in model context.
- Do not read environment-variable values containing credentials, tokens,
  API keys, passwords, or private customer data.
- Never propose placing secrets in source, logs, documentation, or examples.
  Use variable names and a local secret manager.
- Do not bypass or disable the gitleaks pre-commit hook. If it reports a
  potential secret, remove the secret from content and history or withdraw
  the change.
