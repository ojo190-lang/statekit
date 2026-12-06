# Contributing

1. Fork the repository.
2. Create a branch from `main`.
3. Add behavior through the public `Machine.send` and `snapshot` seam.
4. Add focused tests before implementation.
5. Run `npm run check`.
6. Open a Pull Request with the problem, behavior, and test evidence.

Keep state and context atomic. Do not replace `unknown` with a guessed state.
Prefer small interfaces and vertical changes.

Maintainers may request design changes before merge. Direct pushes to `main`
are not part of the contribution workflow.

## Finding work

- Use `bug`, `feature`, or `question` issue templates.
- Start broad design proposals in Discussions.
- Look for `good first issue` and `help wanted`.
- Keep each pull request focused on one behavior.
- Explain user-visible impact and include test evidence.

See [ROADMAP.md](ROADMAP.md) for the current public direction.

## Optional Open Code Review workflow

Open Code Review (OCR) is an optional local aid, not a required dependency or
CI gate. Contributors may run it when configured:

1. `ocr review preview` to inspect the proposed review without publishing it.
2. `ocr review rule` to check the change against the selected review rules.
3. `ocr review diff` to review the final branch diff.

Treat OCR findings as review input, not as an automatic approval. Do not paste
secrets, tokens, private payloads, or unrelated repository code into an OCR
provider. Missing OCR credentials must not prevent `npm run check`, opening a
PR, or ordinary maintainer review.
