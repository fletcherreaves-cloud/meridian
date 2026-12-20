// @ts-nocheck
export default {version:'6.287', date:'2026-12-20', headline:'Time Off: Invite from Employee Roster and Add User Manually now stage people under Users instead of emailing them.', changes:[
  'Time Off > Users: picking someone in "Invite from Employee Roster" now stages them. They show under Staged on Users with their role, stores, access and allotments. No email goes out. Send the invite from Users when you are ready, one person or a whole wave.',
  'Time Off > Users: "+ Add User Manually" works the same way. Its button now reads Stage.',
  'Time Off > Users: if the email already has an account, its role and stores are updated right away and nothing is sent.',
  'Time Off > Users: a Time Off Admin or Super Admin chosen while staging is now granted when the invite is sent from Users. Before, a staged grant was never applied.',
  'Time Off > Users: "Their own store" now really limits a staged person to their own store. Before, no store was saved with it.',
]};
