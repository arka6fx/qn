---
description: Security review of the current changes
---
Do a security review of the uncommitted changes (`git diff HEAD`). Look for injection, unsafe shell or SQL, path traversal, secrets in code, missing auth checks, unsafe deserialization and SSRF. Report only real, exploitable issues with file:line and a fix.
