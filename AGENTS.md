# AGENTS.md

## Project and instruction scope

`tg_mons` monitors, compares and analyses Telegram channels.
Stack: Next.js App Router, TypeScript, a separate Telegram/MTProto worker,
PostgreSQL and Prisma.

This file owns shared workflow, safety and implementation rules.
Follow applicable nested AGENTS.md instructions.
GEMINI.md contains only Gemini-specific additions; read it when using Gemini.
Do not duplicate shared rules between instruction files.

Follow higher-priority instructions and execution-environment approval gates.
Project authorization never bypasses required tool approvals.

## Session entry

1. Read applicable instructions.
2. Read `docs/project-map.md` and `docs/current-state.md`.
3. Verify repository root, branch, upstream and working-tree status.
   Dated checks are evidence only for their recorded snapshot.
4. Read the assigned issue or task and applicable specification.
5. Inspect only relevant documentation, contracts, source and tests.
   Do not read all project documentation.

Before implementation, state a short plan: affected areas, intended change
and verification. One sentence is enough for a trivial change.

For analysis, review, specification and planning, application code and services
remain read-only. Edit documentation only when the user requests or approves
saving it; otherwise present proposed artifacts in the answer.

## Workspace and existing changes

- The canonical local Windows checkout is `C:\TgMon`.
  Verify its identity before running project commands or editing files.
- Do not create or use worktrees.
  If the canonical checkout is unavailable, report the environment mismatch
  rather than silently editing another checkout.
- Use the current branch unless the task explicitly requires another.
- Preserve pre-existing changes, including unrelated changes within task files.
  Do not overwrite, discard, stage or commit unrelated work.
- If existing edits overlap the task and ownership is unclear, ask before
  modifying the overlapping content.
- Do not reset history, amend existing commits or change remotes.

## Spec-driven workflow

Use the full workflow for new features, significant behavior changes,
cross-module work and non-trivial refactors.

### Stage 1: Product and architecture specification

- Clarify the problem, expected outcome, scope and non-goals.
- Inspect relevant behavior, contracts and constraints.
- Describe proposed behavior, affected components, data/API changes,
  edge cases, compatibility, risks and observable acceptance criteria.
- Separate verified facts, assumptions and unresolved questions.
- Resolve blocking questions before declaring the specification ready.
- Do not implement application changes or modify running services.

### Stage 2: Decomposition and technical planning

- Translate the approved specification into ordered, independently
  verifiable tasks.
- For each task, identify scope, dependencies, affected areas,
  acceptance criteria and proportionate verification.
- Include required migrations, tests, documentation and service updates.
- Plan coherent atomic commits, not one commit per file.
- Publish implementation-ready GitHub Issues when authorized.
- Do not implement application changes.

### Stage 3: Implementation

- Implement only the approved scope and plan.
- Execute tasks in dependency order using coherent atomic commits.
- Verify changes proportionately before committing.
- Do not knowingly leave the project broken between planned commits.
- Minor implementation details within the approved design need no new approval.
- If implementation requires a material scope, contract, architecture or
  acceptance-criteria change, pause affected work and obtain approval.
- Keep approved specifications and task descriptions aligned with changes;
  do not silently rewrite requirements to match the implementation.

### Stage selection and approval

- Follow the stage explicitly requested by the user.
- For substantial work with no stage specified, start at Stage 1.
- Reuse existing approved specifications and plans after checking their
  relevance to current source; do not recreate them unnecessarily.
- Do not advance stages without approval unless the user authorizes
  multiple stages or end-to-end execution.
- A request to implement an implementation-ready issue authorizes Stage 3.
- Creating issues does not authorize implementation.
- Stage approval does not authorize separately restricted actions.

### Lightweight path

For typos, small isolated fixes and low-risk changes with clear acceptance
criteria, use a brief inline scope and verification plan instead of separate
specification and planning artifacts.

Do not use this shortcut for schema changes, authentication/security,
public API contracts or significant collection/scheduling changes.
Existing approved specifications may satisfy planning requirements.

### Canonical artifacts

- Use existing project locations and document conventions.
- Maintain one canonical specification per work item when needed.
- GitHub Issues own task-level execution plans when tasks are tracked there.
- Repository plans own cross-task sequencing, dependencies and shared decisions;
  link issues instead of duplicating their descriptions.
- Do not create duplicate specifications, plans or progress logs.
- Keep detailed requirements out of `docs/current-state.md`.
  It contains concise status, references and handoff only.

## GitHub Issues

GitHub Issues are the canonical tracker for approved, actionable tasks.
Use `gh` when available and authenticated.
If unavailable, report the blocker and provide unpublished content in the answer.
Never claim an issue or comment was published without confirming the result.

### Authorization and publishing

- Publish issues when the user explicitly requests it or approves publishing
  the Stage 2 decomposition.
- Do not publish every Stage 1 idea or incidental observation automatically.
  Present out-of-scope findings as optional proposals first.
- An authorized issue-based implementation includes posting its completion
  or blocker report, subject to execution-environment approval gates.
- Do not close issues unless explicitly authorized.

### Repository and duplicate checks

Before publishing:
- Resolve the target repository from the checkout and remotes.
  Do not infer it from the folder name alone.
- Search relevant open issues for duplicate or overlapping tasks.
- Reuse an existing issue that already owns the same task.
  Do not overwrite another author's scope without approval.
- Verify relevant claims against current source and the approved specification.
- Keep secrets, environment values, personal data and real Telegram content out
  of issue descriptions and comments.

### Task boundaries

- One issue represents one coherent task that a new agent can execute
  without the originating conversation.
- An issue may require several steps and atomic commits.
  Do not create one issue per file or commit.
- Split work when parts have independent outcomes, acceptance criteria,
  dependencies or verification.
- Keep tightly coupled schema, migration and reader/writer changes together
  when splitting would create an unsafe intermediate state.
- Link dependencies and state execution order.
- Use a parent/tracking issue only when coordination benefits justify it;
  do not duplicate child task descriptions.

### Issue content

Write titles, descriptions and reports in Russian.
Preserve code identifiers and established technical terminology.

An implementation issue is a self-contained execution prompt. Include
applicable sections:

1. Goal and expected outcome.
2. Current behavior and confirmed problem.
3. Scope and non-goals.
4. Canonical specification and related issues.
5. Relevant verified entry points, contracts and constraints.
6. Required behavior, edge cases and compatibility.
7. Implementation guidance.
8. Observable acceptance criteria.
9. Verification requirements.
10. Dependencies, data/migration impact and delivery constraints.

Omit empty or unhelpful sections.
Do not paste AGENTS.md, full source files or redundant background.
Reference shared rules instead.

Distinguish verified paths and facts from suggestions.
State whether the issue is ready for Stage 3.
If blocking questions remain, identify it as blocked or as a specification task.

### Execution and reporting

- Read the issue and relevant linked material before implementation.
- Revalidate assumptions against current source.
- Report material conflicts before changing approved scope.
- Reference the issue number in related commits.
- Avoid routine progress comments.
  Comment for meaningful blockers, approved scope changes and final results.

At completion, post one concise report containing:
- Implemented work and approved deviations.
- Relevant commits and push status.
- Checks actually run and results.
- Relevant checks not run, reasons and residual risks.
- Data/migration and local-service impact, when applicable.
- Remaining blockers or follow-up work.

If work stops early, post partial status and a concrete next action,
not a success report. Update an existing report when correcting it rather
than posting duplicate completion comments.

## Project layout and selective inspection

- `src/app/`: Next.js pages, layouts and API routes
- `src/components/`: reusable React UI
- `src/lib/`: domain logic and shared utilities
- `src/worker/`: Telegram collection and background processing
- `prisma/`: schema, migrations and seed
- Colocated `__tests__/`: Vitest unit tests
- `docs/`: architecture, contracts and operating procedures
- `docker-compose.yml`, `docker-compose.dev.yml`,
  `Dockerfile.web`, `Dockerfile.worker`: service configuration

Before changing an unfamiliar area, inspect the nearest implementation
and relevant documentation.

Inspect only affected contracts and paths:
- UI: component/page, consumed types and data contract.
- API/domain: route boundary, domain logic and callers.
- Worker: affected entry point through collection and persistence,
  including retry and error boundaries.
- Persistence: Prisma schema and affected readers/writers.
- Infrastructure: affected configuration and `docs/deployment.md`.

When documentation and code disagree, inspect the relevant source/configuration,
report the conflict and mark unresolved claims as requiring verification.
Historical `.agents/` handoffs are not current status or authorization.

## Implementation and security

- Keep scope minimal. Avoid unrelated refactors, formatting churn,
  dependency upgrades and generated-file changes.
- Reuse existing helpers, components and patterns.
- Keep public TypeScript boundaries explicitly typed.
  Avoid `any`, unsafe casts, silent fallbacks and swallowed errors.
- Preserve Russian product copy and existing UI terminology.
  Match nearby naming, comments and documentation conventions.
- Test changed behavior, including applicable empty, boundary,
  malformed-input and failure cases.
- Keep temporary scripts, debug dumps and build artifacts out of commits.
- Do not hand-edit generated Prisma client output or lockfiles.
  Inspect generated migrations; manually adjust SQL only when required
  and understood.

Never expose credentials, Telegram sessions, API keys, connection strings,
personal data or real Telegram content in code, logs, documents or reports.
Do not create or commit `.env` files.
Update `.env.example` only for genuinely required variables, using safe placeholders.

## UI and design

- Preserve App Router server/client boundaries.
  Default to server components; use client components for browser APIs,
  interaction or client-only hooks.
- Reuse components, styling tokens and Tailwind conventions.
  Do not introduce a UI framework for a narrow change.
- Include applicable loading, empty, error and partial-data states.
- Put reusable analytics calculations in `src/lib/`, not presentation code.
- Cards, widgets and chart corners use a 3px radius.
  Use standard Tailwind `rounded-*` classes configured for this value;
  verify relevant configuration before relying on it.
- Preserve `rounded-full` for intentionally fully rounded elements,
  including avatars and status dots.
- For chart APIs requiring explicit radii, use 3px where applicable:
  `<Bar radius={[3, 3, 0, 0]} />`.
- Do not introduce conflicting radius overrides.

## API and analytics

- Validate inputs at route boundaries and return deliberate HTTP status codes.
- Keep formulas deterministic.
  Handle zero denominators, missing snapshots and insufficient history.
- Represent classifications with typed results or enums.
- Preserve API contracts unless the approved task changes them.
  Update affected callers and documentation together.

## Worker and Telegram collection

- Trace the affected collection path before editing.
- Treat Telegram/API data as incomplete and unreliable.
- Preserve retry behavior, contextual non-secret logging and per-item isolation.
- Keep collection idempotent where possible.
  Avoid duplicate posts or snapshots on retries.
- Optional, expensive or permission-dependent statistics must fail independently
  and must not stop basic collection.
- For scheduling or delayed-snapshot changes, cover newly published posts,
  partial data and retries.

## Prisma and database

- Read `prisma/schema.prisma` before changing persisted structures.
  Follow existing naming, relation and index conventions.
- Every schema change requires a migration and affected read/write updates.
  Generate migrations with project tooling and inspect the SQL.
- For data-only changes, assess whether a backfill or data migration is needed.
- Consider nullability, existing rows and deployed readers/writers.
- Destructive migrations require separate authorization.
- Keep seeds safe to rerun and free of production secrets.

### Windows Prisma EPERM

If `prisma generate` fails with `EPERM`:
1. Determine whether it runs on the host or in a container.
2. Investigate the lock in that environment.
3. Before stopping a host process, verify its PID, command line
   and association with this checkout.
4. Stop only the confirmed blocking process, subject to environment permissions,
   then retry generation.

Never terminate all Node.js processes or unrelated applications.

## Local Docker workflow

Run the local web development server in Docker, not on the host.
Do not start a host `npm run dev`.
Documented host-side checks and tooling remain permitted.

Local development uses `docker-compose.yml` with `docker-compose.dev.yml`.
The base compose and `Dockerfile.web` provide production-build configuration.
Inspect these files and `docs/deployment.md` before changing service behavior.

Documented development startup:

    docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build

Use full-stack startup only when required.
For routine updates, target affected services and necessary dependencies.

- Rebuild when changed files or dependencies are baked into an image.
- Restart/reload only when runtime or configuration changes require it.
- Do not rebuild or restart a healthy service for bind-mounted changes
  already handled by hot reload.
- Documentation-only changes require no Docker update.
- If Docker is unavailable, report the skipped operation and runtime risk.
- Production deployment requires separate authorization.

## Verification

Use actual `package.json` scripts for project checks and documented CLI commands
for setup, Prisma and Docker. Do not invent scripts.

Install dependencies only when required by environment setup or dependency changes.
Do not run `npm ci` as routine verification.

Run narrow checks first; expand for affected shared contracts and risk:

| Change | Verification to consider |
| --- | --- |
| Documentation | Text, links and `git diff --check` |
| UI | Relevant static checks/tests; build for affected rendering, imports or App Router boundaries |
| Domain/API | Focused normal, empty, boundary and invalid-input tests; relevant static checks |
| Worker | Focused tests; applicable local smoke check for collection/scheduling changes |
| Prisma | Client generation, SQL review, affected read/write checks and safe local migration validation |
| Docker/config | Applicable compose validation and affected local service workflow |

- Inspect results before reporting success.
- Distinguish source implementation from verified runtime behavior.
- Do not repeat passed checks unless relevant inputs or environment changed.
- Distinguish task regressions from pre-existing or environmental failures.
  Fix task regressions within scope.
- Do not repeatedly retry unchanged failing commands or expand into unrelated
  repairs. Investigate and report unresolved blockers.
- For relevant checks not run, report the exact command when known,
  reason and residual risk.
- Never claim tests, builds, runtime checks, pushes or deployments succeeded
  unless they actually ran and their results were inspected.

## Documentation and handoff

Maintain one canonical project map and current-state document.
Do not create parallel maps, memory systems or session logs.

### Project map

Update `docs/project-map.md` when structure, module relationships or entry points
change. Keep detailed contracts and formulas in their existing documents.

### Current state

Update `docs/current-state.md` before handoff when implementation status,
verification evidence, blockers or the next action materially change.
Skip updates for typo-only, formatting-only or other edits without handoff impact.
For read-only tasks, report handoff in the answer instead.

Replace obsolete status. Record:
- Date and base revision used for the work
- Implemented work
- Checks actually run and results
- Pending work or blockers
- One concrete next step, or `None` when complete

The base revision is the starting revision, not the future commit containing
the state document. Link issues for task details instead of duplicating them.

### Other documentation

Update the smallest relevant existing document when behavior, setup,
API contracts or operating procedures change.
Use documentation skills only when available and directly useful.
Optional skills never block a task.
Verify source/configuration consistency, links, encoding and diff.

## Review and delivery

Before delivery:
1. Review the final diff and status for unrelated changes, secrets,
   generated artifacts and formatting churn.
2. Confirm tests cover changed behavior.
3. Confirm schema changes include a reviewed migration.
4. Apply relevant documentation and local-service updates.
5. Commit only task-owned changes using concise conventional messages.
   For issue work, include its reference, for example:
   `fix(worker): isolate stats failure (#123)`.
6. Push normally to the existing matching upstream and inspect the result.
7. Publish the issue report when applicable.

During Stage 3 or an authorized lightweight implementation task,
ordinary task commits and pushes are authorized, subject to higher-priority
instructions and execution-environment approvals.

During Stages 1 and 2, documentation commits and pushes require explicit
authorization. Publishing issues does not itself authorize repository commits.

Do not force push, merge, automatically resolve remote divergence,
publish releases, open pull requests or deploy to production without
separate authorization.

If delivery is blocked, report it separately from implementation and verification.

## Final report

For issue-based work, put the detailed completion report in the issue.
In the user response, provide a short outcome, issue link, verification summary,
delivery status and unresolved blockers.
If publication fails, provide the unpublished report in the answer.

For other work, report:
- Changes and affected files
- Verification results and relevant checks not run
- Data/migration impact
- Local Docker update, when applicable
- Commit/push status
- Remaining risks or a concrete next step, if any

A task is complete when applicable implementation, verification,
documentation and delivery requirements are satisfied.
Explicitly report unmet requirements instead of implying full completion.