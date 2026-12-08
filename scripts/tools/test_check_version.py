"""Deterministic release gate tests."""
import unittest

from check_version import verify


class VersionTests(unittest.TestCase):
    def check(self, version="1.2.3", tag="v1.2.3", metadata=None, locked=None):
        locked = version if locked is None else locked
        verify(
            {"version": version},
            {"version": locked, "packages": {"": {"version": locked}}},
            {} if metadata is None else metadata,
            tag,
        )

    def test_matching_version(self):
        self.check()
        self.check(version="1.2.3-rc.1", tag="v1.2.3-rc.1")
        self.check(metadata={"version": 7})

    def test_invalid_version(self):
        with self.assertRaises(ValueError):
            self.check(version="01.2.3", tag="v01.2.3")

    def test_mismatched_tag(self):
        with self.assertRaises(ValueError):
            self.check(tag="v1.2.4")

    def test_mismatched_lock(self):
        with self.assertRaises(ValueError):
            self.check(locked="1.2.4")

    def test_invalid_gnome_version(self):
        for value in ("1.2.3", 0, -1, True):
            with self.subTest(value=value), self.assertRaises(ValueError):
                self.check(metadata={"version": value})


if __name__ == "__main__":
    unittest.main()
