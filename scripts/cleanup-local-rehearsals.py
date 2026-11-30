"""One-time local cleanup. Never opens a remote database or deletes portrait files."""
import sqlite3
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DB = ROOT / '.wrangler/local-app/v3/d1/miniflare-D1DatabaseObject/5e1cca6ab1f3efc1b3f355b1a36ee1d5d097f17907ac670e2709efa0e992fb0d.sqlite'
KEEP = ('cf-through-20261206-1206-4206-8206-000000000001', 'cf-local-control', 'cf-local-entry')

if not DB.is_file():
    raise SystemExit('Local database not found; nothing was deleted.')

backup = ROOT / '.wrangler' / ('local-before-event-cleanup-' + datetime.now().strftime('%Y%m%d-%H%M%S-%f') + '.sqlite')
db = sqlite3.connect(f'{DB.as_uri()}?mode=rw', uri=True, timeout=30)
db.execute('PRAGMA foreign_keys=ON')
try:
    with sqlite3.connect(backup) as saved:
        db.backup(saved)
    db.execute('BEGIN IMMEDIATE')
    found = {row[0] for row in db.execute('SELECT id FROM events WHERE id IN (?,?,?)', KEEP)}
    if found != set(KEEP):
        raise RuntimeError('Protected events are missing; cleanup cancelled.')
    placeholders = ','.join('?' for _ in KEEP)
    count = db.execute(f'SELECT count(*) FROM events WHERE id NOT IN ({placeholders})', KEEP).fetchone()[0]
    # 受付ガードを満たした状態で、削除対象の参加者を先に削除する。
    # この状態変更は削除対象だけに限定し、同じトランザクション内で消す。
    db.execute(f"UPDATE events SET environment='rehearsal', status='draft' WHERE id NOT IN ({placeholders})", KEEP)
    db.execute(f"UPDATE checkin_state SET status='open' WHERE event_id NOT IN ({placeholders})", KEEP)
    db.execute(f'DELETE FROM participants WHERE event_id NOT IN ({placeholders})', KEEP)
    db.execute(f'DELETE FROM events WHERE id NOT IN ({placeholders})', KEEP)
    db.execute(f'DELETE FROM checkin_object_gc WHERE event_id NOT IN ({placeholders})', KEEP)
    remaining = {row[0] for row in db.execute('SELECT id FROM events')}
    violations = db.execute('PRAGMA foreign_key_check').fetchall()
    if remaining != set(KEEP) or violations:
        raise RuntimeError('Post-cleanup verification failed; transaction rolled back.')
    db.commit()
    print(f'Local events removed: {count}. Protected events remaining: {len(remaining)}.')
    print(f'Backup: {backup}')
finally:
    db.close()
