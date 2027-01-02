# Project rules

Rules agreed for this project. They apply to every change, by a person or an agent.
When a code review sets a new general rule, add it here in the same PR.

Symfony conventions for the backend are in [backend/AGENTS.md](backend/AGENTS.md).

## Backend

### Database queries belong in repositories

- Write every query (SQL, DQL, QueryBuilder) in a class in `backend/src/Repository`, in the
  repository of the entity the query is about.
- Do not inject `Doctrine\DBAL\Connection` into services, controllers, commands or message
  handlers, and do not reach it there through `EntityManager::getConnection()`. Inject the
  repository and call a named method.
- In a repository, prefer the QueryBuilder. Use plain SQL (`getEntityManager()->getConnection()`)
  only for what DQL cannot express, such as window functions, `generate_series` or `ON CONFLICT`.
- Repository methods return typed data (entities, or arrays with a documented shape).
  Rules, such as which name other players may see, stay in the service.

Some older classes still use `Connection` directly. Do not copy that pattern, and do not add
new queries to them: put those in a repository.
