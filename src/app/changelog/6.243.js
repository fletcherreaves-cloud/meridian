// @ts-nocheck
export default {version:'6.243', date:'2026-12-17', headline:'The Knowledge Base text no longer loads at startup, so the app opens with a lighter first download.', changes:[
  'The Knowledge Base articles (the text behind every question-mark icon and the Knowledge Base panel) moved into their own chunk that downloads the first time you click a question-mark icon or open the panel.',
  'The question-mark icons still appear instantly with the same hover title; the first click shows a brief Loading card, then the real article. Every click after that is immediate.',
  'The first-load download shrinks by roughly 117 KB compressed, which also clears the startup-size check that was failing every held change.',
  'No forecast math, number or output changed: the forecast engine itself is untouched and still loads at startup.',
  'The build now fails if the Knowledge Base chunk ever creeps back into the startup set.',
]};
