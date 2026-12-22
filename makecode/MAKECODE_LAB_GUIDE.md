# Optional Track: Microsoft MakeCode Maker Virtual Breadboard (Instructor Laptop)

Use this **online projector demo** during **Session 2** when your instructor laptop has internet access. Meanwhile, all 70 students on mobile phones follow along offline using **Tab 2 (`ECU Rules`)** inside `BS6_Student_Mobile.html` — so nobody is blocked if college Wi-Fi is unavailable!

---

## 1. Quick Setup (2 Minutes Before Session 2)
1. Open **`https://maker.makecode.com`** on your internet-connected instructor laptop.
2. Click **New Project** → select **Adafruit Metro M0 Express** (or **Feather M0 Express**).
3. Switch from **Blocks** to **JavaScript** at the top bar.
4. Copy & paste everything from [`bs6_mini_ecu_makecode.js`](bs6_mini_ecu_makecode.js) into the editor.
5. Switch back to **Blocks** — MakeCode automatically renders the visual drag-and-drop BS6 ECU logic blocks for Mechanical Engineering students!

> **Tip:** Click **Share → Publish Project** on your laptop to save a short reusable link (optional: students with 4G/5G mobile data can open it in landscape mode to inspect the blocks).

---

## 2. Virtual Breadboard Pinout Mapping

| MakeCode Maker Pin | Virtual Component | BS6 Engine Role | Matches Our 3D Cutaway (`index.html`) |
| :--- | :--- | :--- | :--- |
| **`A0`** | Potentiometer / Analog Slider | `TPS` (Throttle 0–100%) | `Throttle_Valve` & `TPS_Sensor` |
| **`A1`** | Potentiometer / Analog Slider | `ECT` (Coolant 25–125 °C) | `ECT_Sensor` & Overheat DTC `P0217` |
| **`D2`** | Pushbutton | Manual DPF Regen Trigger | `DPF_Core` 600 °C orange-red glow |
| **`A2`** | Green LED (PWM) | Fuel Injector Pulse Width *(verified PWM pin on Metro M0)* | `Fuel_Injector` spray cone density |
| **`D6`** | Red LED | MIL / Check Engine Lamp | `MIL: ON` banner & RPM limp cap |
| **`D7`** | Yellow LED | Active DPF Regeneration | Amber `DPF REGEN 600°C` badge |

---

## 3. Live Projector Walkthrough (10–15 Minutes)
1. **Show the Blocks (`forever` loop):** Explain how every real automotive ECU executes the same 4 steps every few milliseconds: **Read Sensors → Check Rules → Calculate Fuel/RPM → Drive Actuators**.
2. **Drag `A0` (TPS) Up:** Show the **Green Injector LED (`A2`)** brightening and `RPM` rising on **Show data · Simulator**.
3. **Drag `A1` (ECT) Past `95°C`:** Show the **Red MIL LED (`D6`)** snapping ON and `FAULT ACTIVE -> DTC: P0217` printing in the console.
4. **Click `D2` (DPF Regen):** Watch the **Yellow LED (`D7`)** stay lit while `Soot_pct` burns down to `12%`.
5. **Link to Our 3D Engine & ML Studio (Method 1 — Zero Hardware):**
   - In MakeCode Maker's **`Show data · Simulator`** panel, click **Copy** or the blue **Download CSV** icon.
   - Switch to **`http://localhost:8080/index.html`** → click **Import MakeCode** → paste/upload → click **Replay on 3D Engine** (scrub, pause, change speed `1×/2×/4×`, watch `Throttle_Valve`, `Fuel_Injector` spray, `DPF_Core` 600 °C glow, and DTC banners animate directly from your MakeCode recording!).
   - Click **Push to ML** (or use **Paste MakeCode Log** inside `ml.html`) to feed those auto-labeled MakeCode rows into the Session 4 k-NN fault classifier.
