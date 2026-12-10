// @ts-nocheck
export default {version:'6.027', date:'2026-12-10', changes:[
  'Legal docs (legal/TERMS_OF_USE.md, legal/PRIVACY_POLICY.md, src/views/legal.js) -- owner review ' +
  'and decision, 2026-12-10. Owner: "love the terms and privacy... all other reference in the red ' +
  'block can be removed. No reason it should not be binding or appear to be. Maybe change from ' +
  'draft to subject to change without notice." Removed the "prepared by Claude Code / not yet ' +
  'reviewed by a licensed attorney / do not treat as binding" banner from both .md files, ' +
  'replaced with a standard "Effective date: 2026-12-09. Subject to change without notice" line -- ' +
  'these two documents are now live and binding by owner decision (legal/README.md records the ' +
  'decision and that it does not mean an attorney has reviewed them). DATA_PROCESSING_ADDENDUM.md ' +
  'and COPYRIGHT_REGISTRATION.md were not part of this decision and keep their own draft framing. ' +
  'The in-app LegalPanel (src/views/legal.js) carried its OWN separate, hardcoded draft banner, ' +
  'never sourced from the .md files -- removed there too, for the same reason, rather than leaving ' +
  'the panel visibly contradicting the documents it summarizes. ' +
  'Owner, same message: "the .md file references, we will need those accessible. no user will ' +
  'have access to that data. figure that part out please." True: the panel\'s plain-language ' +
  'summary ended with "See legal/TERMS_OF_USE.md in the repository for the complete text," and no ' +
  'signed-in user of the deployed app can reach a file in the GitHub repository. Fixed by ' +
  'importing the real .md text at build time (Vite\'s ?raw import of legal/*.md, a sibling of ' +
  'src/ under the repo root) and rendering it in full inside a "Read the full Terms of Use / ' +
  'Privacy Policy" expander below each plain-language summary (renderLegalMarkdown(), a bounded ' +
  'hand-written renderer for exactly the constructs these two documents use -- headings, a rule, ' +
  'bullet lists with wrapped continuation lines, and **bold**/`code` inline spans -- not a general ' +
  'markdown library). The summary stays the fast read; the complete document (data-on-termination, ' +
  'confidentiality, sub-processors, governing law, etc.) is now one click away in-app instead of a ' +
  'dead-end repository reference. ' +
  'Also fixed, found while touching this file: legal.js\'s own `p`/`h3` helpers passed their style ' +
  'object straight through as the element\'s raw props (`h(\'p\', styleObject, ...)`) instead of ' +
  'nesting it under `style` -- the same class of bug as PillIcon\'s flexShrink (fixed separately, ' +
  'same day): none of sectionStyle/headingStyle\'s font-size/color/line-height/margin had ever ' +
  'actually applied to this panel\'s text. Fixed at the helper level so every existing call site ' +
  '(the hand-written summary, not just the new full-text renderer) now renders with its intended ' +
  'styling, no call-site changes needed. ' +
  '5 new tests (src/__tests__/legal-panel-full-text.test.js): renders the real LegalPanel and ' +
  'clicks the actual toggle button (not renderLegalMarkdown() in isolation) to confirm the full ' +
  'text is absent until expanded and present after, for both tabs independently; confirms the ' +
  'retired draft banner text is gone; two direct renderLegalMarkdown() unit cases for the heading/ ' +
  'list/inline and italic-paragraph constructs. ' +
  'npm run build clean, eager-payload budget unchanged at 786.56 KB of 850 KB (LegalPanel is lazy- ' +
  'loaded, not part of the eager entry). Full vitest suite green (1091 files / 10348 tests).',
]}
