# System Bar (KDE Plasma 6 widget)

A thin panel bar fed by the web panel's `/api/metrics`: CPU temperature and usage, VRAM used/total
for each GPU, and DDR5 used/total, each with its temperature and a small bar underneath.
Clicking it opens a popup with details and a button that opens the dashboard.

Install or update:

```bash
kpackagetool6 -t Plasma/Applet -i package || kpackagetool6 -t Plasma/Applet -u package
```

Then add "System Bar" to a panel (Edit Mode > Add Widgets). The panel URL (default
`http://127.0.0.1:4130`) and the refresh interval can be changed in the widget settings.
After an update, restart Plasma (`plasmashell --replace &`) or remove and re-add the widget.
