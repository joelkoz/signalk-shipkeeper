# ShipKeeper v1 implementation plan

REQUIREMENTS.md and decisions.md govern behavior. This file records how v1 is built and in what order.

## Technical choices

| Area | Choice |
|---|---|
| Runtime | Node 22.13 or later, Signal K server 2.31 or later (the first with per-route plugin access) |
| Storage | Node's built-in `node:sqlite`, so nothing has to compile on a Raspberry Pi. Kept behind one database module. |
| Provider | Strict TypeScript. `src/domain` is pure scheduling logic with no clock, database or transport. `src/service` holds every mutation and is the only writer. |
| Contract | One OpenAPI 3.0.3 document, the source for request validation, client types, REST and MCP references. |
| Webapp | React, Vite and Mantine in `web/`, built to `public/`, hash routed, no remote assets. |
| MCP | `@modelcontextprotocol/server` 2.x inside the plugin, calling the same operations as REST. |
| Toolkit | Node utilities in `toolkit/` that use only the public API. |

## Milestones

Each milestone is a branch. Steps are separate commits. When its checks pass, a reviewer with no knowledge of the authoring reads the diff, every finding is fixed or rejected with a reason, and the branch is squash merged to `main`.

| # | Milestone | Done when |
|---|---|---|
| M0 | Scaffold | The package builds, its tests run and an isolated Signal K server loads it. |
| M1 | Scheduling rules and storage | Pure rule tests cover D12–D16, D20–D21, D23 and D37–D38. Migrations apply, roll back and refuse a newer schema. |
| M2 | Services | Catalog, meters, tasks, conflicts, replacement, generation and retries pass service-level acceptance scenarios, including restart and replay. |
| M3 | Signal K integration and contract | Resources, plugin routes, deltas, notification and permissions verified against an isolated server. Contract coverage checked both ways. |
| M4 | Documents and exports | Uploads survive interruption. CSV, PDF and ZIP match the same service IDs under all 16 privacy choices. |
| M5 | Webapp | All views work at 390, 820 and 1440 px, offline, against a real server. |
| M6 | Setup toolkit | Populate, rerun, transfer, interrupt, resume and merge between two isolated servers. |
| M7 | MCP and setup skill | The docs/mcp.md scenario passes with no browser. The tool list matches the contract. |
| M8 | Acceptance and packaging | Every acceptance scenario is mapped to a passing check or listed as not verified. README, changelog and package contents are ready for release. |

M5 can run beside M4 once the M3 contract is fixed. M6 and M7 can run beside each other after M4. Parallel work uses separate worktrees.

## Boundaries

- Test only on isolated servers with their own configuration directory and port, using synthetic data.
- No vessel data, credentials or local network details in this repository.
- Publishing, npm releases and installation on a vessel are the owner's decisions.
