# Workspace instructions

At the beginning of a new chat, ask whether to run `scripts/run-warm.py`.
Do not run it without confirmation.

Use the public `Machine.send` and `snapshot` seams for state-machine behavior.
Keep state and context atomic, do not guess `unknown`, and use vertical slices.
Follow red-green-review: do not refactor before a behavior test is green.
