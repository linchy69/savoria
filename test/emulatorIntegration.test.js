// Integration test that runs inside Firebase Emulators (emulators:exec)
// It calls the handler directly while emulators are running and verifies Firestore writes.

(async function run() {
  try {
    // Ensure we fail fast if not running under emulators: check FIRESTORE_EMULATOR_HOST
    if (!process.env.FIRESTORE_EMULATOR_HOST) {
      console.error('FIRESTORE_EMULATOR_HOST not set. Run this via `firebase emulators:exec`');
      process.exit(1);
    }

    // Mock the LLM call
    global.fetch = async (url, opts) => ({
      ok: true,
      json: async () => ({
        choices: [
          { message: { content: JSON.stringify({ recipes: [ { id: 'r_integration_1', title: 'Int Test Recipe', shortDescription: 'Tasty', imageUrl: 'https://via.placeholder.com/300', cuisine: 'Test', ingredients: [ { name: 'Salt', quantity: 1, unit: 'tsp' } ], instructions: ['Do it'], allergens: [], prepTime: 5, cookTime: 10, difficulty: 'Easy', dietTags: [] } ] }) } }
        ]
      }),
      text: async () => 'OK'
    });

    // Ensure OpenAI key is set so handler does not reject
    process.env.OPENAI_API_KEY = process.env.OPENAI_API_KEY || 'testkey';

    // Require the handler
    const fn = require('../index.js');
    const handler = fn.generateRecipeHandler;
    const admin = require('firebase-admin');

    // Create a test user in the Auth emulator
    const uid = 'integrationTester';
    try {
      await admin.auth().getUser(uid);
    } catch (e) {
      // create if not existing
      await admin.auth().createUser({ uid, email: 'int@test.local' });
    }

    // Clear previous artifacts
    const db = admin.firestore();
    // delete doc if exists
    const existing = await db.collection('recipes').doc('r_integration_1').get();
    if (existing.exists) await db.collection('recipes').doc('r_integration_1').delete();

    // Call handler with save=true so it writes to Firestore
    const data = { prompt: 'Integration test prompt', count: 1, save: true };
    const context = { auth: { uid } };
    const res = await handler(data, context, { db });

    if (!res || !Array.isArray(res.recipes) || res.recipes.length === 0) {
      throw new Error('Handler did not return recipes');
    }

    const id = res.recipes[0].id;
    const doc = await db.collection('recipes').doc(id).get();
    if (!doc.exists) throw new Error('Recipe was not saved to Firestore');

    console.log('Integration test passed');
    process.exit(0);
  } catch (e) {
    console.error('Integration test failed', e);
    process.exit(1);
  }
})();