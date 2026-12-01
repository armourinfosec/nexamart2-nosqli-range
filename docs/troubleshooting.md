# Troubleshooting

Start with `./nexamart2 status` (container state and URLs) and `./nexamart2 logs <service>`. The academy's
Environment page shows each engine's health.

## The range does not start

| Symptom | Cause and fix |
|---|---|
| `Docker Engine 28 or newer is required` | The internal networks use the isolated bridge gateway mode added in Docker Engine 28. Upgrade Docker. |
| `Refusing address '…'` | `./nexamart2 up <address>` takes only an IPv4 address that is on this machine (`ip -4 -o addr show`). `0.0.0.0` and hostnames are refused on purpose. Nothing was started and `.env` is unchanged. |
| `Port 8680 is already in use` (or 8690) | Another program, or another lab, holds the port. `labctl status` names it. Stop it, or set `APP_PORT` / `DASHBOARD_PORT` in `.env`. |
| `Pool overlaps with other one on this address space` | Another Docker network, or a VPN route, uses `172.30.60.0/24`–`172.30.63.0/24`. Set `EDGE_SUBNET`, `FRONT_SUBNET`, `CORE_SUBNET` and `DATA_SUBNET` in `.env` to free /24s. `./nexamart2 test` uses `172.30.66.0/24`–`172.30.69.0/24`; `main.py --self-test` picks four free subnets in `172.30.100–251.x`. |
| Images fail to build while downloading packages | Builds use `BUILD_NETWORK=host` for npm and pip. If your host blocks that, set `BUILD_NETWORK=default` in `.env`. Nothing uses the host network at run time. |
| `The range did not become ready` | Run `./nexamart2 logs validator` and `./nexamart2 logs mongo`. The validator waits for MongoDB, Redis and CouchDB to be healthy before it starts. |

## MongoDB restarts, or "Too many open files"

Twenty-three databases (22 labs and the live store), each with about 26 collections and their indexes, are several
thousand WiredTiger files. The compose file therefore gives mongod `ulimits nofile 64000`, 1536 MB of memory, a
0.25 GB WiredTiger cache and a faster sweep of idle file handles. If you changed these, put them back. With the
default file limit mongod aborted during index creation ("WT_PANIC … Too many open files"). Check
`docker inspect nexamart2-nosqli-range-mongo-1 --format '{{.RestartCount}} {{.State.OOMKilled}}'`.

## A lab card stays on "Preparing"

The validator prepares the 22 lab databases in the background after the first start (about a minute). It also
re-provisions, every 30 seconds, any instance left in `error` or stuck in `preparing` for more than two minutes,
for example after an engine restart. If a lab still does not become ready, run `./nexamart2 reset <LAB-ID>` and
read `./nexamart2 logs validator`.

## A lab does not complete

* Make sure you launched it from the academy (**Launch lab**). The launch sets the `nexamart2_lab` and
  `nexamart2_build` cookies; without them the shop runs the live store, where every feature is secure.
* **Run against the patched build** sets `nexamart2_build=secure`. Launch the lab again in vulnerable mode before
  you retry.
* Completion is judged from what NexaMart2 did (records returned, sessions created, orders placed), never from your
  input. Check the lab page's Activity section and the objective's exact wording.
* After a reset, secrets change. Values extracted earlier (a gift card number, a licence key, a reset token) no
  longer work.
* To leave a lab and go back to the live store, use **Return NexaMart2 to the live store** on the Progress page, or
  open `http://127.0.0.1:8680/session/end` (or the same path on the address you gave `./nexamart2 up`).

## Timing lab (BLIND-02) is unreliable

Keep sleeps around 1–1.5 s and compare against a baseline you measure first. Queries are capped at 4 s, and only
two JavaScript queries per session run at once; a third gets HTTP 429. A busy host makes timing noisy: raise the
sleep, or use the error-based variant described in the walkthrough.

## Redis or CouchDB look empty

`redis-search` and `redis-drops` keep nothing on disk. When either restarts, the validator rebuilds the search
index or every drop namespace within a few seconds. If instant search returns nothing, check
`./nexamart2 logs redis-search validator`. CouchDB data is on the `couch-data` volume; resetting a CDB lab
recreates its database.

## Reset everything

* One lab: `./nexamart2 reset OPR-01` (or **Reset lab** on the lab page). Progress is kept.
* Every lab and the live store: `./nexamart2 reset`, or **Reset all labs** on the Progress page.
* Your progress: **Reset all progress** on the Progress page.
* Everything, including databases and images: `./nexamart2 down`, then `./nexamart2 up`.

## Tests

`./nexamart2 test` builds the images and starts a separate project, `nexamart2-nosqli-test`, so a running range is
untouched. If it fails to start, look for leftover test containers (`docker compose -p nexamart2-nosqli-test ps`)
and remove that project with `docker compose -p nexamart2-nosqli-test down -v`. Timing assertions in BLIND-02
measure a baseline first; on a very slow host, rerun the suite.

The run ends with `TOTAL: N passed, N failed, N skipped` and fails if any test failed **or was skipped**. The
academy's shared-layout test needs the harness's `templates/` folder (two levels above `app/`). If the launcher
prints `Shared templates not found`, point `NEXAMART2_TEMPLATES_DIR` at that folder.
