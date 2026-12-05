"""reMarkable -> Classroom bridge.

Reads the reMarkable's pen over SSH and passes it to the Roaming the Numerals
classroom page open in your browser, so you can write on the shared board with
the Marker.

Fingers on the reMarkable's screen move the board (one finger drags, two
fingers pinch to zoom).

Nothing is installed or changed on the reMarkable: this only reads the pen and
the touch screen (the same data the reMarkable's own apps read).

Start it with "Start reMarkable bridge.bat" (or: python remarkable-bridge.py),
keep this window open during the lesson, then switch on "reMarkable pen" in the
classroom's ... menu. Press Ctrl+C to stop.

Uses only Python's standard library and Windows' built-in ssh.
"""

import argparse
import asyncio
import base64
import hashlib
import json
import os
import struct
import sys

# The Paper Pro's pen ("Elan marker input"), measured on this device.
PEN_DEVICE = "/dev/input/event2"
X_MAX, Y_MAX, P_MAX = 11180, 15340, 4096
EVENT = struct.Struct("<qqHHi")  # Linux input_event on 64-bit ARM: 24 bytes

# The touch screen ("Elan touch input"): fingers, for moving and zooming the board.
TOUCH_DEVICE = "/dev/input/event3"
TX_MAX, TY_MAX = 2064, 2832
ABS_MT_SLOT, ABS_MT_POSITION_X, ABS_MT_POSITION_Y = 47, 53, 54
ABS_MT_TOOL_TYPE, ABS_MT_TRACKING_ID = 55, 57
MT_TOOL_PALM = 2

EV_SYN, EV_KEY, EV_ABS = 0, 1, 3
ABS_X, ABS_Y, ABS_PRESSURE, ABS_DISTANCE = 0, 1, 24, 25
BTN_TOOL_PEN, BTN_TOOL_RUBBER, BTN_TOUCH = 320, 321, 330

WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
ALLOWED_ORIGINS = {
    "https://roamingthenumerals.com",
    "https://www.roamingthenumerals.com",
}

clients = set()
status = {"t": "status", "pen": False, "msg": "Starting"}


def log(msg):
    print(msg, flush=True)


def origin_ok(origin):
    if origin in ALLOWED_ORIGINS:
        return True
    # A copy of the site running on this computer (for testing).
    return origin.startswith(("http://localhost:", "http://127.0.0.1:")) or origin in ("http://localhost", "http://127.0.0.1")


def ws_frame(text, opcode=0x1):
    data = text.encode() if isinstance(text, str) else text
    n = len(data)
    if n < 126:
        head = struct.pack(">BB", 0x80 | opcode, n)
    elif n < 65536:
        head = struct.pack(">BBH", 0x80 | opcode, 126, n)
    else:
        head = struct.pack(">BBQ", 0x80 | opcode, 127, n)
    return head + data


def broadcast(obj):
    frame = ws_frame(json.dumps(obj, separators=(",", ":")))
    for w in list(clients):
        try:
            w.write(frame)
        except Exception:
            clients.discard(w)


def set_status(pen, msg):
    if status["pen"] != pen or status["msg"] != msg:
        status.update(pen=pen, msg=msg)
        broadcast(status)


async def handle_client(reader, writer):
    """A tiny WebSocket server: the classroom page connects here."""
    try:
        request = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 5)
    except Exception:
        writer.close()
        return
    lines = request.decode("latin-1").split("\r\n")
    headers = {}
    for line in lines[1:]:
        if ":" in line:
            k, v = line.split(":", 1)
            headers[k.strip().lower()] = v.strip()
    origin = headers.get("origin", "")
    key = headers.get("sec-websocket-key")
    if not key or not origin_ok(origin):
        log(f"Refused a connection from {origin or 'an unknown page'}")
        writer.write(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n")
        writer.close()
        return
    accept = base64.b64encode(hashlib.sha1((key + WS_GUID).encode()).digest()).decode()
    writer.write(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
        f"Sec-WebSocket-Accept: {accept}\r\n\r\n".encode()
    )
    clients.add(writer)
    writer.write(ws_frame(json.dumps(status)))
    log("Classroom page connected")
    try:
        while True:
            b1, b2 = await reader.readexactly(2)
            opcode, n = b1 & 0x0F, b2 & 0x7F
            if n == 126:
                n = struct.unpack(">H", await reader.readexactly(2))[0]
            elif n == 127:
                n = struct.unpack(">Q", await reader.readexactly(8))[0]
            mask = await reader.readexactly(4) if b2 & 0x80 else b""
            payload = await reader.readexactly(n)
            if mask:
                payload = bytes(c ^ mask[i % 4] for i, c in enumerate(payload))
            if opcode == 0x8:  # close
                break
            if opcode == 0x9:  # ping
                writer.write(ws_frame(payload, 0xA))
    except Exception:
        pass
    finally:
        clients.discard(writer)
        try:
            writer.write(b"\x88\x00")
            writer.close()
        except Exception:
            pass
        log("Classroom page disconnected")


async def pen_loop(host, key):
    """Keep an SSH connection to the reMarkable open and forward pen frames."""
    cmd = [
        "ssh", "-i", key,
        "-o", "BatchMode=yes", "-o", "ConnectTimeout=5",
        "-o", "ServerAliveInterval=3", "-o", "ServerAliveCountMax=2",
        f"root@{host}", f"cat {PEN_DEVICE}",
    ]
    said_waiting = False
    while True:
        try:
            proc = await asyncio.create_subprocess_exec(
                *cmd, stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            )
        except FileNotFoundError:
            log("Could not find ssh. It comes with Windows 10 and 11 (Settings > Optional features > OpenSSH Client).")
            sys.exit(1)

        # If ssh is still running after a moment, the connection is up.
        try:
            await asyncio.wait_for(proc.wait(), 3)
        except asyncio.TimeoutError:
            pass
        if proc.returncode is None:
            said_waiting = False
            log(f"Connected to the reMarkable at {host}. Write away!")
            set_status(True, "Connected")
            x = y = p = 0
            prox = touch = 0
            last = None
            buf = b""
            while True:
                chunk = await proc.stdout.read(EVENT.size * 64)
                if not chunk:
                    break
                buf += chunk
                usable = len(buf) - len(buf) % EVENT.size
                for off in range(0, usable, EVENT.size):
                    _, _, etype, code, value = EVENT.unpack_from(buf, off)
                    if etype == EV_ABS:
                        if code == ABS_X:
                            x = value
                        elif code == ABS_Y:
                            y = value
                        elif code == ABS_PRESSURE:
                            p = value
                    elif etype == EV_KEY:
                        if code in (BTN_TOOL_PEN, BTN_TOOL_RUBBER):
                            prox = 1 if value else 0
                        elif code == BTN_TOUCH:
                            touch = 1 if value else 0
                    elif etype == EV_SYN and code == 0:
                        frame = (x, y, p, prox, touch)
                        if frame != last:
                            last = frame
                            broadcast({
                                "t": "pen",
                                "x": round(x / X_MAX, 5),
                                "y": round(y / Y_MAX, 5),
                                "p": round(min(p, P_MAX) / P_MAX, 4),
                                "prox": prox,
                                "touch": touch,
                            })
                buf = buf[usable:]
            try:
                proc.kill()
            except ProcessLookupError:
                pass
            log("Lost the reMarkable (asleep or unplugged?). Retrying...")
        else:
            err = (await proc.stderr.read()).decode(errors="replace").strip()
            if not said_waiting:
                said_waiting = True
                if "Permission denied" in err:
                    log("The reMarkable refused the login key. Copy the key onto it again "
                        "(the reMarkable's software updates can remove it).")
                else:
                    log(f"Waiting for the reMarkable at {host} (is it awake and plugged in?)")
                if err:
                    log(f"  ssh said: {err.splitlines()[-1]}")
        set_status(False, "Waiting for the reMarkable")
        broadcast({"t": "pen", "x": 0, "y": 0, "p": 0, "prox": 0, "touch": 0})
        await asyncio.sleep(2)


async def touch_loop(host, key):
    """Forward fingers on the reMarkable's screen (palms are left out). The page uses them to move the board."""
    cmd = [
        "ssh", "-i", key,
        "-o", "BatchMode=yes", "-o", "ConnectTimeout=5",
        "-o", "ServerAliveInterval=3", "-o", "ServerAliveCountMax=2",
        f"root@{host}", f"cat {TOUCH_DEVICE}",
    ]
    while True:
        try:
            proc = await asyncio.create_subprocess_exec(
                *cmd, stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
            )
        except FileNotFoundError:
            return
        slots = {}          # slot -> {"id", "x", "y", "palm"}
        cur = 0
        last = None
        buf = b""
        while True:
            chunk = await proc.stdout.read(EVENT.size * 64)
            if not chunk:
                break
            buf += chunk
            usable = len(buf) - len(buf) % EVENT.size
            for off in range(0, usable, EVENT.size):
                _, _, etype, code, value = EVENT.unpack_from(buf, off)
                if etype == EV_ABS:
                    if code == ABS_MT_SLOT:
                        cur = value
                    elif code == ABS_MT_TRACKING_ID:
                        if value < 0:
                            slots.pop(cur, None)
                        else:
                            slots[cur] = {"id": value, "x": 0, "y": 0, "palm": False}
                    elif cur in slots:
                        if code == ABS_MT_POSITION_X:
                            slots[cur]["x"] = value
                        elif code == ABS_MT_POSITION_Y:
                            slots[cur]["y"] = value
                        elif code == ABS_MT_TOOL_TYPE:
                            slots[cur]["palm"] = value == MT_TOOL_PALM
                elif etype == EV_SYN and code == 0:
                    pts = [[s["id"], round(s["x"] / TX_MAX, 4), round(s["y"] / TY_MAX, 4)]
                           for _, s in sorted(slots.items()) if not s["palm"]]
                    if pts != last:
                        last = pts
                        broadcast({"t": "touch", "pts": pts})
            buf = buf[usable:]
        try:
            proc.kill()
        except ProcessLookupError:
            pass
        broadcast({"t": "touch", "pts": []})
        await asyncio.sleep(2)


async def main():
    ap = argparse.ArgumentParser(description="Send the reMarkable's pen to the classroom page.")
    ap.add_argument("--host", default="10.11.99.1", help="reMarkable address (default: USB cable, 10.11.99.1)")
    ap.add_argument("--port", type=int, default=8765, help="local port the classroom page connects to")
    ap.add_argument("--key", default=os.path.expanduser("~/.ssh/id_ed25519_remarkable"), help="SSH key for the reMarkable")
    args = ap.parse_args()

    server = await asyncio.start_server(handle_client, "127.0.0.1", args.port)
    log("reMarkable bridge is running. Keep this window open during the lesson.")
    log("In the classroom, open the ... menu and switch on 'reMarkable pen'. Ctrl+C stops the bridge.\n")
    async with server:
        await asyncio.gather(server.serve_forever(), pen_loop(args.host, args.key), touch_loop(args.host, args.key))


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\nStopped.")
    except OSError as e:
        print(f"\nCould not start: {e}\n(Is the bridge already running in another window?)")
