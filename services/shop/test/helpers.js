'use strict';
// A fake database that records every query instead of running it (unit tests run with no network at all).
function fakeDb(result = null) {
  const calls = [];
  const cursor = (rows) => ({ sort() { return this; }, limit() { return this; }, skip() { return this; }, project() { return this; }, toArray: async () => rows });
  const collection = (name) => ({
    findOne: async (filter, opts) => { calls.push({ name, op: 'findOne', filter, opts }); return result; },
    find: (filter, opts) => { calls.push({ name, op: 'find', filter, opts }); return cursor(result ? [result] : []); },
    countDocuments: async (filter, opts) => { calls.push({ name, op: 'count', filter, opts }); return result ? 1 : 0; },
    aggregate: (pipeline, opts) => { calls.push({ name, op: 'aggregate', pipeline, opts }); return cursor([]); },
    findOneAndUpdate: async (filter, update, opts) => { calls.push({ name, op: 'findOneAndUpdate', filter, update, opts }); return result; },
    updateOne: async (filter, update) => { calls.push({ name, op: 'updateOne', filter, update }); return {}; },
    insertOne: async (doc) => { calls.push({ name, op: 'insertOne', doc }); return { insertedId: doc._id }; },
    deleteOne: async (filter) => { calls.push({ name, op: 'deleteOne', filter }); return {}; },
    deleteMany: async (filter) => { calls.push({ name, op: 'deleteMany', filter }); return {}; },
    distinct: async () => ['Aurion', 'Lumen & Oak'],
  });
  return { collection, calls };
}

module.exports = { fakeDb };
