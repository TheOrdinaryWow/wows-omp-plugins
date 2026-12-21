---
format: 1
adr: { format: 1 }
---
<!-- Managed by the adr OMP plugin (format v1). Change it through adr_* tools. Format: docs/adr/README.md -->

# Architecture Decision Records

ADRs record significant, hard-to-reverse decisions in the vendored MADR 4.0 format. Files are NNNN-slug.md with ids ADR-NNNN; numbers are monotonic and never reused. Agents change these files only through the adr_* tools: proposed records are created and revised as a whole, while accepted records change only through status transitions, supersession or dated notes under More Information. Confirmation describes how a decision is verified; implementation steps belong to plans. Each file has format: 1 front matter and a managed-by comment; optional fields are omitted when empty. Files written by the roadmap plugin are read as they are and rewritten in this format when a write touches them. The table below is generated: run adr_check with fix: true, or /adr check --fix, when it is stale.

## Decisions

<!-- adr:generated:index -->
| ADR | Title | Status | Date |
| --- | --- | --- | --- |
<!-- /adr:generated -->
