# Contributing

```sh
npm install --ignore-scripts      # in pi-environments, then pi-slack
npm run check                     # types, lint, Pi Roam's plugin check
npm test                          # server tests
npm run test:page                 # real browser; set CHROMIUM_BIN if Chrome isn't found
```

- Don't edit Pi Roam's package.
- Stored data only changes by adding, or with a version and a migration. A changed request schema needs both a version
  raise and `migrate`, or upgraded Pis refuse stored requests (`test/upgrade.test.ts`).
- A new tool an agent may call goes into `reach.ts`; anything unlisted is refused.
- The product's name is `name.ts` (and `plugin.json`'s title).
- Test data is visibly test data. No made-up agent replies in a real Pi.
