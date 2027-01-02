# Architecture Decision Records

Binding decisions (AGENTS.md §0). Written with the `adr` skill; never edit an accepted decision,
supersede it with a new record.

Records 0001–0005, 0008, 0010–0015, 0017, 0018 and 0020–0025 come with the software factory and keep its numbers, because the
factory's files cite them. This project's own records are 0006, 0007, 0009, 0016 and everything from 0026 on.

Renumbered on 2 January 2027, when the factory was updated to 2.2.0 (#1737). Texts that were not changed (`context/`,
`compose/`, older issues and pull requests) still use the old number:

| Old | Now | Decision |
|---|---|---|
| 0004 | 0026 | Self-host on DkIT behind Cloudflare Tunnel |
| 0017 | 0027 | Production runs as a three-node Patroni cluster |
| 0018 | 0004 | CI writes the code graph to `main` (same decision, the factory's record) |

| # | Decision | Status |
|---|---|---|
| [0001](0001-track-work-in-github-issues-owner-merges.md) | Work is tracked in GitHub Issues; one issue, one branch, one PR; only the owner merges | Accepted |
| [0002](0002-living-module-specs-are-the-record-of-behaviour.md) | Living module specs with numbered requirements are the record of behaviour | Accepted |
| [0003](0003-the-factory-learns-from-every-pr.md) | The factory learns from every pull request | Accepted |
| [0004](0004-graph-refresh-commits-the-code-graph-to-main.md) | A committed code graph, built by CI and written directly to `main`, helps agents find their way | Accepted |
| [0005](0005-pnpm-typescript-monorepo-react-hono-rules.md) | One pnpm TypeScript monorepo: React SPA, Hono on Node, pure rules package | Accepted |
| [0006](0006-postgres-is-the-source-of-truth-for-live-play.md) | Postgres is the single source of truth for live play; NOTIFY in the write's transaction | Accepted |
| [0007](0007-admins-use-better-auth-referees-share-a-pin.md) | Admins sign in with Better Auth; referees share one PIN and have no records | Accepted, partly superseded by 0016 |
| [0008](0008-slovak-only-through-i18next.md) | The whole UI is Slovak, every string in i18next translation files | Accepted |
| [0009](0009-player-data-is-deleted-on-request.md) | Player data is kept for the history, deleted on request; age and sex removed after the event | Accepted |
| [0010](0010-drizzle-sql-migrations-none-after-the-freeze.md) | Drizzle with SQL migrations; never edit an applied one; none after the freeze | Accepted |
| [0011](0011-server-split-by-module-rules-stay-pure.md) | Server code split by module; routes call services; rules stay in packages/rules | Proposed |
| [0012](0012-screens-are-designed-in-v0.md) | Screens are designed in v0 by the owner; agents port them and never create them | Accepted, partly superseded by 0015, 0017 and 0028 |
| [0013](0013-the-factory-is-tool-neutral.md) | The factory is tool-neutral: one source in `factory/`, generated configs per coding tool | Accepted |
| [0014](0014-roadmap-refresh-writes-status-to-main.md) | The roadmap refresh workflow writes only its generated status markers directly to `main` | Accepted |
| [0015](0015-missing-screens-are-built-from-the-prototype.md) | Screens the v0 design lacks are built from the prototype's existing parts | Accepted, partly superseded by 0017 and 0028 |
| [0016](0016-organisers-sign-up-and-platform-admins-approve-them.md) | Organisers sign up and platform admins approve them; each tournament has its own referee PIN | Accepted |
| [0017](0017-a-designer-agent-owns-open-looks.md) | A designer agent designs pages whose look is open; an independent critic judges them | Accepted, partly superseded by 0025 |
| [0018](0018-pictures-come-from-three-sources.md) | Pictures are real, rendered by us, or generated, and each source has its limits | Accepted |
| [0020](0020-the-designer-hands-back-three-times.md) | The designer hands back three times, someone else finishes, and it makes pages, not films | Accepted, partly superseded by 0021 and 0025 |
| [0021](0021-a-stranger-uses-the-whole-before-the-finish.md) | A stranger uses the whole before it is finished, and the one moment is built first | Accepted, partly superseded by 0025 |
| [0022](0022-every-repair-is-looked-at-again.md) | Every repair is looked at again, and its maker doesn't decide what may stay | Accepted, partly superseded by 0025 |
| [0023](0023-light-and-full-builds-of-a-page.md) | A page with an open look is built light by default, and full when the owner says so | Superseded by 0025 |
| [0024](0024-four-roles-and-everything-else-is-a-skill.md) | Four roles: orchestrator, builder, designer, reviewer. Everything else is a skill | Accepted, partly superseded by 0025 |
| [0025](0025-one-build-for-an-open-look-and-one-role-per-spawn.md) | A page with an open look has one build, and every spawn has one role | Accepted |
| [0026](0026-self-host-on-dkit-behind-cloudflare-tunnel.md) | Self-host in Docker Compose on the DkIT cluster behind Cloudflare Tunnel; Workers later | Accepted, partly superseded by 0027 |
| [0027](0027-production-runs-as-a-three-node-patroni-cluster.md) | Production runs as a three-node Patroni cluster; staging stays one VM; the single node is the fallback | Accepted |
| [0028](0028-every-page-follows-the-designer-v2-design.md) | Every page follows the designer-v2 design, in Choppa's colours | Accepted |
