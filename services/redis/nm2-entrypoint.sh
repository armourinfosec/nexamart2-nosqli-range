#!/bin/sh
# Writes the ACL file to tmpfs from the environment, then starts Redis through the official entrypoint
# (which adds --loadmodule for every bundled module). The default user is disabled; the validator creates
# the shop's and each lab's accounts at run time.
set -eu
umask 077
cat > /tmp/users.acl <<EOF
user default off
user validator on >${REDIS_ADMIN_PASSWORD} ~* &* +@all
EOF
exec docker-entrypoint.sh redis-server /usr/local/etc/redis/redis.conf --aclfile /tmp/users.acl
