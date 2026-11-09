---
description: End a work session — update the handoff, scan for secrets, commit, push
---

End this work session on Silencio.

1. **Update `docs/HANDOFF.md`.** Set the "Last updated" date to today, then
   bring it up to date with this session:
   - what we did this session (under "Done", or the matching section);
   - what is still open, adding new items to "In progress / open" or "Open
     bugs" and removing the ones we finished;
   - the next step, at the top of "Next steps".
   Keep the existing structure. Be specific: file paths, commands, numbers.

2. **Stage deliberately.** Run `git status`. Stage the handoff and the files we
   changed this session by name. Do not use `git add -A` or `git add .`. If
   there are changes I may not have meant to commit, list them and ask.

3. **Scan the staged files for secrets** before committing:
   - Confirm none of these is staged: `silencio-backend/.env`, any `.env.*`
     except `.env.example`, `**/secrets.h`, anything in
     `silencio-backend/backup/` (database dumps hold personal data).
   - Check that no real value from `silencio-backend/.env` or either
     `secrets.h` appears in the staged content. Compare them in a script and
     **never print the values**.
   - Grep the staged content for passwords, API keys, tokens, JWTs (`eyJ…`),
     long hex strings, and IP addresses. Loopback `127.0.0.1` and variable
     *names* such as `INGEST_API_KEY` are fine. Real addresses and Wi-Fi
     passwords are not.
   - If anything is found, stop, show me the file and line (masking the
     value), and do not commit.

4. **Commit** with a clear message: a short summary line, then a few lines
   on what changed and why. Then `git push`. If the push is rejected, run
   `git pull --rebase`, tell me what came in, and push again only if there
   were no conflicts.

5. Show me the **commit hash** and `git status` after the push.
