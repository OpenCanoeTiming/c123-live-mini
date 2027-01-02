import { describe, expect, it } from 'vitest';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A production start without MASTER_PASSWORDS must stop before the database is opened: a
// forgotten variable must not migrate the production database while the service stays down.
describe('Startup order', () => {
  it('exits 1 in production without MASTER_PASSWORDS and never creates the database', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'c123-live-mini-startup-'));
    try {
      const dbPath = join(dir, 'live-mini.db');
      const env = { ...process.env, NODE_ENV: 'production', DATABASE_PATH: dbPath, PORT: '0' };
      delete env.MASTER_PASSWORDS;
      const child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], {
        cwd: join(__dirname, '..', '..'),
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stderr = '';
      child.stderr.on('data', (d) => (stderr += d.toString()));
      const code = await new Promise<number | null>((resolve) => child.on('exit', resolve));

      expect(code).toBe(1);
      expect(stderr).toContain('NODE_ENV=production requires MASTER_PASSWORDS to be set.');
      expect(existsSync(dbPath)).toBe(false);
      expect(readdirSync(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
