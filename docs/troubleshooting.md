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

Seventy-two databases (71 labs and the live store), each with about 35 collections and their indexes, are several
thousand WiredTiger files. The compose file therefore gives mongod `ulimits nofile 64000`, 1536 MB of memory, a
0.25 GB WiredTiger cache and a faster sweep of idle file handles. If you changed these, put them back. With the
default file limit mongod aborted during index creation ("WT_PANIC … Too many open files"). Check
`docker inspect nexamart2-nosqli-range-mongo-1 --format '{{.RestartCount}} {{.State.OOMKilled}}'`.

## A lab card stays on "Preparing"

After the first start the validator prepares the live store, then the 71 lab databases in the background, four at
a time; how long that takes depends on the host. `./nexamart2 up` returns as soon as NexaMart2 and the academy
answer, so cards still showing **Preparing** at that point is expected. The validator also re-provisions, every 30
seconds, any instance left in `error` or stuck in `preparing` for more than two minutes, for example after an
engine restart. If a lab still does not become ready, run `./nexamart2 reset <LAB-ID>` and read
`./nexamart2 logs validator`.

## A lab does not complete

* Make sure you launched it from the academy (**Launch lab**). The launch sets the `nexamart2_lab` and
  `nexamart2_build` cookies; without them the shop runs the live store, where every feature is secure.
* **Run against the patched build** sets `nexamart2_build=secure`. Launch the lab again in vulnerable mode before
  you retry.
* API requests need the lab cookies too. Copy `nexamart2_lab` and `nexamart2_build` (and `nexamart2_sid` for
  signed-in REST and GraphQL calls) from the browser where you launched the lab, again after every launch or
  reset. Without `nexamart2_lab` a request reaches the live store, where every feature is secure. The SOAP
  services still answer there, because the partner accounts exist in the live store too, so a SOAP request
  without the cookie looks normal and never solves the lab.
* Completion is judged from what NexaMart2 did (records returned, sessions created, orders placed), never from your
  input. Check the lab page's Activity section and the objective's exact wording.
* After a reset, secrets change. Values extracted earlier (a gift card number, a licence key, a reset token) no
  longer work.
* To leave a lab and go back to the live store, use **Return NexaMart2 to the live store** on the Progress page, or
  open `http://127.0.0.1:8680/session/end` (or the same path on the address you gave `./nexamart2 up`).

## An API answers with an error

| Symptom | Cause and fix |
|---|---|
| HTTP 401 `Please sign in.` from `/api/v2`, or the GraphQL error `Please sign in.` or `Sign in to Seller Hub.` | The request does not carry the session of your lab instance: a cookie is missing, or it is from before a reset (a reset ends old sessions and the old `nexamart2_lab` falls back to the live store). Sign in again in the launched lab and copy `nexamart2_lab`, `nexamart2_build` and `nexamart2_sid` again. |
| HTTP 403 `Requests without a JSON body must send X-Requested-With.` | The app API takes a body that is not JSON only with an `X-Requested-With` header, which a cross-site form cannot send. Send `Content-Type: application/json`, or add the header. |
| HTTP 415 `Send JSON.`, or the GraphQL error `Send application/json.` | The endpoint takes a JSON body: send `Content-Type: application/json`. |
| SOAP fault `Send a WS-Security UsernameToken (wsse:Security) in the Header.` | The SOAP services sign partners in with a WS-Security `UsernameToken` in the SOAP Header. Send the partner account the lab page gives (`swiftship` or `copperleaf-erp`). |
| SOAP fault `The partner credentials were not accepted.` or `Only PasswordText tokens are accepted.` | Check the username and password on the lab page, and send the password as plain text (`…#PasswordText`, or no `Type`). |
| SOAP fault `Send text/xml (SOAP 1.1) or application/soap+xml (SOAP 1.2).` | Set the Content-Type of the envelope you send. `GetSettlements` is on the SOAP 1.2 binding only (`application/soap+xml`). |
| SOAP fault `Document type declarations are not accepted.` | By design: the XML parser refuses any `<!DOCTYPE>`, so no DTD or external entity is ever read. |
| GraphQL error `Too many checks: 10 a minute.` (or `12 a minute.`), or HTTP 429 `Too many coupon checks: 20 a minute.` | These checks have an allowance per minute, counted per session (GraphQL) or per account (coupons), or per address without one, and kept in the shop's memory. Wait until the minute has passed. |

SOAP 1.1 faults come with HTTP 500; SOAP 1.2 faults with HTTP 400 when the request is at fault (`soap:Sender`)
and 500 otherwise. The fault text is in `faultstring` (1.1) or `soap:Reason/soap:Text` (1.2).

## Timing lab (BLIND-02) is unreliable

Keep sleeps around 1–1.5 s and compare against a baseline you measure first. Queries are capped at 4 s, and only
two JavaScript queries per session run at once; a third gets HTTP 429. A busy host makes timing noisy: raise the
sleep, or use the error-based variant described in the walkthrough.

## Redis or CouchDB look empty

`redis-search` and `redis-drops` keep nothing on disk. When either restarts, the validator rebuilds the search
index or every lab's `redis-drops` namespace within a few seconds. The codes kept in `redis-drops` key names
(GQL-08, REST-INS-03, SOAP-INS-03, GQL-VH-03) are new after that rebuild, so a code found before the restart no
longer works. If instant search returns nothing, check `./nexamart2 logs redis-search validator`. CouchDB data is
on the `couch-data` volume. Each of the 10 CouchDB labs has its own Seller Hub database, which resetting the lab
recreates; the other labs read the live store's.

## Reset everything

* One lab: `./nexamart2 reset OPR-01` (or **Reset lab** on the lab page). Progress is kept.
* Every lab and the live store: `./nexamart2 reset`, or **Reset all labs** on the Progress page.
* Your progress: **Reset all progress** on the Progress page.
* Everything, including databases and images: `./nexamart2 down`, then `./nexamart2 up`.

## Tests

`./nexamart2 test` builds the images and starts a separate project, `nexamart2-nosqli-test`, so a running range is
untouched. The copy gets 420 s to become healthy; if it does not, the launcher prints
`The test copy of the range did not become healthy.`, lists its containers and counts that as a failure. If it
fails to start, look for leftover test containers (`docker compose -p nexamart2-nosqli-test ps`) and remove that
project with `docker compose -p nexamart2-nosqli-test down -v`. Timing assertions in BLIND-02 measure a baseline
first; on a very slow host, rerun the suite.

The run ends with `TOTAL: N passed, N failed, N skipped` and fails if any test failed **or was skipped**. The
academy's shared-layout test needs the harness's `templates/` folder (two levels above `app/`). If the launcher
prints `Shared templates not found`, point `NEXAMART2_TEMPLATES_DIR` at that folder.
