# System Bar (KDE Plasma 6 widget)

A thin panel bar that reads KDE's own system sensors (KSystemStats, the same data as System
Monitor). It needs neither the web panel nor TRCC. It shows CPU temperature and usage, VRAM used/total
for two GPUs, and RAM in use, each with its temperature and a small bar underneath. Clicking it opens a
popup with details and, if set, a button that opens the web dashboard.

Install or update:

```bash
kpackagetool6 -t Plasma/Applet -i package || kpackagetool6 -t Plasma/Applet -u package
```

Then add "System Bar" to a panel (Edit Mode > Add Widgets). Settings:

- GPU 1 / GPU 2 sensor: KDE GPU ids (`gpu0`, `gpu1`, ...). List them with
  `kstatsviewer --list | grep '/name'`. KDE's order can differ from `nvidia-smi` (compare
  `kstatsviewer gpu/gpu0/temperature` with `nvidia-smi`). Leave GPU 2 empty to hide it.
- RAM temp sensors: comma-separated lm_sensors ids, the highest is shown (DDR5 SPD hubs are
  `lmsensors/spd5118-*/temp1`).
- Dashboard URL: optional.

After an update, restart Plasma (`systemctl --user restart plasma-plasmashell`).
