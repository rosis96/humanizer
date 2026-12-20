// npm run runs:cleanup: deletes run logs older than RUN_LOG_RETENTION_DAYS (default 90).
import { existsSync } from 'node:fs';
import { cleanupRunLogs, retentionDays, runLogDir } from '../lib/runLog';

if (existsSync('.env')) process.loadEnvFile('.env');
const removed = cleanupRunLogs();
console.log(`Removed ${removed} run log(s) older than ${retentionDays()} days from ${runLogDir()}`);
