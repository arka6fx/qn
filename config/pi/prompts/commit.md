---
description: Commit the current changes with a good message
argument-hint: "[notes]"
---
Look at `git status` and `git diff HEAD`. Stage the relevant files by name (never `git add -A`), skipping secrets and generated files. Write a commit message that follows this repository's style (check `git log -5`), with a short summary line and a body that says why. $@
Show me the message and the files, then commit. Do not push.
