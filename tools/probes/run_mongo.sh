#!/bin/bash
# M1 probe for MongoDB 8.0.38. Usage (from app/):
#   docker run --rm --network none -v "$PWD/tools/probes:/probe:ro" mongo:8.0.38 bash /probe/run_mongo.sh
set -u
mongod --fork --logpath /tmp/m1.log --bind_ip 127.0.0.1 --dbpath /data/db >/dev/null
mongosh --quiet /probe/mongo_probe.js
mongod --shutdown --dbpath /data/db >/dev/null 2>&1; sleep 1
mongod --fork --logpath /tmp/m2.log --bind_ip 127.0.0.1 --dbpath /data/db --auth >/dev/null
for u in probe_lab probe_analytics; do
  mongosh --quiet -u "$u" -p pw --authenticationDatabase admin nm2_lab_probe /probe/mongo_probe_auth.js
done
echo "deprecation_log_lines => $(grep -ohE '\$(where|function|accumulator) is deprecated' /tmp/m1.log /tmp/m2.log | sort | uniq -c | tr '\n' ';')"
mongod --shutdown --dbpath /data/db >/dev/null 2>&1; sleep 1
mongod --fork --logpath /tmp/m3.log --bind_ip 127.0.0.1 --dbpath /data/db --noscripting >/dev/null
echo "noscripting_where => $(mongosh --quiet --eval 'try{print(db.getSiblingDB("nm2_lab_probe").users.find({$where:"true"}).toArray().length)}catch(e){print("ERR "+e.codeName)}')"
mongod --shutdown --dbpath /data/db >/dev/null 2>&1
