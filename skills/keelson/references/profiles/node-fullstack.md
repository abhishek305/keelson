# Stack profile: Node.js full-stack

**Core:** Node.js / TypeScript, React / Next.js, PostgreSQL, MongoDB, SQL. Often with: Cube (semantic layer), Grafana, GitHub Actions, Kubernetes, Argo CD, Kargo, Jira, AWS (incl. Bedrock, Redshift), Azure, RAG pipelines, MCP servers, Playwright.

## Conventions to check first
- Package manager from the lockfile (`pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `bun.lock`); never mix.
- TypeScript strictness (`tsconfig.json`), module system (ESM vs CJS), path aliases.
- Monorepo tooling (pnpm workspaces, Turborepo, Nx): run commands for the affected packages only.
- Next.js: App vs Pages router, server vs client components, caching and revalidation rules for the installed version.
- ORM / query layer (Prisma, Drizzle, Kysely, TypeORM, Mongoose) and how migrations are generated and run.

## Checks that matter here
- `tsc --noEmit`, lint, unit tests (Vitest/Jest), Playwright for user flows.
- Postgres: `EXPLAIN (ANALYZE, BUFFERS)` for new queries; indexes for new filters/sorts; migrations reversible; no long locks on big tables.
- MongoDB: indexes for query shapes; avoid unbounded arrays; check `explain()`.
- React: avoid needless re-renders and effects; loading/empty/error states; accessibility.
- API: input validation at the boundary (e.g. Zod), typed errors, pagination, idempotency keys for writes, rate limits.
- Cube / analytics: pre-aggregation refresh after dimension or measure changes; check generated SQL.
- RAG / LLM: retrieval eval set, chunking and embedding choices, prompt-injection handling for retrieved content, token cost.

## Delivery and infrastructure: where to look
Use a row only if the repo has that tool. How to trace: `.keelson/playbooks/factory.md` §2. Commands are read-only; run them only against systems the engineer gave you access to.

| Tool | Follow these in the files | What the files can't tell you |
|---|---|---|
| **GitHub Actions** `.github/workflows/*.yml` | `on` (what starts it), `needs`, `environment`; `uses: ./.github/workflows/x.yml` or `org/repo/...@ref` continues in that file or repo; the image name and tag it pushes | values of `secrets` and `vars`, and an environment's reviewers: they are GitHub settings |
| **Kustomize / Helm** | overlay `images:` (`name`, `newName`, `newTag`) beats the base; Helm order, last wins: chart `values.yaml`, parent chart, `-f` files, `--set`. Render with `kubectl kustomize <dir>` or `helm template` | what is applied |
| **Argo CD** `kind: Application`, `ApplicationSet` (`argoproj.io`) | `spec.source` or `spec.sources[]`: `repoURL`, `targetRevision`, `path` or `chart`, `helm.valueFiles`; `spec.destination`; `syncPolicy.automated` (present, even as `{}`, means it deploys by itself; `prune` and `selfHeal` stay off unless set) | sync and health, two separate things: `argocd app get <app>`, `app diff`, `app history` |
| **Kargo** `kargo.akuity.io` | `Warehouse` `spec.subscriptions[]` (which image, git or chart repo) → `Stage` `spec.requestedFreight[]` (`sources.direct`, or upstream `sources.stages`) → its promotion steps (which file they change) → the Argo CD app. Auto-promotion is in `ProjectConfig` `spec.promotionPolicies[]`, not on the Stage | which freight a stage runs: `kargo get stage <stage> --project <project>` |
| **Kubernetes** | Deployment `image`, probes, `resources`, env from ConfigMap or Secret | image running now: `kubectl get deploy <name> -n <ns> -o yaml`; `rollout status`, `rollout history`, `get events`, `logs` |
| **Grafana** `provisioning/` (`dashboards`, `datasources`, `alerting`) | alert rule: `condition` names the `refId` that decides; query and threshold are in `data[].model`; `for` is how long it must last; `datasourceUid` → the data source | current values, silences, and dashboards or alerts made in the UI |
| **Cube** `model/cubes`, `model/views` | view `join_path` + `includes` → cube → `sql_table` or `sql` → Postgres table; `data_source`; `pre_aggregations` and `refresh_key`; tenant filters in access policies or `query_rewrite` | SQL it generates: Playground, "Generated SQL" tab; whether a pre-aggregation is fresh |
| **Jira** | issue key in branch, commit and PR titles (`git log --grep <KEY>`) | the ticket itself: read it through a connected tool, or ask for the text |

**Postgres migrations on live tables:** most `ALTER TABLE` forms take an `ACCESS EXCLUSIVE` lock, which blocks reads too. Adding a column with a constant default doesn't rewrite the table; a volatile default does. `CREATE INDEX CONCURRENTLY` can't run inside a transaction, and a failed one leaves an invalid index to drop. Add constraints as `NOT VALID`, then `VALIDATE CONSTRAINT`. Set `lock_timeout` for the migration session. An app rollback doesn't undo a migration.
