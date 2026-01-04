Savoria Cloud Functions

Files:
- index.js: main functions implementation (generateRecipe, ping)
- package.json: dependencies and test script
- test/generateRecipe.test.js: simple smoke test (mocks fetch)

Setup & deploy

1. Install deps and test locally:

```bash
cd functions
npm ci
npm test
```

2. Configure OpenAI key (or your preferred LLM provider key):

```bash
firebase functions:config:set openai.key="YOUR_KEY" openai.model="gpt-3.5-turbo"
```

3. Emulators (recommended before deploy):

```bash
firebase emulators:start --only functions,firestore,auth,storage
```

4. Integration tests with Emulators

```bash
# This runs the emulator suite and executes an integration test that calls the handler
cd functions
npm run test:emulator
```

---

## Release checklist

- Ensure `functions/package-lock.json` is committed (CI enforces this).
- Configure runtime secrets for production:
  - `OPENAI_API_KEY` (or via `firebase functions:config:set openai.key=...`) for LLM access.
  - In CI set `FIREBASE_TOKEN` secret for deployment.
- Optionally set `FAIL_ON_AUDIT=true` in CI to fail the build if `npm audit` finds critical issues.
- Run unit tests and parsing tests locally:

```bash
cd functions
npm ci
npm test
```

- Run emulator integration tests locally:

```bash
npm run test:emulator
```

6. Deploy functions:

```bash
firebase deploy --only functions
```
