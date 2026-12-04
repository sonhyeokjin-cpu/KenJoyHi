"""Binary chart transport regression checks (run with unittest)."""
import struct
import unittest
from unittest.mock import patch
import numpy as np


class BinaryChartTransportTests(unittest.TestCase):
    def test_exact_float64_transport(self):
        from app import app
        t = np.array([0.003, 0.028, 0.053], dtype='<f8')
        y = np.array([-0.0, np.nan, 1.2345678901234567], dtype='<f8')
        with patch('backend.storage.read_arrays', return_value=(t, y)) as read:
            response = app.test_client().get('/api/data/binary?parameter=B&start=0&end=1')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(struct.unpack('<4sIQ', response.data[:16]), (b'WL64', 1, 3))
        actual = np.frombuffer(response.data[16:], dtype='<u8')
        expected = np.concatenate([t.view('<u8'), y.view('<u8')])
        np.testing.assert_array_equal(actual, expected)
        self.assertEqual(read.call_args.args[1:], ('B', 0.0, 1.0))
        self.assertIn('no-store', response.headers['Cache-Control'])

    def test_empty_channel(self):
        from app import app
        with patch('backend.storage.read_arrays', return_value=(np.array([]), np.array([]))):
            response = app.test_client().get('/api/data/binary?parameter=empty')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data, struct.pack('<4sIQ', b'WL64', 1, 0))


if __name__ == '__main__':
    unittest.main()
