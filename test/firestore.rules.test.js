let initializeTestEnvironment, assertFails, assertSucceeds;
try {
  ({ initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing'));
} catch (e) {
  console.warn('Skipping firestore.rules tests: @firebase/rules-unit-testing not installed');
  process.exit(0);
}
const fs = require('fs');

(async () => {
  const projectId = 'savoria-44bba-rules-test';
  const rules = fs.readFileSync('../../firestore.rules', 'utf8');

  const testEnv = await initializeTestEnvironment({
    projectId,
    firestore: { rules },
  });

  // Unauthenticated client
  const unauth = testEnv.unauthenticatedContext();
  // Authenticated user alice
  const alice = testEnv.authenticatedContext('alice', { uid: 'alice' });
  // Authenticated admin
  const admin = testEnv.authenticatedContext('adminUser', { uid: 'adminUser', token: { admin: true } });

  try {
    // alice can create her own user doc
    await assertSucceeds(alice.firestore().doc('users/alice').set({ displayName: 'Alice' }));

    // alice cannot create bob's doc
    await assertFails(alice.firestore().doc('users/bob').set({ displayName: 'Bob' }));

    // unauthenticated cannot write user doc
    await assertFails(unauth.firestore().doc('users/ghost').set({}));

    // non-admin cannot create recipe
    await assertFails(alice.firestore().doc('recipes/r1').set({ title: 'x' }));

    // admin can create recipe
    await assertSucceeds(admin.firestore().doc('recipes/r1').set({ title: 'ok' }));

    console.log('Firestore rules tests passed');
    process.exit(0);
  } catch (e) {
    console.error('Firestore rules tests failed', e);
    process.exit(1);
  } finally {
    await testEnv.cleanup();
  }
})();