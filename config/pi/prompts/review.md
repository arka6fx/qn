---
description: Review the current changes for bugs
argument-hint: "[focus]"
---
Review the uncommitted changes (`git diff HEAD`, plus untracked files from `git status`). Focus on ${@:-correctness, security, error handling and missing tests}. For each real problem give the file:line, what goes wrong and a concrete fix. Skip style nits. If nothing is wrong, say so plainly.
