// Run 2 of the MongoDB probe: authorisation on, connected as a least-privilege lab account.
const out = (k, v) => print(k + ' => ' + (typeof v === 'string' ? v : EJSON.stringify(v)));
const t = (fn) => { const s = Date.now(); let r; try { r = fn(); } catch (e) { r = 'ERR ' + (e.codeName || '') + ': ' + e.message; } return { ms: Date.now() - s, r }; };
const shop = db.getSiblingDB('nm2_lab_probe');
const who = db.runCommand({ connectionStatus: 1 }).authInfo.authenticatedUsers.map(u => u.user).join(',');
out('user', who);
out('reads_own_db', t(() => shop.users.countDocuments()));
out('reads_other_db', t(() => db.getSiblingDB('nm2_other').secrets.findOne()));
out('unionWith_other_db', t(() => shop.orders.aggregate([{ $unionWith: { db: 'nm2_other', coll: 'secrets' } }]).toArray().length));
out('lookup_other_db', t(() => shop.orders.aggregate([{ $lookup: { from: { db: 'nm2_other', coll: 'secrets' }, pipeline: [], as: 'x' } }]).toArray().length));
out('out_other_db', t(() => shop.orders.aggregate([{ $out: { db: 'nm2_other', coll: 'pwn' } }]).toArray()));
out('merge_other_db', t(() => shop.orders.aggregate([{ $merge: { into: { db: 'nm2_other', coll: 'pwn2' } } }]).toArray()));
out('unionWith_users_same_db', t(() => shop.orders.aggregate([{ $unionWith: { coll: 'users' } }]).toArray().length));
out('where_sleep_as_lab_user', t(() => shop.users.find({ _id: 1, $where: 'sleep(300) || true' }).toArray().length));
