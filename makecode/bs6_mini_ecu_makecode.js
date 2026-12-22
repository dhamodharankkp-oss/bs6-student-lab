// BS6 Mini-ECU Virtual Breadboard Starter for Microsoft MakeCode Maker
// Target URL   : https://maker.makecode.com  (requires internet on instructor laptop)
// Target Board : Adafruit Metro M0 Express  (or Feather M0 Express)
//
// Virtual Pinout (auto-appears in MakeCode Maker simulator when run!):
//   A0 -> Throttle Position Sensor (TPS Potentiometer, 0-1023 -> 0-100%)
//   A1 -> Engine Coolant Temp (ECT Sensor / Potentiometer, 0-1023 -> 25-125 C)
//   D2 -> Manual DPF Active Regen Trigger Button (HIGH = Trigger 600 C Regen)
//   A2 -> Green LED (Fuel Injector PWM brightness ~ pulse width in ms; note: D5 is DigitalInOutPin on Metro M0)
//   D6 -> Red LED   (MIL / Check Engine Lamp — ON when ECT >= 95 C or Soot >= 80%)
//   D7 -> Yellow LED (DPF Active Regeneration Indicator)
//
// Paste into the JavaScript tab on maker.makecode.com, then click "Blocks"
// to show students the visual block equivalent on the projector!

let tpsRaw = 0
let ectRaw = 0
let tpsPct = 0
let ectC = 82
let rpm = 1200
let injMs = 2.4
let sootPct = 30
let overheatTripC = 95
let regenActive = false
let milOn = false
let dtcCode = "NONE"

forever(function () {
    // 1. Read virtual analog sensors (0..1023)
    tpsRaw = pins.A0.analogRead()
    ectRaw = pins.A1.analogRead()

    tpsPct = Math.map(tpsRaw, 0, 1023, 0, 100)
    ectC = Math.map(ectRaw, 0, 1023, 25, 125)

    // 2. Check manual DPF Regen button (D2)
    if (pins.D2.digitalRead()) {
        regenActive = true
    }

    // 3. Soot accumulation & 600 C Active Regeneration logic
    if (regenActive) {
        sootPct = Math.max(10, sootPct - 2.5)
        if (sootPct <= 12) {
            regenActive = false
        }
    } else {
        sootPct = Math.min(99, sootPct + 0.05 + tpsPct * 0.002)
    }

    // 4. Evaluate BS6 MIL & DTC Rules
    if (ectC >= overheatTripC) {
        milOn = true
        dtcCode = "P0217" // Engine Overheat
    } else if (sootPct >= 80 && !regenActive) {
        milOn = true
        dtcCode = "P2463" // DPF Soot Accumulation
    } else {
        milOn = false
        dtcCode = "NONE"
    }

    // 5. Compute RPM (with limp-mode cap on fault) & Injector PWM pulse width
    rpm = 820 + tpsPct * 50
    if (milOn) {
        rpm = Math.min(rpm, 3000)
    }
    injMs = 1.6 + (tpsPct / 100) * 6.8
    if (regenActive) {
        injMs += 1.6
    }

    // 6. Drive virtual LEDs on the MakeCode breadboard
    pins.A2.analogWrite(Math.min(1023, Math.max(0, Math.round(injMs * 95))))
    pins.D6.digitalWrite(milOn)
    pins.D7.digitalWrite(regenActive)

    // 7. Stream live telemetry to MakeCode Serial Plotter & CSV Export
    console.logValue("TPS_pct", Math.round(tpsPct))
    console.logValue("ECT_C", Math.round(ectC))
    console.logValue("RPM", Math.round(rpm))
    console.logValue("Inj_ms_x10", Math.round(injMs * 10))
    console.logValue("Soot_pct", Math.round(sootPct))
    console.logValue("MIL", milOn ? 1 : 0)

    if (milOn) {
        console.log("FAULT ACTIVE -> DTC: " + dtcCode)
    }

    pause(200)
})
