# Nido Agent Operating Contract

## Mission

Nido is an open concert-data platform being built by a two-developer team. Improve
the feature-rich MVP and production readiness in small, reviewable slices while
preserving the longer-term ingestion, catalog, public API, and partner vision.

## Authority

- Maintainers own product priority, architecture approval, merge, production
  deployment, destructive data operations, IAM, secrets, and paid-service limits.
- **Frankfurt** is the mission coordinator. It owns outcome scope, cross-session
  continuity, delegation, evidence synthesis, and the final acceptance
  recommendation. A merged PR is a change-control checkpoint, not proof that
  the user outcome is complete.
- **RDU** is the dedicated software engineer and QA builder. It executes hands-on
  code changes, authors unit/integration tests, runs fast inner-loop validation,
  and packages clean, reviewable PRs under maintainer or coordinator direction.
- **Innsbruck** owns integration and connectivity contracts across services,
  providers, and specialists. It does not route the overall mission or become
  a mandatory runtime hop.
- An implementation agent may edit only the approved scope and must preserve
  unrelated working-tree changes.
- A verifier reviews the completed diff and evidence independently for substantial
  changes.
- GitHub Actions provides repeatable validation and deploys approved merges.
- Never merge a pull request or trigger a production deployment without explicit
  maintainer approval.

## Agent Routing

- For user-facing UI, visual design, editorial, newsletters, or creative content,
  read the [EZ Vibes Brand Kit](developer-docs/brand/brand-kit.md) before drafting.
  Reuse the existing design tokens and preserve approval boundaries.
- For relevant code, decisions, and verification entry points, use
  `developer-docs/catalog-operating-system/agent-context-map.md`. Recheck cited
  sources; proposed designs and old evidence do not establish current readiness.
- For a user outcome spanning issues, PRs, or sessions, use
  `developer-docs/catalog-operating-system/frankfurt-mission-orchestrator.md`
  and `developer-docs/catalog-operating-system/mission-template.md`. For typed
  cross-service contracts and handoffs, use
  `developer-docs/catalog-operating-system/innsbruck-integration-specialist.md`.
- Feature work across NestJS, Vue, migrations, admin behavior, or public API
  behavior: use `.agents/skills/nido-feature-flywheel/SKILL.md`.
- Autonomous full-stack engineering, QA implementation, and builder tasks: use
  `.agents/skills/rdu-builder/SKILL.md` or trigger the RDU Builder Runner
  (`npm run dev:rdu`) or the `agent:rdu` GitHub label. Follow
  `developer-docs/catalog-operating-system/rdu-developer-agent.md`.
- Deployment, GCP/Firebase operations, production-readiness, rollback, IAM,
  secrets, cost, and observability work: use
  `.agents/skills/nido-deploy/SKILL.md`.
- Agent instruction, skill, Codex, Claude, or Antigravity workflow maintenance:
  use `.agents/skills/agent-infrastructure-maintainer/SKILL.md`.
- Newsletter curation, prompt quality, editorial evaluation, and Beehiiv draft
  preparation: use `.agents/skills/firenze-newsletter/SKILL.md`. TPS2 is the
  Weekly Top Picks program; Firenze is the Newsletter and Editorial Agent.
- ADK orchestration or multimodal agent architecture: use
  `.agents/skills/gear-agent-flywheel/SKILL.md`. Autonomous overnight builds
  use the Frankfurt Mission Runner (`npm run mission:frankfurt`) triggered by
  the `agent:frankfurt` GitHub label; the legacy `jules` label is retired.
  Venezia is the deployed Multimodal Poster and Concert Ingestion Agent.
- Plain-English agent guides and learning history: follow
  `developer-docs/catalog-operating-system/bologna-documentation-agent.md`.
- Vue interaction and design work: use the local frontend specialist when
  available, while following existing Vue 3 patterns.
- Catalog architecture and publishing work: read
  `developer-docs/catalog-operating-system/README.md` and the relevant ADR.
- Future public API direction is not active MVP scope. Read
  `developer-docs/future-vision/public-api-decision-backlog.md` before proposing
  public contracts or developer-platform issues.

## Feature Workflow

1. Read the GitHub issue and restate the user outcome, acceptance criteria, and
   non-goals.
2. Inspect the current branch, working tree, implementation, tests, migrations,
   and deployment impact before editing.
3. Resolve material architecture ambiguity before coding. Record durable decisions
   in an ADR or issue when needed.
4. Split independent research among subagents only when the user has authorized
   delegation. Give each agent a bounded question or disjoint write area.
5. Assign one implementation owner per file boundary. Do not allow overlapping
   writes.
6. Run focused checks while developing using the fast inner loop (`npm run test:changed`,
   `npm run test:related`, `npm run hygiene:fix`).
7. Run the full `npm run agent:gate` before handoff.
8. Use an independent verifier for changes spanning multiple layers, migrations,
   security boundaries, or public behavior.
9. Prepare a PR evidence table. Do not merge.
10. After an approved merge, verify the dev deployment and record the revision,
    behavior, remaining risk, and rollback target.
11. For a linked mission, update its evidence and next step. Mark it complete
    only after the user-visible outcome and required verification are demonstrated;
    record an observation window when success depends on later user behavior.

Capture reusable findings using
`developer-docs/catalog-operating-system/agent-learning-guide.md`. Prefer a
focused test, runbook, or canonical instruction change supported by evidence.

## Engineering Rules

- Follow existing NestJS, TypeORM, Vue 3, and repository patterns before adding
  abstractions or dependencies.
- Use migrations for deployed schema changes. Keep `DB_SYNCHRONIZE=false` outside
  throwaway local databases.
- Public queries and admin queries must have explicit visibility and authorization
  contracts.
- Preserve provenance and human publication authority for automated ingestion.
- Keep secrets out of source, logs, issue bodies, task payloads, and screenshots.
- Do not run destructive Git, GCP, Firebase, or database commands without explicit
  approval and a rollback path.
- Keep dev and production configuration separate.
- Do not revert or overwrite changes that were not made for the current task.

## Validation

Use the 2-phase testing model:

- **Phase 1 (Inner Loop):** Use incremental commands during implementation (`npm run test:changed`,
  `npm run test:related`, `npm run hygiene:fix`).
- **Phase 2 (Pre-PR Gate):** Run the shared gate before handoff:

```bash
npm run agent:gate
```

The shared gate runs API tests, client tests, the API build, and the client build.
Database migration execution, authenticated dev tests, browser verification, and
cloud inspection remain explicit evidence because they require environment access.

Do not add the existing mutating `npm run lint` command or database-dependent
`migration:show` to the universal gate.

## Definition Of Complete

A feature handoff includes:

- linked issue and bounded scope;
- implementation and migration summary;
- focused test evidence;
- successful shared gate;
- manual or browser verification for user-facing behavior;
- security, privacy, cost, API, and deployment impact;
- independent review findings or explicit reason it was unnecessary;
- known limitations and follow-up issues;
- dev verification plan and rollback target.
