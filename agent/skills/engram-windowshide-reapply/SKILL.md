---
name: engram-windowshide-reapply
description: Reapply and rebuild the owner411 Windows console-hiding Engram core and gentle companion patches on exact isolated sources. Use for patched-pair maintenance, not live installation.
---

# Reapply the Engram patched pair

Read `../../docs/engram-patched-pair.md` for source identities, build commands, package selection
and the next-phase stdin-EOF supervisor recipe. Keep all work on private copies.

Use retained artifacts at `C:/Users/you/engram411-stage/patches/`:

```text
node C:/Users/you/engram411-stage/patches/reapply.cjs core ABSOLUTE_PRIVATE_CORE_COPY
node C:/Users/you/engram411-stage/patches/reapply.cjs companion ABSOLUTE_PRIVATE_COMPANION_COPY
```

Require the exact verified core commit and npm archive. Preserve originals before editing.
Let the script check full-source fingerprints, refuse drift and return a no-op for already
patched bytes. Stop on drift; never force-apply or substitute a newer upstream version.
Run the staged command/factory/AST tests, companion five-call interception and wrapper EOF tests,
then rebuild with private Go caches and verify candidate version/build information. Preserve the
console TUI subsystem; never use `-H windowsgui`.

Keep the live shared service, DB, package selection, settings and MCP untouched. Do not run setup,
reload other windows, change security, commit/push or post upstream. Stop on an actual app/security
block and show only its sanitized error. Request fresh independent Astra review before any future
owner-selected live switch. Do not equate these source tests with migration, native/MCP integration
or physical no-flash evidence.
