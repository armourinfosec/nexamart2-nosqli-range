# Redis 8.2.11 (official image, not redistributed by this repository; licence: RSALv2 / SSPLv1 / AGPLv3).
# The official entrypoint loads every bundled module (Query Engine, JSON, Bloom, TimeSeries).
# Used twice: redis-search (instant search, RED-01) and redis-drops (limited releases, RED-02).
FROM redis:8.2.11-alpine
COPY services/redis/redis.conf /usr/local/etc/redis/redis.conf
COPY services/redis/nm2-entrypoint.sh /usr/local/bin/nm2-entrypoint.sh
ENTRYPOINT ["/bin/sh", "/usr/local/bin/nm2-entrypoint.sh"]
