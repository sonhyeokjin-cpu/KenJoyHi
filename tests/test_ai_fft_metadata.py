"""Regression coverage for FFT metadata without changing the original FFT convention."""
import unittest
from unittest.mock import patch
import numpy as np
from backend.analysis import fft_channel

class FFTMetadataTests(unittest.TestCase):
    def test_offset_sinusoid_and_truncated_range(self):
        t = 100 + np.arange(1500) / 512
        y = 2000 + 3 * np.sin(2 * np.pi * 40 * (t - 100))
        with patch('backend.analysis._raw_channel', return_value=(t, y)):
            result = fft_channel(dict(parameter='synthetic', start=100, end=103))
        self.assertEqual(result['sample_count'], 1024)
        self.assertEqual(result['available_sample_count'], 1500)
        self.assertEqual(result['used_start'], t[0])
        self.assertEqual(result['used_end'], t[1023])
        self.assertEqual(result['sampling_frequency'], 512)
        self.assertEqual(result['frequency_resolution'], .5)
        self.assertAlmostEqual(result['dc_mean'], 2000)
        self.assertEqual(result['frequencies'][np.argmax(result['magnitudes'])], 40)
        self.assertLess(result['magnitudes'][0], 1e-4)
        expected = 2 * np.abs(np.fft.rfft((y[:1024] - np.mean(y[:1024])) * np.hanning(1024))) / 1024
        np.testing.assert_array_equal(expected, result['magnitudes'])

    def test_irregular_sampling_rejected(self):
        t = np.arange(100) / 512
        t[12] += .001
        with patch('backend.analysis._raw_channel', return_value=(t, np.ones(100))):
            with self.assertRaises(ValueError):
                fft_channel(dict(parameter='synthetic'))

if __name__ == '__main__':
    unittest.main()
