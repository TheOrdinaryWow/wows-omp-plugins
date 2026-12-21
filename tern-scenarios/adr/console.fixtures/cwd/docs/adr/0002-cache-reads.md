---
format: 1
id: ADR-0002
status: proposed
date: 2026-10-02
---
<!-- Managed by the adr OMP plugin (format v1). Change it through adr_* tools. Format: docs/adr/README.md -->

# Cache frequently read records

## Context and Problem Statement
Users repeatedly request their recent purchase history.

## Considered Options
* Cache reads in memory
* Query the database directly

## Decision Outcome
Cache reads where invalidation can be verified.
