# Contributing

Thanks for helping improve the HydroShift II OLED Curved SignalRGB plugin.

## Safety and scope

- Keep the plugin limited to LED control on VID `0x0416`, PID `0x8051`.
- Do not add pump, fan, screen-motor, or firmware-update commands.
- Do not commit USB captures, screenshots, logs, device serials, local paths,
  or other machine-specific data.
- Base protocol changes on repeatable hardware evidence, not assumptions.

## Before opening a pull request

1. Confirm the device is detected as
   **Lian Li HydroShift II OLED Curved (LED Only)**.
2. Test Canvas and Forced lighting modes.
3. Test the configured shutdown color by fully quitting SignalRGB.
4. Confirm the OLED and cooling controls still work in L-Connect 3.
5. Check that the change does not create flicker, misplaced colors, or rapid
   reconnect/write loops.
6. Update `README.md` if installation, compatibility, or behavior changed.

Include the exact hardware model, VID/PID, SignalRGB version, test steps, and
results in the pull request. Never include a USB serial number.
