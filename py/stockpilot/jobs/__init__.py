"""The VM-side jobs. Each job module follows the phase rule: network, the runner,
`wrangler` and git or gh pushes run with the database closed, and it is opened only to write."""
