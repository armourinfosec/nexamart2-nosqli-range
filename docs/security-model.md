# Security model

NexaMart2 NoSQLi Range is **intentionally vulnerable**. Twenty-two features of the NexaMart2 shop can be exploited
on purpose. This page describes how the range keeps those flaws contained on your own machine, and what it does
not protect against.

## Exposure

* **Loopback by default.** The `gateway` service is the only container that publishes ports: `127.0.0.1:8680`
  (shop) and `127.0.0.1:8690` (academy), from `${BIND_ADDRESS:-127.0.0.1}`. `./nexamart2 up` always publishes on
  `127.0.0.1` and warns if `.env` sets another `BIND_ADDRESS`. `tools/verify_compose.py`, the first suite in
  `./nexamart2 test`, fails on any other published port or binding.
* **Another address only when asked, for one run.** `./nexamart2 up 192.168.1.7` publishes the same two ports on
  that address instead, so the range can be reached from a trusted, isolated lab network. The launcher accepts only
  an IPv4 address that is on one of this machine's interfaces and refuses `0.0.0.0`, hostnames and anything else
  before starting anything. It prints a warning, never writes the address to a file, and `./nexamart2 up` without
  an address puts the range back on `127.0.0.1`. Every machine that can reach that address can then use every flaw.
* **No database ports are published**, not even on loopback. MongoDB, Redis and CouchDB listen only on the
  internal `data` network.
* **No admin interfaces.** CouchDB's stock image serves the Fauxton web UI at `/_utils` (HTTP 200 in the M1 probe);
  the range's image deletes `/opt/couchdb/share/www`, and the compose check verifies it is absent. The gateway
  proxies only the shop and the academy, and answers 404 for `/internal/` on both ports.

## Networks

| Network | Internal | Bridge gateway | Members |
|---|---|---|---|
| `edge` (172.30.60.0/24) | no (needed to publish) | IP masquerading off | gateway |
| `front` (172.30.61.0/24) | yes | isolated | gateway, shop, shop-secure, academy |
| `core` (172.30.62.0/24) | yes | isolated | shop, shop-secure, academy, validator |
| `data` (172.30.63.0/24) | yes | isolated | shop, shop-secure, validator, mongo, redis-search, redis-drops, docstore |

`internal: true` plus `com.docker.network.bridge.gateway_mode_ipv4: isolated` (Docker Engine 28 or newer) leaves
the bridge without a host address. Containers cannot reach the internet, the host, services listening on the host,
cloud metadata (`169.254.169.254`) or outside DNS. Both shop builds report this themselves
(`/internal/selfcheck`, a token-protected control endpoint). The isolation suite and `main.py --self-test` assert
that every probe is `unreachable`. No service uses `network_mode: host`, nothing is bind-mounted from the host,
and no container gets the Docker socket.

## Least privilege inside the engines

| Engine | Boundary | Evidence |
|---|---|---|
| MongoDB | One database and one `readWrite` account per lab instance (`lab_<lab>`), new password on every reset. Ground truth lives in `nm2_training`, readable only by the validator. AGG-03's patched build queries through a `find`-only role on three collections. | M1 probe: reading another database, and `$out`/`$merge` into it, are `Unauthorized`; cross-database `$unionWith`/`$lookup` are refused; the analytics role gets `Unauthorized` for `$unionWith` into `users`. |
| Redis | The default user is disabled. Each lab has its own key namespace and ACL users: `drops_<lab>` (`~nm2:<lab>:*`, `+@read +@write +@scripting -@admin -@dangerous -function`) and `drops_<lab>_s` for the patched build (`+fcall`, `-eval -evalsha`). The search user can read and search, not write. | Probe: ACL key patterns apply inside Lua (`No permissions to access a key`); the secure user gets `NOPERM` for `EVAL`; the search user gets `NOPERM` for `HSET`. |
| CouchDB | `require_valid_user = true`. Each CDB lab's database has one member account; the live store has another. | Probe: a member cannot read another database (`forbidden`) or write design documents. |

## Bounded execution

| Bound | Value |
|---|---|
| `maxTimeMS` on every shop query against a lab database | 4000 ms (`LAB_MAX_QUERY_MS`). The probe shows it stops `sleep()` inside `$where` (10 s sleep ended at 2002 ms with a 2000 ms cap). |
| Concurrent `$where` queries per session | 2 (`LAB_MAX_JS_QUERIES`), then HTTP 429 |
| Validator watchdog | every 5 s; kills lab operations running ≥ 10 s |
| Redis Lua | `busy-reply-threshold 1000`; the watchdog sends `SCRIPT KILL` after 2 s, or `SHUTDOWN NOSAVE` if the script already wrote. The container restarts empty and the validator reseeds every drop namespace. |
| Gateway | `proxy_read_timeout` 20 s (shop), body limit 256 KB |

## Containers

Every service drops all capabilities and sets `no-new-privileges`, `init: true`, a memory limit, a CPU limit and a
PID limit. The gateway, both shops, the academy and the validator run as non-root (uid 101 or 10001) with a
read-only root filesystem and tmpfs for `/tmp`. The database engines run as their images' own non-root users.

| Service | Memory | PIDs |
|---|---|---|
| mongo | 1536 MB (WiredTiger cache 0.25 GB, nofile 64000) | 512 |
| shop, shop-secure | 256 MB each | 128 |
| validator | 256 MB | 64 |
| academy | 192 MB | 128 |
| docstore | 384 MB | 256 |
| redis-search, redis-drops | 64 MB each | 32 |
| gateway | 64 MB | 32 |

## Data and secrets

* All data is synthetic: invented names, `example.com/.net/.org` and `nexamart2.example` addresses,
  `+1-555-01xx` phone numbers, card brand plus four digits only. It is generated by
  `nexamart2_validator/seed.py` from a fixed seed.
* `.env` is created on first start from `.env.example` with random internal secrets, and is git-ignored.
* Every reset rotates the administrator's password, the staff coupon, the corporate gift card, the target licence
  key, the till PIN, the key-account number, the seller API key and every lab account password.
* The learner accounts' passwords (for example `Jordan-Shops-2026`) are published on purpose; they only work
  inside the range.

## Identification

The README, the launcher's output, the academy's warning bar and the containers' label
`org.nexamart2.purpose=intentionally-vulnerable-training` all identify the range as a training environment.
NexaMart2 itself plays a real shop, so it shows no training wording, hints, lab names or Armour Infosec branding.
The branding suite checks this in both builds. The one exception is the solve notification: the gateway adds a
same-origin script to NexaMart2's HTML pages that shows a small "Solve messages On | Off" pill on the app's first
launch in a browser only, until the learner picks On or Off in it, and, when a lab is solved, a toast and a banner. NexaMart2's own code and
Content-Security-Policy are unchanged.

## Known limits

* **The solve-notification switch has no authentication.** `POST /__solve/settings` on either port changes only
  whether solve messages show inside NexaMart2. It takes JSON only, so another site cannot flip it with a plain
  form, and it sets no cookie and no CORS header. Each open `/__solve/events` stream holds one academy thread: the
  gateway allows 20 per client address and the academy 32 of its 48, so streams cannot starve the pages.

* **Single-user design.** There is one learner per range. Anyone who can reach the published address
  (127.0.0.1:8680 by default) can use every flaw.
* **Server-side JavaScript is enabled** in MongoDB because BOOL-02, BLIND-02 and SEC-01 need `$where`. It is
  deprecated in MongoDB 8.0 but still executed. A learner can tie up one mongod thread for up to 4 s per request,
  two requests at a time.
* **Shared engines.** The labs share one MongoDB server, one Redis server for drops and one CouchDB server.
  Isolation between labs relies on per-lab accounts, not separate processes. A runaway Lua script stalls drops
  for every lab until the watchdog stops it.
* **Redis licence.** Redis 8 is distributed under RSALv2, SSPLv1 and AGPLv3. This repository references the
  official `redis:8.2.11-alpine` image and does not redistribute Redis; the licence applies to that image.
* **Not for shared or public networks.** Publishing on any address other than `127.0.0.1` exposes deliberately
  exploitable software to everything that can reach it. Use `./nexamart2 up <address>` only on a trusted, isolated
  lab network, and never edit `BIND_ADDRESS` in `.env`.

Stop and remove everything with `./nexamart2 down`: containers, networks, volumes and the range's images.
