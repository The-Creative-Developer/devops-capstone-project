# DevOps Capstone Project – Accounts Service

![Build Status](https://github.com/The-Creative-Developer/devops-capstone-project/actions/workflows/ci-build.yaml/badge.svg)
![Python](https://img.shields.io/badge/python-3.9-blue)

A RESTful **Customer Accounts microservice** built with Flask for the IBM DevOps Capstone Project
(Coursera). It is developed test-first, secured with Flask-Talisman and Flask-Cors, built by
GitHub Actions, containerized with Docker, deployed to Kubernetes/OpenShift and delivered through a
Tekton CD pipeline.

## Endpoints

| Method | URL | Description | Success |
|--------|-----|-------------|---------|
| GET | `/` | Service name and version | 200 |
| GET | `/health` | Health probe | 200 |
| POST | `/accounts` | Create an account | 201 + `Location` |
| GET | `/accounts` | List all accounts | 200 |
| GET | `/accounts/<id>` | Read an account | 200 / 404 |
| PUT | `/accounts/<id>` | Update an account | 200 / 404 |
| DELETE | `/accounts/<id>` | Delete an account | 204 |

Account fields: `id`, `name`, `email`, `address`, `phone_number` (optional), `date_joined`.

## Web interface

`/ui` serves **Accounts Desk**: dashboard with clickable charts and live response times; account management with
filters, bulk delete, undo, per-account history and CSV import/export; an API explorer; security header check;
delivery overview; activity log; user management and password change. Press `⌘K` / `Ctrl K` to search and jump
anywhere, `?` for shortcuts, or `t` for a guided tour.

```bash
AUTH_REQUIRED=true FORCE_HTTPS=false DATABASE_URI=sqlite:////tmp/accounts.db gunicorn --bind 127.0.0.1:8080 service:app
# then open http://localhost:8080/ui and create the first admin
```

| Setting | Default | Effect |
|---|---|---|
| `AUTH_REQUIRED` | `false` | When `true`, `/accounts` needs a signed-in user. Viewers read; admins also change. |
| `FORCE_HTTPS` | `true` | Set `false` only for local HTTP. |
| `SECRET_KEY` | random per start | Set it to keep sessions across restarts or when running several workers. |

Until the first admin exists, anyone who can reach the page can create it, so set that up before exposing the service.

## Project layout

```
service/            Flask app (models.py = M, routes.py = C, JSON = V)
  common/           status codes, error handlers, logging, CLI commands
tests/              nose unit tests (models, routes, CLI) + factories
.github/workflows/  ci-build.yaml  (GitHub Actions CI)
.github/ISSUE_TEMPLATE/user-story.md
deploy/             Kubernetes manifests (deployment, service, postgres)
tekton/             Tekton tasks, pipeline, PVC, triggers
docs/               user stories, manual-steps checklist, captured evidence
Dockerfile          container image (accounts)
setup.cfg           nosetests, coverage, flake8, pylint configuration
```

## Quick start

```bash
make venv && source .venv/bin/activate   # needs Python 3.9 (nose does not run on 3.10+)
make install
make db                                  # PostgreSQL in Docker (or set DATABASE_URI)
make tests                               # nosetests, coverage >= 95%
make run                                 # http://localhost:8080
```

Use SQLite instead of Postgres for a quick run: `export DATABASE_URI=sqlite:////tmp/accounts.db`.

Because Flask-Talisman forces HTTPS, plain-HTTP calls get a redirect. Send the header a TLS-terminating
proxy would add: `curl -H "X-Forwarded-Proto: https" http://localhost:8080/accounts`.

## Docker / Kubernetes

```bash
make build                       # docker build -t accounts:1 .
make deploy                      # Postgres + accounts deployment + service
kubectl get all -l app=accounts
```

## CD pipeline (Tekton)

Local cluster: `bin/kind-up.sh` (kind + local registry), then `make tekton clustertasks pipeline`.

`make tekton` installs Tekton on a local cluster; `make pipeline` applies the tasks, pipeline and trigger.
Pipeline: `init → clone → (lint ∥ tests) → build → deploy`.

## Evidence & submission

See [docs/MANUAL_STEPS.md](docs/MANUAL_STEPS.md) for the submission checklist, what is already captured
in `docs/evidence/`, and what you still need to do.

## License

Apache-2.0. Project structure inspired by the IBM Skills Network capstone template.
