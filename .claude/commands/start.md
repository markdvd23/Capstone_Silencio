---
description: Start a work session — pull, read the handoff, summarize, then wait
---

Start a work session on Silencio.

1. Run `git pull --ff-only`. If it fails (local changes, diverged branch, no
   network), stop and tell me exactly what git said. Do not stash, reset, or
   merge on your own.
2. Read `docs/HANDOFF.md` (and `CLAUDE.md` if it is not already loaded).
3. Give me a summary of **at most 5 lines**: the current status, anything
   that changed in the pull (the new commits, one line), the most important
   open item, and the **top next step** from the handoff.
4. **Wait for my go before changing anything.** Do not edit files, run
   installs, flash devices, or start servers until I say what to work on.
