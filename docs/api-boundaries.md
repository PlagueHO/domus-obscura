# API boundaries

The browser uses same-origin HTTP APIs. It must not open direct database,
filesystem or provider connections.

`frontend/src/api-routes.json` is the route inventory for API boundary checks.
The backend test in `crates/domus/tests/api_contract.rs` verifies that every
inventory entry is registered and that no method/path pair is duplicated.

## Domains

| Domain         | Canonical prefix                                                 |
| -------------- | ---------------------------------------------------------------- |
| Session        | `/api/session`                                                   |
| Authentication | `/auth/*`                                                        |
| Discovery      | `/api/discovery/*`                                               |
| Jobs           | `/api/jobs/*`, `/api/plans`, `/api/queue`, `/api/job-controls/*` |
| Questions      | `/api/questions/*`, `/api/inbox`                                 |
| Sources        | `/api/source-candidates/*`                                       |
| Library        | `/api/library/*`, `/api/locations/*`                             |
| Sharing        | `/api/sharing/*`                                                 |
| System         | `/api/system/*`, `/api/settings`, `/api/artist-photos/*`         |
| Recovery       | `/api/recovery/*`                                                |
| Workers        | `/api/worker/*`                                                  |
| Events         | `/api/events/*`                                                  |
| Local          | `/api/local/*`                                                   |

Explicit state transitions use `POST` subresources, such as `approve`, `retry`,
`resume`, `cancel` and `continue`. `GET` resources are read-only.

Library folder notifications read retained completed folder-change records.
The current revision is omitted until the API and worker are confirmed ready.
Results use bounded pages in descending change ID order.
