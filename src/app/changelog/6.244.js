// @ts-nocheck
export default {version:'6.244', date:'2026-12-18', headline:'The background pattern scan on Home now runs in small slices, so scrolling Home no longer competes with one multi-second freeze.', changes:[
  'Home runs a background scan for unusual patterns between your numbers about 12 seconds after it finishes loading. It used to run as one uninterrupted job lasting 2 to 4 seconds on a computer (many times longer on a phone), which is exactly when you start scrolling, so the part of the page you scrolled into could sit blank until it finished.',
  'The scan now works in slices of about 12 milliseconds and lets the screen draw and scroll between them. It produces exactly the same findings as before.',
  'Measured on a production build with a full-size account: the longest freeze after load dropped from 2.6-5.0 seconds to 2.3 seconds at most (what is left is Home drawing its tiles, which is unchanged). Peak memory did not change.',
]};
