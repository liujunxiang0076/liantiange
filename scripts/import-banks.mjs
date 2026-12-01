#!/usr/bin/env node
import { db } from '../src/server/db/index.ts';
import { readBankSources, sourceSummary } from './lib/bank-source.mjs';
import { importBanks } from './lib/import-bank.mjs';

try {
  const banks = readBankSources();
  const expected = sourceSummary(banks);
  const result = db.transaction(() => importBanks(db, banks, expected, process.argv.includes('--incremental'))).immediate();
  console.log('[import-banks]', JSON.stringify(result));
} finally {
  db.close();
}
