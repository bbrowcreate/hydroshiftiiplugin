# Lian Li HydroShift II OLED Curved — SignalRGB Plugin (LED Only)

Community SignalRGB plugin for the **HydroShift II OLED Curved 360TL**
pump/ambient RGB. The USB protocol, LED map, and canvas layout have been
verified on physical hardware.

This project is not affiliated with or endorsed by Lian Li or SignalRGB. It was
originally based on
[Toufik1247/LianLi_HydroShift_LCD_RGB](https://github.com/Toufik1247/LianLi_HydroShift_LCD_RGB)
and is distributed under the MIT License.

## Scope

| Feature | Status |
| --- | --- |
| Pump / ambient RGB LEDs | **Working** (this plugin) |
| OLED screen content | Out of scope — use **L-Connect 3** |
| Screen tilt / height motors | Out of scope (not in this release) |
| Pump speed / fan RPM | Out of scope — use L-Connect 3 / BIOS |

**Designed to work best with L-Connect 3** for the OLED panel and cooling. This plugin
only drives the separate LED USB device. L-Connect is advised, not required, if you
only care about pump RGB.

The plugin never sends pump, fan, or motor commands.

## Target hardware

| Device | VID | PID | Role |
| --- | --- | --- | --- |
| `lianli-HS2-LED-…` | `0x0416` | `0x8051` | **LED controller — this plugin** |
| `lianli-HS2-Curved-…` | `0x1cbe` | `0xa068` | OLED screen (leave to L-Connect) |

Do **not** install a SignalRGB *screen* plugin for `0x1CBE`/`0xA068` if you want
L-Connect to own the OLED — the two will fight for that USB device.

## Install

Requirements: Windows, SignalRGB, and the exact USB device listed above.

1. Quit SignalRGB (tray → Quit).
2. Download this repository (GitHub → **Code** → **Download ZIP**) and extract it.
3. Copy `LianLi_HydroShiftII_OLED_RGB.js` into:
   `Documents\WhirlwindFX\Plugins`
4. Start SignalRGB → device **"Lian Li HydroShift II OLED Curved (LED Only)"**.
5. Keep using L-Connect 3 for OLED content and pump/fan profiles as usual.

You do **not** need to stop L-Connect for normal use. The plugin leaves
`ConflictingProcesses` empty so SignalRGB will not kill L-Connect’s services.

## If pump RGB is dead after a reboot

L-Connect and SignalRGB both want exclusive WinUSB access to the LED device.
If L-Connect claims `0x8051` first, SignalRGB cannot light the pump until the
next clean claim order.

**Optional Windows fix** (worked on the reference machine; no custom scripts at boot):

1. **Services** (`services.msc`) — set both to **Automatic (Delayed Start)**:
   - `LConnectService`
   - `LConnectServiceWatcher`
   Or admin CMD:
   `sc config LConnectService start= delayed-auto`
   `sc config LConnectServiceWatcher start= delayed-auto`
2. **Task Scheduler** → task `\LianLi\L-Connect 3` → logon trigger → set a
   **~90 second delay** so SignalRGB (which starts at logon) can open the LED
   device first.

After reboot: pump RGB should follow SignalRGB; OLED should appear shortly after
L-Connect starts.

## Device settings

| Setting | Default | Notes |
| --- | --- | --- |
| Lighting Mode | `Canvas` | Follows the SignalRGB canvas. `Forced` = single static color |
| Forced Color | `#00ff00` | Used in Forced mode |
| Shutdown Color | `#000000` | Sent when SignalRGB exits/suspends |

## Protocol

- WinUSB vendor-class (`Type() = "rawusb"`), **not** HID.
- 64-byte bulk OUT to endpoint `0x01`.
- Frame = 3 packets: `[0x11, ledOffset, 0x00, 0x00, R,G,B × count]` with
  `(0,15)`, `(15,15)`, `(30,5)` → **35 LEDs**, plain RGB.
- ~10 ms pause between chunk packets (required; avoids ghost LEDs).
- Never sends pump telemetry commands `0x60` / `0x61` / `0x62`.

## Physical LED map (hardware-verified)

U-shaped strip around the curved OLED — bottom, left, top; no right-edge LEDs:

| Index | Count | Location | Direction |
| --- | --- | --- | --- |
| 0–14 | 15 | Bottom edge | right → left (0 = bottom-right) |
| 15–19 | 5 | Left edge | bottom → top |
| 20–34 | 15 | Top edge | left → right (34 = top-right) |

Canvas layout is 16×7 matching that shape.

## Troubleshooting

- **LEDs do nothing** — L-Connect likely holds `0x8051`. Try the Delayed Start
  steps above, or briefly stop L-Connect services, start SignalRGB, then start
  L-Connect again.
- **Device missing in SignalRGB** — confirm `0x0416` / `0x8051` under Settings →
  Device Information → System USB Devices; restart SignalRGB.
- **OLED blank but RGB works** — keep L-Connect for the screen; do not install a
  SignalRGB screen plugin for this AIO.
- **Flicker / colors snapping back** — something else is writing lighting to
  `0x8051` (L-Connect lighting still active on the pump). Turn pump lighting off
  in L-Connect and let SignalRGB own it.
- **AIO USB disconnects** — BIOS: set the AIO fan header to PWM/DC at 100%, not Auto.

## Contributing and security

- Read [CONTRIBUTING.md](CONTRIBUTING.md) before proposing a change.
- Do not upload USB captures, screenshots, device serials, logs, or local paths.
- Report security or privacy concerns using [SECURITY.md](SECURITY.md).
- Hardware changes should include the exact model and VID/PID, but never a serial
  number.

## License

[MIT](LICENSE), preserving the license used by the upstream project.
