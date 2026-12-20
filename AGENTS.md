# ShipKeeper contributor guide

Read REQUIREMENTS.md first, then docs/decisions.md. Consult docs/domain-model.md for relationships, docs/data-dictionary.md for individual properties and constraints, docs/storage.md for persistence, docs/signal-k-integration.md for the API boundary, docs/webapp.md for user workflows, docs/mcp.md for MCP and docs/setup-toolkit.md for initial population and handoff. The product interview and design review are complete. Read docs/design-review.md for implementation order and the remaining verification work. Implementation is on hold until requested. The original docs/SignalK-Maintenance-Design-Brief.md provides examples and rationale. Its proposals are provisional.

Keep maintenance rules in the provider. All clients must see the same service history and scheduling decisions. Keep vessel names, equipment brands, trip types and local network details out of production defaults. Use simulated data for integration tests.

This repository currently contains design documents only. No build, test or run commands exist yet.
