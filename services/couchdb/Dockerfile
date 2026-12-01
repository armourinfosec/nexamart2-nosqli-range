# CouchDB 3.5.3 for the NexaMart2 Seller Hub. The Fauxton web UI is deleted, so the image has no admin UI at
# all (the stock image serves it at /_utils). Every request needs a valid user, except /_up for health checks.
FROM couchdb:3.5.3
RUN rm -rf /opt/couchdb/share/www
COPY services/couchdb/local.ini /opt/couchdb/etc/local.d/10-nexamart2.ini
