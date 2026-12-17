// Builds: a whole device people make, put in at once and arranged. Each part: [shelf name, opening (none: its kind decides), the part it
// stacks on (an index into this list), the gap from that part's top, flush: its edge at the end of the part under it that has the socket (a ring
// over a QT Py: the ring reaches back, the USB still meets the wall)]. ponytail: stack gaps are the usual headers less the part below's tallest
// socket (a Feather's USB stands 3.3 over its board, its female headers 8.5), not read off any one build
// Nothing stacks on a battery: a cell is soft, swells as it ages and has nowhere to screw to, so a board on one is held by nothing (test.ts)
// flip: turned over before it is stacked (a BFF under its QT Py: its parts face away from the QT Py, its battery socket down)
export type Build = { parts: [shelf: string, port?: number, on?: number, gap?: number, flush?: boolean, flip?: boolean][]; note: string };

export const CHARGES = new Set([
  '2465 Adafruit PowerBoost 1000C Rev B',
  '4410 Micro Lipo USBC',
  'PiSugar 3 battery board',
  '5397 Lipo Charger BFF',
]);
export const BATTERY = /\d ?mah\b|18650|\bcell\b/i;   // a cell, by its capacity: not a board that charges one (PiSugar 3 battery board, Lipo Charger BFF)

export const BUILDS: Record<string, Build> = {
  'Band conductor display (64x32 HUB75, ESP32)': {
    parts: [['5036 RGB Matrix 64x32, 2.5 mm pitch', -1], ['ESP32 DOIT DevKit V1', undefined, 0, 0, true], ['4090 USB C Breakout']],
    note: 'The panel’s face through the top, the case stood on its edge; the ESP32 laid under the panel’s back, wired to its HUB75 input. The panel needs 5 V at 2 A or more, so power comes in through the USB-C breakout in the wall: its VBUS and GND to the panel’s power lead and the ESP32’s 5V pin. Stand-in: the DOIT DevKit V1 for a WROOM-32E devkit. From Willy’s bench: band-display.',
  },
  'Bias light (ESP32-C3 SuperMini, 5x5 WS2812)': {
    parts: [['ESP32-C3 SuperMini'], ['5646 NeoPixel Grid 5x5 BFF', -9]],
    note: 'The grid shines up through a window with a clear pane (print it in clear or white, or set a frosted pane in); the SuperMini’s USB-C out through the wall powers both. The grid’s 5V, GND and DIN go to the SuperMini’s 5V, GND and a data pin. Stand-in: Adafruit’s 5x5 NeoPixel grid for a generic 5x5 WS2812 panel. From Willy’s bench: glow.',
  },
  'Voice-reactive mask box (ESP32-C3, I2S mic, 2000 mAh)': {
    parts: [['2000mAh Battery', 0], ['ESP32-C3 SuperMini'], ['6049 I2S MEMS Microphone', 2], ['2465 Adafruit PowerBoost 1000C Rev B'], ['805 slide switch', -8]],
    note: 'The battery in its own cradle on the floor, the SuperMini beside it on its own seat; the mic sits under a 2 mm hole so it hears the room. The battery plugs into the PowerBoost, which charges it over its own USB and makes 5 V; its 5V goes through the slide switch to the SuperMini’s 5V pin, and the mic takes 3V3, GND and three I2S pins. Stand-ins: Adafruit’s I2S mic for an INMP441, the PowerBoost 1000C for a V713 charge-boost module, Adafruit’s slide switch for an SS-12D00. From Willy’s bench: skull-mask.',
  },
  'Metronome (ESP32 SuperMini, 4-digit display, buzzer)': {
    parts: [['ESP32-C3 SuperMini'], ['878 7-segment display backpack', -1], ['Buzzer Beeper: Buzzer_12x9.5RM7.6', -4]],
    note: 'The 4-digit display through a window in the top, the 12 mm buzzer behind a grill; the SuperMini’s USB-C out through the wall powers it all, with the display on 5V, GND and two pins. Stand-ins: the C3 SuperMini for the S3 SuperMini (the same board outline), Adafruit’s 7-segment backpack for a TM1637 module. From Willy’s bench: metronome-2.',
  },
  'ESP-NOW gamepad (ESP32-S3 DevKitC, thumbstick)': {
    parts: [['espressif-esp32-s3-devkitc-1'], ['512 Analog 2-axis Joystick']],
    note: 'The thumbstick stands up through the top, the DevKitC’s USB-C out through the wall; the stick takes 3V3, GND and two ADC pins, with its push on a third. Add buttons from "Add a tactile button". Stand-in: Adafruit’s thumbstick for the Funduino joystick shield’s. From Willy’s bench: rgb-pad.',
  },
  'BLE joystick mouse (ESP32-C3 SuperMini, thumbstick)': {
    parts: [['ESP32-C3 SuperMini'], ['512 Analog 2-axis Joystick']],
    note: 'The thumbstick up through the top, the SuperMini’s USB-C out through the wall; wire the stick’s VCC to 3V3 only (the ADC tops out at 3.3 V), horizontal to GPIO0, vertical to GPIO1 and push to GPIO3. For a cordless mouse, add "LiPo, 3.7 V" from Add power. Stand-in: Adafruit’s thumbstick for a 5-pin module. From Willy’s bench: ble-joystick-mouse.',
  },
  'Pocket desktop (Pi Zero 2 W, PiTFT 2.2, 2000 mAh)': {
    parts: [['2000mAh Battery', 0], ['Raspberry Pi Zero 2 W', 0], ['2315 PiTFT 2.2', -1, 1, 5], ['2465 Adafruit PowerBoost 1000C Rev B'], ['Rocker switch 14mm', 15]],
    note: 'The battery in its own cradle on the floor beside the Pi, the Pi on standoffs through its mounting holes, and the PiTFT on its 40-pin header with its screen and four buttons through the top. The battery plugs into the PowerBoost, which charges it over its USB and makes 5 V; its 5V goes through the round rocker switch to the HAT’s 5V pads. The Pi Zero 2 W model is Hasanain Shuja’s GrabCAD model, on your own shelf: this build is not offered without it. Stand-ins: the 2000 mAh cell and PowerBoost for an unmeasured pack. From Willy’s bench: pitft-desk.',
  },
  'Matrix clock (Pi Zero, RGB matrix bonnet, 64x32 HUB75)': {
    parts: [['5036 RGB Matrix 64x32, 2.5 mm pitch', -1], ['Raspberry Pi Zero (v1.2, same board as Zero 2 W)', 0, 0], ['3211 RGB Matrix Bonnet', undefined, 1, 5], ['4090 USB C Breakout']],
    note: 'The panel’s face through the top, the case stood on its edge; the Pi with the bonnet on its header laid under the panel’s back, the bonnet’s HUB75 cable to the panel. 5 V for both (2 A or more) comes in through the USB-C breakout in the wall. The Pi Zero model is on your own shelf: this build is not offered without it. Stand-ins: the RGB Matrix Bonnet for the RGB Matrix HAT + RTC, the USB-C breakout for a 52Pi PD board. From Willy’s bench: matrix-pi.',
  },
  'Weather display (Cheap Yellow Display)': {
    parts: [['Cheap Yellow Display (CYD) 2.8in, USB-C, GrabCAD']],
    note: 'The CYD’s screen through the top; its USB-C and micro-USB, on the back of its board at one end, through that end wall: either powers it. The CYD model is on your own shelf (GrabCAD): this build is not offered without it. From Willy’s bench: home-weather.',
  },
  'Voice assistant (Pi Zero 2 W, Whisplay HAT, PiSugar 3, 2500 mAh)': {
    parts: [['328 2500mAh battery', 0], ['PiSugar 3 battery board', -3], ['Raspberry Pi Zero 2 W', 0, 1, 0.5], ['PiSugar Whisplay HAT', -1, 2, 5]],
    note: 'The battery in its own cradle beside the stack; the stack, bottom to top: the PiSugar 3 (its pogo pins on the Pi’s pads), the Pi Zero 2 W, and the Whisplay HAT on the 40-pin header with its screen and buttons through the top. The battery plugs into the PiSugar, which charges it through its USB-C. The Pi Zero 2 W model is on your own shelf: this build is not offered without it. Stand-in: 2500 mAh for the 3000 mAh pack. From Willy’s bench: ghostbox.',
  },
};
