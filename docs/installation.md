# Installation

NexaMart2 NoSQLi Range runs entirely in Docker on your own machine. It is **intentionally vulnerable**. It binds
to `127.0.0.1` by default; never expose it to a shared or public network. To reach it from another machine on a
trusted, isolated lab network, see **Reaching the range from another machine** below.

## Requirements

| Requirement | Details |
|---|---|
| Docker Engine | **28 or newer**. The internal networks use `com.docker.network.bridge.gateway_mode_ipv4: isolated`, which older engines reject or ignore. `./nexamart2 up` checks the version and stops with a message if it is older. |
| Docker Compose | The Compose plugin, v2 (`docker compose`, not the old `docker-compose`). |
| Disk | About 2.5 GB for images (MongoDB, CouchDB, Redis, nginx and the two images built here), plus a few hundred MB of database volumes. |
| Memory | About 1.5–2 GB in use once all 71 lab databases are prepared. The containers' memory limits add up to about 3 GB (MongoDB alone may use up to 1.5 GB). |
| CPU | Any modern CPU. The first start spends some time preparing the lab databases. |
| Network | Internet access while the images are pulled and built (npm and pip downloads). None at run time. |
| Host tools | A POSIX shell with `bash`, `curl`, `od` and `ip` (to check an address given to `up`) for the launcher. `ss` is used, if present, to detect busy ports. |
| Free ports | `127.0.0.1:8680` (NexaMart2, including its REST, SOAP and GraphQL APIs) and `127.0.0.1:8690` (academy), or the same ports on the address you give `up`. No other port is published. |

Python 3 (standard library only) and Chromium (or Google Chrome; `NEXAMART2_CHROMIUM` names another path) are
needed on the host for `./nexamart2 test`, which checks the compose file and the launcher there and opens
NexaMart2 in a headless browser for the solve-notification pill; every other suite runs in containers.

## First start

```bash
./nexamart2 up
```

This:

1. checks Docker Engine 28+ and the Compose plugin;
2. creates `.env` from `.env.example` if it does not exist, replacing every `change-me` with a random 48-character
   hex value, and makes it readable only by you (`chmod 600`);
3. publishes on `127.0.0.1` (or on the address given to `up`, see below), whatever `BIND_ADDRESS` in `.env` or in
   your shell says, and warns if `.env` sets anything other than `127.0.0.1` or `localhost`;
4. stops if port 8680 or 8690 is already taken by something else;
5. builds the images and starts the project `nexamart2-nosqli-range`;
6. waits until NexaMart2 and the academy answer on the published address, then prints the URLs.

The first build takes several minutes. When the containers are up, the validator prepares the **live store**
first and then the **71 lab databases in the background, four at a time** (MongoDB database, accounts, validators,
indexes and seed for each, plus their Redis namespaces and the CouchDB Seller Hub databases). The launcher waits
only for NexaMart2 and the academy to answer, not for the labs. Lab cards in the academy show **Preparing** until
their instance is ready; you can start with any lab that already shows its normal status.

| Interface | URL |
|---|---|
| NexaMart2 (business application) | http://127.0.0.1:8680 |
| NoSQLi Range academy (training dashboard) | http://127.0.0.1:8690 |

NexaMart2's own APIs, which the API labs use, answer on the same port through the same gateway:

| API | Address | Description |
|---|---|---|
| REST (the app API) | `http://127.0.0.1:8680/api/v2` | OpenAPI 3.1 at `/api/v2/openapi.json` |
| SOAP (partner services, SOAP 1.1 and 1.2) | `/soap/FulfilmentService`, `/soap/ReturnsService`, `/soap/SellerSyncService` | WSDL at `?wsdl` on each |
| GraphQL | `/graphql`, `/graphql/app`, `/graphql/hub`, `/graphql/stores` | introspection on `/graphql` and `/graphql/hub` |

Open the academy, choose a lab and press **Launch lab**.

## Reaching the range from another machine

Only on a **trusted, isolated lab network**: once published on a LAN address, every machine that can reach that
address can use NexaMart2 and its deliberate flaws. Give `up` one of this machine's IPv4 addresses
(`ip -4 -o addr show` lists them):

```bash
./nexamart2 up 192.168.1.7   # NexaMart2 on http://192.168.1.7:8680, the academy on http://192.168.1.7:8690
./nexamart2 up               # back on 127.0.0.1
```

* The address is used for that run only. It reaches Docker Compose as `BIND_ADDRESS` in the launcher's environment
  and is never written to `.env` or any other file. `./nexamart2 up` without an address always returns the range
  to `127.0.0.1`.
* Both ports move to that address and nothing else is published; `127.0.0.1:8680` no longer answers. The
  academy's links, launches, mail links and form checks use the same address (`SHOP_PUBLIC_URL` and
  `ACADEMY_PUBLIC_URL` follow it). The containers keep talking to each other by their internal names.
* `status`, `reset`, `stop` and `logs` find the address from the running gateway (`docker compose port`), and
  `./nexamart2 test` always uses its own copy on loopback.
* Refused before anything is built, started or written (exit code 2): `0.0.0.0` (every interface; name the one LAN
  address instead), hostnames, anything that is not a dotted-decimal IPv4 address, and addresses that are not on
  this machine.
* The harness passes an address through: `labctl up nosqli 192.168.1.7`.

## Accounts

All accounts and data are synthetic. Each lab page lists the accounts it needs; the academy's **Accounts** page
lists them all. The 27 labs not named in the table need no account.

| Account | Password | Sign in at | Who | Used in |
|---|---|---|---|---|
| `jordan.blake@example.net` | `Jordan-Shops-2026` | `/account/login` | Customer (EU), customer reference `C-104233` | OPR-02, BOOL-01, BLIND-02, API-02, SEC-01, SEC-02, RED-02, REST-01, REST-03, REST-05, REST-07, REST-09, GQL-05, REST-INS-04, GQL-VH-04, GQL-INS-04 |
| `sam.ortiz` | `Support-Desk-2026` | `/admin/login` | Support agent, region EU | OPR-03, AUTH-02 |
| `lee.nakamura` | `Flagship-Store-2026` | `/admin/login` | Store manager, S-01 Downtown Flagship | AGG-02 |
| `noor.haddad` | `Insights-2026` | `/admin/login` | Analyst | AGG-03 |
| `partners@trailhead-media.example` | `Trailhead-2026` | `/account/login` | Affiliate partner (Trailhead Media) | AGG-01 |
| `seller@copperleaf.example` | `Copperleaf-2026` | `/account/login` | Seller S-1043, Copperleaf Home (Seller Hub at `/seller`) | MDB-01, CDB-01, CDB-02, REST-08, GQL-06, REST-VH-04, SOAP-INS-04, GQL-INS-03 |
| `swiftship` | `Swiftship-2026` | WS-Security `UsernameToken` in the SOAP Header; also the partner portal, `/partners/portal` | Carrier partner Swiftship Couriers, carrier `SWIFT` | SOAP-01 to SOAP-07, SOAP-VH-01 to SOAP-VH-03, SOAP-INS-01 to SOAP-INS-03 |
| `copperleaf-erp` | `Copperleaf-ERP-2026` | WS-Security `UsernameToken` in the SOAP Header | ERP integration of seller S-1043, Copperleaf Home | SOAP-08, SOAP-VH-04, SOAP-INS-04 |

The SOAP services take the partner account as a WS-Security `UsernameToken` with a plain-text password
(`PasswordText`) in the SOAP Header of every request. The REST and GraphQL APIs use the website's session for
signed-in calls instead: sign in on the website in the browser where you launched the lab and send its cookies
(`nexamart2_lab`, `nexamart2_build`, `nexamart2_sid`). Send `nexamart2_lab` and `nexamart2_build` with SOAP
requests too, so that they reach your lab instance.

The administrator's password, the staff coupon, the corporate gift card, the target licence key, the POS PIN,
Margaret Ellison-Vance's account number and the seller API key are random and change on every reset, and so are
the passwords of the partner accounts you are not given, the delivery PIN, the administrator's device token, the
trade price-list code and the keys, tokens, passcodes and codes of the Very Hard and Insane labs. Mail that
NexaMart2 sends to the addresses above (sign-in codes, reset links) appears on the academy's **Mailbox** page.

## Commands

| Command | What it does |
|---|---|
| `./nexamart2 up [address]` | Build and start the range on 127.0.0.1, or on the given address of this machine for that run only, then print the URLs |
| `./nexamart2 stop` | Stop the containers and keep them and their data |
| `./nexamart2 down` | Stop and remove containers, networks, volumes and the range's images; `.env` is kept |
| `./nexamart2 status` | `docker compose ps` and the URLs, read from the running gateway |
| `./nexamart2 logs [service]` | Follow the logs of every service or of one: `gateway`, `shop`, `shop-secure`, `academy`, `validator`, `mongo`, `redis-search`, `redis-drops`, `docstore` |
| `./nexamart2 test [pytest args]` | Run every test suite in a separate, throwaway copy of the range (project `nexamart2-nosqli-test`, subnets `172.30.66–69.0/24`, random loopback ports), removed afterwards. The copy gets 420 s to become healthy; pytest arguments go to the end-to-end suite. Ends with `TOTAL: N passed, N failed, N skipped`; a failed or skipped test fails the run |
| `./nexamart2 reset [<LAB-ID>]` | Restore one lab (for example `./nexamart2 reset OPR-01`) or, without an id, every lab and the live store. Academy progress is kept. The range must be running |

The academy offers the same resets: **Reset lab** on each lab page and **Reset all labs** on the Progress page. **Reset all progress** on the Progress page clears your hints, solutions viewed and solved
marks.

## Settings (`.env`)

`.env` is created from `.env.example` and is git-ignored. Change it only while the range is down.

| Setting | Default | Meaning |
|---|---|---|
| `BIND_ADDRESS` | `127.0.0.1` | Address the gateway publishes on when Compose is run directly. **Keep `127.0.0.1`.** The launcher ignores it: use `./nexamart2 up <address>` for one run on another address. |
| `APP_PORT`, `DASHBOARD_PORT` | `8680`, `8690` | Host ports for NexaMart2 and the academy |
| `EDGE_SUBNET`, `FRONT_SUBNET`, `CORE_SUBNET`, `DATA_SUBNET` | `172.30.60.0/24` … `172.30.63.0/24` | Pinned subnets of the four networks |
| `BUILD_NETWORK` | `host` | Network used only while images build (npm and pip downloads), never at run time |
| `LAB_MAX_QUERY_MS` | `4000` | `maxTimeMS` on every query the shop runs against a lab database |
| `LAB_MAX_JS_QUERIES` | `2` | Server-side JavaScript (`$where`) queries allowed in flight per session; more get HTTP 429 |
| `MONGO_ROOT_PASSWORD`, `MONGO_PROVISIONER_PASSWORD`, `REDIS_ADMIN_PASSWORD`, `REDIS_SHOP_PASSWORD`, `COUCHDB_ADMIN_PASSWORD` | random | Internal database credentials |
| `SHOP_SECRET_KEY`, `ACADEMY_SECRET_KEY`, `TICKET_KEY`, `OBSERVER_TOKEN`, `ACADEMY_TOKEN`, `SHOP_CONTROL_TOKEN` | random | Cookie signing, launch tickets and internal API tokens |

The databases keep the passwords they were created with. To change an internal secret, run `./nexamart2 down`
(which deletes the volumes), edit `.env`, then `./nexamart2 up`. Per-lab database accounts are not in `.env`:
the validator creates them with random passwords on every reset.

## Upgrading

Pull or copy the new version of the repository, then:

```bash
./nexamart2 down     # removes containers, networks, volumes and images (keeps .env)
./nexamart2 up       # rebuilds everything and prepares fresh lab instances
```

Lab progress lives in the MongoDB volume, so `down` also clears it. Use `./nexamart2 stop` and
`./nexamart2 up` instead if you only want to restart without losing progress.

## Uninstalling

```bash
./nexamart2 down
```

removes every container, network and volume of the project and the images it built. The pulled base images
(`mongo:8.0.38`, `redis:8.2.11-alpine`, `couchdb:3.5.3`, `nginx:1.27.5-alpine`, `node:24.22.3-bookworm-slim`,
`python:3.12.16-slim`) stay in Docker's cache; remove them with `docker image rm` if you no longer need them.
Delete the folder (including `.env`) to remove everything else.

If something does not start, see [troubleshooting](troubleshooting.md).
