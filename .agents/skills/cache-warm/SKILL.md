---
name: cache-warm
description: Run and validate the statekit cache-warm workflow before development tasks.
argument-hint: [optional task context]
---

# Cache warm workflow

Ask for confirmation before running the launcher unless the user explicitly
requested cache warm.

From the repository root, run:

```powershell
python scripts/run-warm.py
```

The launcher delegates to `scripts/warm.ps1` on Windows and
`scripts/warm.sh` on Linux/macOS. Report the exit code and each check. Optional
failures are warnings and must be reported as such.

Do not install dependencies, change source files, create branches, or push
changes unless the user separately requests those actions.
