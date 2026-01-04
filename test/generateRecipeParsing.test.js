const assert = require('assert');
const fn = require('../index.js');
const parse = fn.parseModelJson;

function run(name, fnc) {
  try {
    fnc();
    console.log(`✔ ${name}`);
  } catch (e) {
    console.error(`✖ ${name}`);
    throw e;
  }
}

run('parses plain JSON', () => {
  const content = '{"recipes":[{"id":"r1"}]}';
  const out = parse(content);
  assert(Array.isArray(out.recipes));
});

run('parses JSON wrapped in text', () => {
  const content = 'Here is the JSON:\n```json\n{"recipes":[{"id":"r2"}]}\n```\nThanks';
  const out = parse(content);
  assert(out.recipes[0].id === 'r2');
});

run('parses JSON with single quotes', () => {
  const content = "{'recipes':[{'id':'r3'}]}";
  const out = parse(content);
  assert(out.recipes[0].id === 'r3');
});

run('parses JSON with trailing commas', () => {
  const content = '{"recipes":[{"id":"r4",},],}';
  const out = parse(content);
  assert(out.recipes[0].id === 'r4');
});

console.log('Parsing tests passed');