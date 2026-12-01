#!/bin/sh
# M1 probe for CouchDB 3.5.3 (duplicate query parameters, collation, partitions, Mango). Usage (from app/):
#   docker run --rm --network none -e COUCHDB_USER=admin -e COUCHDB_PASSWORD=probe-pw \
#     -v "$PWD/tools/probes:/probe:ro" couchdb:3.5.3 sh /probe/run_couch.sh
/docker-entrypoint.sh /opt/couchdb/bin/couchdb >/tmp/couch.log 2>&1 &
U=http://admin:probe-pw@127.0.0.1:5984
for i in $(seq 1 60); do curl -fs $U/_up >/dev/null 2>&1 && break; sleep 1; done
say() { printf '%s => ' "$1"; shift; "$@" 2>&1 | tr -d '\n' | cut -c1-900; echo; }
c() { curl -s -g "$@"; }
c -X PUT $U/_users >/dev/null; c -X PUT $U/_replicator >/dev/null
say version c $U/
say create_partitioned c -X PUT "$U/sh?partitioned=true"
for s in S-1001 S-1043 S-1187; do
  for p in 2026-01 2026-03 2026-06 2026-09; do
    c -X PUT "$U/sh/$s:st-$p" -H 'Content-Type: application/json' -d "{\"type\":\"statement\",\"seller_id\":\"$s\",\"period\":\"$p\",\"net\":100}" >/dev/null
    c -X PUT "$U/sh/$s:po-$p" -H 'Content-Type: application/json' -d "{\"type\":\"payout\",\"seller_id\":\"$s\",\"period\":\"$p\",\"amount\":250,\"status\":\"paid\",\"bank_last4\":\"4242\"}" >/dev/null
  done
done
c -X PUT $U/sh/_design/settlements -H 'Content-Type: application/json' -d '{"options":{"partitioned":false},"views":{"by_seller_period":{"map":"function(d){ if(d.type===\"statement\") emit([d.seller_id,d.period], d.net); }"}}}' >/dev/null
c -X PUT $U/sh/_design/statements -H 'Content-Type: application/json' -d '{"options":{"partitioned":true},"views":{"by_period":{"map":"function(d){ if(d.type===\"statement\") emit(d.period, d.net); }"}}}' >/dev/null
V="$U/sh/_design/settlements/_view/by_seller_period"
rows() { c "$1" | grep -o '"id":"[^"]*"' | tr '\n' ' '; }
say benign_range rows "$V?startkey=%5B%22S-1043%22,%222026-01%22%5D&endkey=%5B%22S-1043%22,%222026-06%22%5D"
say dup_startkey_last_wins rows "$V?startkey=%5B%22S-1043%22,%222026-01%22%5D&startkey=%5B%22%22%5D&endkey=%5B%22S-1043%22,%222026-06%22%5D"
say dup_both_injected rows "$V?startkey=%5B%22S-1043%22,%222026-01%22%5D&startkey=%5B%22%22%5D&endkey=%5B%22S-1043%22,%222026-06%22%5D&endkey=%5B%7B%7D,%22%22%5D"
say raw_quotes_url rows "$V?include_docs=false&startkey=[\"S-1043\",\"2026-01\"]&startkey=[\"\"]&endkey=[\"S-1043\",\"2026-06\"]&endkey=[{},\"\"]"
say partition_view rows "$U/sh/_partition/S-1043/_design/statements/_view/by_period?startkey=%222026-01%22&endkey=%222026-06%22"
say partition_view_extra_param rows "$U/sh/_partition/S-1043/_design/statements/_view/by_period?startkey=%222026-01%22&startkey=%22%22&endkey=%7B%7D"
say mango_override c -X POST $U/sh/_find -H 'Content-Type: application/json' -d '{"selector":{"type":"payout","seller_id":{"$gt":null},"status":"paid"},"fields":["_id","seller_id"],"limit":50}'
say mango_default_limit c -X POST $U/sh/_find -H 'Content-Type: application/json' -d '{"selector":{"type":{"$gt":null}},"fields":["_id"]}'
say mango_partition_scope c -X POST $U/sh/_partition/S-1043/_find -H 'Content-Type: application/json' -d '{"selector":{"type":"payout","seller_id":{"$gt":null}},"fields":["_id","seller_id"]}'
say mango_regex c -X POST $U/sh/_find -H 'Content-Type: application/json' -d '{"selector":{"seller_id":{"$regex":"^S-11"}},"fields":["_id"]}'
# member-only database security
c -X PUT $U/_users/org.couchdb.user:seller_cdb -H 'Content-Type: application/json' -d '{"name":"seller_cdb","password":"pw","roles":[],"type":"user"}' >/dev/null
c -X PUT $U/sh/_security -H 'Content-Type: application/json' -d '{"admins":{"names":[],"roles":[]},"members":{"names":["seller_cdb"],"roles":[]}}' >/dev/null
c -X PUT "$U/other" >/dev/null
c -X PUT $U/other/_security -H 'Content-Type: application/json' -d '{"admins":{"names":[],"roles":[]},"members":{"names":["nobody"],"roles":[]}}' >/dev/null
say member_reads_own c http://seller_cdb:pw@127.0.0.1:5984/sh/S-1043:po-2026-01
say member_reads_other_db c http://seller_cdb:pw@127.0.0.1:5984/other/_all_docs
say member_design_write c -X PUT http://seller_cdb:pw@127.0.0.1:5984/sh/_design/x -H 'Content-Type: application/json' -d '{"views":{}}'
say fauxton c -o /dev/null -w '%{http_code}' $U/_utils/
