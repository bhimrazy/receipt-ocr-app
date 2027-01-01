# Docs

What to read for what. Start with [status.md](status.md) when picking the work up.

| You want to                                                  | Read                                                                                                 |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| See what is in flight, blocked, waiting on the owner or next | [status.md](status.md)                                                                               |
| Know what was decided and why                                | [decisions.md](decisions.md)                                                                         |
| Understand how the system is built                           | [architecture/](architecture/README.md): packages, flows, data model, security                       |
| Change anything a user sees                                  | [product-standards.md](product-standards.md)                                                         |
| Set up an environment or its keys                            | [production-environment.md](production-environment.md)                                               |
| Release, migrate or roll back                                | [deployment.md](deployment.md)                                                                       |
| Handle something broken in production                        | [runbook.md](runbook.md)                                                                             |
| Find or rotate a secret                                      | [secrets.md](secrets.md)                                                                             |
| Set up the live Paddle account                               | [Paddle live setup](runbooks/paddle-live-setup.md)                                                   |
| Test checkout and billing                                    | [testing-payments.md](testing-payments.md), [Paddle sandbox tests](runbooks/paddle-sandbox-tests.md) |
| Read the design for user-owned keys (not built)              | [byok-key-management.md](byok-key-management.md), then the [plan](plans/2026-11-07-byok.md)          |
| Pick up unfinished work                                      | [plans/](plans), [reviews/](reviews)                                                                 |
| Check what outside research found                            | [research/](research/README.md)                                                                      |
| Look up something finished                                   | [archive/](archive/README.md), [shipped history](archive/shipped.md)                                 |

## How the docs are laid out

- **Guides** (everything directly in `docs/`, `runbooks/` and `architecture/`) are kept current. Change them in the same
  PR as the code they describe.
- **Plans, reviews and research** are dated records, named `YYYY-MM-DD-topic.md`. They say what was true on that date.
  `plans/` holds only work that is unshipped or partly shipped, and `reviews/` only reviews with open findings.
- **Finished ones go to `archive/`.** Check the plan or review against the code, carry anything still open into
  [status.md](status.md) or [decisions.md](decisions.md) with a link back, then `git mv` the file and fix its links.
- File names are lower-case kebab-case, except names that tools look up (`README.md`, `AGENTS.md`, `SECURITY.md`,
  `SKILL.md`).
