// @ts-nocheck
// Which of SAGE's tools a given request mode may use. Plain, Deno/Node-agnostic JS (same pattern as
// scope.js) so index.ts and the Vitest tests share the one implementation.
//
// A SCHEDULED run (machine credential, nobody watching) is READ-ONLY by construction:
//   - log_event (writes org_events) is not offered to the model AND is refused again at execution
//     time, in case a model names a tool it was not offered;
//   - check_delivery_tax_rates keeps working but its save_finding write option is removed from the
//     schema the model sees and forced to false at execution time.

export const WRITE_TOOLS = ['log_event'];
// Modes with no writes: a scheduled run (nobody watching) and a "View as" preview (the previewer's real login must not write).
const READ_ONLY_MODES = ['scheduled', 'preview'];

export function toolsForMode(tools, mode) {
  if (!READ_ONLY_MODES.includes(mode)) return tools;
  return tools
    .filter(t => !WRITE_TOOLS.includes(t.name))
    .map(t => {
      if (t.name !== 'check_delivery_tax_rates') return t;
      const { save_finding, ...props } = t.input_schema.properties;
      return { ...t, input_schema: { ...t.input_schema, properties: props } };
    });
}

// Execution-time gate. Returns an error string to hand back to the model, or null to proceed.
export function refuseToolInMode(name, mode) {
  if (READ_ONLY_MODES.includes(mode) && WRITE_TOOLS.includes(name)) {
    return mode === 'preview' ? `The ${name} tool is not available while previewing another role (read-only).` : `The ${name} tool is not available in scheduled runs (read-only).`;
  }
  return null;
}

// Input sanitiser applied before execution. In scheduled mode a model-supplied save_finding is dropped.
export function sanitizeToolInput(name, input, mode) {
  const i = (input && typeof input === 'object') ? { ...input } : {};
  if (READ_ONLY_MODES.includes(mode) && name === 'check_delivery_tax_rates') delete i.save_finding;
  return i;
}
