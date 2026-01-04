const functions = require('firebase-functions');
const admin = require('firebase-admin');
const { v4: uuidv4 } = require('uuid');

admin.initializeApp();
const db = admin.firestore();

// Helper: read OpenAI key from functions config or env
function getOpenAiKey() {
  try {
    const cfg = functions.config();
    if (cfg && cfg.openai && cfg.openai.key) return cfg.openai.key;
  } catch (_) {}
  return process.env.OPENAI_API_KEY || null;
}

// Simple in-memory banned words for a quick moderation fallback
const BANNED_WORDS = ['terror', 'suicide', 'bomb', 'illegal'];

// Rate limit (minimum seconds between calls per user)
const MIN_SECONDS_BETWEEN_CALLS = 5;

// Helper: robust JSON parsing for LLM outputs
function parseModelJson(text) {
  // Remove code fences and leading/trailing whitespace
  let t = text.replace(/```(?:json)?\n?|```/g, '').trim();

  // If it contains a JSON block, try to extract it
  const firstBrace = t.indexOf('{');
  const lastBrace = t.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    t = t.slice(firstBrace, lastBrace + 1);
  }

  // Quick fixes: convert single quotes to double quotes for keys/values (naive)
  // and remove trailing commas before closing braces/brackets
  try {
    return JSON.parse(t);
  } catch (_) {
    // Replace keys with single quotes (handles start of string too)
    let fixed = t.replace(/'([^']+)'(?=\s*:)/g, '"$1"');
    // Replace single-quoted values
    fixed = fixed.replace(/:\s*'([^']+)'/g, ': "$1"');
    // Remove trailing commas
    fixed = fixed.replace(/,\s*(}|\])/g, '$1');
    // Try again
    try {
      return JSON.parse(fixed);
    } catch (e2) {
      functions.logger.error('Failed to parse LLM JSON after fixes', { original: text, attempted: fixed }, e2);
      throw new Error('internal: Failed to parse LLM response');
    }
  }
}

// Extracted handler so it can be tested directly
async function generateRecipeHandler(data, context, opts = {}) {
  // Authentication required
  if (!context || !context.auth) {
    throw new Error('unauthenticated');
  }

  const uid = context.auth.uid;
  const prompt = (data.prompt || '').toString().trim();
  let count = parseInt(data.count ?? '3', 10);
  const saveToFirestore = data.save === true;

  if (!prompt) {
    throw new Error('invalid-argument: Prompt is required.');
  }
  if (Number.isNaN(count) || count <= 0 || count > 20) count = 3;

  // Allow tests to inject a mock DB
  const database = opts.db || db;

  // Rate limiting
  const rateRef = database.collection('rateLimits').doc(uid);
  const rateSnap = await rateRef.get();
  const now = Date.now();
  if (rateSnap.exists) {
    const last = rateSnap.data().lastCall || 0;
    if (now - last < MIN_SECONDS_BETWEEN_CALLS * 1000) {
      functions.logger.warn('rate_limit', { uid, lastCall: last, now });
      throw new Error('resource-exhausted: Rate limit exceeded, please wait before calling again.');
    }
  }
  await rateRef.set({ lastCall: now }, { merge: true });

  // Quick moderation on prompt (client-side fallback)
  const lower = prompt.toLowerCase();
  for (const w of BANNED_WORDS) {
    if (lower.includes(w)) {
      throw new Error('failed-precondition: Prompt contains disallowed content.');
    }
  }

  // Call LLM (OpenAI compatible) using fetch
  const openaiKey = getOpenAiKey();
  if (!openaiKey) {
    throw new Error('failed-precondition: LLM API key not configured.');
  }

  const model = (functions.config().openai && functions.config().openai.model) || process.env.OPENAI_MODEL || 'gpt-3.5-turbo';

  const systemPrompt = `You are a concise recipe generator. Return valid JSON with a top-level key \"recipes\" that is an array of objects with fields: id, title, shortDescription, imageUrl, cuisine, ingredients (array with name, quantity, unit), instructions (array of strings), allergens (array of strings), prepTime, cookTime, difficulty, dietTags (array). Produce ${count} recipes that match the user's prompt.`;

  const userPrompt = `User prompt: ${prompt}\nReturn only JSON.`;

  // Call OpenAI Chat Completion
  const payload = {
    model: model,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    max_tokens: 1000,
    temperature: 0.8,
  };

  const resp = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${openaiKey}`,
    },
    body: JSON.stringify(payload),
  });

  if (!resp.ok) {
    const text = await resp.text();
    functions.logger.error('llm_failure', { status: resp.status, body: text });
    throw new Error('internal: LLM service error');
  }

  const body = await resp.json();
  const content = body?.choices?.[0]?.message?.content || '';

  // Use shared parseModelJson helper
  let parsed = null;
  parsed = parseModelJson(content);

  const recipes = Array.isArray(parsed.recipes) ? parsed.recipes : [];

  // Basic post-moderation: ensure no banned words in titles/descriptions
  for (const r of recipes) {
    const t = (r.title || '').toString().toLowerCase();
    for (const w of BANNED_WORDS) {
      if (t.includes(w)) {
        throw new Error('failed-precondition: Generated content violates policy.');
      }
    }
  }

  // Optionally save to Firestore
  const results = [];

  for (const r of recipes) {
    const id = r.id || `ai_${uuidv4()}`;
    const doc = {
      ...r,
      id,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
      authorId: uid,
    };
    if (saveToFirestore) {
      await db.collection('recipes').doc(id).set(doc);
    }
    results.push(doc);
  }

  return { recipes: results };
}

// Helper to map internal errors to HttpsError instances
function mapToHttpsError(e) {
  functions.logger && functions.logger.error && functions.logger.error('generateRecipe error', e);
  const msg = e && e.message ? e.message : '';

  if (msg.startsWith('unauthenticated')) {
    return new functions.https.HttpsError('unauthenticated', msg.split(':').slice(1).join(':').trim() || 'User must be authenticated.');
  }
  if (msg.startsWith('invalid-argument')) {
    return new functions.https.HttpsError('invalid-argument', msg.split(':').slice(1).join(':').trim() || 'Invalid argument');
  }
  if (msg.startsWith('resource-exhausted')) {
    return new functions.https.HttpsError('resource-exhausted', msg.split(':').slice(1).join(':').trim() || 'Rate limit exceeded');
  }
  if (msg.startsWith('failed-precondition')) {
    return new functions.https.HttpsError('failed-precondition', msg.split(':').slice(1).join(':').trim() || 'Precondition failed');
  }
  if (msg.startsWith('internal')) {
    return new functions.https.HttpsError('internal', msg.split(':').slice(1).join(':').trim() || 'Internal error');
  }

  // Fallback to a generic internal error
  return new functions.https.HttpsError('internal', msg || 'Internal error');
}

// Export the handler for tests and as a callable function
exports.generateRecipe = functions
  .runWith({ memory: '512MB', timeoutSeconds: 60 })
  .https.onCall(async (data, context) => {
    try {
      return await generateRecipeHandler(data, context);
    } catch (e) {
      throw mapToHttpsError(e);
    }
  });

module.exports.generateRecipeHandler = generateRecipeHandler;
module.exports.mapToHttpsError = mapToHttpsError;
module.exports.parseModelJson = parseModelJson;

// Export a lightweight endpoint for healthchecks
exports.ping = functions.https.onRequest((req, res) => res.json({ ok: true }));
