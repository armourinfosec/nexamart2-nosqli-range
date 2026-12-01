"""Training state in MongoDB (`nm2_training`), readable only by the validator's account.

lab_state     one document per lab instance (and LIVE): generation, status, targets, secrets, connection, solved
progress      the learner's progress (started, hints revealed, solution viewed, solved); survives lab resets
activity      capped feed shown on lab pages and the Progress page
observations  capped log of what the shops reported (no request input text is ever stored)
tickets       launch-ticket nonces (TTL)
meta          the running lab and other single values
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

from pymongo import ASCENDING, DESCENDING, ReturnDocument
from pymongo.errors import CollectionInvalid


def now() -> datetime:
    return datetime.now(timezone.utc)


class State:
    def __init__(self, client):
        self.db = client["nm2_training"]
        self._ensure()

    def _ensure(self) -> None:
        names = set(self.db.list_collection_names())
        for name, size in (("activity", 5 * 1024 * 1024), ("observations", 10 * 1024 * 1024)):
            if name not in names:
                try:
                    self.db.create_collection(name, capped=True, size=size)
                except CollectionInvalid:
                    pass
        self.db.tickets.create_index([("expiresAt", ASCENDING)], expireAfterSeconds=0)
        self.db.activity.create_index([("lab", ASCENDING), ("at", DESCENDING)])

    # ------------------------------------------------------------------ lab instances
    def get(self, lab: str) -> dict | None:
        return self.db.lab_state.find_one({"_id": lab})

    def all(self) -> list[dict]:
        return list(self.db.lab_state.find({}, {"connection": 0}))

    def set_preparing(self, lab: str) -> int:
        doc = self.db.lab_state.find_one_and_update(
            {"_id": lab}, {"$inc": {"generation": 1}, "$set": {"status": "preparing", "solved": False, "preparingSince": now(),
                                                              "solvedAt": None, "evidence": [], "error": None}},
            upsert=True, return_document=ReturnDocument.AFTER)
        return int(doc["generation"])

    def set_ready(self, lab: str, generation: int, targets: dict, secrets_: dict, facts: dict, connection: dict) -> None:
        self.db.lab_state.update_one({"_id": lab, "generation": generation}, {"$set": {
            "status": "ready", "targets": targets, "secrets": secrets_, "facts": facts, "connection": connection,
            "resetAt": now()}})

    def set_error(self, lab: str, message: str) -> None:
        self.db.lab_state.update_one({"_id": lab}, {"$set": {"status": "error", "error": message[:500]}})

    def mark_solved(self, lab: str, generation: int, evidence: str) -> bool:
        res = self.db.lab_state.update_one(
            {"_id": lab, "generation": generation, "solved": False},
            {"$set": {"solved": True, "solvedAt": now()}, "$push": {"evidence": {"at": now(), "text": evidence}}})
        if res.modified_count:
            self.db.progress.update_one({"_id": lab}, {"$set": {"solved": True}, "$setOnInsert": {"firstSolvedAt": now()},
                                                       "$max": {"lastSolvedAt": now()}}, upsert=True)
            self.activity(lab, generation, "solved", evidence)
            return True
        return False

    def set_mode(self, lab: str, mode: str) -> None:
        self.db.lab_state.update_one({"_id": lab}, {"$set": {"lastMode": mode, "lastLaunchAt": now()}})
        self.db.meta.update_one({"_id": "running"}, {"$set": {"lab": lab, "mode": mode, "at": now()}}, upsert=True)

    def running(self) -> dict | None:
        return self.db.meta.find_one({"_id": "running"})

    def clear_running(self) -> None:
        self.db.meta.delete_one({"_id": "running"})

    # ------------------------------------------------------------------ tickets
    def save_nonce(self, nonce: str, lab: str, generation: int, mode: str) -> None:
        self.db.tickets.insert_one({"_id": nonce, "lab": lab, "generation": generation, "mode": mode, "used": False,
                                    "expiresAt": now() + timedelta(seconds=600)})

    def use_nonce(self, nonce: str) -> dict | None:
        return self.db.tickets.find_one_and_update({"_id": nonce, "used": False}, {"$set": {"used": True}})

    # ------------------------------------------------------------------ progress
    def progress(self) -> dict:
        return {d["_id"]: d for d in self.db.progress.find()}

    def progress_event(self, lab: str, event: str, index: int | None = None) -> None:
        if event == "started":
            self.db.progress.update_one({"_id": lab}, {"$setOnInsert": {"startedAt": now()}, "$set": {"started": True}}, upsert=True)
        elif event == "hint":
            self.db.progress.update_one({"_id": lab}, {"$max": {"hintsRevealed": int(index or 0)}, "$set": {"started": True}}, upsert=True)
        elif event == "solution":
            self.db.progress.update_one({"_id": lab}, {"$set": {"solutionViewed": True, "started": True}}, upsert=True)

    def clear_progress(self) -> None:
        self.db.progress.delete_many({})
        self.db.lab_state.update_many({}, {"$set": {"solved": False, "solvedAt": None, "evidence": []}})

    # ------------------------------------------------------------------ activity and observations
    def activity(self, lab: str, generation: int, kind: str, message: str) -> None:
        self.db.activity.insert_one({"lab": lab, "generation": generation, "kind": kind, "message": message[:300], "at": now()})

    def recent_activity(self, lab: str | None = None, limit: int = 30) -> list[dict]:
        q = {"lab": lab} if lab else {}
        return list(self.db.activity.find(q, {"_id": 0}).sort("$natural", -1).limit(limit))

    def observation(self, doc: dict) -> None:
        self.db.observations.insert_one({**doc, "at": now()})

    def observations(self, lab: str, generation: int | None = None, limit: int = 200) -> list[dict]:
        q = {"lab": lab}
        if generation is not None:
            q["generation"] = generation
        return list(self.db.observations.find(q, {"_id": 0}).sort("$natural", -1).limit(limit))
