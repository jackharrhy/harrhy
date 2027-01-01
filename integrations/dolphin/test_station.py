import copy
import json
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch
from pathlib import Path

from lineup import compile_match
from report import report, room_report
from station import publication


class PublisherTests(unittest.TestCase):
    def setUp(self):
        self.args = SimpleNamespace(live_key=None, rate_kbps=None,
                                    room=["replay", "local.invite", "game.pin", "4"])

    @patch("station.subprocess.Popen")
    def test_room_writes_every_byte(self, spawn):
        child = spawn.return_value.__enter__.return_value
        child.wait.return_value = 0
        output = bytearray()

        def partial(data):
            output.extend(data[:3])
            return min(3, len(data))

        child.stdin.write.side_effect = partial
        with publication(self.args) as publish:
            publish(b"first")
            publish(b"second")
        self.assertEqual(output, b"firstsecond")
        self.assertEqual(
            spawn.call_args.args[0][1:],
            ["send", "local.invite", "game.pin", "4", "-", "--resume", "--rate-kbps", "4300"],
        )
        child.stdin.close.assert_called_once()
        child.kill.assert_not_called()

    @patch("station.subprocess.Popen")
    def test_paced_live_publication(self, spawn):
        child = spawn.return_value.__enter__.return_value
        child.wait.return_value = 0
        self.args.rate_kbps = 3600
        self.args.live_key = Path("once.key")
        with publication(self.args):
            pass
        self.assertEqual(spawn.call_args.args[0][-4:],
                         ["--live-key", "once.key", "--rate-kbps", "3600"])

    @patch("station.subprocess.Popen")
    def test_closed_or_failed_room_is_not_success(self, spawn):
        child = spawn.return_value.__enter__.return_value
        child.stdin.write.return_value = 0
        with self.assertRaises(BrokenPipeError), publication(self.args) as publish:
            publish(b"data")
        child.kill.assert_called_once()
        child.wait.return_value = 2
        with self.assertRaisesRegex(RuntimeError, "exited 2"), publication(self.args):
            pass


class FixtureTests(unittest.TestCase):
    def setUp(self):
        self.match = json.loads(Path(__file__).with_name("match.json").read_text())

    def test_live_orders(self):
        away, home = compile_match(self.match)
        self.assertEqual(away[0], 8)
        self.assertEqual(home[0], 0)
        self.assertEqual(len(set(away[1::2] + home[1::2])), 18)
        for team in (away, home):
            self.assertEqual(sorted(team[2::2]), list(range(9)))

    def test_reject_duplicate(self):
        self.match["home"] = copy.deepcopy(self.match["away"])
        with self.assertRaises(ValueError):
            list(compile_match(self.match))

    def test_reject_missing_position(self):
        del self.match["away"]["fielding"]["P"]
        with self.assertRaises(ValueError):
            list(compile_match(self.match))


class ReportTests(unittest.TestCase):
    def test_room_receipt(self):
        log = """FINAL t=4500 state=09 inning=1 away=1 home=0
GX_CAPTURE 2 9000 1000 41
METAL 0 EFB 3840x3168 target 3840x2160
RX 0 10 5000 960
RX 1 20 9996 960
PLAY 0 0 960 0 0
PLAY 1 17 1920 0 0
PASS verified room replay 10000 bytes in 30 ms
END frames=2 presents=2 samples=1920 nonzero=100 dry=0
Provider drops image=0 audio=0
Publisher UDP {"sent":11000,"received":555,"peakSecond":11000,"elapsedMs":40}"""
        self.assertEqual(room_report(log)["gap_max_ms"], 17)
        slow = log.replace("PLAY 1 17", "PLAY 1 170")
        self.assertEqual(room_report(slow)["gaps_already_decoded"], 1)
        late = slow.replace("RX 1 20 9996 960\nPLAY 0 0 960 0 0",
                            "PLAY 0 0 960 0 0\nRX 1 20 9996 960")
        self.assertEqual(room_report(late)["gaps_already_decoded"], 0)
        self.assertEqual(room_report(late)["gaps_not_yet_decoded"], 1)
        for a,b in [("10000 bytes","9000 bytes"),("9996","9997"),("PLAY 1","PLAY 2"),
                    ("RX 1 20 9996 960","RX 1 20 9996 0"), ("samples=1920","samples=960"),
                    ("PLAY 0 0 960","PLAY 0 0 0"), ("PLAY 1 17","PLAY 1 -1"),
                    ("audio=0","audio=2"),("3840x2160","1280x720"),("state=09","state=04")]:
            with self.assertRaises(AssertionError):
                room_report(log.replace(a,b))

    def test_accounting_and_missing_frame(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d)
            tx = ["CPU handoff t=1", "GAME t=42 verified=1", "GX header 500"]
            rx = ["DRAWABLE 3840 2160"]
            for i in range(300):
                timestamp = (i + 1) * 1001 / 60
                tx.append(f"GX {i} {timestamp} 1000 100 12000 {i * 800} 2 30 0 10 4")
                rx.extend(
                    [
                        f"RX {i} {timestamp} {(i + 1) * 1100 + 500} 960",
                        f"PLAY {i} {timestamp} {i * 800} 8 0",
                    ]
                )
            tx.append("FINAL t=340 state=09 inning=3 away=3 home=1")
            rx.append("END frames=300 presents=300 samples=240000 nonzero=1 dry=0")
            (path / "run.log").write_text("\n".join(tx))
            (path / "viewer.log").write_text("\n".join(rx))
            (path / "network.json").write_text(json.dumps(dict(payload_bytes=330504)))
            summary = report(path)
            self.assertEqual(summary["gx_bytes"], 300504)
            self.assertEqual(summary["audio_bytes"], 30000)
            self.assertEqual(summary["late_at_five_s"], 0)
            self.assertEqual(summary["buffer_needed_at_5Mbps_s"], 0.0026)
            del rx[3]
            (path / "viewer.log").write_text("\n".join(rx))
            with self.assertRaises(AssertionError):
                report(path)


class FrozenTests(unittest.TestCase):
    def test_freeze(self):
        from frozen import frozen

        source = json.loads(Path(__file__).with_name("match.json").read_text())
        league = dict(matches=[dict(id=4, team_a_id=1, team_b_id=2, state="live")],
                      teams=[], teamLineup=[], matchBattingOrders=[])
        characters = {}
        for team, side in [(1,"away"),(2,"home")]:
            order = source[side]["battingOrder"]
            ids = {name: team*100+i for i,name in enumerate(order)}
            characters.update({str(i):name for name,i in ids.items()})
            league["teams"].append(dict(id=team, captain_id=ids[source[side]["captain"]]))
            for position,name in source[side]["fielding"].items():
                league["matchBattingOrders"].append(dict(match_id=4, team_id=team,
                    player_id=ids[name], batting_order=order.index(name)+1,
                    fielding_position=position,is_starred=0))
        self.assertEqual(list(compile_match(frozen(league,4,2,characters))),list(compile_match(source)))
        with self.assertRaises(ValueError):
            frozen(league,4,5,characters)
        league["matchBattingOrders"][0]["is_starred"]=1
        with self.assertRaises(ValueError):
            frozen(league,4,2,characters)
        league["matches"][0]["state"]="upcoming"
        with self.assertRaises(ValueError):
            frozen(league,4,2,characters)

class CheckpointTests(unittest.TestCase):
    def test_pixel_and_audio_evidence(self):
        from checkpoint import compare

        reference = """PIXEL 10 33177600 aabbccdd
PCM 10 1920 12345678
PIXEL 11 33177600 99887766
PCM 11 0 00000000
END frames=12 presents=12"""
        restored = reference.replace("END frames=12", "END frames=2")
        self.assertEqual(compare(reference, restored, 10), 2)
        for bad in (
            restored.replace("aabbccdd", "aabbccde"),
            restored.replace("12345678", "12345679"),
            restored.replace("PCM 11", "PCM 10"),
            restored.replace("PIXEL 11", "PIXEL 8"),
            restored.replace("33177600", "921600"),
            restored.split("PCM 11")[0],
        ):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                compare(reference, bad, 10)


if __name__ == "__main__":
    unittest.main()
