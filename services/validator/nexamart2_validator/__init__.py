"""NexaMart2 NoSQLi Range validator: the single authority on lab state.

It provisions and resets every lab instance (MongoDB database, Redis namespace, CouchDB database), generates the
deterministic synthetic seed, rotates per-reset secrets, issues launch tickets, receives observations from both
shop builds and decides completion from observed behaviour, never from payload text.
"""
