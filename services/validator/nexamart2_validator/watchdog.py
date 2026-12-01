"""Background loops (PLAN.md §6): kill runaway lab queries, recover Redis after a stuck Lua script or a restart."""
from __future__ import annotations

import logging
import threading
import time

import redis as redislib

log = logging.getLogger("nexamart2.watchdog")


def mongo_watchdog(prov, kill_after_s: int) -> None:
    admin = prov.mongo.admin
    while True:
        try:
            ops = admin.command({"currentOp": 1, "active": True, "secs_running": {"$gte": kill_after_s},
                                 "op": {"$in": ["query", "getmore", "command"]}})
            for op in ops.get("inprog", []):
                ns = str(op.get("ns", ""))
                user = ",".join(u.get("user", "") for u in op.get("effectiveUsers", []) or [])
                if (ns.startswith("nm2_lab_") or ns.startswith("nm2_live.")) and "nm2_provisioner" not in user \
                        and int(op.get("secs_running", 0)) >= kill_after_s:
                    admin.command("killOp", op=op["opid"])
                    log.warning("killed long-running operation on %s after %ss", ns, op.get("secs_running"))
        except Exception:  # noqa: BLE001
            pass
        time.sleep(5)


def redis_watchdog(prov) -> None:
    busy_since: float | None = None
    last_heal = 0.0
    while True:
        try:
            prov.ensure_search()
            prov.ensure_drops()
            if time.time() - last_heal > 30:
                last_heal = time.time()
                prov.heal()
            if prov.drops is not None:
                try:
                    prov.drops.ping()
                    busy_since = None
                except redislib.exceptions.BusyLoadingError:
                    pass
                except redislib.exceptions.ResponseError as e:
                    if "BUSY" in str(e):
                        busy_since = busy_since or time.time()
                        if time.time() - busy_since >= 2:
                            try:
                                prov.drops.execute_command("SCRIPT", "KILL")
                                log.warning("killed a long-running Lua script on redis-drops")
                            except redislib.exceptions.ResponseError as e2:
                                if "UNKILLABLE" in str(e2):
                                    log.warning("Lua script already wrote; restarting redis-drops")
                                    try:
                                        prov.drops.execute_command("SHUTDOWN", "NOSAVE")
                                    except Exception:  # noqa: BLE001 - the connection drops on shutdown
                                        pass
        except Exception:  # noqa: BLE001
            pass
        time.sleep(3)


def start(prov, kill_after_s: int) -> None:
    for target, args in ((mongo_watchdog, (prov, kill_after_s)), (redis_watchdog, (prov,))):
        threading.Thread(target=target, args=args, daemon=True, name=target.__name__).start()
