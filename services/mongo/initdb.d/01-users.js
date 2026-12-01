// Runs once, when the data volume is first created (mongo image's docker-entrypoint-initdb.d).
// Creates the validator's provisioning account. Lab and live-store accounts are created by the validator.
const admin = db.getSiblingDB('admin');
admin.createRole({
  role: 'nm2Watchdog',
  privileges: [{ resource: { cluster: true }, actions: ['inprog', 'killop'] }],
  roles: [],
});
admin.createUser({
  user: 'nm2_provisioner',
  pwd: process.env.MONGO_PROVISIONER_PASSWORD,
  roles: [
    { role: 'userAdminAnyDatabase', db: 'admin' },
    { role: 'readWriteAnyDatabase', db: 'admin' },
    { role: 'dbAdminAnyDatabase', db: 'admin' },
    { role: 'clusterMonitor', db: 'admin' },
    { role: 'nm2Watchdog', db: 'admin' },
  ],
});
print('nm2_provisioner created');
