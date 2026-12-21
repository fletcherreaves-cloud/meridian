// @ts-nocheck
export default {version:'6.294', date:'2026-12-21', headline:'Request Time Off shows your own approvers, End follows Start, and the If approved preview appears right away.', changes:[
  'Picking a Start date fills an empty End with the same day, and moves End up when it is earlier than the new Start. A later End you already chose is kept. The End picker also starts at the Start date.',
  'Before this, an empty End showed today\'s date on iPhone, so a request could look like it ended before it began, and the If approved balance stayed hidden until another type was tapped.',
  'People with their own named approvers (from the staging sheet) now see those approvers under Who will review this, and so do the approvers. Before, they could not read their own approval route and saw the store\'s chain instead, so a request could notify the wrong person. Fixed with a database read rule, applied and checked live.',
  'The Start and End boxes now shrink to fit the form on a phone instead of running past its right edge.',
]};
