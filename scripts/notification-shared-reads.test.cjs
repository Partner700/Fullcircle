const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../src/components/NotificationCenter.tsx'), 'utf8');
const start = source.indexOf('const notificationReads');
const end = source.indexOf('const DEVICE_NOTIFICATIONS_KEY');
assert.ok(start >= 0 && end > start, 'shared read helper must exist');
const helper = source.slice(start, end)
  .replace('new Map<string, ReturnType<typeof fetchUserNotifications>>()', 'new Map()')
  .replace('userId: string', 'userId');
async function main() {
  const calls = [];
  const pending = [];
  const fetchUserNotifications = (id, limit) => {
    calls.push([id, limit]);
    return new Promise((resolve, reject) => pending.push({ resolve, reject }));
  };
  const read = vm.runInNewContext(helper + '\nsharedNotificationRead', { fetchUserNotifications });
  const a = read('a'), b = read('a'), c = read('b');
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.deepEqual(calls, [['a', 30], ['b', 30]]);
  pending[0].resolve([]);
  await a;
  const d = read('a');
  assert.notEqual(d, a);
  pending[2].reject(new Error('simulated failure'));
  await assert.rejects(d, /simulated failure/);
  const e = read('a');
  assert.notEqual(e, d);
  assert.equal(calls.length, 4);
  pending[1].resolve([]);
  pending[3].resolve([]);
  await Promise.all([c, e]);
  console.log('Shared notification reads passed');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
