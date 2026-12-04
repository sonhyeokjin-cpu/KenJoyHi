"""Compatibility entry point. Use build_optimized.py for release builds."""
from build_optimized import main

if __name__ == '__main__':
    raise SystemExit(main())
