# ShipKeeper contributor guide

Read REQUIREMENTS.md first, then docs/decisions.md. Consult docs/domain-model.md for relationships, docs/data-dictionary.md for individual properties and constraints, docs/storage.md for persistence, docs/signal-k-integration.md for the API boundary, docs/webapp.md for user workflows, docs/mcp.md for MCP and docs/setup-toolkit.md for initial population and handoff. The product interview and design review are complete. Read docs/design-review.md for the remaining verification work and docs/implementation-plan.md for technical choices and milestones. The original docs/SignalK-Maintenance-Design-Brief.md provides examples and rationale. Its proposals are provisional.

Keep maintenance rules in the provider. All clients must see the same service history and scheduling decisions. Keep vessel names, equipment brands, trip types and local network details out of production defaults. Use simulated data for integration tests.

## Commands

| Command | Purpose |
|---|---|
| `npm run build` | Compile the plugin to `dist/` and the webapp to `public/` |
| `npm test` | Type-check everything and run the unit tests |
| `npm run test:integration` | Test against a real Signal K server. Build the webapp first. |
| `npm run sandbox -- --port 3010` | Run a throwaway Signal K server with this plugin |

The last two need `SIGNALK_SERVER_DIR` set to a built `signalk-server` directory. Both create their own configuration directory and never touch another server.
