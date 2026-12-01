# MongoDB 8.0.38 for NexaMart2. Server-side JavaScript stays enabled (three labs use $where; it is deprecated in
# 8.0 but still runs, see docs/mongodb-query-model.md). The JavaScript JIT is disabled on the command line.
# The init script creates the validator's provisioning account; every other account is created per lab.
FROM mongo:8.0.38
COPY services/mongo/initdb.d/ /docker-entrypoint-initdb.d/
