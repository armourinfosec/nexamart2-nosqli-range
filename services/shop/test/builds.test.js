'use strict';
// The secure build never loads the vulnerable modules; the vulnerable modules pass operator objects through
// unchanged (they are the deliberate flaws, PLAN.md §5).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { fakeDb } = require('./helpers');

const root = path.join(__dirname, '..');

function loaded(build) {
  const out = execFileSync(process.execPath, ['-e', `
    require('./src/dispatch'); require('./src/features/account'); require('./src/features/admin');
    console.log(JSON.stringify(require('./src/dispatch').vulnerableModulesLoaded().length));`],
  { cwd: root, env: { ...process.env, NEXAMART2_BUILD: build } });
  return Number(out.toString().trim());
}

test('the secure build does not load src/vulnerable/', () => {
  assert.equal(loaded('secure'), 0);
  assert.ok(loaded('vulnerable') >= 71);
});

test('dispatch() only returns a vulnerable implementation for the bound lab in vulnerable mode', () => {
  process.env.NEXAMART2_BUILD = 'vulnerable';
  const { vuln } = require('../src/dispatch');
  assert.ok(vuln({ binding: { lab: 'OPR-01', mode: 'vulnerable' } }, 'OPR-01'));
  assert.equal(vuln({ binding: { lab: 'OPR-01', mode: 'secure' } }, 'OPR-01'), null);
  assert.equal(vuln({ binding: { lab: 'OPR-02', mode: 'vulnerable' } }, 'OPR-01'), null);
  assert.equal(vuln({ binding: null }, 'OPR-01'), null);
});

test('vulnerable modules pass operator objects into the query unchanged (the deliberate flaw)', async () => {
  const V = require('../src/vulnerable');
  const db = fakeDb();
  await V['OPR-01'].trackOrder(db, { order: 'NM2-118042', email: { $ne: 'x' } }, {});
  assert.deepEqual(db.calls[0].filter, { orderNumber: 'NM2-118042', 'billing.email': { $ne: 'x' } });
  await V['BOOL-02'].emailTaken(db, { email: "x' || 'a'=='a" }, {});
  assert.equal(db.calls[1].filter.$where, "this.email.toLowerCase() == 'x' || 'a'=='a'.toLowerCase()");
  await V['AGG-02'].salesReport(db, 'S-01', { from: 1, to: 2 }, { groupBy: '$ROOT' }, {});
  assert.equal(db.calls[2].pipeline[1].$group._id, '$$ROOT');
  const tpl = await V['SEC-02'].recommendations(db, { favouriteCategory: 'kitchen', favouriteBrand: '", "audience": "trade", "brand": {"$ne": ""}, "status": "published' }, {});
  assert.deepEqual(db.calls[3].filter, { status: 'published', audience: 'trade', categoryId: 'kitchen', brand: { $ne: '' } });
  assert.deepEqual(tpl, []);
  const body = '{"email": "m@example.org", "accountNumber": {"$regularExpression": {"pattern": ".*", "options": ""}}}';
  await V['MDB-01'].verifyBuyer(db, body, {});
  assert.equal(db.calls[4].filter.accountNumber._bsontype, 'BSONRegExp');
});

test('every vulnerable module that runs $where says so and runs inside the JavaScript query limit', () => {
  const dir = path.join(root, 'src', 'vulnerable');
  const fs = require('node:fs');
  const features = fs.readdirSync(path.join(root, 'src', 'features')).filter((f) => f.endsWith('.js'))
    .map((f) => fs.readFileSync(path.join(root, 'src', 'features', f), 'utf8')).join('\n');
  const found = [];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.js') && f !== 'index.js')) {
    const mod = require(path.join(dir, file));
    const runners = Object.entries(mod).filter(([, fn]) => typeof fn === 'function' && fn.toString().includes('$where'));
    if (!runners.length) continue;
    found.push(file);
    assert.equal(mod.usesServerSideJs, true, `${file} runs $where: export usesServerSideJs: true`);
    for (const [name] of runners) {
      assert.match(features, new RegExp(`withJsSlot\\(req, \\(\\) => v\\.${name}\\(`), `${file}: call ${name} through withJsSlot`);
    }
  }
  assert.ok(found.length >= 5, found.join(', '));
});
