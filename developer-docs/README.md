# Nido Developer Docs

This directory contains public-facing developer guidance for the Nido API project.

These docs are safe to commit and share through the GitHub repository. They should explain reusable architecture, workflow, and implementation practices without exposing private operational details.

## Documentation Boundary

The project uses two documentation tiers:

### Private Local Docs

Path: `docs/`

Status: ignored by git.

Use this for:

- environment-specific deployment notes
- cloud project names and resource URLs
- service account names
- secret names
- admin beta runbooks
- internal smoke-test logs
- unreleased business strategy
- private implementation notes

### Public Developer Docs

Path: `developer-docs/`

Status: tracked by git.

Use this for:

- architecture principles
- public ADR summaries
- issue planning templates
- agent workflow guidance
- API design conventions
- API documentation security posture
- sanitized database schema diagrams
- testing strategy
- sanitized implementation handoffs

## Rule Of Thumb

If a doc helps another developer understand the project without revealing private infrastructure, it can live here.

If a doc helps operate a specific private environment, it belongs in `docs/`.

## Current Public Docs

- [EZ Vibes Brand Kit](brand/brand-kit.md): shared visual identity, sans-serif typography, mobile-first UI standards, editorial voice, and agent design guidance.
- `catalog-operating-system/agent-setup.md`: detailed overview of agent roles, repository skills, adapters, tools, and delivery boundaries.
- `catalog-operating-system/agent-context-map.md`: task routing and implementation/evidence entry points, distinguishing current capabilities from proposals.
- `catalog-operating-system/agent-learning-guide.md`: a lightweight process for turning observed findings into verified tests, runbooks, and instructions.
- `catalog-operating-system/`: public guidance for catalog architecture, GitHub issue dossiers, agent handoff structure, and canonical event publishing planning.
- `catalog-operating-system/journey-log-gear-pca.md`: 8-Week GEAR 2 & Google Cloud Architect learning journey log, curriculum roadmap, daily ship-logs, and public broadcast notes.
- `catalog-operating-system/gear-adk-agent-guide.md`: Google Agent Development Kit (ADK) architecture guide from GEAR Level 2, defining model parameters, `description` vs `instruction` routing, `root_agent` conventions, and Nido multi-agent designs.
- `catalog-operating-system/admin-concert-catalog.md`: admin authority, optimistic versioning, visibility, validation, pagination, and verification contract for concert catalog operations.
- `catalog-operating-system/admin-concert-testing-deployment-guide.md`: admin catalog local testing, deployment observation, dev smoke, evidence, and rollback checklist.
- `future-vision/2026-platform-vision.md`: directional product and platform vision for the remainder of 2026, intentionally separated from active MVP commitments.
- `future-vision/public-api-decision-backlog.md`: unresolved ADR, governance, and developer-experience questions to settle before activating detailed public API work.
- `api-docs-security.md`: guidance for safely publishing API docs, schema references, and diagrams while protecting production systems.
- `CONTRIBUTING.md`: contributor workflow, development standards, and pull request expectations.
- `architecture-and-serverless-runtime.md`: cloud architecture, networking topology, Direct VPC Egress, the "Box Office" security boundary, and serverless runtime model.
- `DEPLOYMENT.md`: public deployment architecture, validation, and production-readiness overview.
- `deployment-pipeline.md`: public overview of the deployment pipeline pattern, quality gates, and release philosophy.
