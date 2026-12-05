import sqlite3
from contextlib import closing
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from backend import db
from backend.storage import channel_writer, statistics


class SegmentAndStatisticsTests(unittest.TestCase):
    def test_legacy_segment_color_migration_and_persistence(self):
        with tempfile.TemporaryDirectory() as directory:
            path = str(Path(directory) / 'test.db')
            with closing(sqlite3.connect(path)) as conn, conn:
                conn.execute('CREATE TABLE time_segments (id INTEGER PRIMARY KEY, name TEXT, start REAL, end REAL)')
                conn.execute('INSERT INTO time_segments VALUES (1, ?, ?, ?)', ('legacy', 0, 1))
            with patch.object(db, 'DB_PATH', path):
                self.assertEqual(db.get_time_segments()[0]['color'], '#808080')
                db.save_time_segment('new', 0.25, 0.75, '#ef4444')
                segment = db.get_time_segments()[0]
                self.assertEqual((segment['name'], segment['start'], segment['end'], segment['color']),
                                 ('new', 0.25, 0.75, '#ef4444'))
                self.assertTrue(db.delete_time_segment(segment['id']))
                self.assertEqual(len(db.get_time_segments()), 1)
                with self.assertRaises(ValueError):
                    db.save_time_segment('invalid', 1, 0)
                with self.assertRaises(ValueError):
                    db.save_time_segment('invalid', 0, 1, 'bad')

    def test_statistics_ignore_missing_and_include_all_chunks(self):
        with tempfile.TemporaryDirectory() as directory:
            path = str(Path(directory) / 'test.db')
            with channel_writer(path, 'signal') as writer:
                writer.append(np.array([0., 1., 2.]), np.array([10., np.nan, -2.]))
                writer.append(np.array([3., 4., 5.]), np.array([8., 4., 100.]))
            result = statistics(path, 'signal', 1., 4.)
            self.assertEqual(result['valid_count'], 3)
            self.assertEqual(result['min'], -2.)
            self.assertEqual(result['max'], 8.)
            self.assertEqual(result['min_time'], 2.)
            self.assertEqual(result['max_time'], 3.)
            self.assertAlmostEqual(result['average'], 10. / 3.)
            self.assertIsNone(statistics(path, 'signal', 1., 1.)['average'])


if __name__ == '__main__':
    unittest.main()
