import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from src import rhoss


class StaggeredReads(unittest.TestCase):
    def test_windows(self):
        for success in (1, 2, 3, 0):
            with self.subTest(success=success), tempfile.TemporaryDirectory() as tmp:
                folder = Path(tmp)
                (folder/"rhoss.dpapi").touch()
                clock = [0.]
                def advance(seconds):
                    clock[0] += seconds

                calls = []
                def receive(key, fields):
                    calls.append(round(clock[0], 1))
                    self.assertEqual(fields, rhoss.CORE)
                    if len(calls) != success:
                        advance(1.6)
                        raise TimeoutError
                    advance(1.)
                    return {"t":"dat","cols":["Pow"],"dat":[1]}, 1000

                with patch.object(rhoss,"credential_path",return_value=folder/"test"), \
                     patch.object(rhoss,"transform",return_value=b"test"), \
                     patch.object(rhoss,"read",side_effect=receive), \
                     patch.object(rhoss.time,"monotonic",side_effect=lambda:clock[0]), \
                     patch.object(rhoss.time,"sleep",side_effect=advance):
                    row = rhoss.collect(folder)
                self.assertEqual(calls, [0.6,3.8,7.0][:(success or 3)])
                self.assertEqual("raw" in row, bool(success))
                self.assertLess(clock[0],9)
                self.assertEqual(row["attempts"],len(calls))
