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
