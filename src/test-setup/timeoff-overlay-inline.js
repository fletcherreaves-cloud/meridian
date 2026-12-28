// @ts-nocheck
// Time Off popups are drawn as a direct child of <body> (src/components/TimeOffOverlay.js, 2026-12-28). The many tests
// that check what is IN a popup look inside the container they mounted, so here it draws in place. Where the popup
// really goes is covered by timeoff-phone-polish-2026-12-28.test.js, which un-mocks this.
import { vi } from 'vitest';
vi.mock('../components/TimeOffOverlay.js', () => ({ TimeOffOverlay: ({ children }) => children }));
