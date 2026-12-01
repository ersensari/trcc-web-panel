# trcc-web-panel

A system stats dashboard (CPU, two GPUs, RAM) that runs as a web page and is mirrored
onto a Thermalright AIO pump LCD (480x480). The same UI opens on a desktop, a phone, an
old iPad or an Android photo frame.

| Pump LCD (`/lcd`) | Dashboard (`/`) |
|---|---|
| ![LCD](docs/lcd.png) | ![Dashboard](docs/dashboard.png) |

Screenshots use synthetic test values.

## How it works

```
TRCC API (host, 127.0.0.1:8096) --GET /system/metrics, 1 Hz--> panel server (:4130)
panel server --SSE /api/stream--> browsers
headless Chromium renders /lcd --CDP screencast JPEG--> TRCC WS /devices/<key>/display/frames --> LCD
```

- `server.mjs`: Node 22 server. Polls the TRCC API, serves the pages, `/api/metrics`,
  `/api/history` (2 minutes), `/api/stream` (Server-Sent Events) and `/healthz`.
- `lcd-stream.mjs`: headless Chromium opens `/lcd` at 480x480 and streams screencast
  frames to the LCD at `LCD_FPS`. It re-sends the last frame every 500 ms when nothing
  changes, because the panel firmware blanks after about 2 s without frames.
- `public/`: the pages. `app.js` is plain ES5 so old iOS Safari and Android WebViews work.

Frames go to the device from memory; nothing is written to disk.

## Requirements

- [TRCC Linux](https://github.com/Lexonight1/thermalright-trcc-linux) with the frames
  websocket and extra sensors from the `web-panel-frames` branch of
  [ersensari/thermalright-trcc-linux](https://github.com/ersensari/thermalright-trcc-linux/tree/web-panel-frames).
- `trcc api` running on the host (`contrib/trcc-api.service`).
- The TRCC GUI and any other TRCC loop must be stopped: only one process can hold the device.
- Docker with Compose.

## Run

```bash
cp contrib/trcc-api.service ~/.config/systemd/user/
systemctl --user enable --now trcc-api.service
docker compose up -d --build
curl -s 127.0.0.1:4130/healthz
```

Open `http://<host-ip>:4130/`. The container uses host networking to reach the
loopback-only TRCC API, so the panel listens on all interfaces: limit port 4130 to your
LAN with a firewall.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `4130` | HTTP port |
| `BIND` | `0.0.0.0` | HTTP bind address |
| `TRCC_API` | `http://127.0.0.1:8096` | TRCC API base URL |
| `LCD_ENABLED` | `1` | Run the LCD streamer (`0` = web dashboard only) |
| `LCD_DEVICE_KEY` | `87ad:70db` | TRCC device key |
| `LCD_FPS` | `15` | Frames per second sent to the LCD |

GPU entries come from TRCC's `gpu:0:*` and `gpu:1:*` sensors.

## KDE Plasma panel widget

`plasmoid/` holds a thin Plasma 6 panel bar (works on Wayland). It reads KDE's own system sensors,
so it works without this server or TRCC: CPU, VRAM per GPU and RAM, each with its temperature.

![Plasma bar](docs/plasma-bar.png)

```bash
kpackagetool6 -t Plasma/Applet -i plasmoid/package
```

Then add "System Bar" to a panel. See `plasmoid/README.md`.

## Performance

The LCD page draws its glow with radial gradients rather than a CSS blur filter, and the
screencast captures every Nth composited frame (60 / `LCD_FPS`). In software-rendered
Chromium that keeps the container around 15 % of one CPU core at 15 fps.

## License

MIT
