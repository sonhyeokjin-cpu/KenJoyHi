"""Ensure SQLite transactions finish AND file handles close deterministically."""
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
import sqlite3
import unittest
import numpy as np
from backend import db, storage

class ConnectionLifetimeTests(unittest.TestCase):
    def test_production_connections_close_even_with_live_references(self):
        # Keep strong references to every connection, so GC/refcounting cannot
        # mask missing close() calls (especially important on Windows).
        original = sqlite3.connect
        connections = []
        def tracked(*args, **kwargs):
            conn = original(*args, **kwargs)
            connections.append(conn)
            return conn
        with TemporaryDirectory() as directory:
            path = str(Path(directory) / 'test.db')
            with patch.object(sqlite3, 'connect', side_effect=tracked), patch.object(db, 'DB_PATH', path), patch.object(db, '_db_initialized', False):
                try:
                    db.init_db()
                    db.set_global_time(10., 12.)
                    self.assertEqual(db.get_global_time(), (10., 12.))
                    with storage.channel_writer(path, 'RAW-X') as writer:
                        writer.append(np.array([0., 1., 2.]), np.array([10., 20., 30.]))
                    self.assertEqual(storage.metadata(path, 'RAW-X')['count'], 3)
                    # Force quality metadata backfill and verify its transaction.
                    with closing(sqlite3.connect(path)) as conn, conn:
                        conn.execute("UPDATE channel_meta SET sampling_rate=NULL")
                    self.assertEqual(storage.all_metadata(path)[0]['count'], 3)
                    with closing(sqlite3.connect(path)) as conn, conn:
                        self.assertIsNotNone(conn.execute("SELECT sampling_rate FROM channel_meta").fetchone()[0])
                    db.reset_database()
                    self.assertEqual(db.get_parameters(), [])
                    self.assertTrue(connections)
                    for conn in connections:
                        with self.assertRaises(sqlite3.ProgrammingError):
                            conn.execute('SELECT 1')
                    # A successful rename/unlink with live references additionally
                    # checks the Windows file-sharing behavior directly.
                    renamed = Path(directory) / 'renamed.db'
                    Path(path).rename(renamed)
                    renamed.unlink()
                finally:
                    for conn in connections:
                        conn.close()

    def test_transaction_commit_and_rollback(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / 'transaction.db'
            with closing(sqlite3.connect(path)) as conn, conn:
                conn.execute('CREATE TABLE values_table(value INTEGER)')
                conn.execute('INSERT INTO values_table VALUES (1)')
            with self.assertRaises(sqlite3.ProgrammingError):
                conn.execute('SELECT 1')
            with self.assertRaises(RuntimeError):
                with closing(sqlite3.connect(path)) as conn, conn:
                    conn.execute('INSERT INTO values_table VALUES (2)')
                    raise RuntimeError('rollback')
            with self.assertRaises(sqlite3.ProgrammingError):
                conn.execute('SELECT 1')
            with closing(sqlite3.connect(path)) as conn:
                self.assertEqual(conn.execute('SELECT value FROM values_table').fetchall(), [(1,)])

if __name__ == '__main__':
    unittest.main()
