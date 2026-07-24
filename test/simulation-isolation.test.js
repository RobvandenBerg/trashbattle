'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const simulationDirectory = path.resolve(__dirname, '../public/client/js');
const simulationModules = [
  'trash-battle-game.js',
  'player-state.js',
  'entity-state.js',
];

const forbidden = [
  ['database', /\b(?:mysql|database|indexedDB)\b/i],
  ['logging', /\bconsole\s*\.|\bprocess\.(?:stdout|stderr)\b/],
  ['socket/network', /\b(?:WebSocket|XMLHttpRequest|EventSource)\b|\bfetch\s*\(|\bsocket(?:io)?\b/i],
  ['DOM', /\b(?:document|window|navigator|HTMLElement|CanvasRenderingContext2D)\b/],
  ['audio', /\b(?:Audio|AudioContext|Howl|playSound)\b/],
  ['host time', /\bDate\b|\bperformance\s*\.|\bprocess\.hrtime\b/],
  ['scheduler', /\b(?:setTimeout|setInterval|requestAnimationFrame|queueMicrotask)\s*\(/],
  ['ambient randomness', /\bMath\.random\s*\(/],
  ['CommonJS/server loading', /\brequire\s*\(|server\/modules|gameEngine/],
  ['browser storage', /\b(?:localStorage|sessionStorage)\b/],
];

function auditSimulationSource(filename, source) {
  for (const [category, pattern] of forbidden) {
    assert.doesNotMatch(source, pattern, `${filename} contains forbidden ${category} access`);
  }
  assert.doesNotMatch(
    source,
    /\bimport(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*(?:\r?\n|$))*\(/,
    `${filename} contains forbidden dynamic import`,
  );

  const staticImports = [
    ...source.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g),
    ...source.matchAll(/\bimport\s*['"]([^'"]+)['"]/g),
  ].map((match) => match[1]);
  for (const specifier of staticImports) {
    assert.match(specifier, /^\.\/[a-z0-9-]+\.js$/, `${filename} has external import ${specifier}`);
    const dependency = path.resolve(simulationDirectory, specifier);
    assert.equal(path.dirname(dependency), simulationDirectory);
    assert.ok(fs.existsSync(dependency), `${filename} dependency ${specifier} exists`);
  }
}

test('all extracted simulation modules are static worker-safe and side-effect isolated', () => {
  for (const filename of simulationModules) {
    const source = fs.readFileSync(path.join(simulationDirectory, filename), 'utf8');
    auditSimulationSource(filename, source);
  }
});

test('isolation audit rejects side-effect and dynamic import fixtures', () => {
  assert.throws(
    () => auditSimulationSource('remote-side-effect.fixture.js', 'import "https://example.test/game.js";'),
    /external import https:\/\/example\.test\/game\.js/,
  );
  assert.throws(
    () => auditSimulationSource('dynamic-import.fixture.js', 'const module = import(".\/entity-state.js");'),
    /forbidden dynamic import/,
  );
  assert.throws(
    () => auditSimulationSource(
      'commented-dynamic-import.fixture.js',
      'const module = import /* webpackIgnore: true */ (".\/entity-state.js");',
    ),
    /forbidden dynamic import/,
  );
});
