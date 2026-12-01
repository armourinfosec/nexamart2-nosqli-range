// NexaMart2 NoSQLi Range: M1 engine probe for MongoDB 8.0.38 (run by run_mongo.sh, offline, throwaway container).
// Answers the PLAN.md M1 questions from the real engine. Output: one "key => value" line per question.
const out = (k, v) => print(k + ' => ' + (typeof v === 'string' ? v : EJSON.stringify(v)));
const t = (fn) => { const s = Date.now(); let r; try { r = fn(); } catch (e) { r = 'ERR ' + (e.codeName || '') + ': ' + e.message; } return { ms: Date.now() - s, r }; };

out('version', db.version());
const shop = db.getSiblingDB('nm2_lab_probe');
shop.dropDatabase();
shop.users.insertMany([
  { _id: 1, username: 'administrator', roles: ['administrator'], email: 'Admin@Nexamart2.example', recovery: { token: 'k3x9q' }, pos: { pin: '481236' } },
  { _id: 2, username: 'casey', roles: ['customer'], email: 'casey@example.test', digest: 'def' },
  { _id: 3, username: 'nopw', roles: ['customer'], email: 'nopw@example.test' },
]);
shop.orders.insertMany([{ _id: 1, store: 'S1', total: 10 }, { _id: 2, store: 'S2', total: 99 }]);

// operator semantics
out('ne_null_excludes_missing', shop.users.find({ 'recovery.token': { $ne: null } }).toArray().map(d => d._id));
out('ne_empty_includes_missing', shop.users.find({ 'recovery.token': { $ne: '' } }).toArray().map(d => d._id));
out('implicit_regex_value_matches', shop.users.find({ username: /^adm/ }).toArray().map(d => d._id));
out('eq_regex_value_is_literal', shop.users.find({ username: { $eq: /^adm/ } }).toArray().map(d => d._id));
out('exists_string_true', t(() => shop.users.find({ digest: { $exists: 'true' } }).toArray().map(d => d._id)));

// server-side JavaScript
out('where_works', t(() => shop.users.find({ $where: "this.email.toLowerCase() == 'admin@nexamart2.example'" }).toArray().map(d => d._id)));
out('where_db_object', t(() => shop.users.find({ $where: 'db.users.findOne() != null' }).toArray().length));
out('where_sleep_1500_one_doc', t(() => shop.users.find({ _id: 1, $where: 'sleep(1500) || true' }).toArray().length));
out('where_sleep_10000_maxTimeMS_2000', t(() => shop.users.find({ _id: 1, $where: 'sleep(10000) || true' }).maxTimeMS(2000).toArray().length));
out('where_sleep_every_doc_maxTimeMS_2000', t(() => shop.users.find({ $where: 'sleep(1500) || true' }).maxTimeMS(2000).toArray().length));
out('where_charAt_oracle', t(() => shop.users.find({ $where: "this.username == 'administrator' && this.pos.pin.charAt(0) == '4'" }).toArray().length));
out('where_unguarded_property_throws', t(() => shop.users.find({ $where: "this.pos.pin == '1'" }).toArray().length));
out('expr_function', t(() => shop.users.find({ $expr: { $function: { body: 'function(t){return !!t}', args: ['$recovery.token'], lang: 'js' } } }).toArray().map(d => d._id)));
out('accumulator', t(() => shop.orders.aggregate([{ $group: { _id: null, s: { $accumulator: { init: 'function(){return 0}', accumulate: 'function(s,v){return s+v}', accumulateArgs: ['$total'], merge: 'function(a,b){return a+b}', lang: 'js' } } } }]).toArray()));
out('where_in_aggregate_match', t(() => shop.orders.aggregate([{ $match: { $where: 'true' } }]).toArray().length));

// aggregation semantics
out('group_by_dollar_ROOT', t(() => shop.orders.aggregate([{ $group: { _id: '$' + '$ROOT', n: { $sum: 1 } } }, { $sort: { '_id._id': 1 } }, { $limit: 1 }]).toArray()));
out('unionWith_same_db', t(() => shop.orders.aggregate([{ $unionWith: { coll: 'users', pipeline: [{ $match: { roles: 'administrator' } }, { $project: { username: 1 } }] } }]).toArray().length));

// schema validation applies to $out
shop.createCollection('validated', { validator: { $jsonSchema: { bsonType: 'object', required: ['code'], properties: { code: { bsonType: 'string' } } } }, validationAction: 'error' });
out('jsonSchema_rejects_object', t(() => shop.validated.insertOne({ code: { $ne: 1 } })));
out('out_respects_validation', t(() => shop.orders.aggregate([{ $out: 'validated' }]).toArray()));

// least-privilege users for run 2
const admin = db.getSiblingDB('admin');
admin.createUser({ user: 'probe_lab', pwd: 'pw', roles: [{ role: 'readWrite', db: 'nm2_lab_probe' }] });
shop.createRole({ role: 'analyticsRead', privileges: [{ resource: { db: 'nm2_lab_probe', collection: 'orders' }, actions: ['find'] }], roles: [] });
admin.createUser({ user: 'probe_analytics', pwd: 'pw', roles: [{ role: 'analyticsRead', db: 'nm2_lab_probe' }] });
db.getSiblingDB('nm2_other').secrets.insertOne({ k: 'other-db-secret' });
print('setup done');
