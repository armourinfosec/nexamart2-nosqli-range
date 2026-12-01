# Installation

NexaMart2 NoSQLi Range runs entirely in Docker on your own machine. It is **intentionally vulnerable**: keep it
bound to `127.0.0.1` and never expose it to a network.

## Requirements

| Requirement | Details |
|---|---|
| Docker Engine | **28 or newer**. The internal networks use `com.docker.network.bridge.gateway_mode_ipv4: isolated`, which older engines reject or ignore. `./nexamart2 up` checks the version and stops with a message if it is older. |
| Docker Compose | The Compose plugin, v2 (`docker compose`, not the old `docker-compose`). |
| Disk | About 2.5 GB for images (MongoDB, CouchDB, Redis, nginx and the two images built here), plus a few hundred MB of database volumes. |
| Memory | About 1.5–2 GB in use once all 22 lab databases are prepared. The containers' memory limits add up to about 3 GB (MongoDB alone may use up to 1.5 GB). |
| CPU | Any modern CPU. The first start spends some time preparing the lab databases. |
| Network | Internet access while the images are pulled and built (npm and pip downloads). None at run time. |
| Host tools | A POSIX shell with `bash`, `curl` and `od` for the launcher. `ss` is used, if present, to detect busy ports. |
| Free ports | `127.0.0.1:8680` (NexaMart2) and `127.0.0.1:8690` (academy). |

Python is not needed on the host; every test runs in containers.

## First start

```bash
./nexamart2 up
```

This:

1. checks Docker Engine 28+ and the Compose plugin;
2. creates `.env` from `.env.example` if it does not exist, replacing every `change-me` with a random 48-character
   hex value, and makes it readable only by you (`chmod 600`);
3. warns loudly if `BIND_ADDRESS` is anything other than `127.0.0.1` or `localhost`;
4. stops if port 8680 or 8690 is already taken by something else;
5. builds the images and starts the project `nexamart2-nosqli-range`;
6. waits until NexaMart2 and the academy answer, then prints the URLs.

The first build takes several minutes. When the containers are up, the validator prepares the **live store**
first and then the **22 lab databases in the background** (MongoDB database, accounts, validators, indexes and
seed for each, plus their Redis namespaces and the CouchDB Seller Hub databases). Lab cards in the academy show
**Preparing** until their instance is ready; you can start with any lab that already shows its normal status.

| Interface | URL |
|---|---|
| NexaMart2 (business application) | http://127.0.0.1:8680 |
| NoSQLi Range academy (training dashboard) | http://127.0.0.1:8690 |

Open the academy, choose a lab and press **Launch lab**.

## Accounts

All accounts and data are synthetic. Each lab page lists the accounts it needs; the academy's **Accounts** page
lists them all.

| Account | Password | Sign in at | Who |
|---|---|---|---|
| `jordan.blake@example.net` | `Jordan-Shops-2026` | `/account/login` | Customer (EU), customer reference `C-104233` |
| `sam.ortiz` | `Support-Desk-2026` | `/admin/login` | Support agent, region EU |
| `lee.nakamura` | `Flagship-Store-2026` | `/admin/login` | Store manager, S-01 Downtown Flagship |
| `noor.haddad` | `Insights-2026` | `/admin/login` | Analyst |
| `partners@trailhead-media.example` | `Trailhead-2026` | `/account/login` | Affiliate partner (Trailhead Media) |
| `seller@copperleaf.example` | `Copperleaf-2026` | `/account/login` | Seller S-1043, Copperleaf Home (Seller Hub at `/seller`) |

The administrator's password, the staff coupon, the corporate gift card, the target licence key, the POS PIN,
Margaret Ellison-Vance's account number and the seller API key are random and change on every reset. Mail that
NexaMart2 sends to the addresses above (sign-in codes, reset links) appears on the academy's **Mailbox** page.

## Commands

| Command | What it does |
|---|---|
| `./nexamart2 up` | Build and start the range, then print the URLs |
| `./nexamart2 stop` | Stop the containers and keep them and their data |
| `./nexamart2 down` | Stop and remove containers, networks, volumes and the range's images; `.env` is kept |
| `./nexamart2 status` | `docker compose ps` and the URLs |
| `./nexamart2 logs [service]` | Follow the logs of every service or of one: `gateway`, `shop`, `shop-secure`, `academy`, `validator`, `mongo`, `redis-search`, `redis-drops`, `docstore` |
| `./nexamart2 test [pytest args]` | Run every test suite in a separate, throwaway copy of the range (project `nexamart2-nosqli-test`, subnets `172.30.66–69.0/24`, random loopback ports), removed afterwards |
| `./nexamart2 reset [<LAB-ID>]` | Restore one lab (for example `./nexamart2 reset OPR-01`) or, without an id, every lab and the live store. Academy progress is kept. The range must be running |

The academy offers the same resets: **Reset lab** on each lab page and **Reset all labs** on the Progress page. **Reset all progress** on the Progress page clears your hints, solutions viewed and solved
marks.

## Settings (`.env`)

`.env` is created from `.env.example` and is git-ignored. Change it only while the range is down.

| Setting | Default | Meaning |
|---|---|---|
| `BIND_ADDRESS` | `127.0.0.1` | Address the gateway publishes on. **Keep `127.0.0.1`.** |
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
