// @ts-nocheck
// Vitest setup: pre-register the Knowledge Base module (src/engine/knowledge-base.js) on
// globalThis.__mfKB, which is exactly what the production lazy loader does after the first click.
// InfoIcon / KnowledgeBasePanel (src/components/InfoIcon.js) then render synchronously in tests, as
// they did when KB_ARTICLES lived in forecast.js. It is on globalThis (not a module variable) so it
// survives vi.resetModules(). The real lazy path is covered by info-icon-lazy-kb.test.js.
import '../engine/knowledge-base.js';
