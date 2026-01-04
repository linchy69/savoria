// Tests for generateRecipe logic using mocked fetch and a mock DB
const assert = require('assert');

// Helper to run async tests sequentially and report
async function runTest(name, fn) {
  try {
    await fn();
    console.log(`✔ ${name}`);
  } catch (e) {
    console.error(`✖ ${name}`);
    throw e;
  }
}

// Default successful LLM mock
function makeSuccessFetch() {
  return async (url, opts) => ({
    ok: true,
    json: async () => ({
      choices: [
        { message: { content: JSON.stringify({ recipes: [ { id: 'r1', title: 'Test Recipe', shortDescription: 'Tasty', imageUrl: 'https://via.placeholder.com/300', cuisine: 'Test', ingredients: [ { name: 'Salt', quantity: 1, unit: 'tsp' } ], instructions: ['Do it'], allergens: [], prepTime: 5, cookTime: 10, difficulty: 'Easy', dietTags: [] } ] }) } }
      ]
    }),
    text: async () => 'OK'
  });
}

// Failure LLM mock
function makeFailFetch() {
  return async (url, opts) => ({
    ok: false,
    text: async () => 'Service down',
  });
}

// Lightweight mock DB that supports exists/data
const mockDb = {
  _store: {},
  collection: (name) => ({
    doc: (id) => ({
      get: async () => {
        const data = mockDb._store[`${name}/${id}`];
        return { exists: !!data, data: () => (data || {}) };
      },
      set: async (data) => { mockDb._store[`${name}/${id}`] = data; },
    }),
  }),
};

(async function run() {
  try {
    const fn = require('../index.js');
    const handler = fn.generateRecipeHandler;

    // Test 1: success
    await runTest('generateRecipe: success', async () => {
      global.fetch = makeSuccessFetch();
      mockDb._store = {};
      const data = { prompt: 'Test prompt', count: 1, save: false };
      const context = { auth: { uid: 'testuser' } };
      const result = await handler(data, context, { db: mockDb });
      assert(Array.isArray(result.recipes), 'recipes must be an array');
      assert(result.recipes.length === 1, 'should generate one recipe');
    });

    // Test 2: rate-limit
    await runTest('generateRecipe: rate-limit', async () => {
      global.fetch = makeSuccessFetch();
      // Simulate a recent lastCall
      mockDb._store = { 'rateLimits/testuser': { lastCall: Date.now() } };
      const data = { prompt: 'Test prompt', count: 1, save: false };
      const context = { auth: { uid: 'testuser' } };
      let thrown = null;
      try {
        await handler(data, context, { db: mockDb });
      } catch (e) {
        thrown = e;
      }
      assert(thrown, 'expected a rate-limit error');
      assert(thrown.message && thrown.message.startsWith('resource-exhausted'), 'should be resource-exhausted');
    });

    // Test 3: LLM failure
    await runTest('generateRecipe: LLM failure', async () => {
      global.fetch = makeFailFetch();
      mockDb._store = {};
      const data = { prompt: 'Test prompt', count: 1, save: false };
      const context = { auth: { uid: 'testuser' } };
      let thrown = null;
      try {
        await handler(data, context, { db: mockDb });
      } catch (e) {
        thrown = e;
      }
      assert(thrown, 'expected an error from LLM failure');
      assert(thrown.message && thrown.message.startsWith('internal'), 'should be internal error');
    });

    // Test 4: mapping helper - unauthenticated
    await runTest('mapToHttpsError: unauthenticated', async () => {
      const mapper = fn.mapToHttpsError;
      const mapped = mapper(new Error('unauthenticated'));
      assert(mapped && mapped.code === 'unauthenticated', `should be unauthenticated, got ${mapped && mapped.code}`);
    });

    // Test 5: mapping helper - internal
    await runTest('mapToHttpsError: internal', async () => {
      const mapper = fn.mapToHttpsError;
      const mapped = mapper(new Error('internal: LLM failure'));
      assert(mapped && mapped.code === 'internal', `should be internal, got ${mapped && mapped.code}`);
    });

    console.log('All tests passed');
  } catch (e) {
    console.error('Tests failed', e);
    process.exit(1);
  }
})();
