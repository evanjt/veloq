// A vault test guards an edge case, copy, layout or the tooling rather than
// something an athlete would lose, so it runs only when VELOQ_VAULT=1, which
// `npm run test:vault` sets. Loaded after the framework, so `it` exists.
const inVault = process.env.VELOQ_VAULT === '1';
global.vaultIt = inVault ? it : it.skip;
global.vaultTest = inVault ? test : test.skip;
global.vaultDescribe = inVault ? describe : describe.skip;
